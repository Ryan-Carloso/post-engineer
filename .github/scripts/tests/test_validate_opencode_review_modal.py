"""The review workflow validator must reject a Modal secret that loses its protection."""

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
        ('echo "::add-mask::${MODAL_LLM_URL}"', "true", "masks every provider secret in logs"),
        ('echo "::add-mask::${MODAL_LLM_API_KEY}"', "true", "masks every provider secret in logs"),
        ('echo "::add-mask::${OPENCODE_ZEN_API_KEY}"', "true", "masks every provider secret in logs"),
        ('key_var = "MODAL_LLM_API_KEY"', 'key_var = "OPENROUTER_API_KEY"', "providers map to their own key variable"),
        (") + modal_vars:", "):", "scrubs every provider secret from review.md"),
        ('modal_vars = ("MODAL_LLM_URL", "MODAL_LLM_API_KEY")', "modal_vars = ()", "scrubs every provider secret from review.md"),
        ("Run Vibe review (primary)", "Run Vibe review", "vibe is the primary reviewer with a pinned CLI and price cap"),
    ],
)
def test_a_weakened_workflow_is_rejected(tmp_path, original, broken, expected):
    text = WORKFLOW.read_text()
    assert original in text
    mutated = tmp_path / "opencode-review.yml"
    mutated.write_text(text.replace(original, broken))
    assert expected in failures(mutated)
