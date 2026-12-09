import json
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "extract-vibe-review.py"


def run(payload, tmp_path):
    source = tmp_path / "vibe.json"
    dest = tmp_path / "review.md"
    source.write_text(payload if isinstance(payload, str) else json.dumps(payload))
    result = subprocess.run(
        [sys.executable, str(SCRIPT), str(source), str(dest)],
        capture_output=True,
        text=True,
    )
    return result, dest


def message(role, text):
    return {"role": role, "content": [{"type": "text", "text": text}]}


def test_extracts_last_assistant_message(tmp_path):
    payload = [
        message("user", "prompt"),
        message("assistant", "draft"),
        message("assistant", "## OpenCode review — abc1234\n\nNo material findings.\n\nVerdict: APPROVE"),
    ]
    result, dest = run(payload, tmp_path)
    assert result.returncode == 0
    assert dest.read_text().endswith("Verdict: APPROVE\n")


def test_rejects_review_without_verdict(tmp_path):
    result, dest = run([message("assistant", "looks fine")], tmp_path)
    assert result.returncode != 0
    assert not dest.exists()


def test_rejects_malformed_json(tmp_path):
    result, dest = run("not json", tmp_path)
    assert result.returncode != 0
    assert not dest.exists()


def test_normalizes_bold_verdict(tmp_path):
    payload = [message("assistant", "### MINOR: x\n\n**Verdict: REQUEST_CHANGES**")]
    result, dest = run(payload, tmp_path)
    assert result.returncode == 0
    assert dest.read_text().endswith("\nVerdict: REQUEST_CHANGES\n")
    assert "**Verdict" not in dest.read_text()


def test_skips_tool_call_turn_with_null_content(tmp_path):
    payload = [
        message("user", "prompt"),
        {"role": "assistant", "content": None},
        {"role": "assistant", "content": [{"type": "tool_use", "name": "read_file"}]},
        message("assistant", "review body\n\nVerdict: APPROVE"),
    ]
    result, dest = run(payload, tmp_path)
    assert result.returncode == 0
    assert dest.read_text().endswith("Verdict: APPROVE\n")


def test_empty_message_list_is_value_error_not_type_error(tmp_path):
    result, dest = run([], tmp_path)
    assert result.returncode == 1
    assert not dest.exists()
