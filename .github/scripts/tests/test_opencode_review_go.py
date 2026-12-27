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
        REVIEW_PRIMARY_MODEL="opencode-go/beam-contributor",
        OPENCODE_GO_API_KEY=GO_KEY,
    )
    assert providers["opencode-go"]["options"] == {
        "baseURL": "https://opencode.ai/zen/go/v1",
        "apiKey": "{env:OPENCODE_GO_API_KEY}",
    }
    assert providers["opencode-go"]["models"]["beam-contributor"] == {
        "name": "beam-contributor",
        "reasoning": True,
        "tool_call": True,
        "temperature": True,
        "interleaved": {"field": "reasoning_content"},
        "modalities": {"input": ["text"], "output": ["text"]},
        "limit": {"context": 1048576, "output": 131072},
        "options": {"reasoningEffort": "high"},
    }


def test_iceman_primary_gets_the_full_go_capabilities(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode/c",
        REVIEW_PRIMARY_MODEL="opencode-go/iceman-contributor-free",
        OPENCODE_GO_API_KEY=GO_KEY,
    )
    assert providers["opencode-go"]["models"]["iceman-contributor-free"] == {
        "name": "iceman-contributor-free",
        "reasoning": True,
        "tool_call": True,
        "temperature": True,
        "interleaved": {"field": "reasoning_content"},
        "modalities": {"input": ["text"], "output": ["text"]},
        "limit": {"context": 1048576, "output": 131072},
        "options": {"reasoningEffort": "high"},
    }


def test_go_provider_is_left_out_without_its_key(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode-go/beam-contributor,openrouter/a/b",
        REVIEW_PRIMARY_MODEL="opencode-go/beam-contributor",
        OPENROUTER_API_KEY="x",
    )
    assert list(providers) == ["openrouter"]


def test_other_providers_keep_their_own_key_next_to_go(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode-go/beam-contributor,openrouter/nvidia/nemotron-3-ultra-550b-a55b:free,opencode/deepseek-v4.1-flash-free",
        REVIEW_PRIMARY_MODEL="opencode-go/beam-contributor",
        OPENCODE_GO_API_KEY=GO_KEY,
        OPENROUTER_API_KEY="x",
        OPENCODE_ZEN_API_KEY="y",
    )
    assert {name: p["options"]["apiKey"] for name, p in providers.items()} == {
        "opencode-go": "{env:OPENCODE_GO_API_KEY}",
        "openrouter": "{env:OPENROUTER_API_KEY}",
    }
    assert providers["openrouter"]["models"]["nvidia/nemotron-3-ultra-550b-a55b:free"] == {
        "name": "nvidia/nemotron-3-ultra-550b-a55b:free",
        "reasoning": True,
        "tool_call": True,
        "temperature": True,
        "modalities": {"input": ["text"], "output": ["text"]},
        "limit": {"context": 1000000, "output": 65536},
    }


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
    assert env["REVIEW_PRIMARY_MODEL"] == "opencode-go/iceman-contributor-free"
    assert "opencode-go/" not in env["REVIEW_MODELS"]


def race_head_start_block() -> str:
    run = step("Run OpenCode review (parallel race)")["run"]
    start = run.index('if [ -n "${OPENCODE_GO_API_KEY:-}" ]; then')
    return run[start:run.index(".github/scripts/review-chunked.sh")].rsplit("if [", 1)[0]


def test_go_model_gets_head_start_when_key_is_set():
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{race_head_start_block()}\necho "first=${{REVIEW_FIRST_MODEL:-}}"'],
        env=clean_env(REVIEW_PRIMARY_MODEL="opencode-go/beam-contributor", OPENCODE_GO_API_KEY=GO_KEY),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == "first=opencode-go/beam-contributor"


def test_no_head_start_and_no_go_claim_when_key_is_missing():
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{race_head_start_block()}\necho "first=${{REVIEW_FIRST_MODEL:-}}"'],
        env=clean_env(REVIEW_PRIMARY_MODEL="opencode-go/beam-contributor"),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == "first="
    assert "OPENCODE_GO_API_KEY secret is not set" in result.stderr
    assert "No OpenCode Go review will be claimed" in result.stderr


