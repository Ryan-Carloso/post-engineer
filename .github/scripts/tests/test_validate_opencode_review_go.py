"""The review workflow validator must reject a Go secret that loses its protection."""

import importlib.util
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1]
WORKFLOW = SCRIPTS.parent / "workflows" / "opencode-review.yml"


def failures(workflow: Path) -> list[str]:
    spec = importlib.util.spec_from_file_location("validator", SCRIPTS / "validate-opencode-review.py")
    validator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(validator)
    validator.WORKFLOW = workflow
    validator.main()
    return validator.FAILURES


def test_the_committed_workflow_passes():
    assert failures(WORKFLOW) == []


@pytest.mark.parametrize(
    ("original", "broken", "expected"),
    [
        ('echo "::add-mask::${OPENCODE_GO_API_KEY}"', "true", "masks every provider secret in logs"),
        ('echo "::add-mask::${OPENCODE_ZEN_API_KEY}"', "true", "masks every provider secret in logs"),
        ('"https://opencode.ai/zen/go/v1", "OPENCODE_GO_API_KEY"', '"https://opencode.ai/zen/go/v1", "OPENROUTER_API_KEY"', "providers map to their own key variable"),
        (', "GROQ_API_KEY"):', '):', "scrubs every provider secret from review.md"),
        ('export REVIEW_MODELS="$REVIEW_MODELS,$groq_models"', "true", "the Groq contestant is conditional on its own key"),
        ("REVIEW_PRIMARY_MODEL: opencode-go/iceman-contributor-free", "REVIEW_PRIMARY_MODEL: modal/qwen4-35b", "the primary model gets a bounded head start"),
        ('export REVIEW_FIRST_MODEL="$REVIEW_PRIMARY_MODEL"', "true", "opencode go primary gets the head start only with its own key"),
        ('{"reasoningEffort": "high"}', '{"reasoningEffort": "low"}', "the go primary model thinks high"),
        (
            'base=$(git merge-base "origin/${GITHUB_BASE_REF}" HEAD)',
            'base="origin/${GITHUB_BASE_REF}"',
            "PR diff is measured from the merge-base with the base branch",
        ),
        (
            "fetch-depth: 0",
            "fetch-depth: 1",
            "PR diff is measured from the merge-base with the base branch",
        ),
        (
            "continue-on-error: true",
            "continue-on-error: false",
            "the LLM review step is advisory and cannot fail the job",
        ),
        (
            'if [ "${STEPS_MUSE_OK}" != "true" ] && [ "${STEPS_REVIEW_OUTCOME}" != "success" ]; then',
            'if [ "${STEPS_MUSE_OK}" != "true" ] && [ "${STEPS_REVIEW_OUTCOME}" != "success" ]; then\n            fail=1',
            "only the deterministic mechanical checks fail the job",
        ),
        (
            "environment: ai-review",
            "environment: mcp-release",
            "review AI secrets live in the ai-review environment",
        ),
        (
            "pull_request:",
            "pull_request_target:",
            "review runs on pull_request, never pull_request_target for secrets",
        ),
    ],
)
def test_a_weakened_workflow_is_rejected(tmp_path, original, broken, expected):
    text = WORKFLOW.read_text()
    assert original in text
    mutated = tmp_path / "opencode-review.yml"
    mutated.write_text(text.replace(original, broken))
    assert expected in failures(mutated)


@pytest.mark.parametrize("attribute", ["PROMPT", "NOTOOLS_PROMPT"])
def test_a_prompt_requiring_test_coverage_is_rejected(tmp_path, monkeypatch, attribute):
    spec = importlib.util.spec_from_file_location("validator", SCRIPTS / "validate-opencode-review.py")
    validator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(validator)
    prompt_path = getattr(validator, attribute)
    mutated = tmp_path / prompt_path.name
    mutated.write_text(
        prompt_path.read_text()
        + "\nFlag new or changed production logic that ships without test coverage.\n"
    )
    monkeypatch.setattr(validator, attribute, mutated)
    validator.main()
    assert "prompt no longer asks the LLM to flag test coverage" in validator.FAILURES
