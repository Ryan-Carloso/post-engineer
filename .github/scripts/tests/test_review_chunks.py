import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "review-chunks.py"
spec = importlib.util.spec_from_file_location("review_chunks", SCRIPT)
chunks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(chunks)


def file_diff(name, size):
    body = "+" + "x" * size + "\n"
    return f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n@@ -1 +1 @@\n{body}"


def test_split_keeps_every_file_whole_and_balances_bytes():
    diff = "".join(file_diff(f"f{i}.ts", 1000) for i in range(6))
    parts = chunks.split_diff(diff, target_bytes=2500, max_chunks=4)
    assert 2 <= len(parts) <= 4
    assert "".join(parts) == diff
    for part in parts:
        assert part.startswith("diff --git ")


def test_split_single_file_larger_than_target_stays_one_chunk():
    diff = file_diff("big.ts", 10000)
    assert chunks.split_diff(diff, target_bytes=2500, max_chunks=4) == [diff]


def test_split_respects_max_chunks():
    diff = "".join(file_diff(f"f{i}.ts", 1000) for i in range(20))
    parts = chunks.split_diff(diff, target_bytes=1000, max_chunks=4)
    assert len(parts) == 4
    assert "".join(parts) == diff


def test_split_preserves_preamble_with_first_chunk():
    diff = "# omitted files listed\n\n" + file_diff("a.ts", 100) + file_diff("b.ts", 5000)
    parts = chunks.split_diff(diff, target_bytes=1000, max_chunks=4)
    assert parts[0].startswith("# omitted files listed")
    assert "".join(parts) == diff


def test_merge_approve_only_when_every_chunk_approves():
    merged = chunks.merge_reviews(
        ["No material findings.\n\nVerdict: APPROVE\n", "No material findings.\n\nVerdict: APPROVE\n"]
    )
    assert merged.count("Verdict:") == 1
    assert merged.rstrip().endswith("Verdict: APPROVE")


def test_merge_request_changes_wins_and_findings_kept():
    merged = chunks.merge_reviews(
        [
            "No material findings.\n\nVerdict: APPROVE\n",
            "### MAJOR: broken\n\n**Location:** `a.ts:1`\n\nVerdict: REQUEST_CHANGES\n",
        ]
    )
    assert "### MAJOR: broken" in merged
    assert merged.count("Verdict:") == 1
    assert merged.rstrip().endswith("Verdict: REQUEST_CHANGES")


def test_merge_rejects_chunk_without_verdict():
    try:
        chunks.merge_reviews(["narration only\n"])
    except ValueError:
        return
    raise AssertionError("chunk without verdict must fail the merge")
