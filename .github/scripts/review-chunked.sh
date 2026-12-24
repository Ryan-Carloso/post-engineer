#!/usr/bin/env bash
set -euo pipefail

model="$1"
title="$2"
prompt_file="$3"
diff_file="$4"
context_file="$5"
checklist_file="$6"
work_root="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"

count=$(python3 .github/scripts/review-chunks.py split "$diff_file" \
  --target-bytes 25000 --max-chunks 6 --prefix chunk)
if [ "$count" -eq 0 ]; then
  echo "No reviewable diff; nothing to review." >&2
  printf 'No material findings.\n\nVerdict: APPROVE\n' > review.md
  cp review.md review-raw.md
  : > review-stderr.txt
  echo "$model" > attempt-winner.txt
  exit 0
fi
limit=30m
echo "Reviewing $count chunk(s) in parallel with $model (timeout $limit each)."

pids=()

notools_prompt="$(dirname "$prompt_file")/review-prompt-notools.md"
[ -f "$notools_prompt" ] || notools_prompt="$prompt_file"

run_chunk() {
  local i="$1" tag="$2" extra="$3" lim="$4" budget="$5" agent="$6" prompt="${7:-$prompt_file}"
  {
    cat "$prompt"
    echo
    echo "This is chunk $((i + 1)) of $count of a large diff, split by file."
    echo "Review only the files in the attached chunk diff; the other chunks"
    echo "are reviewed separately and the verdicts are merged. Use the same"
    echo "finding format and end with exactly one Verdict line."
    echo "The attached context lists every changed file in the PR; use it"
    echo "to spot cross-file contract breaks involving your chunk."
    echo "Hard budget for this chunk: at most $budget tool calls in total. Review"
    echo "from the attached chunk diff first; open a full file only to quote"
    echo "a finding verbatim or to check one named contract. When the budget"
    echo "is spent, stop exploring and write the review from what you have,"
    echo "always ending with the Verdict line. A chunk that times out with"
    echo "no Verdict line fails the whole review."
    if [ -n "$extra" ]; then
      echo "$extra"
    fi
  } > "chunk-$i-prompt.md"
  (
    set +e
    XDG_DATA_HOME="$work_root/opencode-chunk-$i$tag/data" \
    XDG_CACHE_HOME="$work_root/opencode-chunk-$i$tag/cache" \
    XDG_STATE_HOME="$work_root/opencode-chunk-$i$tag/state" \
    timeout "$lim" opencode run \
      --agent "$agent" \
      --model "$model" \
      --file "chunk-$i.diff" \
      --file "$context_file" \
      --file "$checklist_file" \
      --title "$title chunk $((i + 1))" \
      "$(cat "chunk-$i-prompt.md")" < /dev/null > "chunk-$i.md" 2> "chunk-$i.stderr.txt"
    echo $? > "chunk-$i.rc"
  ) &
  pids+=($!)
}

collect_chunk() {
  local i="$1"
  local rc
  rc=$(cat "chunk-$i.rc")
  echo "chunk $((i + 1))/$count: exit $rc, $(wc -c < "chunk-$i.md") bytes of review output" >&2
  if grep -q 'Falling back to default agent' "chunk-$i.stderr.txt"; then
    echo "OpenCode fell back to the default agent for chunk $((i + 1)); failing the review." >&2
    return 1
  fi
  if [ "$rc" -ne 0 ] || [ ! -s "chunk-$i.md" ]; then
    tail -c 2000 "chunk-$i.stderr.txt" >&2 || true
    return 1
  fi
  sed -i -E 's/^\*\*Verdict: (APPROVE|REQUEST_CHANGES)\*\*[[:space:]]*$/Verdict: \1/' "chunk-$i.md"
  if ! grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)' "chunk-$i.md"; then
    echo "chunk $((i + 1)) wrote no Verdict line; failing the review." >&2
    return 1
  fi
  return 0
}

for i in $(seq 0 $((count - 1))); do
  run_chunk "$i" "" "" "$limit" "8" "reviewer"
done

failed=0
retry_chunks=()
for i in $(seq 0 $((count - 1))); do
  wait "${pids[$i]}" || true
  if ! collect_chunk "$i"; then
    retry_chunks+=("$i")
  fi
done

for attempt in 1 2; do
  [ "${#retry_chunks[@]}" -gt 0 ] || break
  echo "Retrying ${#retry_chunks[@]} chunk(s) tool-free (attempt $attempt) with a tighter budget." >&2
  if [ "$attempt" -eq 1 ]; then
    extra="Retry: the previous attempt produced no Verdict line. Do not open .github/review/ files; the prompt is this message and the checklist is attached. This retry overrides every tool instruction above: no tools are available on this retry, so do not attempt any tool call. Review only the attached chunk diff, context and checklist, quote diff lines verbatim, and write only the findings (if any) and the Verdict line."
  else
    extra="Second retry: the previous tool-free attempt returned empty output with no Verdict line. Do not open .github/review/ files; no tools are available on this retry, so do not attempt any tool call. Write the review as plain text now, from the attached chunk diff, context and checklist only: findings first (if any), quote diff lines verbatim, and always end with exactly one Verdict line."
  fi
  pids=()
  for i in "${retry_chunks[@]}"; do
    run_chunk "$i" "-retry$attempt" "$extra" "15m" "0" "reviewer-notools" "$notools_prompt"
  done
  still_failed=()
  retry_index=0
  for i in "${retry_chunks[@]}"; do
    wait "${pids[$retry_index]}" || true
    retry_index=$((retry_index + 1))
    if ! collect_chunk "$i"; then
      still_failed+=("$i")
    fi
  done
  retry_chunks=("${still_failed[@]+"${still_failed[@]}"}")
done
[ "${#retry_chunks[@]}" -eq 0 ] || failed=1

if [ "$failed" -ne 0 ]; then
  echo "Chunked review failed; no partial verdict will be posted." >&2
  exit 1
fi

reviews=()
for i in $(seq 0 $((count - 1))); do
  reviews+=("chunk-$i.md")
done
python3 .github/scripts/review-chunks.py merge "${reviews[@]}" --out review.md
cat chunk-0.stderr.txt > review-stderr.txt
cp review.md review-raw.md
echo "$model" > attempt-winner.txt
