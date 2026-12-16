"""Compact test-file diffs for the LLM reviewer while keeping production hunks full.

Usage: python3 review-model-diff.py <pr.diff> > model.diff

The full diff is still scanned by mechanical checks and heuristics; only the
model input summarizes test files (paths, line counts and added test names) so
the reviewer does not burn tokens or minutes exploring test code.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

DIFF_START = re.compile(r"^diff --git ", re.M)
TEST_PATH = re.compile(r"(__tests__|/tests?/|\.test\.|\.spec\.|\.cy\.ts|test_[^/]+\.py$)")
TEST_CALL = re.compile(r"^\+\s*(?:it|test|describe)(?:\.each\([^)]*\))?\(\s*")
PY_TEST_NAME = re.compile(r"^\+\s*(?:async\s+)?def\s+(test_\w+)")
HEADER = "# Test files changed (diff summarized; full test diff is covered by mechanical checks and CI):"


def file_path(block: str) -> str:
    match = re.search(r"^diff --git a/(.+?) b/", block, re.M)
    return match.group(1) if match else ""


def is_test(path: str) -> bool:
    return TEST_PATH.search(path) is not None


def quoted_test_name(line: str) -> str | None:
    match = TEST_CALL.match(line)
    if match is None:
        return None
    rest = line[match.end():]
    if not rest or rest[0] not in "'\"`":
        return None
    quote = rest[0]
    chars: list[str] = []
    index = 1
    while index < len(rest):
        char = rest[index]
        if char == "\\" and index + 1 < len(rest):
            chars.append(char)
            chars.append(rest[index + 1])
            index += 2
            continue
        if char == quote:
            return "".join(chars)[:100]
        chars.append(char)
        index += 1
    return None


def summarize(tests: list[tuple[str, str]]) -> str:
    lines = [HEADER]
    for path, block in tests:
        added = deleted = 0
        names: list[str] = []
        for line in block.splitlines():
            if line.startswith("+") and not line.startswith("+++"):
                added += 1
                quoted = quoted_test_name(line)
                python_match = PY_TEST_NAME.match(line)
                name = quoted if quoted is not None else (python_match.group(1)[:100] if python_match else None)
                if name is not None and name not in names:
                    names.append(name)
            elif line.startswith("-") and not line.startswith("---"):
                deleted += 1
        lines.append(f"- `{path}` (+{added}/-{deleted} lines)")
        if names:
            lines.append(f"  - added tests: {'; '.join(names[:8])}")
    return "\n".join(lines) + "\n"


def transform(text: str) -> str:
    starts = [match.start() for match in DIFF_START.finditer(text)]
    if not starts:
        return text
    preamble = text[: starts[0]]
    blocks = [
        text[start : starts[index + 1] if index + 1 < len(starts) else len(text)]
        for index, start in enumerate(starts)
    ]
    tests = [(file_path(block), block) for block in blocks if is_test(file_path(block))]
    if not tests:
        return text
    production = [block for block in blocks if not is_test(file_path(block))]
    body = "".join(production)
    if body and not body.endswith("\n"):
        body += "\n"
    return preamble + body + summarize(tests)


def main() -> int:
    path = Path(sys.argv[1])
    sys.stdout.write(transform(path.read_text(encoding="utf-8", errors="replace")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
