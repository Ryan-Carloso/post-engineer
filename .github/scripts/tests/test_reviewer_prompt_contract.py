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
    assert "no tools are available on this retry" in text
    assert "do not attempt any tool call" in text


def test_retry_agent_has_no_tools_to_poison():
    text = (ROOT / ".opencode" / "agent" / "reviewer-notools.md").read_text()
    frontmatter = text.split("---", 2)[1]
    assert "mode: primary" in frontmatter
    for tool in ("read", "grep", "glob", "list", "edit", "bash", "task"):
        assert f"  {tool}: deny" in frontmatter
    assert "Do not call any tool" in text
    assert "attached" in text


def test_chunk_retry_uses_the_no_tools_agent():
    text = CHUNKED.read_text()
    assert "reviewer-notools" in text
    assert "no tools are available on this retry" in text


def test_agent_and_prompt_make_one_tool_call_at_a_time():
    assert "one tool call at a time" in AGENT.read_text()
    assert "one tool call at a time" in PROMPT.read_text()


def test_no_tools_prompt_has_no_tool_instructions():
    text = (ROOT / ".github" / "review" / "review-prompt-notools.md").read_text()
    assert "Write the entire review in English." in text
    assert "Verdict: APPROVE | REQUEST_CHANGES" in text
    assert "No material findings." in text
    assert "verbatim" in text
    for phrase in ("Use them", "Open every", "grep for", "read tool"):
        assert phrase not in text


def test_chunk_retry_is_a_single_ten_minute_attempt():
    text = CHUNKED.read_text()
    assert "for attempt in 1; do" in text
    assert '"10m" "0" "reviewer-notools"' in text
    assert "returned empty output" not in text
    assert "review-prompt-notools.md" in text
