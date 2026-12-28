"""Double-proof demotion for opencode-review findings.

A CRITICAL or MAJOR finding needs two distinct verbatim quotes: the call
site (the finding's first fence) and the definition of the callee or
contract it cites (a second fence before the ``Suggested fix:`` block,
found verbatim somewhere in the checkout or in the PR context). Without
double proof the grounding verifier demotes the finding to MINOR with a
``sem prova dupla`` note, and the verdict is recomputed so only a proven
CRITICAL/MAJOR blocks merge.

Kept separate from verify-review-grounding.py: that file is grandfathered
above the repo file-size cap and may not grow.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

FENCE_OPEN_RE = re.compile(r"^```[a-zA-Z0-9+#.\-]*\s*$")
SEVERITY_RE = re.compile(r"^(CRITICAL|MAJOR|MINOR)\b", re.IGNORECASE)
VERDICT_LINE_RE = re.compile(r"^\*{0,2}Verdict\*{0,2}\s*:\s*(APPROVE|REQUEST_CHANGES)\*{0,2}\s*$", re.MULTILINE)
VERDICTISH_LINE_RE = re.compile(r"^\s*(?:#{1,6}\s+|>+\s+)?(?:[-*+]\s+)?[*_]*Verdict[*_]*\s*:", re.IGNORECASE)
UNGROUNDED_REQUEST_CHANGES_RE = re.compile(
    r"^\s*(?:#{1,6}\s+|>+\s+)?(?:[-*+]\s+)?[*_]*Verdict[*_]*\s*:.*\bREQUEST(?:[_ ]CHANGES|ED[_ ]CHANGES)\b", re.IGNORECASE | re.MULTILINE
)

DEMOTION_NOTE = (
    "_Demoted to MINOR (sem prova dupla): a CRITICAL/MAJOR finding needs "
    "two verbatim quotes — the call site and the definition of the callee "
    "or contract it cites. Only one quote could be verified, so this "
    "finding does not block merge._"
)

_SKIP_WALK_DIRS = {".git", "node_modules", ".next", "dist", "__pycache__"}
_MAX_PROOF_FILE_BYTES = 2_000_000
_MIN_SUBSTANTIVE_CHARS = 12


def _normalize(text: str) -> str:
    return "\n".join(line.rstrip() for line in text.splitlines())


def fence_blocks(body: str) -> list[str]:
    """Contents of every fenced block in ``body``, in order."""
    blocks: list[str] = []
    collected: list[str] | None = None
    for line in body.splitlines():
        if collected is None:
            if FENCE_OPEN_RE.match(line):
                collected = []
        elif line.strip() == "```":
            blocks.append("\n".join(collected))
            collected = None
        else:
            collected.append(line)
    return blocks


def proof_quote(body: str) -> str | None:
    """The definition quote of a finding, when one is present.

    It is the second fenced block, it must start before the
    ``Suggested fix:`` block (whose fence is the fix, not a quote), and it
    must differ from the call-site quote.
    """
    fix_index = body.find("Suggested fix:")
    region = body if fix_index == -1 else body[:fix_index]
    blocks = fence_blocks(region)
    if len(blocks) < 2:
        return None
    first, second = blocks[0], blocks[1]
    if not second.strip():
        return None
    if _normalize(second).strip() == _normalize(first).strip():
        return None
    if not any(len(line.strip()) >= _MIN_SUBSTANTIVE_CHARS for line in second.splitlines()):
        return None
    return second


def _contains_quote(file_text: str, quote: str) -> bool:
    """True when the quote's lines appear consecutively in the file text."""
    lines = [line.rstrip() for line in file_text.splitlines()]
    snip = [line.rstrip() for line in quote.strip("\n").splitlines()]
    while snip and not snip[0].strip():
        snip.pop(0)
    while snip and not snip[-1].strip():
        snip.pop()
    if not snip:
        return False
    width = len(snip)
    for index in range(len(lines) - width + 1):
        window = lines[index : index + width]
        if window == snip or [line.strip() for line in window] == [line.strip() for line in snip]:
            return True
    return False


def quote_in_checkout(quote: str, root: Path, context: Path | None) -> bool:
    """True when ``quote`` appears verbatim in the checkout or the context."""
    if context is not None and context.is_file():
        text = context.read_text(encoding="utf-8", errors="replace")
        if _normalize(quote).strip() in _normalize(text):
            return True
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in _SKIP_WALK_DIRS)
        for name in sorted(filenames):
            candidate = Path(dirpath) / name
            try:
                if candidate.stat().st_size > _MAX_PROOF_FILE_BYTES:
                    continue
                text = candidate.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if _contains_quote(text, quote):
                return True
    return False


def has_double_proof(body: str, root: Path, context: Path | None) -> bool:
    """True when the finding carries a verified, distinct definition quote."""
    quote = proof_quote(body)
    if quote is None:
        return False
    return quote_in_checkout(quote, root, context)


def severity_of(heading: str) -> str:
    match = SEVERITY_RE.match(heading)
    return match.group(1).upper() if match else ""


def demote_heading(heading: str) -> str:
    return SEVERITY_RE.sub("MINOR", heading, count=1)


def recompute_verdict(tail: str, blocking: bool) -> str:
    """Rewrite the Verdict line so only proven CRITICAL/MAJOR block. A
    non-canonical verdict line (bold, trailing note) is dropped and the
    derived verdict appended — the posted verdict comes from grounding,
    never from the model's own line."""
    verdict = "REQUEST_CHANGES" if blocking else "APPROVE"
    rewritten = VERDICT_LINE_RE.sub(f"Verdict: {verdict}", tail)
    cleaned = "\n".join(
        line for line in rewritten.splitlines() if not VERDICTISH_LINE_RE.match(line)
    ).strip()
    return (cleaned + f"\n\nVerdict: {verdict}") if cleaned else f"Verdict: {verdict}"


def verdict_approve(tail: str) -> str:
    """Force the tail's Verdict line to APPROVE: nothing was grounded, so
    nothing may block."""
    return recompute_verdict(tail, False)


def proven_flag(count: int) -> str:
    """The advisory flag heading the posted comment, or "" when no
    CRITICAL/MAJOR carried double proof. The review never blocks merge
    (tribunal 2026-12-27); proven findings are flagged for the merge
    decision instead of gating it."""
    if count <= 0:
        return ""
    return f"⚑ proven findings: {count}"


def with_flag(body: str, count: int) -> str:
    """``body`` with the proven-findings flag on top, when any exist."""
    flag = proven_flag(count)
    return f"{flag}\n\n{body}" if flag else body
