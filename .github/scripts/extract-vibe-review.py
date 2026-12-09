from __future__ import annotations

import json
import re
import sys
from pathlib import Path


def extract(payload: object) -> str:
    if not isinstance(payload, list):
        raise ValueError("vibe output is not a message list")
    texts = []
    for entry in payload:
        if not isinstance(entry, dict) or entry.get("role") != "assistant":
            continue
        parts = [
            part["text"]
            for part in entry.get("content", [])
            if isinstance(part, dict) and part.get("type") == "text" and part.get("text")
        ]
        if parts:
            texts.append("\n".join(parts))
    if not texts:
        raise ValueError("vibe output has no assistant message")
    review = re.sub(
        r"^\*\*Verdict: (APPROVE|REQUEST_CHANGES)\*\*[ \t]*$",
        r"Verdict: \1",
        texts[-1].strip(),
        flags=re.M,
    )
    if not re.search(r"^Verdict: (APPROVE|REQUEST_CHANGES)[ \t]*$", review, re.M):
        raise ValueError("vibe review has no Verdict line")
    return review + "\n"


def main() -> int:
    source, dest = Path(sys.argv[1]), Path(sys.argv[2])
    try:
        review = extract(json.loads(source.read_text(encoding="utf-8")))
    except (OSError, ValueError) as error:
        print(f"extract-vibe-review: {error}", file=sys.stderr)
        return 1
    dest.write_text(review, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
