"""Muse shadow review wiring in opencode-review.yml.

The shadow is the owner's subscription test: gated on MUSE_AUTH_JSON (the
full Muse auth.json, never META_API_KEY), advisory only, and it must never
post or replace the OpenCode verdict. The workflow's own blocks are
extracted and executed where that is safe.
"""

from __future__ import annotations

import json
import os
import stat
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
WORKFLOW = ROOT / ".github" / "workflows" / "opencode-review.yml"
SCRIPT = ROOT / ".github" / "scripts" / "review-muse-shadow.sh"
FAKE_AUTH = '{"providers": {"meta": {"access_token": "dca:test-token", "api_key": "LLM|test"}}}'


def workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text())


def step(name: str) -> dict:
    return next(s for s in workflow()["jobs"]["review"]["steps"] if s.get("name") == name)


def clean_env(**values: str) -> dict:
    return {"PATH": os.environ["PATH"], **values}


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


def test_shadow_model_is_the_ember_on_the_subscription():
    assert workflow()["env"]["REVIEW_MUSE_MODEL"] == "muse-ember-1.1"


def test_check_step_records_whether_muse_auth_is_configured(tmp_path: Path):
    result, output = check_keys(tmp_path, MUSE_AUTH_JSON=FAKE_AUTH)
    assert result.returncode == 0
    assert "has_muse_key=true" in output.splitlines()

    result, output = check_keys(tmp_path)
    assert result.returncode == 0
    assert "has_muse_key=false" in output.splitlines()
    assert "MUSE_AUTH_JSON secret is not set" in result.stdout


