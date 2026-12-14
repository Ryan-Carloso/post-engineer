from __future__ import annotations

import argparse
import math
import re
import sys
from pathlib import Path

VERDICT = re.compile(r"^Verdict: (APPROVE|REQUEST_CHANGES)\s*$", re.M)


def chunk_count(changed_lines: int, files: int, diff_bytes: int) -> int:
    return max(
        1,
        min(
            10,
            max(
                math.ceil(changed_lines / 600),
                math.ceil(files / 15),
                math.ceil(diff_bytes / 50000),
            ),
        ),
    )


def split_diff(text: str, target_bytes: int, max_chunks: int) -> list[str]:
    starts = [m.start() for m in re.finditer(r"^diff --git ", text, re.M)]
    if not starts:
        return [text] if text else []
    preamble = text[: starts[0]]
    files = [
        text[start : starts[i + 1] if i + 1 < len(starts) else len(text)]
        for i, start in enumerate(starts)
    ]
    total = len(text.encode())
    changed = sum(
        1
        for line in text.splitlines()
        if (line.startswith("+") and not line.startswith("+++"))
        or (line.startswith("-") and not line.startswith("---"))
    )
    count = min(max_chunks, chunk_count(changed, len(files), total), len(files))
    if count == 1:
        return [text]
    goal = total / count
    parts: list[str] = []
    current = preamble
    current_bytes = len(preamble.encode())
    for index, file_text in enumerate(files):
        size = len(file_text.encode())
        remaining_files = len(files) - index
        remaining_parts = count - len(parts)
        if (
            current_bytes > len(preamble.encode())
            and current_bytes + size > goal
            and remaining_files >= remaining_parts - 1
            and len(parts) < count - 1
        ):
            parts.append(current)
            current = ""
            current_bytes = 0
        current += file_text
        current_bytes += size
    parts.append(current)
    return [part for part in parts if part]


def merge_reviews(reviews: list[str]) -> str:
    verdicts = []
    bodies = []
    refuted = []
    for index, review in enumerate(reviews, start=1):
        match = VERDICT.search(review)
        if match is None:
            raise ValueError(f"chunk {index} has no Verdict line")
        verdicts.append(match.group(1))
        body = VERDICT.sub("", review).strip()
        body = re.sub(r"(?m)^No material findings\.\s*$", "", body)
        body = re.sub(r"(?m)^##\s+OpenCode review\b.*$", "", body)
        refuted.extend(re.findall(r"(?m)^Refuted:.*$", body))
        body = re.sub(r"(?m)^Refuted:.*$", "", body).strip()
        bodies.append(f"## Chunk {index} of {len(reviews)}\n\n{body}".rstrip())
    seen = set()
    unique = []
    for body in bodies:
        key = "\n".join(
            line for line in body.splitlines() if line.startswith("### ")
        )
        if key and key in seen:
            continue
        seen.add(key)
        unique.append(body)
    bodies = unique
    verdict = "REQUEST_CHANGES" if "REQUEST_CHANGES" in verdicts else "APPROVE"
    tail = "No material findings.\n\n" if verdict == "APPROVE" else ""
    if refuted:
        tail += "\n".join(refuted) + "\n\n"
    return "\n\n".join(bodies) + f"\n\n{tail}Verdict: {verdict}\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    split = sub.add_parser("split")
    split.add_argument("diff")
    split.add_argument("--target-bytes", type=int, default=50000)
    split.add_argument("--max-chunks", type=int, default=4)
    split.add_argument("--prefix", default="chunk")
    merge = sub.add_parser("merge")
    merge.add_argument("reviews", nargs="+")
    merge.add_argument("--out", required=True)
    args = parser.parse_args()
    if args.command == "split":
        text = Path(args.diff).read_text(encoding="utf-8")
        parts = split_diff(text, args.target_bytes, args.max_chunks)
        for index, part in enumerate(parts):
            Path(f"{args.prefix}-{index}.diff").write_text(part, encoding="utf-8")
        print(len(parts))
        return 0
    reviews = [Path(path).read_text(encoding="utf-8") for path in args.reviews]
    try:
        merged = merge_reviews(reviews)
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 1
    Path(args.out).write_text(merged, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
