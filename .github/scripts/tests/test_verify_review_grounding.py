"""Unit tests for .github/scripts/verify-review-grounding.py.

The grounding verifier is the anti-hallucination gate of the opencode-review
workflow. A finding whose quote is in the cited file stays in the main list.
A finding whose file or lines cannot be matched is posted in full under the
unverified heading, with the location the model cited and any best-guess
file. These tests pin that split so a regex regression cannot hide a finding.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

SCRIPTS_DIR = Path(__file__).resolve().parent.parent


def load_verifier():
    """Load verify-review-grounding.py as a module (its name has dashes)."""
    path = SCRIPTS_DIR / "verify-review-grounding.py"
    spec = importlib.util.spec_from_file_location("verify_review_grounding", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def verifier():
    return load_verifier()


@pytest.fixture()
def repo(tmp_path, monkeypatch):
    """A fake checkout with one file the findings can cite."""
    target = tmp_path / "apps" / "web" / "lib" / "thing.ts"
    target.parent.mkdir(parents=True)
    target.write_text(
        "export function thing() {\n"
        "  return 42;\n"
        "}\n",
        encoding="utf-8",
    )
    monkeypatch.chdir(tmp_path)
    return tmp_path


def run_main(
    verifier,
    monkeypatch,
    capsys,
    review_text: str | bytes,
    tmp_path,
    extra_args: list[str] | None = None,
):
    src = tmp_path / "review.md"
    dst = tmp_path / "review.verified.md"
    if isinstance(review_text, bytes):
        src.write_bytes(review_text)
    else:
        src.write_text(review_text, encoding="utf-8")
    argv = ["verify-review-grounding.py", str(src), str(dst)]
    if extra_args:
        argv.extend(extra_args)
    monkeypatch.setattr(sys, "argv", argv)
    rc = verifier.main()
    out = capsys.readouterr().out
    return rc, dst.read_text(encoding="utf-8"), out


GROUNDED_FINDING = """\
## Review

### MINOR: magic number

**Location:** apps/web/lib/thing.ts:2

```ts
  return 42;
```

Some explanation.
"""


def test_grounded_finding_is_kept(verifier, repo, tmp_path, monkeypatch, capsys):
    rc, published, _ = run_main(verifier, monkeypatch, capsys, GROUNDED_FINDING, tmp_path)
    assert rc == 0
    assert "### MINOR: magic number" in published
    assert "**Location:** apps/web/lib/thing.ts:2-2" in published
    assert "corrected" not in published
    assert "Verdict: REQUEST_CHANGES" in published
    assert "No material findings." not in published


def test_wrong_line_numbers_are_reanchored(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING.replace("apps/web/lib/thing.ts:2", "apps/web/lib/thing.ts:99")
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: magic number" in published
    assert "**Location:** apps/web/lib/thing.ts:2-2" in published
    assert "_Line numbers corrected from 99._" in published
    for line in published.splitlines():
        if line.startswith("**Location:**"):
            assert "corrected" not in line


def test_quote_missing_from_file_posts_approve_with_unverified_note(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING.replace("return 42;", "return 99;")
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert verifier.NOT_REVIEWED_MARKER not in published
    assert (
        "1 unverified finding(s) were produced but none could be grounded"
        in published
    )
    assert "Verdict: APPROVE" in published
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "MINOR: magic number" in published
    assert "**Location:** apps/web/lib/thing.ts:2\n" in published
    assert "**Location:** apps/web/lib/thing.ts:2-2" not in published
    assert "return 99;" in published
    assert "Some explanation." in published
    assert "Best guess: `apps/web/lib/thing.ts`" in published


def test_nothing_material_review_published_as_is(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = "Nothing material is wrong with this PR.\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published == review


def test_free_model_section_headings_are_not_findings(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    """OpenCode free models often use ### Section N instead of ### CRITICAL:."""
    review = """\
## OpenCode review — abc1234

### Section 1: Telemetry, logs and alerts
No issues.

### Section 2: Edge cases
Looks fine.

Verdict: APPROVE
"""
    rc, published, out = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published == review
    assert "no findings" in out


