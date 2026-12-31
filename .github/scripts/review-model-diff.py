"""Summarize test-file hunks for the LLM reviewer; production hunks stay full."""
from __future__ import annotations
import re, sys
from pathlib import Path
DIFF_START = re.compile(r"^diff --git ", re.M)
TEST_PATH = re.compile(
    r"(?:^|/)__tests__/|\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$"
    r"|\.cy\.(?:ts|tsx|js|jsx)$|(?:^|/)test_[^/]+\.py$"
)
TEST_CALL = re.compile(r"^\+\s*(?:it|test|describe)(?:\.[a-z]+(?:\([^)]*\))?)*\(\s*")
PY_TEST_NAME = re.compile(r"^\+\s*(?:async\s+)?def\s+(test_\w+)")
HEADER = "# Test files changed (diff summarized; full test diff is covered by mechanical checks and CI):"

def file_path(block: str) -> str:
    dest = re.search(r"^\+\+\+ b/(.+)$", block, re.M)
    if dest:
        return dest.group(1).rstrip("\r")
    match = re.search(r"^diff --git a/.+? b/(.+)$", block, re.M)
    return match.group(1).rstrip("\r") if match else ""

def quoted_test_name(line: str) -> str | None:
    match = TEST_CALL.match(line)
    if match is None:
        return None
    rest = line[match.end():]
    if not rest or rest[0] not in "'\"`":
        return None
    quote, chars, index = rest[0], [], 1
    while index < len(rest):
        char = rest[index]
        if char == "\\" and index + 1 < len(rest):
            chars.append(rest[index:index + 2])
            index += 2
        elif char == quote:
            return "".join(chars)[:100]
        else:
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
                py = PY_TEST_NAME.match(line)
                name = quoted if quoted is not None else (py.group(1)[:100] if py else None)
                if name is not None and name not in names:
                    names.append(name)
            elif line.startswith("-") and not line.startswith("---"):
                deleted += 1
        lines.append(f"- `{path}` (+{added}/-{deleted} lines)")
        if names:
            lines.append(f"  - added tests: {'; '.join(names[:8])}")
    return "\n".join(lines) + "\n"

def transform(text: str) -> str:
    starts = [m.start() for m in DIFF_START.finditer(text)]
    if not starts:
        return text
    preamble = text[:starts[0]]
    blocks = [text[s:starts[i + 1] if i + 1 < len(starts) else len(text)] for i, s in enumerate(starts)]
    tests = [(file_path(block), block) for block in blocks if TEST_PATH.search(file_path(block))]
    if not tests:
        return text
    body = "".join(block for block in blocks if not TEST_PATH.search(file_path(block)))
    if body and not body.endswith("\n"):
        body += "\n"
    return preamble + body + summarize(tests)

if __name__ == "__main__":
    sys.stdout.write(transform(Path(sys.argv[1]).read_text(encoding="utf-8", errors="replace")))
