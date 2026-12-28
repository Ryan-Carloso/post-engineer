#!/usr/bin/env bash
# Muse shadow review: same chunking, prompt, checklist and rubric as the
# OpenCode chunked review, but the inference is `muse exec` on the owner's
# Muse subscription (auth.json restored by the workflow, never META_API_KEY).
# Advisory only: writes muse-shadow-review.md for the job summary and the
# uploaded artifacts; it never posts a comment and never replaces review.md.
set -euo pipefail

model="${1:-muse-ember-1.1}"
diff_file="${2:-pr.diff}"
context_file="${3:-pr-context.md}"
checklist_file="${4:-.github/review/review-checklist.md}"
notools_prompt=".github/review/review-prompt-notools.md"
rubric_file=".github/REVIEW_RUBRIC.md"

count=$(python3 .github/scripts/review-chunks.py split "$diff_file" \
  --target-bytes 25000 --max-chunks 6 --prefix muse-shadow-chunk)
if [ "$count" -eq 0 ]; then
  echo "No reviewable diff; nothing for the Muse shadow review." >&2
  printf 'No material findings.\n\nVerdict: APPROVE\n' > muse-shadow-review.md
  echo "$model" > muse-shadow-winner.txt
  exit 0
fi
limit=15m
echo "Muse shadow review: $count chunk(s) in parallel with $model (timeout $limit each)."

run_chunk() {
  local i="$1"
  {
    cat "$notools_prompt"
    echo
    echo "---"
    echo "Shadow chunk $((i + 1)) of $count. No tools are available in this run;"
    echo "review only the chunk diff below, using the attached context, checklist"
    echo "and rubric. Use the same finding format and end with exactly one"
    echo "Verdict line."
    echo
    echo "=== CHECKLIST ($checklist_file) ==="
    cat "$checklist_file"
    echo
    echo "=== RUBRIC ($rubric_file) ==="
    cat "$rubric_file"
    echo
    echo "=== PR CONTEXT ($context_file) ==="
    cat "$context_file"
    echo
    echo "=== CHUNK DIFF (muse-shadow-chunk-$i.diff) ==="
    cat "muse-shadow-chunk-$i.diff"
  } > "muse-shadow-chunk-$i-prompt.md"
  (
    set +e
    timeout "$limit" env -u META_API_KEY MUSE_NO_AUTO_UPDATE=1 muse exec \
      --model "$model" \
      --reasoning-effort high \
      --contributor-mode off \
      --preset empty \
      --disable-write \
      --disable-shell \
      --disable-web-tools \
      --no-session-log \
      --disable-request-user-input \
      --disable-reminders \
      --prompt-file "muse-shadow-chunk-$i-prompt.md" \
      < /dev/null > "muse-shadow-chunk-$i.md" 2> "muse-shadow-chunk-$i.stderr.txt"
    echo $? > "muse-shadow-chunk-$i.rc"
  ) &
}

collect_chunk() {
  local i="$1"
  local rc
  rc=$(cat "muse-shadow-chunk-$i.rc")
  echo "muse shadow chunk $((i + 1))/$count: exit $rc, $(wc -c < "muse-shadow-chunk-$i.md") bytes" >&2
  if [ "$rc" -ne 0 ] || [ ! -s "muse-shadow-chunk-$i.md" ]; then
    tail -c 2000 "muse-shadow-chunk-$i.stderr.txt" >&2 || true
    return 1
  fi
  sed -i -E 's/^\*\*Verdict: (APPROVE|REQUEST_CHANGES)\*\*[[:space:]]*$/Verdict: \1/' "muse-shadow-chunk-$i.md"
  if ! grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)' "muse-shadow-chunk-$i.md"; then
    echo "muse shadow chunk $((i + 1)) wrote no Verdict line; failing the shadow review." >&2
    return 1
  fi
  return 0
}

pids=()
for i in $(seq 0 $((count - 1))); do
  run_chunk "$i"
  pids+=($!)
done

failed=0
for i in $(seq 0 $((count - 1))); do
  wait "${pids[$i]}" || true
  collect_chunk "$i" || failed=1
done

if [ "$failed" -ne 0 ]; then
  echo "Muse shadow review failed; no partial shadow verdict will be written." >&2
  exit 1
fi

reviews=()
for i in $(seq 0 $((count - 1))); do
  reviews+=("muse-shadow-chunk-$i.md")
done
python3 .github/scripts/review-chunks.py merge "${reviews[@]}" --out muse-shadow-review.md
echo "$model" > muse-shadow-winner.txt
