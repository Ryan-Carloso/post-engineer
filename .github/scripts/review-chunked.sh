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
limit=30m
echo "Large diff: reviewing $count chunks in parallel with $model (timeout $limit each)."

pids=()
for i in $(seq 0 $((count - 1))); do
  {
    cat "$prompt_file"
    echo
    echo "This is chunk $((i + 1)) of $count of a large diff, split by file."
    echo "Review only the files in the attached chunk diff; the other chunks"
    echo "are reviewed separately and the verdicts are merged. Use the same"
    echo "finding format and end with exactly one Verdict line."
    echo "The attached context lists every changed file in the PR; use it"
    echo "to spot cross-file contract breaks involving your chunk."
    echo "Hard budget for this chunk: at most 8 tool calls in total. Review"
    echo "from the attached chunk diff first; open a full file only to quote"
    echo "a finding verbatim or to check one named contract. When the budget"
    echo "is spent, stop exploring and write the review from what you have,"
    echo "always ending with the Verdict line. A chunk that times out with"
    echo "no Verdict line fails the whole review."
  } > "chunk-$i-prompt.md"
  (
    set +e
    XDG_DATA_HOME="$work_root/opencode-chunk-$i/data" \
    XDG_CACHE_HOME="$work_root/opencode-chunk-$i/cache" \
    XDG_STATE_HOME="$work_root/opencode-chunk-$i/state" \
    timeout "$limit" opencode run \
      --agent reviewer \
      --model "$model" \
      --file "chunk-$i.diff" \
      --file "$context_file" \
      --file "$checklist_file" \
      --title "$title chunk $((i + 1))" \
      "$(cat "chunk-$i-prompt.md")" < /dev/null > "chunk-$i.md" 2> "chunk-$i.stderr.txt"
    echo $? > "chunk-$i.rc"
  ) &
  pids+=($!)
done

failed=0
for i in $(seq 0 $((count - 1))); do
  wait "${pids[$i]}" || true
  rc=$(cat "chunk-$i.rc")
  echo "chunk $((i + 1))/$count: exit $rc, $(wc -c < "chunk-$i.md") bytes of review output" >&2
  if grep -q 'Falling back to default agent' "chunk-$i.stderr.txt"; then
    echo "OpenCode fell back to the default agent for chunk $((i + 1)); failing the review." >&2
    failed=1
  fi
  if [ "$rc" -ne 0 ] || [ ! -s "chunk-$i.md" ]; then
    tail -c 2000 "chunk-$i.stderr.txt" >&2 || true
    failed=1
  fi
  sed -i -E 's/^\*\*Verdict: (APPROVE|REQUEST_CHANGES)\*\*[[:space:]]*$/Verdict: \1/' "chunk-$i.md"
  if ! grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)' "chunk-$i.md"; then
    echo "chunk $((i + 1)) wrote no Verdict line; failing the review." >&2
    failed=1
  fi
done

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
