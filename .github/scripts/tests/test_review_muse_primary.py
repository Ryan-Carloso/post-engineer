"""Muse primary review wiring in opencode-review.yml.

Owner decision 2026-12-30: Muse Ember 1.1 is the primary reviewer. Its
review goes through the same grounding pipeline as the OpenCode one and is
the review that gets posted; OpenCode (Iceman chunked, then the free race)
runs only when Muse fails — no MUSE_AUTH_JSON secret, a script error, or
a grounding failure (a NOT REVIEWED output never counts as success). The
Muse auth is the owner's subscription auth.json, never META_API_KEY:
it is the Muse CLI's own login file, restored only for the Muse CLI and
parsed only by Muse-path steps (restore, token masking, Muse output
scrubbing) — shared steps and the OpenCode configuration never touch it,
and OpenCode registers no Muse/meta provider.
The workflow's own blocks are extracted and executed where that is safe.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import stat
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
WORKFLOW = ROOT / ".github" / "workflows" / "opencode-review.yml"
SCRIPT = ROOT / ".github" / "scripts" / "review-muse.sh"
FAKE_AUTH = '{"providers": {"meta": {"access_token": "dca:test-token", "api_key": "LLM|test"}}}'


def workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text())


def steps() -> list:
    return workflow()["jobs"]["review"]["steps"]


def step(name: str) -> dict:
    return next(s for s in steps() if s.get("name") == name)


def step_by_id(step_id: str) -> dict:
    return next(s for s in steps() if s.get("id") == step_id)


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


def test_primary_model_is_the_ember_on_the_subscription():
    assert workflow()["env"]["REVIEW_MUSE_MODEL"] == "muse-ember-1.1"


def test_check_step_records_whether_muse_auth_is_configured(tmp_path: Path):
    result, output = check_keys(tmp_path, MUSE_AUTH_JSON=FAKE_AUTH)
    assert result.returncode == 0
    assert "has_muse_key=true" in output.splitlines()

    result, output = check_keys(tmp_path)
    assert result.returncode == 0
    assert "has_muse_key=false" in output.splitlines()
    assert "MUSE_AUTH_JSON secret is not set" in result.stdout
    assert "falls back to OpenCode" in result.stdout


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


def test_muse_review_step_is_the_primary_and_runs_first():
    names = [s.get("name") for s in steps()]
    muse = step_by_id("muse-review")
    assert muse["continue-on-error"] is True
    assert "steps.check.outputs.has_muse_key == 'true'" in muse["if"]
    assert "secrets." not in muse["if"]
    assert ".github/scripts/review-muse.sh" in muse["run"]
    assert names.index(muse["name"]) < names.index("Run OpenCode review (fallback)")


def test_opencode_review_runs_only_when_muse_failed():
    fallback = step("Run OpenCode review (fallback)")
    assert "steps.muse-grounding.outputs.ok != 'true'" in fallback["if"]
    for name in (
        "Install OpenCode (pinned release)",
        "Verify OpenCode install",
        "Configure review providers",
        "Assert reviewer agent loaded",
    ):
        assert "steps.muse-grounding.outputs.ok != 'true'" in step(name)["if"], name


def test_muse_grounding_uses_the_shared_grounding_pipeline():
    grounding = step_by_id("muse-grounding")
    assert "steps.muse-review.outcome == 'success'" in grounding["if"]
    assert (
        "verify-review-grounding.py \\\n            muse-review.md muse-review.verified.md "
        "--context pr-context.md --files pr-files.txt" in grounding["run"]
        or "verify-review-grounding.py" in grounding["run"]
        and "muse-review.md muse-review.verified.md" in grounding["run"]
        and "--context pr-context.md --files pr-files.txt" in grounding["run"]
    )
    assert 'echo "status=$status" >> "$GITHUB_OUTPUT"' in grounding["run"]
    assert 'echo "ok=true" >> "$GITHUB_OUTPUT"' in grounding["run"]
    assert 'echo "ok=false" >> "$GITHUB_OUTPUT"' in grounding["run"]


def run_muse_grounding(tmp_path: Path, grounding_exit: int) -> tuple[subprocess.CompletedProcess, str]:
    scripts = tmp_path / ".github" / "scripts"
    scripts.mkdir(parents=True, exist_ok=True)
    stub = scripts / "verify-review-grounding.py"
    stub.write_text(
        "import sys\n"
        "from pathlib import Path\n"
        "Path(sys.argv[2]).write_text('grounded review\\n')\n"
        f"sys.exit({grounding_exit})\n"
    )
    (tmp_path / "muse-review.md").write_text("No material findings.\n\nVerdict: APPROVE\n")
    output = tmp_path / "output"
    output.write_text("")
    result = subprocess.run(
        ["bash", "-c", step_by_id("muse-grounding")["run"]],
        env=clean_env(GITHUB_OUTPUT=str(output)),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    return result, output.read_text()


def test_muse_grounding_marks_ok_only_when_grounding_passes(tmp_path: Path):
    result, output = run_muse_grounding(tmp_path, 0)
    assert result.returncode == 0, result.stderr
    assert "status=0" in output.splitlines()
    assert "ok=true" in output.splitlines()

    result, output = run_muse_grounding(tmp_path, 1)
    assert result.returncode == 0, result.stderr
    assert "status=1" in output.splitlines()
    assert "ok=false" in output.splitlines()
    assert "ok=true" not in output.splitlines()


def test_promote_step_publishes_the_muse_review_as_the_review(tmp_path: Path):
    (tmp_path / "muse-review.md").write_text("raw muse review\n")
    (tmp_path / "muse-review.verified.md").write_text("grounded muse review\n")
    (tmp_path / "muse-winner.txt").write_text("muse-ember-1.1\n")
    (tmp_path / "muse-chunk-0.stderr.txt").write_text("chunk stderr\n")
    result = subprocess.run(
        ["bash", "-c", step_by_id("muse-promote")["run"]],
        env=clean_env(),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert (tmp_path / "review.md").read_text() == "raw muse review\n"
    assert (tmp_path / "review-raw.md").read_text() == "raw muse review\n"
    assert (tmp_path / "review.verified.md").read_text() == "grounded muse review\n"
    assert (tmp_path / "review-stderr.txt").read_text() == "chunk stderr\n"
    meta = (tmp_path / "review-meta.env").read_text()
    assert "REVIEW_MODEL=muse-ember-1.1" in meta.splitlines()
    assert "REVIEW_FREE=false" in meta.splitlines()
    assert "REVIEW_SOURCE=muse" in meta.splitlines()
    promote = step_by_id("muse-promote")
    assert "steps.muse-grounding.outputs.ok == 'true'" in promote["if"]


def test_prep_steps_are_never_muse_key_gated():
    for name in ("Collect PR diff", "Run mechanical checks", "Run review heuristics", "Build review context"):
        condition = step(name)["if"]
        assert condition == "steps.check.outputs.has_key == 'true'", name
        assert "has_muse_key" not in condition, name
    scrub = step("Scrub secrets from review output")
    assert "steps.check.outputs.has_muse_key == 'true'" in scrub["if"]
    post = step("Post review as a new PR comment")
    assert post["if"].startswith("steps.muse-grounding.outputs.ok == 'true' ||")


def test_post_step_accepts_a_muse_review_without_an_opencode_run():
    post = step("Post review as a new PR comment")
    assert "steps.muse-grounding.outputs.ok == 'true'" in post["if"]
    assert "steps.review.outcome == 'success'" in post["if"]


def test_no_shadow_step_or_summary_remains():
    names = [s.get("name") for s in steps()]
    assert not any("shadow" in (name or "").lower() for name in names)
    assert not any(s.get("id") == "muse-shadow" for s in steps())
    text = WORKFLOW.read_text()
    assert "muse-shadow" not in text
    assert "review-muse-shadow" not in text


def test_install_and_restore_steps_are_gated_on_the_muse_output():
    for name in ("Install Muse (launcher, subscription mode)", "Restore Muse subscription auth"):
        gated = step(name)
        assert "steps.check.outputs.has_muse_key == 'true'" in gated["if"]
        assert gated["continue-on-error"] is True
    install = step("Install Muse (launcher, subscription mode)")["run"]
    assert "https://api.meta.ai/muse-launcher.sh" in install
    assert "MUSE_LAUNCHER_INSTALL=1" in install
    assert "MUSE_NO_AUTO_UPDATE=1" in install


def run_install(tmp_path: Path, expected_sha: str):
    install = step("Install Muse (launcher, subscription mode)")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    curl = bin_dir / "curl"
    curl.write_text('#!/usr/bin/env bash\nprintf \'#!/usr/bin/env bash\\ntouch "$RUNNER_TEMP/ran"\\n\' > "${@: -1}"\n')
    curl.chmod(0o755)
    env = clean_env(
        PATH=f"{bin_dir}:{os.environ['PATH']}",
        RUNNER_TEMP=str(tmp_path),
        GITHUB_PATH=str(tmp_path / "github-path"),
        GITHUB_ENV=str(tmp_path / "github-env"),
        MUSE_LAUNCHER_SHA256=expected_sha,
    )
    return subprocess.run(["bash", "-c", install["run"]], env=env, cwd=tmp_path, capture_output=True, text=True)


def test_install_runs_the_launcher_only_when_the_checksum_matches(tmp_path: Path):
    launcher = b'#!/usr/bin/env bash\ntouch "$RUNNER_TEMP/ran"\n'
    result = run_install(tmp_path, hashlib.sha256(launcher).hexdigest())
    assert result.returncode == 0, result.stdout + result.stderr
    assert (tmp_path / "ran").exists()
    assert (tmp_path / "github-path").read_text().strip() == str(tmp_path / "muse-bin")


def test_install_stops_before_running_a_changed_launcher(tmp_path: Path):
    result = run_install(tmp_path, "0" * 64)
    assert result.returncode != 0
    assert "::warning::The Muse launcher changed" in result.stdout
    assert not (tmp_path / "ran").exists()
    assert not (tmp_path / "muse-bin").exists()
    assert not (tmp_path / "github-path").exists()


def test_muse_scrub_step_redacts_muse_tokens(tmp_path: Path):
    scrub = step("Scrub Muse secrets from review output")
    assert "steps.check.outputs.has_muse_key == 'true'" in scrub["if"]
    posted = tmp_path / "muse-review.md"
    posted.write_text("leak dca:test-token and LLM|test here")
    promoted = tmp_path / "review.md"
    promoted.write_text("promoted dca:test-token copy")
    heredoc = scrub["run"].split("<<'EOF'\n", 1)[1].split("\nEOF", 1)[0]
    result = subprocess.run(
        ["python3", "-c", heredoc],
        env=clean_env(MUSE_AUTH_JSON=FAKE_AUTH),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert posted.read_text() == "leak ***REDACTED*** and ***REDACTED*** here"
    assert promoted.read_text() == "promoted ***REDACTED*** copy"


def test_shared_mask_and_scrub_steps_never_touch_the_muse_auth():
    for name in ("Mask provider secrets", "Scrub secrets from review output"):
        shared = step(name)
        assert "MUSE_AUTH_JSON" not in (shared.get("env") or {}), name
        assert "MUSE_AUTH_JSON" not in shared["run"], name


def test_muse_auth_is_confined_to_muse_cli_path_steps():
    holders = {s.get("name") for s in steps() if "MUSE_AUTH_JSON" in (s.get("env") or {})}
    assert holders == {
        "Check for review API keys",
        "Restore Muse subscription auth",
        "Mask Muse auth tokens",
        "Scrub Muse secrets from review output",
    }
    parsers = {
        s.get("name")
        for s in steps()
        if 'environ["MUSE_AUTH_JSON"]' in (s.get("run") or "")
        or 'environ.get("MUSE_AUTH_JSON"' in (s.get("run") or "")
    }
    assert parsers == {
        "Restore Muse subscription auth",
        "Mask Muse auth tokens",
        "Scrub Muse secrets from review output",
    }


def test_muse_mask_step_registers_the_auth_tokens(tmp_path: Path):
    mask = step("Mask Muse auth tokens")
    assert "steps.check.outputs.has_muse_key == 'true'" in mask["if"]
    heredoc = mask["run"].split("<<'EOF'\n", 1)[1].split("\nEOF", 1)[0]
    result = subprocess.run(
        ["python3", "-c", heredoc],
        env=clean_env(MUSE_AUTH_JSON=FAKE_AUTH),
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "::add-mask::dca:test-token" in result.stdout.splitlines()
    assert "::add-mask::LLM|test" in result.stdout.splitlines()


def test_opencode_configuration_never_registers_a_muse_provider():
    configure = step("Configure review providers")
    assert "muse" not in configure["run"].lower()
    assert "REVIEW_MUSE_MODEL" not in configure["run"]
    assert "MUSE_AUTH_JSON" not in configure["run"]
    assert "MUSE_AUTH_JSON" not in (configure.get("env") or {})
    fallback = step("Run OpenCode review (fallback)")
    assert "MUSE_AUTH_JSON" not in (fallback.get("env") or {})
    assert "muse exec" not in fallback["run"]


def test_muse_artifacts_are_uploaded():
    upload = next(s for s in steps() if s.get("name") == "Upload review artifacts")
    assert "muse-*.md" in upload["with"]["path"]
    assert "muse-*.stderr.txt" in upload["with"]["path"]
    assert "muse-shadow" not in upload["with"]["path"]


def test_upload_is_gated_on_the_muse_scrub_when_muse_ran():
    assert step("Scrub Muse secrets from review output").get("id") == "muse-scrub"
    upload = next(s for s in steps() if s.get("name") == "Upload review artifacts")
    assert "steps.scrub.outcome == 'success'" in upload["if"]
    assert "steps.muse-scrub.outcome == 'success'" in upload["if"]
    assert "steps.check.outputs.has_muse_key != 'true'" in upload["if"]


def test_comment_names_muse_as_the_reviewer(tmp_path: Path):
    (tmp_path / "review-meta.env").write_text(
        "REVIEW_MODEL=muse-ember-1.1\nREVIEW_FREE=false\nREVIEW_SOURCE=muse\n"
    )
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
    assert "Review model: `muse-ember-1.1`." in comment
    assert "Muse Ember 1.1 (primary reviewer)" in comment
    assert "Low-confidence review" not in comment
    assert "body of review.verified.md" in comment


def test_comment_names_opencode_as_the_fallback_reviewer(tmp_path: Path):
    (tmp_path / "review-meta.env").write_text(
        "REVIEW_MODEL=opencode-go/iceman-contributor-free\nREVIEW_FREE=false\nREVIEW_SOURCE=opencode\n"
    )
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
    assert "Review model: `opencode-go/iceman-contributor-free`." in comment
    assert "OpenCode fallback" in comment
    assert "Muse primary produced no valid review" in comment


def test_script_uses_subscription_exec_without_meta_api_key():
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
    assert "shadow" not in text.lower()
    assert 'rc=$(cat "muse-chunk-$i.rc" 2>/dev/null || echo 1)' in text
    assert 'if ! [[ "$rc" =~ ^[0-9]+$ ]]; then' in text


def stub_workspace(tmp_path: Path, stub_body: str) -> Path:
    stub_dir = tmp_path / "bin"
    stub_dir.mkdir()
    stub = stub_dir / "muse"
    stub.write_text(stub_body)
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
    return stub_dir


def run_muse_script(tmp_path: Path, stub_dir: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", ".github/scripts/review-muse.sh", "muse-ember-1.1", "pr.diff", "pr-context.md", ".github/review/review-checklist.md"],
        env=clean_env(PATH=f"{stub_dir}:{os.environ['PATH']}"),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )


def test_script_reviews_a_tiny_diff_with_a_stub_muse(tmp_path: Path):
    stub_dir = stub_workspace(tmp_path, "#!/bin/sh\nprintf 'No material findings.\\n\\nVerdict: APPROVE\\n'\n")
    result = run_muse_script(tmp_path, stub_dir)
    assert result.returncode == 0, result.stderr + result.stdout
    assert "Verdict: APPROVE" in (tmp_path / "muse-review.md").read_text()
    assert (tmp_path / "muse-winner.txt").read_text().strip() == "muse-ember-1.1"


def test_script_fails_without_a_verdict_so_the_fallback_can_run(tmp_path: Path):
    stub_dir = stub_workspace(tmp_path, "#!/bin/sh\nprintf 'some narration, no verdict\\n'\n")
    result = run_muse_script(tmp_path, stub_dir)
    assert result.returncode != 0
    assert not (tmp_path / "muse-review.md").exists()


def test_script_fails_when_muse_errors_so_the_fallback_can_run(tmp_path: Path):
    stub_dir = stub_workspace(tmp_path, "#!/bin/sh\necho boom >&2\nexit 3\n")
    result = run_muse_script(tmp_path, stub_dir)
    assert result.returncode != 0
    assert not (tmp_path / "muse-review.md").exists()
