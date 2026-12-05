"""Behaviour of the Modal provider in opencode-review.yml.

The workflow's own shell and Python blocks are extracted and executed, so
these tests fail when the YAML stops wiring the Modal secrets through.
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
MODAL_URL = "https://example--serve.modal.run"
MODAL_KEY = "modal-test-value"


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


def test_modal_provider_reads_url_and_key_from_env_with_the_served_context(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode/c",
        REVIEW_PRIMARY_MODEL="modal/qwen4-35b",
        MODAL_LLM_URL=MODAL_URL,
        MODAL_LLM_API_KEY=MODAL_KEY,
    )
    assert providers["modal"]["options"] == {
        "baseURL": "{env:MODAL_LLM_URL}/v1",
        "apiKey": "{env:MODAL_LLM_API_KEY}",
    }
    assert providers["modal"]["models"]["qwen4-35b"]["limit"] == {
        "context": 262144,
        "output": 32768,
    }
    assert providers["modal"]["models"]["qwen4-35b"]["options"] == {"reasoningEffort": "high"}


def test_modal_provider_is_left_out_without_its_key(tmp_path):
    providers = configure(
        tmp_path, REVIEW_MODELS="modal/qwen4-35b,openrouter/a/b", OPENROUTER_API_KEY="x"
    )
    assert list(providers) == ["openrouter"]


def test_other_providers_keep_their_own_key_next_to_modal(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="modal/qwen4-35b,openrouter/a/b,opencode/c",
        MODAL_LLM_URL=MODAL_URL,
        MODAL_LLM_API_KEY=MODAL_KEY,
        OPENROUTER_API_KEY="x",
        OPENCODE_ZEN_API_KEY="y",
    )
    assert {name: p["options"]["apiKey"] for name, p in providers.items()} == {
        "modal": "{env:MODAL_LLM_API_KEY}",
        "openrouter": "{env:OPENROUTER_API_KEY}",
        "opencode": "{env:OPENCODE_ZEN_API_KEY}",
    }
    assert providers["openrouter"]["models"]["a/b"] == {"name": "a/b"}


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({"MODAL_LLM_URL": MODAL_URL, "MODAL_LLM_API_KEY": MODAL_KEY}, "has_modal_key=true"),
        ({}, "has_modal_key=false"),
    ],
)
def test_check_step_records_whether_modal_is_configured(tmp_path, values, expected):
    result, output = check_keys(tmp_path, **values)
    assert result.returncode == 0
    assert expected in output.splitlines()


@pytest.mark.parametrize("present", ["MODAL_LLM_URL", "MODAL_LLM_API_KEY"])
def test_check_step_fails_when_only_one_modal_secret_is_set(tmp_path, present):
    result, _ = check_keys(tmp_path, **{present: MODAL_KEY})
    assert result.returncode == 1
    assert "Set both MODAL_LLM_URL and MODAL_LLM_API_KEY, or neither." in result.stderr


def test_scrub_step_redacts_the_modal_url_and_key(tmp_path):
    review = tmp_path / "review.verified.md"
    review.write_text(f"call {MODAL_URL}/v1 with {MODAL_KEY}")
    subprocess.run(
        [sys.executable, "-c", heredoc("Scrub secrets from review output")],
        env=clean_env(MODAL_LLM_URL=MODAL_URL, MODAL_LLM_API_KEY=MODAL_KEY),
        cwd=tmp_path,
        check=True,
        capture_output=True,
    )
    assert review.read_text() == "call ***REDACTED***/v1 with ***REDACTED***"


@pytest.mark.parametrize(
    "name",
    [
        "Check for review API keys",
        "Mask provider secrets",
        "Configure review providers",
        "Run OpenCode review (parallel race)",
        "Adversarial verification pass",
        "Scrub secrets from review output",
    ],
)
def test_every_step_that_needs_the_modal_secrets_receives_them(name):
    env = step(name)["env"]
    assert env["MODAL_LLM_URL"] == "${{ secrets.MODAL_LLM_URL }}"
    assert env["MODAL_LLM_API_KEY"] == "${{ secrets.MODAL_LLM_API_KEY }}"


def test_modal_secrets_are_masked_when_configured():
    mask = step("Mask provider secrets")
    assert "steps.check.outputs.has_modal_key == 'true'" in mask["if"]
    assert "::add-mask::${MODAL_LLM_URL}" in mask["run"]
    assert "::add-mask::${MODAL_LLM_API_KEY}" in mask["run"]


def test_the_modal_model_goes_first_and_is_not_part_of_the_fallback_race():
    env = workflow()["env"]
    assert env["REVIEW_PRIMARY_MODEL"] == "modal/qwen4-35b"
    assert "modal/" not in env["REVIEW_MODELS"]


@pytest.mark.parametrize(
    ("values", "expected"),
    [({"MODAL_LLM_API_KEY": MODAL_KEY}, "first=own/model"), ({}, "first=")],
)
def test_pass_one_gives_modal_the_head_start_only_when_configured(tmp_path, values, expected):
    run = step("Run OpenCode review (parallel race)")["run"]
    block = run[run.index('if [ -n "${MODAL_LLM_API_KEY:-}" ]') : run.index(".github/scripts/review-race.sh")]
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{block}\necho "first=${{REVIEW_FIRST_MODEL:-}}"'],
        env=clean_env(REVIEW_PRIMARY_MODEL="own/model", **values),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == expected


def test_verification_never_hands_the_first_model_a_head_start():
    assert "REVIEW_FIRST_MODEL" not in step("Adversarial verification pass")["run"]


def run_pass_two_gate(tmp_path: Path, winner: str) -> subprocess.CompletedProcess:
    (tmp_path / "pr-files.txt").write_text("apps/web/lib/api.ts\n")
    (tmp_path / "pass1.md").write_text("### MAJOR: something\n")
    (tmp_path / "review-meta.env").write_text(f"PASS1_MODEL={winner}\nPASS2_MODEL=pending\n")
    run = step("Adversarial verification pass")["run"].replace("sed -i ", "sed -i.bak ")
    stub = tmp_path / ".github" / "scripts"
    stub.mkdir(parents=True)
    (stub / "review-race.sh").write_text("#!/usr/bin/env bash\necho raced >> raced\nexit 1\n")
    (stub / "review-race.sh").chmod(0o755)
    return subprocess.run(
        ["bash", "-c", run],
        cwd=tmp_path,
        env=clean_env(
            REVIEW_PRIMARY_MODEL="own/model", REVIEW_MODELS="free/a,free/b", PR_NUMBER="1"
        ),
        capture_output=True,
        text=True,
    )


def test_a_free_model_never_replaces_the_primary_model_review(tmp_path):
    result = run_pass_two_gate(tmp_path, "own/model")
    assert result.returncode == 0, result.stderr
    assert not (tmp_path / "raced").exists()
    assert (tmp_path / "review.verified.md").read_text() == "### MAJOR: something\n"
    assert "PASS2_MODEL=skipped" in (tmp_path / "review-meta.env").read_text()


def test_a_free_pass_one_is_still_verified(tmp_path):
    result = run_pass_two_gate(tmp_path, "free/a")
    assert result.returncode == 1
    assert (tmp_path / "raced").read_text() == "raced\n"


def test_a_half_configured_modal_pair_is_documented_as_fatal():
    text = WORKFLOW.read_text()
    assert "A half-configured Modal pair fails the job" in text
