"""Behaviour of the OpenCode Go provider in opencode-review.yml.

The workflow's own shell and Python blocks are extracted and executed, so
these tests fail when the YAML stops wiring the Go secret through.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[3]
WORKFLOW = ROOT / ".github" / "workflows" / "opencode-review.yml"
GO_KEY = "go-test-value"


def workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text())


def step(name: str) -> dict:
    return next(s for s in workflow()["jobs"]["review"]["steps"] if s.get("name") == name)


def heredoc(name: str) -> str:
    return step(name)["run"].split("<<'EOF'\n", 1)[1].split("\nEOF", 1)[0]


def clean_env(**values: str) -> dict:
    return {"PATH": os.environ["PATH"], **values}


def configure(tmp_path: Path, **values: str) -> dict:
    dest = tmp_path / "opencode.json"
    subprocess.run(
        [sys.executable, "-c", heredoc("Configure review providers")],
        env=clean_env(REVIEW_CONFIG=str(dest), **values),
        cwd=ROOT,
        check=True,
        capture_output=True,
    )
    return json.loads(dest.read_text())["provider"]


def check_keys(tmp_path: Path, **values: str) -> tuple[subprocess.CompletedProcess, str]:
    output = tmp_path / "output"
    output.write_text("")
    result = subprocess.run(
        ["bash", "-c", step("Check for review API keys")["run"]],
        env=clean_env(GITHUB_OUTPUT=str(output), **values),
        capture_output=True,
        text=True,
    )
    return result, output.read_text()


def test_go_provider_reads_its_key_from_env(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode/c",
        REVIEW_PRIMARY_MODEL="opencode-go/subq-savant-1.4-free",
        OPENCODE_GO_API_KEY=GO_KEY,
    )
    assert providers["opencode-go"]["options"] == {
        "baseURL": "https://opencode.ai/zen/go/v1",
        "apiKey": "{env:OPENCODE_GO_API_KEY}",
    }
    assert providers["opencode-go"]["models"]["subq-savant-1.4-free"] == {
        "name": "subq-savant-1.4-free",
        "options": {"reasoningEffort": "high"},
    }


def test_go_provider_is_left_out_without_its_key(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode-go/subq-savant-1.4-free,openrouter/a/b",
        REVIEW_PRIMARY_MODEL="opencode-go/subq-savant-1.4-free",
        OPENROUTER_API_KEY="x",
    )
    assert list(providers) == ["openrouter"]


def test_other_providers_keep_their_own_key_next_to_go(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode-go/subq-savant-1.4-free,openrouter/a/b,opencode/c",
        REVIEW_PRIMARY_MODEL="opencode-go/subq-savant-1.4-free",
        OPENCODE_GO_API_KEY=GO_KEY,
        OPENROUTER_API_KEY="x",
        OPENCODE_ZEN_API_KEY="y",
    )
    assert {name: p["options"]["apiKey"] for name, p in providers.items()} == {
        "opencode-go": "{env:OPENCODE_GO_API_KEY}",
        "openrouter": "{env:OPENROUTER_API_KEY}",
        "opencode": "{env:OPENCODE_ZEN_API_KEY}",
    }
    assert providers["openrouter"]["models"]["a/b"] == {"name": "a/b"}


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({"OPENCODE_GO_API_KEY": GO_KEY}, "has_opencode_go_key=true"),
        ({}, "has_opencode_go_key=false"),
    ],
)
def test_check_step_records_whether_go_is_configured(tmp_path, values, expected):
    result, output = check_keys(tmp_path, **values)
    assert result.returncode == 0
    assert expected in output.splitlines()


def test_missing_go_key_is_logged_by_secret_name(tmp_path):
    result, _ = check_keys(tmp_path)
    assert result.returncode == 0
    assert "OPENCODE_GO_API_KEY secret is not set" in result.stdout
    assert "free race only" in result.stdout


def test_scrub_step_redacts_the_go_key(tmp_path):
    review = tmp_path / "review.verified.md"
    review.write_text(f"call with {GO_KEY}")
    subprocess.run(
        [sys.executable, "-c", heredoc("Scrub secrets from review output")],
        env=clean_env(OPENCODE_GO_API_KEY=GO_KEY),
        cwd=tmp_path,
        check=True,
        capture_output=True,
    )
    assert review.read_text() == "call with ***REDACTED***"


@pytest.mark.parametrize(
    "name",
    [
        "Check for review API keys",
        "Mask provider secrets",
        "Configure review providers",
        "Run OpenCode review (parallel race)",
        "Scrub secrets from review output",
    ],
)
def test_every_step_that_needs_the_go_secret_receives_it(name):
    env = step(name)["env"]
    assert env["OPENCODE_GO_API_KEY"] == "${{ secrets.OPENCODE_GO_API_KEY }}"


def test_go_secret_is_masked_when_configured():
    mask = step("Mask provider secrets")
    assert "steps.check.outputs.has_opencode_go_key == 'true'" in mask["if"]
    assert "::add-mask::${OPENCODE_GO_API_KEY}" in mask["run"]


def test_the_go_model_goes_first_and_is_not_part_of_the_fallback_race():
    env = workflow()["env"]
    assert env["REVIEW_PRIMARY_MODEL"] == "opencode-go/subq-savant-1.4-free"
    assert "opencode-go/" not in env["REVIEW_MODELS"]


def race_head_start_block() -> str:
    run = step("Run OpenCode review (parallel race)")["run"]
    start = run.index('if [ -n "${OPENCODE_GO_API_KEY:-}" ]; then')
    return run[start:run.index(".github/scripts/review-chunked.sh")].rsplit("if [", 1)[0]


def test_go_model_gets_head_start_when_key_is_set():
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{race_head_start_block()}\necho "first=${{REVIEW_FIRST_MODEL:-}}"'],
        env=clean_env(REVIEW_PRIMARY_MODEL="opencode-go/subq-savant-1.4-free", OPENCODE_GO_API_KEY=GO_KEY),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == "first=opencode-go/subq-savant-1.4-free"


def test_no_head_start_and_no_go_claim_when_key_is_missing():
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{race_head_start_block()}\necho "first=${{REVIEW_FIRST_MODEL:-}}"'],
        env=clean_env(REVIEW_PRIMARY_MODEL="opencode-go/subq-savant-1.4-free"),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == "first="
    assert "OPENCODE_GO_API_KEY secret is not set" in result.stderr
    assert "No OpenCode Go review will be claimed" in result.stderr


def test_no_mistral_or_modal_reviewer_remains():
    text = WORKFLOW.read_text().lower()
    assert "mistral" not in text
    assert "vibe" not in text
    assert "modal" not in text


def test_the_review_is_a_single_race_with_no_second_pass():
    steps = workflow()["jobs"]["review"]["steps"]
    racing = [s["name"] for s in steps if "review-race.sh" in s.get("run", "")]
    assert racing == ["Run OpenCode review (parallel race)"]
    assert not (ROOT / ".github" / "review" / "verify-prompt.md").exists()


def test_the_grounded_review_is_the_text_that_gets_posted():
    run = step("Verify review grounding")["run"]
    assert "review.md review.verified.md --context pr-context.md --files pr-files.txt" in run


@pytest.mark.parametrize(("free", "banner"), [("true", True), ("false", False)])
def test_the_comment_names_the_single_review_model(tmp_path, free, banner):
    (tmp_path / "review-meta.env").write_text(f"REVIEW_MODEL=own/model\nREVIEW_FREE={free}\n")
    for name in ("review.verified.md", "mechanical-checks.md", "heuristics.md"):
        (tmp_path / name).write_text(f"body of {name}\n")
    gh = tmp_path / "gh"
    gh.write_text("#!/usr/bin/env bash\nexit 0\n")
    gh.chmod(0o755)
    subprocess.run(
        ["bash", "-c", step("Post review as a new PR comment")["run"]],
        cwd=tmp_path,
        env={"PATH": f"{tmp_path}:{os.environ['PATH']}", "PR_NUMBER": "1", "HEAD_SHA": "abcdef012345"},
        check=True,
        capture_output=True,
    )
    comment = (tmp_path / "comment.md").read_text()
    assert "Review model: `own/model`." in comment
    assert "Pass 2" not in comment
    assert ("Low-confidence review" in comment) is banner
    assert "body of review.verified.md" in comment


def test_go_key_always_reviews_chunked_never_race():
    run = step("Run OpenCode review (parallel race)")["run"]
    assert 'if [ -n "${OPENCODE_GO_API_KEY:-}" ]; then' in run
    for threshold in ("120000", "-gt 40", "-gt 1500"):
        assert threshold not in run
    chunked = run.index(".github/scripts/review-chunked.sh")
    race = run.index(".github/scripts/review-race.sh")
    assert chunked < race
