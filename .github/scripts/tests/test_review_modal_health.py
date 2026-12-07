"""Modal endpoint probe used before modal/qwen4-35b gets the review head start."""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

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
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            if self.path == "/v1/models":
                body = json.dumps({"data": []}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_error(404)

        def log_message(self, *_args):  # noqa: D401
            return

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address
    monkeypatch.setenv("MODAL_LLM_URL", f"http://{host}:{port}")
    monkeypatch.setenv("MODAL_LLM_API_KEY", "test-key")
    health = load_health()
    assert health.main() == 0
    server.shutdown()


def test_workflow_skips_modal_head_start_when_health_fails():
    import yaml

    workflow = yaml.safe_load((SCRIPTS.parent / "workflows" / "opencode-review.yml").read_text())
    run = next(
        s["run"]
        for s in workflow["jobs"]["review"]["steps"]
        if s.get("name") == "Run OpenCode review (parallel race)"
    )
    assert "review-modal-health.py" in run
    assert "racing free models only" in run


def test_opencode_review_export_block_with_healthy_modal(tmp_path):
    import yaml

    workflow = yaml.safe_load((SCRIPTS.parent / "workflows" / "opencode-review.yml").read_text())
    run = next(
        s["run"]
        for s in workflow["jobs"]["review"]["steps"]
        if s.get("name") == "Run OpenCode review (parallel race)"
    )
    block = run[run.index('if [ -n "${MODAL_LLM_API_KEY:-}" ]') : run.index(".github/scripts/review-race.sh")]
    health = load_health()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"{}")

        def log_message(self, *_args):
            return

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address
    script = tmp_path / "health.py"
    script.write_text((SCRIPTS / "review-modal-health.py").read_text())
    env = {
        "PATH": os.environ["PATH"],
        "MODAL_LLM_URL": f"http://{host}:{port}",
        "MODAL_LLM_API_KEY": "test-key",
        "REVIEW_PRIMARY_MODEL": "modal/qwen4-35b",
        "PYTHONPATH": str(SCRIPTS),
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
    server.shutdown()