GROQ_KEY = "groq-test-value"
GROQ_MODELS = "groq/moonshotai/kimi-k2-instruct-0905,groq/minimaxai/minimax-m2.7,groq/openai/gpt-oss-120b"


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({"GROQ_API_KEY": GROQ_KEY}, "has_groq_key=true"),
        ({}, "has_groq_key=false"),
    ],
)
def test_check_step_records_whether_groq_is_configured(tmp_path, values, expected):
    result, output = check_keys(tmp_path, **values)
    assert result.returncode == 0
    assert expected in output.splitlines()


def test_missing_groq_key_is_logged_by_secret_name(tmp_path):
    result, _ = check_keys(tmp_path)
    assert result.returncode == 0
    assert "GROQ_API_KEY secret is not set" in result.stdout


def test_scrub_step_redacts_the_groq_key(tmp_path):
    review = tmp_path / "review.verified.md"
    review.write_text(f"call with {GROQ_KEY}")
    subprocess.run(
        [sys.executable, "-c", heredoc("Scrub secrets from review output")],
        env=clean_env(GROQ_API_KEY=GROQ_KEY),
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
def test_every_step_that_needs_the_groq_secret_receives_it(name):
    env = step(name)["env"]
    assert env["GROQ_API_KEY"] == "${{ secrets.GROQ_API_KEY }}"


def test_groq_secret_is_masked_when_configured():
    mask = step("Mask provider secrets")
    assert "steps.check.outputs.has_groq_key == 'true'" in mask["if"]
    assert "::add-mask::${GROQ_API_KEY}" in mask["run"]


def test_groq_provider_is_left_to_the_builtin_config(tmp_path):
    providers = configure(
        tmp_path,
        REVIEW_MODELS="opencode/c",
        REVIEW_PRIMARY_MODEL="opencode-go/iceman-contributor-free",
        REVIEW_GROQ_MODELS=GROQ_MODELS,
        OPENCODE_GO_API_KEY=GO_KEY,
        GROQ_API_KEY=GROQ_KEY,
    )
    assert "groq" not in providers


def groq_race_block() -> str:
    run = step("Run OpenCode review (parallel race)")["run"]
    start = run.index('groq_models="${REVIEW_GROQ_MODELS')
    return run[start:run.index("run_free_race() {")]


def test_groq_models_join_the_race_when_its_key_is_set():
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{groq_race_block()}\necho "models=$REVIEW_MODELS"'],
        env=clean_env(REVIEW_MODELS="opencode/flint-v1.1-free", REVIEW_GROQ_MODELS=GROQ_MODELS, GROQ_API_KEY=GROQ_KEY),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == f"models=opencode/flint-v1.1-free,{GROQ_MODELS}"


def test_groq_models_are_skipped_without_its_key_and_the_skip_is_logged():
    result = subprocess.run(
        ["bash", "-c", f'set -euo pipefail\n{groq_race_block()}\necho "models=$REVIEW_MODELS"'],
        env=clean_env(REVIEW_MODELS="opencode/flint-v1.1-free", REVIEW_GROQ_MODELS=GROQ_MODELS),
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == "models=opencode/flint-v1.1-free"
    assert "GROQ_API_KEY secret is not set" in result.stderr
    assert "skipping the Groq race contestant" in result.stderr


@pytest.mark.parametrize(
    ("model", "expected"),
    [
        ("groq/moonshotai/kimi-k2-instruct-0905", "free"),
        ("groq/openai/gpt-oss-120b", "free"),
        ("opencode/flint-v1.1-free", "free"),
        ("opencode-go/iceman-contributor-free", "free"),
        ("opencode-go/beam-contributor", "paid"),
    ],
)
def test_free_classification_covers_the_groq_contestants(model, expected):
    run = step("Run OpenCode review (parallel race)")["run"]
    start = run.index("is_free() {")
    function = run[start:run.index("}", start) + 1]
    result = subprocess.run(
        ["bash", "-c", f'{function}\nif is_free "{model}"; then echo free; else echo paid; fi'],
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.strip() == expected


def test_no_mistral_or_modal_reviewer_remains():
    import re

    text = WORKFLOW.read_text().lower()
    assert "mistral" not in text
    assert "vibe" not in text
    assert re.search(r"\bmodal\b", text) is None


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
    chunked = run.index("if ! .github/scripts/review-chunked.sh")
    fallback = run.index("falling back to the free race")
    assert chunked < fallback
    assert run.count(".github/scripts/review-race.sh") == 1


def run_review_step(tmp_path, chunked_ok, race_ok):
    scripts = tmp_path / ".github" / "scripts"
    scripts.mkdir(parents=True)
    chunked = scripts / "review-chunked.sh"
    chunked.write_text(
        "#!/usr/bin/env bash\n"
        "echo chunked >> calls.txt\n"
        + (
            "printf 'No material findings.\\n\\nVerdict: APPROVE\\n' > review.md\n"
            "printf 'opencode-go/beam-contributor\\n' > attempt-winner.txt\n"
            if chunked_ok
            else "echo 'Chunked review failed' >&2\nexit 1\n"
        )
    )
    chunked.chmod(0o755)
    race = scripts / "review-race.sh"
    race.write_text(
        "#!/usr/bin/env bash\n"
        "echo \"race first=${REVIEW_FIRST_MODEL:-}\" >> calls.txt\n"
        + (
            "printf 'No material findings.\\n\\nVerdict: APPROVE\\n' > attempt-winner.md\n"
            "printf 'race stderr\\n' > attempt-winner.stderr.txt\n"
            "printf 'opencode/flint-v1.1-free\\n' > attempt-winner.txt\n"
            if race_ok
            else "echo 'no model produced a review' >&2\nexit 1\n"
        )
    )
    race.chmod(0o755)
    output = tmp_path / "output"
    output.write_text("")
    result = subprocess.run(
        ["bash", "-c", step("Run OpenCode review (parallel race)")["run"]],
        cwd=tmp_path,
        env=clean_env(
            OPENCODE_GO_API_KEY=GO_KEY,
            REVIEW_PRIMARY_MODEL="opencode-go/beam-contributor",
            REVIEW_MODELS="opencode/flint-v1.1-free",
            PR_NUMBER="1",
            PR_TITLE="title",
            GITHUB_OUTPUT=str(output),
        ),
        capture_output=True,
        text=True,
    )
    calls = (tmp_path / "calls.txt").read_text().splitlines() if (tmp_path / "calls.txt").exists() else []
    return result, calls, output.read_text()


def test_beam_success_never_touches_the_free_race(tmp_path):
    result, calls, output = run_review_step(tmp_path, chunked_ok=True, race_ok=True)
    assert result.returncode == 0, result.stderr
    assert calls == ["chunked"]
    assert "model=opencode-go/beam-contributor" in output
    assert "REVIEW_FREE=false" in (tmp_path / "review-meta.env").read_text()


def test_beam_no_verdict_falls_back_to_the_free_race(tmp_path):
    result, calls, output = run_review_step(tmp_path, chunked_ok=False, race_ok=True)
    assert result.returncode == 0, result.stderr
    assert calls == ["chunked", "race first="]
    assert "falling back to the free race" in result.stderr
    assert "model=opencode/flint-v1.1-free" in output
    assert "REVIEW_FREE=true" in (tmp_path / "review-meta.env").read_text()
    assert "Verdict: APPROVE" in (tmp_path / "review.md").read_text()


def test_beam_and_race_both_failing_fails_the_step(tmp_path):
    result, calls, _ = run_review_step(tmp_path, chunked_ok=False, race_ok=False)
    assert result.returncode != 0
    assert calls == ["chunked", "race first="]
    assert not (tmp_path / "review-meta.env").exists()
