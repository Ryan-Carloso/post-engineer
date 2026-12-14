import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "review-metrics.py"
spec = importlib.util.spec_from_file_location("review_metrics", SCRIPT)
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)


def test_metrics_payload_counts_findings_and_verdict():
    payload = metrics.build_metrics(
        pr_number=1034,
        head="abc1234",
        model="opencode-go/deepseek-v4.1-flash",
        thinking="high",
        diff_bytes=149718,
        diff_lines=1786,
        diff_files=54,
        chunk_durations=[300.0, 420.0, 380.0, 350.0],
        duration_seconds=430.0,
        review_text="### MAJOR: x\n\n### MINOR: y\n\nVerdict: REQUEST_CHANGES\n",
        failure_class="",
    )
    assert payload["event"] == "opencode_review_completed"
    assert payload["chunk_count"] == 4
    assert payload["findings"] == {"critical": 0, "major": 1, "minor": 1}
    assert payload["findings_total"] == 2
    assert payload["verdict"] == "REQUEST_CHANGES"
    assert payload["failure_class"] is None


def test_metrics_payload_timeout_has_no_verdict():
    payload = metrics.build_metrics(
        pr_number=1,
        head="abc",
        model="opencode-go/deepseek-v4.1-flash",
        thinking="high",
        diff_bytes=10,
        diff_lines=1,
        diff_files=1,
        chunk_durations=[],
        duration_seconds=1200.0,
        review_text="",
        failure_class="timeout",
    )
    assert payload["verdict"] is None
    assert payload["failure_class"] == "timeout"
    assert payload["chunk_count"] == 1
