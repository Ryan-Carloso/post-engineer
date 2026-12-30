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
    diff = "".join(file_diff(f"f{i}.ts", 20000) for i in range(6))
    parts = chunks.split_diff(diff, target_bytes=2500, max_chunks=4)
    assert 2 <= len(parts) <= 4
    assert "".join(parts) == diff
    for part in parts:
        assert part.startswith("diff --git ")


def test_split_single_file_larger_than_target_stays_one_chunk():
    diff = file_diff("big.ts", 10000)
    assert chunks.split_diff(diff, target_bytes=2500, max_chunks=4) == [diff]


def test_split_respects_max_chunks():
    diff = "".join(file_diff(f"f{i}.ts", 40000) for i in range(20))
    parts = chunks.split_diff(diff, target_bytes=50000, max_chunks=4)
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
            "## OpenCode review — abc1234\n\nNo material findings.\n\nVerdict: APPROVE\n",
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


def test_merge_minor_finding_forces_request_changes_without_no_material_findings():
    merged = chunks.merge_reviews(
        [
            "### MINOR: advisory finding\n\n**Location:** a.ts:1\n\nVerdict: APPROVE\n",
        ]
    )
    assert "### MINOR: advisory finding" in merged
    assert "No material findings." not in merged
    assert merged.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert merged.count("Verdict:") == 1


def test_merge_mixed_verdicts_has_no_mid_document_no_material_findings():
    merged = chunks.merge_reviews(
        [
            "## OpenCode review — abc1234\n\nNo material findings.\n\nVerdict: APPROVE\n",
            "### MAJOR: broken\n\nVerdict: REQUEST_CHANGES\n",
        ]
    )
    assert "No material findings." not in merged


def test_chunked_script_fails_without_partial_verdict(tmp_path):
    import os
    import shutil
    import subprocess

    root = Path(__file__).resolve().parents[3]
    work = tmp_path / "work"
    (work / ".github/scripts").mkdir(parents=True)
    shutil.copy(root / ".github/scripts/review-chunked.sh", work / ".github/scripts/")
    shutil.copy(root / ".github/scripts/review-chunks.py", work / ".github/scripts/")
    diff = "".join(file_diff(f"f{i}.ts", 30000) for i in range(3))
    (work / "pr.diff").write_text(diff)
    (work / "prompt.md").write_text("review")
    (work / "context.md").write_text("context")
    (work / "checklist.md").write_text("checklist")
    stub = tmp_path / "bin"
    stub.mkdir()
    (stub / "opencode").write_text(
        "#!/usr/bin/env bash\n"
        "case \"$*\" in *chunk-1.diff*) echo boom >&2; exit 1;; esac\n"
        "echo 'No material findings.'; echo; echo 'Verdict: APPROVE'\n"
    )
    (stub / "opencode").chmod(0o755)
    env = dict(os.environ, PATH=f"{stub}:{os.environ['PATH']}")
    result = subprocess.run(
        ["bash", ".github/scripts/review-chunked.sh", "model", "title",
         "prompt.md", "pr.diff", "context.md", "checklist.md"],
        cwd=work, env=env, capture_output=True, text=True,
    )
    assert result.returncode != 0
    assert not (work / "review.md").exists()
    assert not (work / "attempt-winner.txt").exists()

def test_split_exact_chunk_count_files_actually_splits():
    diff = "".join(file_diff(f"f{i}.ts", 40000) for i in range(2))
    parts = chunks.split_diff(diff, target_bytes=50000, max_chunks=4)
    assert len(parts) == 2
    assert "".join(parts) == diff


def test_merge_moves_refuted_lines_after_findings():
    merged = chunks.merge_reviews(
        [
            "Refuted: heuristic does not apply\n\nVerdict: APPROVE\n",
            "### MAJOR: broken\n\nVerdict: REQUEST_CHANGES\n",
        ]
    )
    assert merged.index("### MAJOR: broken") < merged.index("Refuted:")


def test_chunk_count_scales_with_diff_size():
    small = "".join(file_diff(f"f{i}.ts", 20000) for i in range(2))
    assert len(chunks.split_diff(small, 50000, 10)) == 1
    medium = "".join(file_diff(f"f{i}.ts", 40000) for i in range(3))
    assert len(chunks.split_diff(medium, 50000, 10)) == 3
    huge = "".join(file_diff(f"f{i}.ts", 40000) for i in range(20))
    assert len(chunks.split_diff(huge, 50000, 10)) == 6


def test_merge_dedupes_identical_findings():
    finding = "### MAJOR: broken\n\nVerdict: REQUEST_CHANGES\n"
    merged = chunks.merge_reviews([finding, finding])
    assert merged.count("### MAJOR: broken") == 1


def test_chunk_count_bands_by_lines_and_files():
    assert chunks.chunk_count(600, 15, 1000) == 1
    assert chunks.chunk_count(601, 1, 1000) == 2
    assert chunks.chunk_count(1786, 54, 149718) == 6
    assert chunks.chunk_count(3600, 90, 1000) == 6
    assert chunks.chunk_count(100000, 500, 1000) == 6
    assert chunks.chunk_count(0, 0, 100000) == 4