@pytest.mark.parametrize(
    "verdict_line",
    [
        "### Verdict: REQUEST_CHANGES",
        "> Verdict: REQUEST_CHANGES",
        "## Verdict: REQUEST_CHANGES",
        "> - Verdict: REQUEST_CHANGES",
    ],
)
def test_heading_or_blockquote_verdict_is_normalized_without_findings(
    verifier, repo, tmp_path, monkeypatch, capsys, verdict_line
):
    review = f"## OpenCode review — abc1234\n\nNothing material.\n\n{verdict_line}\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "REQUEST_CHANGES" not in published
    assert "Verdict: APPROVE" in published


@pytest.mark.parametrize(
    "verdict_line",
    [
        "Verdict: REQUEST CHANGES",
        "Verdict: REQUESTED_CHANGES",
        "### Verdict: REQUEST CHANGES",
        "> Verdict: REQUESTED CHANGES",
    ],
)
def test_spelled_out_blocking_verdict_is_normalized_without_findings(
    verifier, repo, tmp_path, monkeypatch, capsys, verdict_line
):
    review = f"## OpenCode review — abc1234\n\nNothing material.\n\n{verdict_line}\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "CHANGES" not in published
    assert "Verdict: APPROVE" in published


@pytest.mark.parametrize(
    "verdict_line",
    [
        "### Verdict: REQUEST_CHANGES",
        "> Verdict: REQUEST_CHANGES",
    ],
)
def test_heading_or_blockquote_verdict_tail_is_recomputed_with_findings(
    verifier, repo, tmp_path, monkeypatch, capsys, verdict_line
):
    review = GROUNDED_FINDING + f"\n{verdict_line}\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: magic number" in published
    assert "Verdict: REQUEST_CHANGES" in published
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1


