"""Pin the deploy workflow's trigger semantics.

deploy.yml applies pending Supabase migrations to production. It must run on
PR merge to main (the user's ship decision), not gated on the full CI suite
going green on main — branch protection already encodes the quality bar via
required checks, and gating on CI held migrations back whenever a
non-required job (e.g. cypress) went red after merge.
"""

from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy.yml"


@pytest.fixture(scope="module")
def workflow():
    with open(WORKFLOW) as f:
        data = yaml.safe_load(f)
    data["on"] = data.get("on", data.get(True))
    return data


def test_triggers_on_pull_request_closed_to_main(workflow):
    on = workflow["on"]
    pr = on["pull_request"]
    assert "closed" in pr["types"]
    assert "main" in pr["branches"]
    assert "workflow_run" not in on


def test_migrate_job_only_runs_for_merged_prs(workflow):
    condition = workflow["jobs"]["migrate"]["if"]
    assert "github.event.pull_request.merged == true" in condition


def test_migrate_job_skips_fork_prs(workflow):
    condition = workflow["jobs"]["migrate"]["if"]
    assert "github.event.pull_request.head.repo.full_name == github.repository" in condition


def test_checks_out_the_merge_commit(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    checkout = next(s for s in steps if s.get("uses", "").startswith("actions/checkout@"))
    assert "github.event.pull_request.merge_commit_sha" in checkout["with"]["ref"]


def test_deploy_runs_serialized(workflow):
    assert workflow["concurrency"]["group"] == "deploy-main"
    assert workflow["concurrency"]["cancel-in-progress"] is False


def test_migrate_job_checks_the_schema_against_the_code_after_pushing(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    names = [step.get("name", "") for step in steps]
    push = next(i for i, step in enumerate(steps) if "supabase db push" in step.get("run", ""))
    check = next(i for i, step in enumerate(steps) if "schema-drift/check.mjs" in step.get("run", ""))
    assert names[check] == "Check the production schema matches the code"
    assert push < check, "the drift check must run after the migrations are applied"


def test_schema_drift_check_runs_the_committed_script_with_the_database_host(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    check = next(step for step in steps if "schema-drift/check.mjs" in step.get("run", ""))
    assert "node .github/scripts/schema-drift/check.mjs" in check["run"]
    assert 'export SUPABASE_DB_HOST="db.${SUPABASE_PROJECT_ID}.supabase.co"' in check["run"]
    assert "SUPABASE_DB_PASSWORD" in check["env"]
    assert "SUPABASE_PROJECT_ID" in check["env"]


def test_schema_drift_check_never_puts_the_password_in_the_command_line(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    check = next(step for step in steps if "schema-drift/check.mjs" in step.get("run", ""))
    assert "postgresql://" not in check["run"], (
        "the drift step must not build a DSN: psql repeats its argv in the error it prints, "
        "and this repository's run logs are public. Pass PGPASSWORD instead."
    )
    assert "SUPABASE_DB_URL" not in check["run"]
    assert "SUPABASE_DB_PASSWORD" not in check["run"], (
        "the password reaches check.mjs through env only; naming it in the shell invites an echo"
    )


def test_schema_drift_check_installs_the_psql_client_it_shells_out_to(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    check = next(step for step in steps if "schema-drift/check.mjs" in step.get("run", ""))
    assert "apt-get install -y -qq postgresql-client" in check["run"]