def test_merge_ignores_quoted_verdict_inside_fence():
    review = "### MAJOR: x\n\n```\nVerdict: APPROVE\n```\n\nVerdict: REQUEST_CHANGES\n"
    merged = chunks.merge_reviews([review])
    assert "```\nVerdict: APPROVE\n```" in merged
    assert merged.rstrip().endswith("Verdict: REQUEST_CHANGES")


def test_merge_keeps_distinct_findings_with_same_title():
    a = "### MAJOR: missing test\n\n**Location:** `a.ts:1`\n\nVerdict: REQUEST_CHANGES\n"
    b = "### MAJOR: missing test\n\n**Location:** `b.ts:1`\n\nVerdict: REQUEST_CHANGES\n"
    merged = chunks.merge_reviews([a, b])
    assert merged.count("### MAJOR: missing test") == 2


def test_chunked_script_uses_15m_limit_smaller_chunks_and_hard_budget_prompt(tmp_path):
    import os
    import shutil
    import subprocess

    root = Path(__file__).resolve().parents[3]
    script_text = (root / ".github/scripts/review-chunked.sh").read_text()
    assert "limit=15m" in script_text
    assert "limit=30m" not in script_text
    assert "limit=12m" not in script_text
    assert "--target-bytes 25000 --max-chunks 6" in script_text

    work = tmp_path / "work"
    (work / ".github/scripts").mkdir(parents=True)
    shutil.copy(root / ".github/scripts/review-chunked.sh", work / ".github/scripts/")
    shutil.copy(root / ".github/scripts/review-chunks.py", work / ".github/scripts/")
    diff = "".join(file_diff(f"f{i}.ts", 30000) for i in range(3))
    (work / "pr.diff").write_text(diff)
    (work / "prompt.md").write_text("review")
    (work / "context.md").write_text("context")
    (work / "checklist.md").write_text("checklist")
    stub = tmp_path / "bin"
    stub.mkdir()
    capture = tmp_path / "capture.txt"
    (stub / "opencode").write_text(
        "#!/usr/bin/env bash\n"
        "printf '%s\\n' \"$*\" >> \"$STUB_CAPTURE\"\n"
        "echo 'No material findings.'; echo; echo 'Verdict: APPROVE'\n"
    )
    (stub / "opencode").chmod(0o755)
    env = dict(os.environ, PATH=f"{stub}:{os.environ['PATH']}", STUB_CAPTURE=str(capture))
    result = subprocess.run(
        ["bash", ".github/scripts/review-chunked.sh", "model", "title",
         "prompt.md", "pr.diff", "context.md", "checklist.md"],
        cwd=work, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0
    assert (work / "review.md").read_text().rstrip().endswith("Verdict: APPROVE")
    captured = capture.read_text()
    assert "Hard budget for this chunk: at most 8 tool calls" in captured
    assert "always ending with the Verdict line" in captured


def test_chunked_script_retries_failed_chunk_once_with_tighter_budget(tmp_path):
    import os
    import shutil
    import subprocess

    root = Path(__file__).resolve().parents[3]
    work = tmp_path / "work"
    (work / ".github/scripts").mkdir(parents=True)
    shutil.copy(root / ".github/scripts/review-chunked.sh", work / ".github/scripts/")
    shutil.copy(root / ".github/scripts/review-chunks.py", work / ".github/scripts/")
    diff = "".join(file_diff(f"f{i}.ts", 30000) for i in range(3))
    (work / "pr.diff").write_text(diff)
    (work / "prompt.md").write_text("review")
    (work / "context.md").write_text("context")
    (work / "checklist.md").write_text("checklist")
    stub = tmp_path / "bin"
    stub.mkdir()
    state = tmp_path / "state"
    state.mkdir()
    capture = tmp_path / "capture.txt"
    (stub / "opencode").write_text(
        "#!/usr/bin/env bash\n"
        "printf '%s\\n' \"$*\" >> \"$STUB_CAPTURE\"\n"
        "name=''\n"
        "for a in \"$@\"; do case \"$a\" in chunk-*.diff) name=\"$a\";; esac; done\n"
        "if ! mkdir \"$STUB_STATE/$name\" 2>/dev/null; then\n"
        "  echo 'No material findings.'; echo; echo 'Verdict: APPROVE'; exit 0\n"
        "fi\n"
        "echo boom >&2; exit 1\n"
    )
    (stub / "opencode").chmod(0o755)
    env = dict(os.environ, PATH=f"{stub}:{os.environ['PATH']}", STUB_CAPTURE=str(capture), STUB_STATE=str(state))
    result = subprocess.run(
        ["bash", ".github/scripts/review-chunked.sh", "model", "title",
         "prompt.md", "pr.diff", "context.md", "checklist.md"],
        cwd=work, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0
    assert (work / "review.md").read_text().rstrip().endswith("Verdict: APPROVE")
    captured = capture.read_text()
    assert "Retry: the previous attempt produced no Verdict line." in captured
    assert "at most 0 tool calls" in captured
    assert "no tools are available on this retry" in captured
    assert captured.count("--agent reviewer-notools") == 3
    assert captured.count("--agent reviewer ") == 3


def test_merge_conflicting_verdicts_request_changes_wins():
    review = "Verdict: REQUEST_CHANGES\n\nVerdict: APPROVE\n"
    assert chunks.merge_reviews([review]).rstrip().endswith("Verdict: REQUEST_CHANGES")


def test_chunked_script_single_chunk_writes_review_and_winner(tmp_path):
    import os
    import shutil
    import subprocess

    root = Path(__file__).resolve().parents[3]
    work = tmp_path / "work"
    (work / ".github/scripts").mkdir(parents=True)
    shutil.copy(root / ".github/scripts/review-chunked.sh", work / ".github/scripts/")
    shutil.copy(root / ".github/scripts/review-chunks.py", work / ".github/scripts/")
    (work / "pr.diff").write_text(file_diff("small.ts", 200))
    (work / "prompt.md").write_text("review")
    (work / "context.md").write_text("context")
    (work / "checklist.md").write_text("checklist")
    stub = tmp_path / "bin"
    stub.mkdir()
    (stub / "opencode").write_text(
        "#!/usr/bin/env bash\n"
        "echo 'No material findings.'; echo; echo 'Verdict: APPROVE'\n"
    )
    (stub / "opencode").chmod(0o755)
    env = dict(os.environ, PATH=f"{stub}:{os.environ['PATH']}")
    result = subprocess.run(
        ["bash", ".github/scripts/review-chunked.sh", "model", "title",
         "prompt.md", "pr.diff", "context.md", "checklist.md"],
        cwd=work, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "Verdict: APPROVE" in (work / "review.md").read_text()
    assert (work / "attempt-winner.txt").read_text().strip() == "model"


def test_chunked_script_single_tool_free_retry_recovers_empty_output(tmp_path):
    import os
    import shutil
    import subprocess

    root = Path(__file__).resolve().parents[3]
    work = tmp_path / "work"
    (work / ".github/scripts").mkdir(parents=True)
    shutil.copy(root / ".github/scripts/review-chunked.sh", work / ".github/scripts/")
    shutil.copy(root / ".github/scripts/review-chunks.py", work / ".github/scripts/")
    (work / "pr.diff").write_text(file_diff("small.ts", 200))
    (work / "prompt.md").write_text("review")
    (work / "context.md").write_text("context")
    (work / "checklist.md").write_text("checklist")
    stub = tmp_path / "bin"
    stub.mkdir()
    state = tmp_path / "state"
    state.mkdir()
    capture = tmp_path / "capture.txt"
    (stub / "opencode").write_text(
        "#!/usr/bin/env bash\n"
        "printf '%s\\n' \"$*\" >> \"$STUB_CAPTURE\"\n"
        "count=$(cat \"$STUB_STATE/count\" 2>/dev/null || echo 0)\n"
        "count=$((count + 1)); echo \"$count\" > \"$STUB_STATE/count\"\n"
        "if [ \"$count\" -lt 2 ]; then exit 0; fi\n"
        "echo 'No material findings.'; echo; echo 'Verdict: APPROVE'\n"
    )
    (stub / "opencode").chmod(0o755)
    env = dict(os.environ, PATH=f"{stub}:{os.environ['PATH']}", STUB_CAPTURE=str(capture), STUB_STATE=str(state))
    result = subprocess.run(
        ["bash", ".github/scripts/review-chunked.sh", "model", "title",
         "prompt.md", "pr.diff", "context.md", "checklist.md"],
        cwd=work, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "Verdict: APPROVE" in (work / "review.md").read_text()
    captured = capture.read_text()
    assert captured.count("--agent reviewer-notools") == 1


def test_chunked_script_empty_diff_approves_without_model(tmp_path):
    import os
    import shutil
    import subprocess

    root = Path(__file__).resolve().parents[3]
    work = tmp_path / "work"
    (work / ".github/scripts").mkdir(parents=True)
    shutil.copy(root / ".github/scripts/review-chunked.sh", work / ".github/scripts/")
    shutil.copy(root / ".github/scripts/review-chunks.py", work / ".github/scripts/")
    (work / "pr.diff").write_text("")
    (work / "prompt.md").write_text("review")
    (work / "context.md").write_text("context")
    (work / "checklist.md").write_text("checklist")
    stub = tmp_path / "bin"
    stub.mkdir()
    (stub / "opencode").write_text("#!/usr/bin/env bash\nexit 1\n")
    (stub / "opencode").chmod(0o755)
    env = dict(os.environ, PATH=f"{stub}:{os.environ['PATH']}")
    result = subprocess.run(
        ["bash", ".github/scripts/review-chunked.sh", "model", "title",
         "prompt.md", "pr.diff", "context.md", "checklist.md"],
        cwd=work, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "Verdict: APPROVE" in (work / "review.md").read_text()
    assert (work / "attempt-winner.txt").read_text().strip() == "model"
