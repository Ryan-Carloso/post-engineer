"""Pin the deploy workflow's trigger and environment semantics.

deploy.yml applies pending Supabase migrations to production. It must run on
merge to main (the user's ship decision), not gated on the full CI suite
going green on main — branch protection already encodes the quality bar via
required checks, and gating on CI held migrations back whenever a
non-required job (e.g. cypress) went red after merge.

The migrate job runs in the protected Production environment, whose
deployment branch policy accepts only main, so the production Supabase
secrets live in that environment instead of the repository: a workflow on
any other branch cannot read them (#1451). The trigger is therefore push
to main — a merged PR is exactly that push, while a pull_request event's
ref (refs/pull/N/merge) would be refused by the branch policy.

The web app deploys through Vercel's Git auto-deploy on merge, so this
workflow carries no Vercel deploy-hook step: the hook secret was never set
and the step failed every post-merge run (owner decision 2026-12-21).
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


def test_triggers_on_push_to_main(workflow):
    on = workflow["on"]
    assert on["push"]["branches"] == ["main"], (
        "a merged PR is a push to main; the Production environment's "
        "main-only branch policy would refuse a pull_request ref"
    )
    assert "pull_request" not in on
    assert "workflow_dispatch" in on
    assert "workflow_run" not in on


def test_migrate_job_runs_in_the_production_environment(workflow):
    assert workflow["jobs"]["migrate"]["environment"] == "Production", (
        "the production Supabase secrets live in the Production environment "
        "behind a main-only deployment branch policy; without the "
        "environment the job can only read repository secrets, which any "
        "branch workflow can also read"
    )


def test_migrate_job_has_no_pull_request_guard(workflow):
    assert "if" not in workflow["jobs"]["migrate"], (
        "push to main and maintainer dispatch need no merged/fork guard; "
        "a pull_request condition would skip every push run"
    )


def test_checks_out_the_pushed_commit_and_forces_main_on_dispatch(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    checkout = next(s for s in steps if s.get("uses", "").startswith("actions/checkout@"))
    ref = checkout["with"]["ref"]
    assert "github.sha" in ref
    assert "github.event_name == 'workflow_dispatch'" in ref
    assert "refs/heads/main" in ref, (
        "a manual dispatch migrates main's code, never the dispatched branch"
    )


def test_readme_places_the_pipeline_secrets_in_the_production_environment():
    readme = (REPO_ROOT / "supabase" / "README.md").read_text()
    assert "Environments → Production" in readme
    assert "repo settings → Secrets and variables → Actions" not in readme, (
        "the Supabase secrets are environment secrets now; documenting them "
        "as repository secrets recreates the exposure #1451 removes"
    )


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


def test_no_vercel_deploy_hook_step_or_secret(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    for step in steps:
        assert "VERCEL_DEPLOY_HOOK_URL" not in step.get("run", "")
        assert "VERCEL_DEPLOY_HOOK_URL" not in str(step.get("env", {}))
        assert "vercel" not in step.get("name", "").lower(), (
            "Vercel Git auto-deploy ships the web app on merge; a deploy-hook "
            "step here only duplicates it and fails on the unset secret"
        )
    names = [step.get("name", "") for step in steps]
    assert names[-1] == "Check the production schema matches the code", (
        "the schema drift check is the last step once the hook is gone"
    )


def test_schema_drift_check_runs_the_committed_script_with_the_management_api_token(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    check = next(step for step in steps if "schema-drift/check.mjs" in step.get("run", ""))
    assert "node .github/scripts/schema-drift/check.mjs" in check["run"]
    assert "SUPABASE_ACCESS_TOKEN" in check["env"]
    assert "SUPABASE_PROJECT_ID" in check["env"]
    assert "SUPABASE_DB_PASSWORD" not in check["env"], (
        "the drift check queries over HTTPS with the access token; "
        "the database password must not be handed to a step that does not need it"
    )
    assert "SUPABASE_DB_HOST" not in check["run"], (
        "db.<ref>.supabase.co is IPv6-only and GitHub runners have no IPv6 route: "
        "a direct database connection from the runner can never succeed"
    )


def test_schema_drift_check_never_puts_the_token_in_the_command_line(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    check = next(step for step in steps if "schema-drift/check.mjs" in step.get("run", ""))
    assert "secrets." not in check["run"], (
        "the token reaches check.mjs through env only; interpolating the secret into "
        "the shell script puts it in argv and this repository's run logs are public"
    )
    assert "Bearer" not in check["run"]
    assert "postgresql://" not in check["run"]
    assert "SUPABASE_DB_URL" not in check["run"]


def test_schema_drift_check_needs_no_psql_client(workflow):
    steps = workflow["jobs"]["migrate"]["steps"]
    check = next(step for step in steps if "schema-drift/check.mjs" in step.get("run", ""))
    assert "postgresql-client" not in check["run"]
    assert "psql" not in check["run"]
