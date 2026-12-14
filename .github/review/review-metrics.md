# Reviewer metrics

Every review run emits one `opencode_review_completed` JSON record to the
job summary and the `opencode-review-*` artifact (`review-metrics.json`):
duration total and per chunk, diff bytes/lines/files, chunk count, model,
thinking, verdict, findings by severity, failure class, PR number, head.
No diff content, no secrets.

Destination: job summary + artifact only. PostHog is for the product, not
CI — reviewer metrics never go there. Dashboard/tool choice (GitHub API
history, Grafana/exporter, or an own space) is a separate decision.

Chunk sizing: `max(ceil(lines/600), ceil(files/15), ceil(bytes/50000))`,
clamped 1..10. Bands: small (<=600 lines, <=15 files) 1 chunk; medium
2-3; large 4-6; giant 7-10. PR #1034 (1786 lines, 54 files, 149,718
bytes) sizes to 4 chunks.

## Reading the numbers

Download recent artifacts and aggregate locally:

```bash
gh run list --workflow opencode-review --limit 50 --json databaseId \
  --jq '.[].databaseId' | while read id; do
  gh run download "$id" --pattern 'opencode-review-*' --dir "metrics/$id" || true
done
jq -s '
  def band: if .diff_lines <= 600 and .diff_files <= 15 then "small"
            elif .diff_lines <= 1800 and .diff_files <= 45 then "medium"
            elif .diff_lines <= 3600 and .diff_files <= 90 then "large"
            else "giant" end;
  group_by(band)[] | {
    band: (.[0] | band),
    runs: length,
    median_duration: (map(.duration_seconds) | sort | .[length / 2 | floor]),
    timeout_rate: (map(select(.failure_class != null)) | length / length),
    findings_per_pr: (map(.findings_total) | add / length)
  }' metrics/**/review-metrics.json
```

Rounds-to-APPROVE per PR comes from the review comments:

```bash
gh api "repos/Ryan-Carloso/post-engineer/issues/<PR>/comments?per_page=100" \
  --jq '[.[] | select(.body | contains("<!-- opencode-review -->"))] | length'
```
