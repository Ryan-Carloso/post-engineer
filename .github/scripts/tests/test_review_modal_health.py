"""Modal endpoint probe used before modal/qwen4-35b gets the review head start."""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from pathlib import Path

import yaml

SCRIPTS = Path(__file__).resolve().parent.parent


def load_health():
    path = SCRIPTS / "review-modal-health.py"
    spec = importlib.util.spec_from_file_location("review_modal_health", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_health_requires_both_env_vars(monkeypatch):
    health = load_health()
    monkeypatch.delenv("MODAL_LLM_URL", raising=False)
    monkeypatch.delenv("MODAL_LLM_API_KEY", raising=False)
    assert health.main() == 1


def test_health_passes_when_models_endpoint_responds(monkeypatch):
    health = load_health()

    class FakeResponse:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

    monkeypatch.setattr(health.urllib.request, "urlopen", lambda *_a, **_k: FakeResponse())
    monkeypatch.setenv("MODAL_LLM_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("MODAL_LLM_API_KEY", "test-key")
    assert health.main() == 0


def test_workflow_skips_modal_head_start_when_health_fails():
    workflow = yaml.safe_load((SCRIPTS.parent / "workflows" / "opencode-review.yml").read_text())
    run = next(
        s["run"]
        for s in workflow["jobs"]["review"]["steps"]
        if s.get("name") == "Run OpenCode review (parallel race)"
    )
    assert "review-modal-health.py" in run
    assert "racing free models only" in run


def test_workflow_exports_first_model_when_health_passes(tmp_path, monkeypatch):
    health = load_health()

    class FakeResponse:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

    monkeypatch.setattr(health.urllib.request, "urlopen", lambda *_a, **_k: FakeResponse())
    workflow = yaml.safe_load((SCRIPTS.parent / "workflows" / "opencode-review.yml").read_text())
    run = next(
        s["run"]
        for s in workflow["jobs"]["review"]["steps"]
        if s.get("name") == "Run OpenCode review (parallel race)"
    )
    block = run[run.index('if [ -n "${MODAL_LLM_API_KEY:-}" ]') : run.index(".github/scripts/review-race.sh")]
    script = tmp_path / "health.py"
    script.write_text((SCRIPTS / "review-modal-health.py").read_text())
    env = {
        "PATH": os.environ["PATH"],
        "MODAL_LLM_URL": "http://127.0.0.1:9",
        "MODAL_LLM_API_KEY": "test-key",
        "REVIEW_PRIMARY_MODEL": "modal/qwen4-35b",
    }
    patched = block.replace(
        "python3 .github/scripts/review-modal-health.py",
        f"{sys.executable} {script}",
    )
    result = subprocess.run(
        ["bash", "-c", f"set -euo pipefail\n{patched}\necho \"first=${{REVIEW_FIRST_MODEL:-}}\""],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines()[-1] == "first=modal/qwen4-35b"