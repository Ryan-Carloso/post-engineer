from __future__ import annotations

import argparse
import json
import re
import time
from pathlib import Path


def build_metrics(
    *,
    pr_number: int,
    head: str,
    model: str,
    thinking: str,
    diff_bytes: int,
    diff_lines: int,
    diff_files: int,
    chunk_durations: list[float],
    duration_seconds: float,
    review_text: str,
    failure_class: str,
) -> dict:
    verdict_match = re.search(r"^Verdict: (APPROVE|REQUEST_CHANGES)", review_text, re.M)
    findings = {
        severity.lower(): len(re.findall(rf"^### {severity}:", review_text, re.M))
        for severity in ("CRITICAL", "MAJOR", "MINOR")
    }
    return {
        "event": "opencode_review_completed",
        "pr_number": pr_number,
        "head": head,
        "model": model,
        "thinking": thinking,
        "diff_bytes": diff_bytes,
        "diff_lines": diff_lines,
        "diff_files": diff_files,
        "chunk_count": len(chunk_durations) or 1,
        "chunk_durations_seconds": chunk_durations,
        "duration_seconds": round(duration_seconds, 1),
        "verdict": verdict_match.group(1) if verdict_match else None,
        "findings": findings,
        "findings_total": sum(findings.values()),
        "failure_class": failure_class or None,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pr-number", type=int, required=True)
    parser.add_argument("--head", required=True)
    parser.add_argument("--model", default="")
    parser.add_argument("--diff", default="pr.diff")
    parser.add_argument("--files", default="pr-files.txt")
    parser.add_argument("--review", default="review.md")
    parser.add_argument("--started-at", type=float, default=0)
    parser.add_argument("--failure-class", default="")
    parser.add_argument("--out", default="review-metrics.json")
    args = parser.parse_args()
    diff = Path(args.diff).read_text(encoding="utf-8") if Path(args.diff).exists() else ""
    review = (
        Path(args.review).read_text(encoding="utf-8") if Path(args.review).exists() else ""
    )
    durations = [
        float(Path(path).read_text().strip() or 0)
        for path in sorted(Path(".").glob("chunk-*.seconds"))
    ]
    metrics = build_metrics(
        pr_number=args.pr_number,
        head=args.head,
        model=args.model,
        thinking="high" if args.model.startswith("opencode-go/") else "default",
        diff_bytes=len(diff.encode()),
        diff_lines=sum(
            1
            for line in diff.splitlines()
            if (line.startswith("+") and not line.startswith("+++"))
            or (line.startswith("-") and not line.startswith("---"))
        ),
        diff_files=len(Path(args.files).read_text().splitlines())
        if Path(args.files).exists()
        else 0,
        chunk_durations=durations,
        duration_seconds=max(0.0, time.time() - args.started_at) if args.started_at else 0,
        review_text=review,
        failure_class=args.failure_class,
    )
    Path(args.out).write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(metrics))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
