"""AI keys live in per-job environments, never as repository secrets (#1459).

The review and api-naming jobs run PR code with AI keys: the Muse
subscription auth, the OpenCode Go/Groq/Zen/OpenRouter/ZAI keys and the
naming LLM key. As repository secrets any workflow on any branch could
read them. The jobs therefore declare environments (`ai-review` for the
review, `api-naming` for the naming lint) and the keys are stored there;
environment secrets take precedence over repository ones, so the move is
staged (add the environment secrets, then an admin deletes the repository
copies — the values were readable by every branch workflow, so fresh
rotated values go into the environments).

Admin setup, in Settings > Environments (the code side cannot do it):
- `ai-review`: deployment branches/tags = selected, `refs/pull/*/merge`
  (the deployment-branch rule is matched against GITHUB_REF, which is
  `refs/pull/<n>/merge` for pull_request runs; without it the job never
  deploys). No required reviewers and no wait timer — they would stall
  every PR review waiting for approval.
- `api-naming`: same, plus `main` for workflow_dispatch runs from main.
- Store ZAI_API_KEY, OPENROUTER_API_KEY, OPENCODE_ZEN_API_KEY,
  OPENCODE_GO_API_KEY, GROQ_API_KEY and MUSE_AUTH_JSON in `ai-review`,
  API_NAMING_LLM_API_KEY in `api-naming`, then delete the repository
  copies of those names.

The workflows stay on `pull_request` (AGENTS.md: never
`pull_request_target` for secrets); running the steps from base files
would need that trigger and is an owner decision, not part of this fix.
"""

from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
REVIEW_WORKFLOW = ROOT / ".github" / "workflows" / "opencode-review.yml"
NAMING_WORKFLOW = ROOT / ".github" / "workflows" / "api-naming.yml"

REVIEW_SECRETS = {
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENCODE_ZEN_API_KEY",
    "OPENCODE_GO_API_KEY",
    "GROQ_API_KEY",
    "MUSE_AUTH_JSON",
}
NAMING_SECRETS = {"API_NAMING_LLM_API_KEY"}


def load(path: Path) -> dict:
    return yaml.safe_load(path.read_text())


def triggers(doc: dict) -> set:
    # PyYAML parses the `on:` key as boolean True.
    return set(doc[True].keys())


def workflow_secrets(path: Path) -> set:
    return set(re.findall(r"secrets\.([A-Z_]+)", path.read_text()))


def test_review_job_runs_in_the_ai_review_environment():
    job = load(REVIEW_WORKFLOW)["jobs"]["review"]
    assert job.get("environment") == "ai-review"


def test_naming_job_runs_in_the_api_naming_environment():
    job = load(NAMING_WORKFLOW)["jobs"]["lint"]
    assert job.get("environment") == "api-naming"


def test_neither_workflow_uses_pull_request_target():
    assert triggers(load(REVIEW_WORKFLOW)) == {"pull_request"}
    assert triggers(load(NAMING_WORKFLOW)) == {"pull_request", "workflow_dispatch"}


def test_each_workflow_reads_only_its_own_ai_secrets():
    assert workflow_secrets(REVIEW_WORKFLOW) == REVIEW_SECRETS
    assert workflow_secrets(NAMING_WORKFLOW) == NAMING_SECRETS
    assert not (REVIEW_SECRETS & NAMING_SECRETS)


def test_missing_review_keys_are_logged_by_name_and_environment(tmp_path: Path):
    job = load(REVIEW_WORKFLOW)["jobs"]["review"]
    check = next(s for s in job["steps"] if s.get("name") == "Check for review API keys")
    output = tmp_path / "output"
    output.write_text("")
    result = subprocess.run(
        ["bash", "-c", check["run"]],
        env={"PATH": os.environ["PATH"], "GITHUB_OUTPUT": str(output)},
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0
    for name in ("OPENCODE_GO_API_KEY", "GROQ_API_KEY", "MUSE_AUTH_JSON"):
        assert f"{name} secret is not set" in result.stdout
    assert "ai-review environment" in result.stdout
    assert "Secrets and variables > Actions" not in result.stdout
