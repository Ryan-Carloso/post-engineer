"""The reviewer agent must not re-open its own prompt or checklist.

The review prompt is the run message and the checklist is attached with
--file, so instructing the model to read .github/review/* from disk only
adds a tool call. Beam leaks its tool-call markup into that call's
absolute-path argument, and the leaked markup then makes the next
upstream request fail, so the chunk produces no verdict at all.
"""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
AGENT = ROOT / ".opencode" / "agent" / "reviewer.md"
PROMPT = ROOT / ".github" / "review" / "review-prompt.md"
CHUNKED = ROOT / ".github" / "scripts" / "review-chunked.sh"


def test_agent_does_not_instruct_reading_the_prompt_or_checklist():
    text = AGENT.read_text()
    assert "First read" not in text
    assert "Do not open `.github/review/`" in text


def test_agent_requires_relative_single_argument_reads():
    text = AGENT.read_text()
    assert "repo-relative paths only" in text
    assert "never pass `offset` or `limit`" in text


def test_prompt_requires_relative_single_argument_reads():
    text = PROMPT.read_text()
    assert "repo-relative paths only" in text
    assert "never pass `offset` or `limit`" in text
    assert "Do not open `.github/review/`" in text


def test_chunk_retry_reinforces_the_tool_call_contract():
    text = CHUNKED.read_text()
    assert "Do not open .github/review/" in text
    assert "repo-relative paths only" in text