def test_grounded_finding_with_model_approve_requests_changes(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING + "\nNo material findings.\n\nVerdict: APPROVE\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: magic number" in published
    assert "No material findings." not in published
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert published.count("Verdict:") == 1


def test_unverified_only_review_drops_no_material_findings_line(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = (
        GROUNDED_FINDING.replace("return 42;", "return 99;")
        + "\nNo material findings.\n\nVerdict: APPROVE\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "No material findings." not in published
    assert published.rstrip().endswith("Verdict: APPROVE")


def test_unparseable_findings_format_is_not_published(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = """\
## MAJOR: SQL injection

**Location:** apps/web/lib/thing.ts:2

```ts
  return 42;
```
"""
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 1
    assert published.startswith(verifier.NOT_REVIEWED_MARKER)
    assert "Review format error" in published
    assert "Verdict: NOT REVIEWED" in published
    assert "Treat this PR as NOT reviewed" in published
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "## MAJOR: SQL injection" in published
    assert "### MAJOR: SQL injection" not in published
    assert "**Location:** apps/web/lib/thing.ts:2" in published
    assert "return 42;" in published


def test_heading_inside_quoted_fence_does_not_split_finding(
    verifier, tmp_path, monkeypatch, capsys
):
    doc = tmp_path / "docs" / "notes.md"
    doc.parent.mkdir(parents=True)
    doc.write_text("# Title\n\n### Sub section\n\nBody text.\n", encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    review = """\
### MINOR: stale docs

**Location:** docs/notes.md:1-5

```md
# Title

### Sub section

Body text.
```
"""
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.count("### MINOR: stale docs") == 1
    assert "### Sub section" in published


def test_non_utf8_review_does_not_crash(verifier, repo, tmp_path, monkeypatch, capsys):
    rc, published, _ = run_main(
        verifier, monkeypatch, capsys, b"### MINOR: x\n\xff\xfe invalid\n", tmp_path
    )
    assert rc == 0
    assert isinstance(published, str)
    assert verifier.NOT_REVIEWED_MARKER not in published
    assert "Verdict: APPROVE" in published
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "### MINOR: x" in published


def test_parse_location_variants(verifier):
    parse = verifier.parse_location
    assert parse("`a/b.py:3-9`") == ("a/b.py", 3, 9)
    assert parse("a/b.py#L3-L9") == ("a/b.py", 3, 9)
    assert parse("'a/b.py:4'.") == ("a/b.py", 4, 4)
    assert parse("[x](a/b.py:5-6)") == ("a/b.py", 5, 6)
    assert parse("PR") == ("PR", None, None)
    assert parse("a/b.py:3-9 _Line numbers corrected from 1._") == ("a/b.py", 3, 9)


def test_backticked_location_is_kept_and_reanchored(verifier, tmp_path, monkeypatch, capsys):
    quote = '                        "response_body": (exc.response_body or "")[:500],'
    source = ("\n" * 55) + quote + "\n"
    package = tmp_path / "pkg"
    package.mkdir()
    (package / "mod.py").write_text(source, encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    review = (
        "Looking at the PR diff, I found one issue.\n\n"
        "### CRITICAL: Raw provider response body leaked to PostHog\n"
        "**Location:** `pkg/mod.py:61-66`\n"
        "```python\n"
        f"{quote}\n"
        "```\n"
        "Fix: scrub it.\n\n"
        "Verdict: REQUEST_CHANGES\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "MINOR: Raw provider response body" in published
    assert "sem prova dupla" in published
    assert "**Location:** pkg/mod.py:56-56" in published
    assert "corrected from 61" in published
    assert "Verdict: REQUEST_CHANGES" in published
    assert "Verdict: APPROVE" not in published
    assert "Looking at the PR diff" not in published
    for line in published.splitlines():
        if line.startswith("**Location:**"):
            assert "corrected" not in line


def test_pr224_heading_reanchors_onto_line_206(verifier, tmp_path, monkeypatch, capsys):
    """The finding OpenCode actually wrote on PR #224.

    Location was wrapped in backticks and cited a diff hunk (61-66). The
    quote is the response_body line, which sits on line 206 of task_publish.py
    at f470bb9. A padded fixture keeps that line number stable in CI when the
    commit is not in the clone.
    """
    quote = '                        "response_body": (exc.response_body or "")[:500],'
    repo = tmp_path / "checkout"
    target = repo / "apps" / "engine" / "app" / "services" / "task_publish.py"
    target.parent.mkdir(parents=True)
    sha = "f470bb9f7626dd923ad219c110793d318b6ee279"
    real = _git_show(sha, "apps/engine/app/services/task_publish.py")
    if real is None:
        text = ("\n" * 205) + quote + "\n"
    else:
        text = real
        assert text.splitlines()[205] == quote
    target.write_text(text, encoding="utf-8")
    monkeypatch.chdir(repo)
    review = (
        "Looking at the PR diff, the model reported this.\n\n"
        "### CRITICAL: Raw provider response body leaked to PostHog without secret scrubbing\n"
        "**Location:** `apps/engine/app/services/task_publish.py:61-66`\n"
        "```python\n"
        f"{quote}\n"
        "```\n"
        "Scrub the body before track_event.\n\n"
        "Verdict: REQUEST_CHANGES\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "task_publish.py:206-206" in published
    assert "corrected from 61" in published
    assert "Raw provider response body leaked to PostHog without secret scrubbing" in published
    assert "Looking at the PR diff" not in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_path_traversal_finding_posts_approve_with_unverified_note(
    verifier, tmp_path, monkeypatch, capsys
):
    monkeypatch.chdir(tmp_path)
    review = "### MINOR: x\n**Location:** ../etc/passwd:1\n```\nroot\n```\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "escapes checkout" in published
    assert verifier.NOT_REVIEWED_MARKER not in published
    assert "Verdict: APPROVE" in published
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "**Location:** ../etc/passwd:1" in published
    assert "```\nroot\n```" in published
    assert "Best guess: none" in published


def test_partial_drop_stays_green_and_lists_the_drop(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = (
        GROUNDED_FINDING
        + "\n### MAJOR: missing file\n**Location:** nope/missing.py:1-2\n```python\nx = 1\n```\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: magic number" in published
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "<details>" not in published
    assert "MAJOR: missing file" in published
    assert "**Location:** nope/missing.py:1-2" in published
    assert "x = 1" in published
    assert verifier.NOT_REVIEWED_MARKER not in published
    assert published.index("### MINOR: magic number") < published.index(
        verifier.UNVERIFIED_SECTION_HEADING
    )
    assert published.index(verifier.UNVERIFIED_SECTION_HEADING) < published.index(
        "### MAJOR: missing file"
    )
    assert "Verdict: REQUEST_CHANGES" in published


def test_fuzzy_wrapped_path_with_matching_quote_stays_in_the_main_list(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING.replace(
        "**Location:** apps/web/lib/thing.ts:2",
        "**Location:** `./apps/web/lib/thing.ts:2`,",
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "**Location:** apps/web/lib/thing.ts:2-2" in published
    assert verifier.UNVERIFIED_SECTION_HEADING not in published
    assert "### MINOR: magic number" in published


def test_basename_match_grounds_the_finding(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    files = tmp_path / "pr-files.txt"
    files.write_text("apps/web/lib/thing.ts\n", encoding="utf-8")
    review = GROUNDED_FINDING.replace(
        "**Location:** apps/web/lib/thing.ts:2",
        "**Location:** thing.ts:2",
    )
    rc, published, _ = run_main(
        verifier,
        monkeypatch,
        capsys,
        review,
        tmp_path,
        extra_args=["--files", str(files)],
    )
    assert rc == 0
    assert "**Location:** apps/web/lib/thing.ts:2-2" in published
    assert verifier.PATH_RESOLVED_NOTE in published
    assert "corrected" not in published
    assert verifier.UNVERIFIED_SECTION_HEADING not in published


def test_basename_guess_stays_unverified_when_the_quote_is_absent(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    files = tmp_path / "pr-files.txt"
    files.write_text("apps/web/lib/thing.ts\n", encoding="utf-8")
    review = GROUNDED_FINDING.replace(
        "**Location:** apps/web/lib/thing.ts:2",
        "**Location:** thing.ts:9",
    ).replace("return 42;", "return 99;")
    rc, published, _ = run_main(
        verifier,
        monkeypatch,
        capsys,
        review,
        tmp_path,
        extra_args=["--files", str(files)],
    )
    assert rc == 0
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "**Location:** thing.ts:9" in published
    assert "**Location:** apps/web/lib/thing.ts" not in published
    assert "return 99;" in published
    assert "Some explanation." in published
    assert (
        "Best guess: `apps/web/lib/thing.ts` (unique basename match among changed files)."
        in published
    )
    assert "MINOR: magic number" in published


def test_ambiguous_basename_is_not_a_guess(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    files = tmp_path / "pr-files.txt"
    files.write_text("apps/a/thing.ts\napps/b/thing.ts\n", encoding="utf-8")
    review = GROUNDED_FINDING.replace(
        "**Location:** apps/web/lib/thing.ts:2",
        "**Location:** thing.ts:2",
    )
    rc, published, _ = run_main(
        verifier,
        monkeypatch,
        capsys,
        review,
        tmp_path,
        extra_args=["--files", str(files)],
    )
    assert rc == 0
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "**Location:** thing.ts:2" in published
    assert "Best guess: none. More than one changed file shares that basename." in published
    assert "apps/a/thing.ts" not in published
    assert "apps/b/thing.ts" not in published
    assert "**Location:** apps/web/lib/thing.ts:2-2" not in published


DOUBLE_PROOF_FINDING = """\
## OpenCode review — abc1234

### CRITICAL: caller ignores the scrub contract

**Location:** apps/web/lib/thing.ts:1

```ts
export function thing() {
```

**Definition:** apps/web/lib/callee.ts:1-3

```ts
export function scrubbed(value: string) {
  return value.trim();
}
```

The caller passes raw text where the definition requires scrubbed input.

Verdict: REQUEST_CHANGES
"""


@pytest.fixture()
def repo_with_callee(repo):
    callee = repo / "apps" / "web" / "lib" / "callee.ts"
    callee.write_text(
        "export function scrubbed(value: string) {\n"
        "  return value.trim();\n"
        "}\n",
        encoding="utf-8",
    )
    return repo


def test_critical_with_double_proof_keeps_severity_and_blocks(
    verifier, repo_with_callee, tmp_path, monkeypatch, capsys
):
    rc, published, _ = run_main(
        verifier, monkeypatch, capsys, DOUBLE_PROOF_FINDING, tmp_path
    )
    assert rc == 0
    assert "### CRITICAL: caller ignores the scrub contract" in published
    assert "sem prova dupla" not in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_proven_finding_raises_the_flag_at_the_top(
    verifier, repo_with_callee, tmp_path, monkeypatch, capsys
):
    rc, published, _ = run_main(
        verifier, monkeypatch, capsys, DOUBLE_PROOF_FINDING, tmp_path
    )
    assert rc == 0
    assert published.splitlines()[0] == "⚑ proven findings: 1"
    assert "Verdict: REQUEST_CHANGES" in published


def test_two_proven_findings_are_counted_in_the_flag(
    verifier, repo_with_callee, tmp_path, monkeypatch, capsys
):
    one = DOUBLE_PROOF_FINDING.replace("Verdict: REQUEST_CHANGES\n", "")
    two = one.replace(
        "### CRITICAL: caller ignores the scrub contract",
        "### MAJOR: second caller ignores the scrub contract",
    )
    rc, published, _ = run_main(
        verifier, monkeypatch, capsys, one + "\n" + two + "\nVerdict: REQUEST_CHANGES\n", tmp_path
    )
    assert rc == 0
    assert published.splitlines()[0] == "⚑ proven findings: 2"


def test_demoted_finding_raises_no_flag(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = DOUBLE_PROOF_FINDING.replace("### CRITICAL:", "### MAJOR:").replace(
        "**Definition:** apps/web/lib/callee.ts:1-3\n\n```ts\nexport function scrubbed(value: string) {\n  return value.trim();\n}\n```\n\n",
        "",
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "⚑ proven findings" not in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_grounded_minor_raises_no_flag(verifier, repo, tmp_path, monkeypatch, capsys):
    rc, published, _ = run_main(verifier, monkeypatch, capsys, GROUNDED_FINDING, tmp_path)
    assert rc == 0
    assert "⚑ proven findings" not in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_major_without_double_proof_is_demoted_and_still_blocks(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = DOUBLE_PROOF_FINDING.replace("### CRITICAL:", "### MAJOR:").replace(
        "**Definition:** apps/web/lib/callee.ts:1-3\n\n```ts\nexport function scrubbed(value: string) {\n  return value.trim();\n}\n```\n\n",
        "",
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: caller ignores the scrub contract" in published
    assert "sem prova dupla" in published
    assert "Verdict: REQUEST_CHANGES" in published
    assert "Verdict: APPROVE" not in published


def test_suggested_fix_fence_is_not_double_proof(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = DOUBLE_PROOF_FINDING.replace("### CRITICAL:", "### MAJOR:").replace(
        "**Definition:** apps/web/lib/callee.ts:1-3\n\n```ts\nexport function scrubbed(value: string) {\n  return value.trim();\n}\n```\n\nThe caller passes raw text where the definition requires scrubbed input.",
        "The caller passes raw text.\nSuggested fix:\n```ts\nexport function scrubbed(value: string) {\n  return value.trim();\n}\n```",
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: caller ignores the scrub contract" in published
    assert "sem prova dupla" in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_repeated_call_site_quote_is_not_double_proof(
    verifier, repo_with_callee, tmp_path, monkeypatch, capsys
):
    review = DOUBLE_PROOF_FINDING.replace(
        "```ts\nexport function scrubbed(value: string) {\n  return value.trim();\n}\n```",
        "```ts\nexport function thing() {\n```",
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: caller ignores the scrub contract" in published
    assert "sem prova dupla" in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_all_unverified_review_verdict_becomes_approve(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING.replace("return 42;", "return 99;") + "\nVerdict: REQUEST_CHANGES\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert verifier.NOT_REVIEWED_MARKER not in published
    assert (
        "1 unverified finding(s) were produced but none could be grounded"
        in published
    )
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "Verdict: APPROVE" in published
    assert "Verdict: REQUEST_CHANGES" not in published


def test_all_unverified_noncanonical_verdict_line_becomes_approve(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    base = GROUNDED_FINDING.replace("return 42;", "return 99;")
    for bad_tail in ("**Verdict: REQUEST_CHANGES**", "Verdict: REQUEST_CHANGES (model note)"):
        review = base + f"\n{bad_tail}\n"
        rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
        assert rc == 0
        assert published.rstrip().endswith("Verdict: APPROVE")
        assert "REQUEST_CHANGES" not in published


def test_grounded_review_bold_verdict_line_is_recomputed(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING + "\n**Verdict: APPROVE**\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1


def test_grounded_review_noted_verdict_line_is_recomputed(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING + "\nVerdict: APPROVE (model note)\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1


def test_prose_only_review_verdict_is_normalized_to_approve(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = "I reviewed the diff and something feels off.\n\nVerdict: REQUEST_CHANGES\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "something feels off" in published
    assert published.rstrip().endswith("Verdict: APPROVE")
    assert "REQUEST_CHANGES" not in published

    review = "Prose only again.\n\nVerdict: request_changes\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: APPROVE")
    assert "request_changes" not in published

    review = "Prose only a third time.\n\n***Verdict: REQUEST_CHANGES***\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: APPROVE")
    assert "REQUEST_CHANGES" not in published


def test_bullet_prefixed_verdict_lines_are_derived_not_copied(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = "Prose only, listed verdict.\n\n- Verdict: REQUEST_CHANGES\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: APPROVE")
    assert "REQUEST_CHANGES" not in published

    review = GROUNDED_FINDING + "\n- Verdict: APPROVE\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1

    review = (
        GROUNDED_FINDING.replace("return 42;", "return 99;")
        + "\n* Verdict: REQUEST_CHANGES\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: APPROVE")
    assert "REQUEST_CHANGES" not in published


def test_star_wrapped_verdict_token_is_derived_not_copied(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = "Prose only, wrapped verdict token.\n\n**Verdict**: REQUEST_CHANGES\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: APPROVE")
    assert "REQUEST_CHANGES" not in published

    review = GROUNDED_FINDING + "\n**Verdict**: APPROVE\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1


def test_triple_star_verdict_line_is_routed_to_the_tail(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING + "\n***Verdict: APPROVE***\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1


def test_grounded_findings_without_model_verdict_get_derived_verdict(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    rc, published, _ = run_main(verifier, monkeypatch, capsys, GROUNDED_FINDING, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")


def test_mixed_canonical_and_noted_verdict_lines_collapse_to_derived(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = (
        GROUNDED_FINDING
        + "\nVerdict: REQUEST_CHANGES (model note)\n\nVerdict: REQUEST_CHANGES\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published
    assert published.count("Verdict:") == 1


def test_proven_critical_overrides_noted_model_approve(
    verifier, repo_with_callee, tmp_path, monkeypatch, capsys
):
    review = DOUBLE_PROOF_FINDING.replace(
        "Verdict: REQUEST_CHANGES", "Verdict: APPROVE (model note)"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert published.rstrip().endswith("Verdict: REQUEST_CHANGES")
    assert "Verdict: APPROVE" not in published


def test_model_approve_is_overridden_by_proven_critical(
    verifier, repo_with_callee, tmp_path, monkeypatch, capsys
):
    review = DOUBLE_PROOF_FINDING.replace(
        "Verdict: REQUEST_CHANGES", "Verdict: APPROVE"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "Verdict: REQUEST_CHANGES" in published
    assert "Verdict: APPROVE" not in published


def test_unverified_critical_is_listed_while_grounded_finding_requests_changes(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = (
        GROUNDED_FINDING
        + "\n### CRITICAL: invented leak\n**Location:** nope/missing.py:1-2\n```python\nx = 1\n```\n"
        + "\nVerdict: REQUEST_CHANGES\n"
    )
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert verifier.UNVERIFIED_SECTION_HEADING in published
    assert "CRITICAL: invented leak" in published
    assert "Verdict: REQUEST_CHANGES" in published


def test_minor_only_review_verdict_recomputed_to_request_changes(
    verifier, repo, tmp_path, monkeypatch, capsys
):
    review = GROUNDED_FINDING + "\nVerdict: APPROVE\n"
    rc, published, _ = run_main(verifier, monkeypatch, capsys, review, tmp_path)
    assert rc == 0
    assert "### MINOR: magic number" in published
    assert "Verdict: REQUEST_CHANGES" in published
    assert "Verdict: APPROVE" not in published


def test_review_prompts_require_english():
    review_dir = SCRIPTS_DIR.parent / "review"
    required = "Write the entire review in English."
    for name in (
        "review-prompt.md",
        "review-checklist.md",
        "review-instructions.md",
    ):
        text = (review_dir / name).read_text(encoding="utf-8")
        assert required in text, name


def test_review_verdict_has_no_approve_with_nits():
    review_dir = SCRIPTS_DIR.parent / "review"
    text = (review_dir / "review-prompt.md").read_text(encoding="utf-8")
    assert "APPROVE_WITH_NITS" not in text
    assert "Verdict: APPROVE | REQUEST_CHANGES" in text


def _git_show(sha: str, path: str) -> str | None:
    import subprocess

    probe = subprocess.run(
        ["git", "cat-file", "-e", f"{sha}^{{commit}}"],
        cwd=Path(__file__).resolve().parents[3],
        capture_output=True,
    )
    if probe.returncode != 0:
        return None
    shown = subprocess.run(
        ["git", "show", f"{sha}:{path}"],
        cwd=Path(__file__).resolve().parents[3],
        capture_output=True,
        text=True,
    )
    if shown.returncode != 0:
        return None
    return shown.stdout