def test_restore_step_writes_auth_json_0600_without_printing_it(tmp_path: Path):
    home = tmp_path / "home"
    home.mkdir()
    heredoc = step("Restore Muse subscription auth")["run"].split("<<'EOF'\n", 1)[1].split("\nEOF", 1)[0]
    result = subprocess.run(
        ["python3", "-c", heredoc],
        env=clean_env(HOME=str(home), MUSE_AUTH_JSON=FAKE_AUTH),
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "dca:test-token" not in result.stdout
    dest = home / ".config" / "muse" / "auth.json"
    assert json.loads(dest.read_text())["providers"]["meta"]["access_token"] == "dca:test-token"
    assert stat.S_IMODE(dest.stat().st_mode) == 0o600


def test_restore_step_rejects_auth_without_an_access_token(tmp_path: Path):
    home = tmp_path / "home"
    home.mkdir()
    heredoc = step("Restore Muse subscription auth")["run"].split("<<'EOF'\n", 1)[1].split("\nEOF", 1)[0]
    result = subprocess.run(
        ["python3", "-c", heredoc],
        env=clean_env(HOME=str(home), MUSE_AUTH_JSON='{"providers": {"meta": {}}}'),
        capture_output=True,
        text=True,
    )
    assert result.returncode != 0
    assert "has no providers.meta.access_token" in result.stderr


def test_shadow_step_is_gated_advisory_and_never_posts():
    shadow = next(s for s in workflow()["jobs"]["review"]["steps"] if s.get("id") == "muse-shadow")
    assert shadow["continue-on-error"] is True
    assert "steps.check.outputs.has_muse_key == 'true'" in shadow["if"]
    assert "secrets." not in shadow["if"]
    assert ".github/scripts/review-muse-shadow.sh" in shadow["run"]
    assert "gh pr comment" not in shadow["run"]
    assert "review.md" not in shadow["run"].replace("muse-shadow-review.md", "")
    assert "$GITHUB_STEP_SUMMARY" not in shadow["run"]


def test_scrub_step_also_runs_on_shadow_success_when_the_main_review_fails():
    scrub = step("Scrub secrets from review output")
    assert "(steps.review.outcome == 'success' || steps.muse-shadow.outcome == 'success')" in scrub["if"]


def test_shadow_summary_is_published_only_after_the_scrub_step():
    names = [s.get("name") for s in workflow()["jobs"]["review"]["steps"]]
    assert names.index("Scrub secrets from review output") < names.index("Publish Muse shadow to job summary")
    publish = step("Publish Muse shadow to job summary")
    assert "steps.scrub.outcome == 'success'" in publish["if"]
    assert "steps.check.outputs.has_muse_key == 'true'" in publish["if"]
    assert "steps.muse-shadow.outcome == 'success'" in publish["if"]
    assert publish["continue-on-error"] is True
    assert "cat muse-shadow-review.md" in publish["run"]


def test_install_and_restore_steps_are_gated_on_the_muse_output():
    for name in ("Install Muse (launcher, subscription mode)", "Restore Muse subscription auth"):
        gated = step(name)
        assert "steps.check.outputs.has_muse_key == 'true'" in gated["if"]
        assert gated["continue-on-error"] is True
    install = step("Install Muse (launcher, subscription mode)")["run"]
    assert "https://api.meta.ai/muse-launcher.sh" in install
    assert "MUSE_LAUNCHER_INSTALL=1" in install
    assert "MUSE_NO_AUTO_UPDATE=1" in install


def test_scrub_step_redacts_muse_tokens_from_shadow_artifacts(tmp_path: Path):
    shadow = tmp_path / "muse-shadow-review.md"
    shadow.write_text("leak dca:test-token and LLM|test here")
    heredoc = step("Scrub secrets from review output")["run"].split("<<'EOF'\n", 1)[1].split("\nEOF", 1)[0]
    result = subprocess.run(
        ["python3", "-c", heredoc],
        env=clean_env(MUSE_AUTH_JSON=FAKE_AUTH),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert shadow.read_text() == "leak ***REDACTED*** and ***REDACTED*** here"


def test_shadow_script_uses_subscription_exec_without_meta_api_key():
    text = SCRIPT.read_text()
    assert "muse exec" in text
    assert '--model "$model"' in text
    assert "--preset empty" in text
    assert "--disable-write" in text
    assert "--disable-shell" in text
    assert "--disable-web-tools" in text
    assert "env -u META_API_KEY" in text
    assert "--target-bytes 25000 --max-chunks 6" in text
    assert "limit=15m" in text
    assert "opencode" not in text
    assert 'rc=$(cat "muse-shadow-chunk-$i.rc" 2>/dev/null || echo 1)' in text
    assert 'if ! [[ "$rc" =~ ^[0-9]+$ ]]; then' in text


def test_shadow_script_reviews_a_tiny_diff_with_a_stub_muse(tmp_path: Path):
    import shutil

    stub_dir = tmp_path / "bin"
    stub_dir.mkdir()
    stub = stub_dir / "muse"
    stub.write_text("#!/bin/sh\nprintf 'No material findings.\\n\\nVerdict: APPROVE\\n'\n")
    stub.chmod(0o755)
    scripts = tmp_path / ".github" / "scripts"
    review = tmp_path / ".github" / "review"
    scripts.mkdir(parents=True)
    review.mkdir(parents=True)
    shutil.copy(ROOT / ".github" / "scripts" / "review-chunks.py", scripts)
    shutil.copy(SCRIPT, scripts)
    shutil.copy(ROOT / ".github" / "review" / "review-prompt-notools.md", review)
    shutil.copy(ROOT / ".github" / "review" / "review-checklist.md", review)
    shutil.copy(ROOT / ".github" / "REVIEW_RUBRIC.md", tmp_path / ".github")
    (tmp_path / "pr.diff").write_text("diff --git a/x.ts b/x.ts\n+export const x = 1\n")
    (tmp_path / "pr-context.md").write_text("# context\n")
    result = subprocess.run(
        ["bash", ".github/scripts/review-muse-shadow.sh", "muse-ember-1.1", "pr.diff", "pr-context.md", ".github/review/review-checklist.md"],
        env=clean_env(PATH=f"{stub_dir}:{os.environ['PATH']}"),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr + result.stdout
    assert "Verdict: APPROVE" in (tmp_path / "muse-shadow-review.md").read_text()
    assert (tmp_path / "muse-shadow-winner.txt").read_text().strip() == "muse-ember-1.1"
