"""The dispatch scope of mutation.yml expands as a list of globs."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

WORKFLOW = Path(__file__).resolve().parents[2] / "workflows" / "mutation.yml"
HAS_GLOBSTAR = subprocess.run(["bash", "-c", "shopt -s globstar"], capture_output=True).returncode == 0


def script() -> str:
    steps = next(iter(yaml.safe_load(WORKFLOW.read_text())["jobs"].values()))["steps"]
    run = next(s["run"] for s in steps if s.get("name") == "Run Stryker mutation testing")
    return run.replace("${{ github.event_name }}", "workflow_dispatch").replace("${{ matrix.app }}", "web")


def dispatch(tmp_path: Path, scope: str, body: str) -> tuple[str, str]:
    for name in ("lib/a.ts", "lib/deep/er/b.ts", "app/c.ts"):
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text("")
    pnpm = tmp_path / "pnpm"
    pnpm.write_text('#!/usr/bin/env bash\nprintf "%s\\n" "$@" > pnpm-args\n')
    pnpm.chmod(0o755)
    result = subprocess.run(
        ["bash", "-c", body],
        cwd=tmp_path,
        env={"PATH": f"{tmp_path}:{os.environ['PATH']}", "INPUTS_SCOPE": scope, "MUTATE_GLOBS": "", "CHANGED_FILES": "", "GITHUB_BASE_REF": ""},
        capture_output=True,
        text=True,
        check=True,
    )
    args = tmp_path / "pnpm-args"
    return result.stdout, args.read_text() if args.exists() else ""


def portable() -> str:
    return script() if HAS_GLOBSTAR else script().replace("shopt -s globstar nullglob", "shopt -s nullglob")


@pytest.mark.parametrize(("scope", "count"), [("lib/*.ts app/*.ts", 2), ("lib/a.ts", 1)])
def test_every_glob_in_the_scope_is_expanded_and_the_scope_is_passed_through(tmp_path, scope, count):
    out, args = dispatch(tmp_path, scope, portable())
    assert f"({count} path(s))" in out
    assert args.splitlines() == ["exec", "stryker", "run", "--mutate", scope]


def test_a_scope_that_matches_nothing_skips_the_run(tmp_path):
    out, args = dispatch(tmp_path, "nowhere/*.ts", portable())
    assert "matches no files" in out
    assert args == ""


@pytest.mark.skipif(not HAS_GLOBSTAR, reason="this bash has no globstar")
def test_a_recursive_glob_reaches_nested_files(tmp_path):
    out, _ = dispatch(tmp_path, "lib/**/*.ts", script())
    assert "(2 path(s))" in out


@pytest.mark.skipif(shutil.which("shellcheck") is None, reason="shellcheck is not installed")
def test_the_step_does_not_assign_an_unquoted_expansion_to_an_array(tmp_path):
    path = tmp_path / "step.sh"
    path.write_text("#!/usr/bin/env bash\n" + script())
    result = subprocess.run(["shellcheck", "--include=SC2206", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout
