#!/usr/bin/env bash
# Usage: review-race.sh <prompt-file> <title> <prefix> <models-csv> <file>...
#
# Starts `opencode run --agent reviewer` on every model at once, each capped
# at 12 minutes, in its own process group and OpenCode data dirs. The first
# attempt that ends with a Verdict line wins; the others are stopped. Free
# models hang for whole runs at random, so one hung model costs nothing
# while another answers.
#
# With REVIEW_FIRST_MODEL set, that model runs alone first, capped at
# REVIEW_FIRST_TIMEOUT (default 20m). The others start when it fails, or
# after REVIEW_HEAD_START_SECONDS (default 480) as reserves while it keeps
# running. A reserve never beats it: the first reserve with a Verdict line is
# held, the other reserves are stopped, and it wins only if
# REVIEW_FIRST_MODEL fails or hits its cap.
#
# Writes <prefix>-<i>.md and <prefix>-<i>.stderr.txt per attempt and, on
# success, <prefix>-winner.txt (the model id), <prefix>-winner.md and
# <prefix>-winner.stderr.txt. Exits 1 when no attempt produced a review.
set -euo pipefail

if [ "$#" -lt 4 ]; then
  echo "usage: $0 <prompt-file> <title> <prefix> <models-csv> <file>..." >&2
  exit 2
fi
prompt_file="$1"
title="$2"
prefix="$3"
models_csv="$4"
shift 4
file_args=()
for file in "$@"; do
  file_args+=(--file "$file")
done
work_root="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"

start_attempt() {
  local i="$1"
  local model="$2"
  local limit="$3"
  (
    set +e
    XDG_DATA_HOME="$work_root/opencode-$prefix-$i/data" \
    XDG_CACHE_HOME="$work_root/opencode-$prefix-$i/cache" \
    XDG_STATE_HOME="$work_root/opencode-$prefix-$i/state" \
    setsid timeout "$limit" opencode run \
      --agent reviewer \
      --model "$model" \
      "${file_args[@]}" \
      --title "$title" \
      "$(cat "$prompt_file")" < /dev/null > "$prefix-$i.md" 2> "$prefix-$i.stderr.txt" &
    echo $! > "$prefix-$i.pid"
    wait "$!"
    echo $? > "$prefix-$i.rc"
  ) &
}

# The fallback marker is read from stderr only: a review that quotes this
# script contains the phrase. A bold **Verdict: ...** line is normalized to
# the plain form the grounding verifier expects.
attempt_ok() {
  local i="$1"
  local model="$2"
  local rc
  rc=$(cat "$prefix-$i.rc")
  echo "$model: exit $rc, $(wc -c < "$prefix-$i.md") bytes of review output" >&2
  if grep -q 'Falling back to default agent' "$prefix-$i.stderr.txt"; then
    echo "OpenCode fell back to the default agent for $model; discarding this attempt." >&2
    return 1
  fi
  [ "$rc" -eq 0 ] && [ -s "$prefix-$i.md" ] || return 1
  sed -i -E 's/^\*\*Verdict: (APPROVE|REQUEST_CHANGES)\*\*[[:space:]]*$/Verdict: \1/' "$prefix-$i.md"
  if ! grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)' "$prefix-$i.md"; then
    echo "$model wrote no Verdict line; discarding this attempt." >&2
    return 1
  fi
}

first="${REVIEW_FIRST_MODEL:-}"
head_start="${REVIEW_HEAD_START_SECONDS:-480}"
first_timeout="${REVIEW_FIRST_TIMEOUT:-20m}"
attempts=()
[ -n "$first" ] && attempts+=("$first")
IFS=',' read -r -a requested <<< "$models_csv"
for model in "${requested[@]}"; do
  model="${model// /}"
  [ -n "$model" ] && [ "$model" != "$first" ] && attempts+=("$model")
done
if [ "${#attempts[@]}" -eq 0 ]; then
  echo "No review model to run" >&2
  exit 1
fi

holding=false
[ -n "$first" ] && holding=true
declare -A started=()
launch_waiting() {
  local i
  for i in "${!attempts[@]}"; do
    [ -n "${started[$i]:-}" ] && continue
    [ "$holding" = true ] && [ "$i" -gt 0 ] && continue
    local limit=12m
    if [ -n "$first" ] && [ "$i" -eq 0 ]; then
      limit="$first_timeout"
    fi
    echo "Starting $prefix with ${attempts[$i]} (timeout $limit) ..."
    start_attempt "$i" "${attempts[$i]}" "$limit"
    started[$i]=1
  done
}

stop_attempt() {
  local i="$1"
  if [ ! -f "$prefix-$i.rc" ] && [ -f "$prefix-$i.pid" ]; then
    echo "Stopping ${attempts[$i]}." >&2
    kill -- "-$(cat "$prefix-$i.pid")" 2>/dev/null || true
  fi
}

choose() {
  chosen="${attempts[$1]}"
  chosen_index="$1"
  echo "$prefix completed with $chosen."
}

begun=$SECONDS
launch_waiting

reserve_index=""
chosen=""
chosen_index=""
declare -A done_attempts=()
while [ -z "$chosen" ] && [ "${#done_attempts[@]}" -lt "${#attempts[@]}" ]; do
  sleep 5
  for i in "${!attempts[@]}"; do
    [ -n "${done_attempts[$i]:-}" ] && continue
    [ -f "$prefix-$i.rc" ] || continue
    done_attempts[$i]=1
    if attempt_ok "$i" "${attempts[$i]}"; then
      if [ -z "$first" ] || [ "$i" -eq 0 ] || [ -n "${done_attempts[0]:-}" ]; then
        choose "$i"
        break
      fi
      reserve_index="$i"
      echo "Holding ${attempts[$i]} in reserve while $first runs."
      for j in "${!attempts[@]}"; do
        if [ "$j" -gt 0 ] && [ -z "${done_attempts[$j]:-}" ]; then
          stop_attempt "$j"
          done_attempts[$j]=1
        fi
      done
      break
    fi
    echo "$prefix with ${attempts[$i]} failed." >&2
    tail -c 2000 "$prefix-$i.stderr.txt" >&2 || true
  done
  if [ -z "$chosen" ] && [ -n "$reserve_index" ] && [ -n "${done_attempts[0]:-}" ]; then
    choose "$reserve_index"
  fi
  if [ "$holding" = true ] && [ -z "$chosen" ] &&
    { [ -n "${done_attempts[0]:-}" ] || [ $((SECONDS - begun)) -ge "$head_start" ]; }; then
    echo "No review from $first yet; starting the other models."
    holding=false
    launch_waiting
  fi
done

for i in "${!attempts[@]}"; do
  stop_attempt "$i"
done

if [ -z "$chosen" ]; then
  echo "OpenCode produced no $prefix from any model" >&2
  exit 1
fi
echo "$chosen" > "$prefix-winner.txt"
cp "$prefix-$chosen_index.md" "$prefix-winner.md"
cp "$prefix-$chosen_index.stderr.txt" "$prefix-winner.stderr.txt"
