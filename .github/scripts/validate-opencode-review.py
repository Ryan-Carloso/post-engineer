"""Structural validation for .github/workflows/opencode-review.yml.

Run: python3 .github/scripts/validate-opencode-review.py

Guards the design decisions of the PR review workflow:
- Muse Ember 1.1 is the primary reviewer (owner decision 2026-12-30): when MUSE_AUTH_JSON (the owner's Muse subscription auth.json, restored on the runner for the Muse CLI only — never a META_API_KEY, which would not bill the subscription) is set, the Muse review runs first, passes the same grounding pipeline as any review, and its grounded output is the posted review; a missing secret logs the name and Muse is skipped. The auth.json is the Muse CLI's own login file: only Muse-path steps (restore, token masking, Muse output scrubbing) may parse it — shared steps and the OpenCode configuration never touch it and register no Muse/meta provider
- OpenCode is the fallback only: its install/configure/review steps run solely when the Muse review produced no grounded review (no secret, script error, timeout, or a grounding failure — a NOT REVIEWED Muse output never counts as success); inside the fallback, the OpenCode Go model (Iceman) reviews in parallel chunks and the free race runs only after a total chunked failure
- direct `opencode run` (no --standalone flag), no third-party wrapper
- static model chain in REVIEW_MODELS: OpenCode free models via the built-in provider (never redefined as openai-compatible), configured models declare full capabilities
- the job always runs; the OpenCode Go fallback runs only when OPENCODE_GO_API_KEY is set and its absence is logged, never faked; the primary model is never beaten by a reserve; Go fallback always reviews in parallel chunks (race produced 0 bytes/timeout); the free race runs only without the Go key or after the chunked fallback (tool-free chunk retry included) produced no verdict at all
- both keys masked in logs and scrubbed from review.md before the comment is posted; a new PR comment per push, never updated in place (header carries head SHA and names the reviewer that produced the verdict)
- least-privilege permissions, superseded-run cancellation; .env* cleanup before the agent runs (real secrets are gitignored and never committed)
- the checklist carries only classes no deterministic check proves; a CRITICAL/MAJOR needs double proof or the grounding verifier demotes it to MINOR, and any grounded finding (MINOR included) yields REQUEST_CHANGES; the rubric is attached to every run; Muse chunk 15m, chunk 15m, one 10m retry, job 60m
- the LLM review is advisory (tribunal 2026-12-27): its steps are continue-on-error, its verdict and failure modes are logged but never fail the job, proven CRITICAL/MAJOR findings raise the ⚑ flag in the comment, and only the deterministic mechanical checks fail the job
- the Groq model joins the free race only when GROQ_API_KEY is set; a missing key logs the secret name and skips the contestant, never fails the review; the groq provider stays built-in, never redefined
- the AI secrets are secrets of the `ai-review` environment, never repository secrets (#1459): the job declares `environment: ai-review` so only this job can read them, and the workflow stays on `pull_request`, never `pull_request_target`, for secrets
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

import yaml

WORKFLOW = Path(__file__).resolve().parent.parent / "workflows" / "opencode-review.yml"
RACE_SCRIPT = Path(__file__).resolve().parent / "review-race.sh"
REVIEW_DIR = Path(__file__).resolve().parent.parent / "review"
PROMPT = REVIEW_DIR / "review-prompt.md"
NOTOOLS_PROMPT = REVIEW_DIR / "review-prompt-notools.md"

FAILURES: list[str] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    status = "ok" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" -- {detail}" if detail and not condition else ""))
    if not condition:
        FAILURES.append(name)


def main() -> int:
    text = WORKFLOW.read_text()
    race = RACE_SCRIPT.read_text()
    chunked = (Path(__file__).resolve().parent / "review-chunked.sh").read_text()
    doc = yaml.safe_load(text)

    triggers = doc.get(True, {}).get("pull_request", {}).get("types", [])
    for event in ("opened", "synchronize", "reopened", "ready_for_review"):
        check(f"trigger includes pull_request:{event}", event in triggers)

    uses = re.findall(r"^\s*uses:\s*(\S+)", text, re.M)
    check("no anomalyco/opencode action", not any("anomalyco/opencode" in u for u in uses))
    check(
        "only first-party actions used",
        all(u.startswith("actions/") for u in uses),
        f"uses={uses}",
    )
    check(
        "no floating opencode.ai/install script",
        "opencode.ai/install" not in text,
        "install must be a pinned, checksum-verified release artifact",
    )
    check("pinned OPENCODE_VERSION set", "OPENCODE_VERSION:" in text)
    check("pinned OPENCODE_SHA256 set", "OPENCODE_SHA256:" in text)
    check("release checksum verified before use", "sha256sum -c" in text)
    check(
        "installs from official sst/opencode releases",
        "github.com/sst/opencode/releases/download" in text,
    )
    check("the race script uses `opencode run`", "opencode run" in race)
    check(
        "opencode runs only inside the guarded review scripts",
        "opencode run" not in "\n".join(
            line for line in text.splitlines() if not line.lstrip().startswith("#")
        )
        and text.count(".github/scripts/review-race.sh .github/review/") == 1
        and '"reviewer"' in chunked and '"reviewer-notools"' in chunked
        and "< /dev/null" in chunked
        and "Falling back to default agent" in chunked,
        "every opencode invocation must go through a guarded script",
    )
    check(
        "does not use a `--standalone` flag",
        "opencode --standalone run" not in text and "opencode run --standalone" not in text,
    )
    check(
        "api key built from env placeholder",
        '"{env:%s}" % key_var' in text,
        "provider apiKey must be built as {env:<KEY_VAR>} from the key variable",
    )
    check(
        "providers map to their own key variable",
        '"opencode-go": ("OpenCode Go", "https://opencode.ai/zen/go/v1", "OPENCODE_GO_API_KEY")' in text
        and '"openrouter": ("OpenRouter", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY")' in text,
        "each provider must map to its own key variable",
    )
    check("built-in opencode provider is not redefined", '"opencode": (' not in text and "https://opencode.ai/zen/v1" not in text, "free-tier models only run inside OpenCode; a generic openai-compatible redefinition gets Invalid credential")
    check("review models declare their capabilities", all(s in text for s in ('"reasoning": True', '"tool_call": True', '"interleaved": {"field": "reasoning_content"}', '"limit": {"context": 1048576, "output": 131072}')), "undeclared capabilities resolve unavailable: reasoning_content drops from tool history and the output limit is 0")
    check("OpenCode Go endpoint configured", "https://opencode.ai/zen/go/v1" in text)
    check(
        "no Mistral or Modal reviewer remains",
        not any(x in text.lower() for x in ("mistral", "vibe")) and re.search(r"\bmodal\b", text.lower()) is None,
        "the reviewer is Muse primary with the OpenCode Go plus free race fallback",
    )
    check(
        "OPENCODE_ZEN_API_KEY masked and scrubbed",
        "::add-mask::${OPENCODE_ZEN_API_KEY}" in text
        and "OPENCODE_ZEN_API_KEY" in text[text.index("Scrub secrets from review output") :],
    )
    check("no ZHIPU_API_KEY references", "ZHIPU_API_KEY" not in text)
    chain_match = re.search(r"^  REVIEW_MODELS: \$\{\{ vars\.REVIEW_MODELS \|\| '([^']+)' \}\}$", text, re.M)
    chain = chain_match.group(1).split(",") if chain_match else []
    check(
        "REVIEW_MODELS default races free models across two providers",
        chain
        == [
            "opencode/deepseek-v4.1-flash-free",
            "opencode/flint-v1.1-free",
            "opencode/nemotron-3.5-lightning-free",
            "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
        ],
        f"chain={chain}",
    )
    check(
        "no OPENROUTER_MODEL paid z-ai default",
        "OPENROUTER_MODEL: z-ai/glm-5.3-flash" not in text,
    )
    check(
        "OpenRouter endpoint configured",
        "https://openrouter.ai/api/v1" in text,
    )
    check(
        "OpenRouter provider uses openai-compatible package",
        text.count('"npm": "@ai-sdk/openai-compatible"') >= 1,
        "the openrouter provider must use the openai-compatible package",
    )
    check(
        "no runtime model discovery",
        "select-review-models.py" not in text
        and "model-preferences.json" not in text
        and "review-model-chain.json" not in text,
        "the chain is the static REVIEW_MODELS list",
    )
    check(
        "the race reads attempts from REVIEW_MODELS",
        '"PR #$PR_NUMBER review" attempt "$REVIEW_MODELS"' in text,
    )
    check(
        "free-model banner matches free ids",
        '[[ "$1" == *-free || "$1" == *:free || "$1" == groq/* ]]' in text,
    )
    check(
        "opencode run closes stdin",
        "< /dev/null" in race,
        "non-interactive review must not read from stdin",
    )
    check(
        "the race starts every model in parallel",
        'for i in "${!attempts[@]}"; do' in race
        and 'start_attempt "$i" "${attempts[$i]}"' in race
        and race.find('start_attempt "$i"') < race.find("while [ -z \"$chosen\" ]"),
        "a hung free model must not delay the others",
    )
    check(
        "the race stops the losing attempts",
        'kill -- "-$(cat "$prefix-$i.pid")"' in race
        and 'setsid timeout "$limit" opencode run' in race,
    )
    check(
        "parallel attempts use separate OpenCode data dirs",
        'XDG_DATA_HOME="$work_root/opencode-$prefix-$i/data"' in race,
    )
    check(
        "each race attempt is capped at 12m",
        race.count("opencode run \\") == 1
        and race.count("local limit=12m") == 1
        and 'start_attempt "$i" "${attempts[$i]}" "$limit"' in race,
        "a working review finishes in under 10 minutes; a hung model must not hold the job longer",
    )
    check(
        "the primary model gets a bounded head start",
        "REVIEW_PRIMARY_MODEL: opencode-go/iceman-contributor-free" in text
        and 'head_start="${REVIEW_HEAD_START_SECONDS:-480}"' in race
        and 'first_timeout="${REVIEW_FIRST_TIMEOUT:-20m}"' in race,
    )
    check(
        "the go primary model thinks high",
        'model_options = {"opencode-go": {"reasoningEffort": "high"}}' in text,
        "user decision 2026-12-14: thinking HIGH for the OpenCode Go reviewer",
    )
    race_section = text.split("Run OpenCode review (fallback)", 1)[1]
    check("the Go primary always reviews in parallel chunks, never a partial verdict",
          'if [ -n "${OPENCODE_GO_API_KEY:-}" ]; then' in race_section
          and '.github/scripts/review-chunked.sh "$REVIEW_PRIMARY_MODEL"' in race_section
          and all(v not in race_section for v in ("diff_bytes", "diff_lines", "diff_files"))
          and "--target-bytes 25000 --max-chunks 6" in chunked and "limit=15m" in chunked and "limit=30m" not in chunked and "limit=12m" not in chunked and "at most $budget tool calls" in chunked and "Retry: the previous attempt produced no Verdict line" in chunked
          and "for attempt in 1; do" in chunked and '"10m" "0" "reviewer-notools"' in chunked
          and "no partial verdict will be posted" in chunked and '"reviewer-notools"' in chunked and "no tools are available on this retry" in chunked
          and "< /dev/null" in chunked and "Falling back to default agent" in chunked)
    check("test diffs are summarized before the model diff is measured or reviewed",
          "python3 .github/scripts/review-model-diff.py pr.diff > pr.diff.model" in text
          and text.index("review-model-diff.py pr.diff") < text.index("MAX_BYTES=200000")
          and text.index("review-model-diff.py pr.diff") < text.index("review-chunked.sh"),
          "production diff stays full; test hunks are summarized for the strong model")
    check(
        "a reserve never beats the primary model",
        "Holding ${attempts[$i]} in reserve" in race,
    )
    required_minutes = 15 + 15 + 10 + 12 + 3
    timeout_match = re.search(r"^\s*timeout-minutes:\s*(\d+)\s*$", text, re.M)
    timeout_minutes = int(timeout_match.group(1)) if timeout_match else 0
    check("job timeout covers Muse primary + chunked + race", timeout_minutes >= required_minutes, f"timeout-minutes is {timeout_minutes}; Muse chunk 15m + chunk 15m + retry 10m + race 12m + overhead needs at least {required_minutes}m")
    check(
        "review is not skipped when paid keys are missing",
        "has_key=false" not in text,
    )
    check(
        "free models still run without paid keys",
        "free models only" in text,
    )
    prompt = PROMPT.read_text()
    notools_prompt = NOTOOLS_PROMPT.read_text()
    check(
        "prompt requires verbatim code quotes",
        "verbatim" in prompt,
        "each finding must quote its cited code verbatim",
    )
    check(
        "prompt treats a missing guard as a finding",
        "absence of code is a finding" in prompt and "cannot quote verbatim" not in prompt,
        "do not tell the model to drop findings it cannot quote",
    )
    check(
        "prompt defines the machine-checkable finding format",
        "### SEVERITY:" in prompt and "**Location:**" in prompt,
    )
    check(
        "prompt verdict is APPROVE or REQUEST_CHANGES only",
        "Verdict: APPROVE | REQUEST_CHANGES" in prompt
        and "APPROVE_WITH_NITS" not in prompt,
        "Ryan: there is no NITS verdict",
    )
    check(
        "any grounded finding requests changes",
        "REQUEST_CHANGES when any grounded finding exists" in prompt and "REQUEST_CHANGES when any grounded finding exists" in notools_prompt and "APPROVE only with zero findings" in prompt and "APPROVE only with zero findings" in notools_prompt and "No material findings." in prompt and "Only a proven CRITICAL or MAJOR blocks merge." not in prompt and "never blocks merge on its own" not in prompt and "never blocks merge on its own" not in notools_prompt,
        "owner decision 2026-12-30: any grounded finding (MINOR included) yields REQUEST_CHANGES; No material findings. only with zero findings",
    )
    checklist = (REVIEW_DIR / "review-checklist.md").read_text()
    check("checklist carries no sections CI already proves", "## 7." not in checklist and "## 8." not in checklist, "type/MCP-parity and migration/workflow classes are decided by CI and the policy lints, not the LLM")
    check(
        "both prompts require double proof for CRITICAL and MAJOR",
        "Double proof for CRITICAL and MAJOR" in prompt and "Double proof for CRITICAL and MAJOR" in notools_prompt and "sem prova dupla" in (Path(__file__).resolve().parent / "review-double-proof.py").read_text(),
        "a CRITICAL/MAJOR without a call-site quote plus a definition quote is demoted to MINOR by the grounding verifier",
    )
    check("the grading rubric is attached to every review run", '--file ".github/REVIEW_RUBRIC.md"' in chunked and ".github/review/review-checklist.md .github/REVIEW_RUBRIC.md" in text, "chunked chunks and the free race both receive REVIEW_RUBRIC.md")
    english = "Write the entire review in English."
    for name in (
        "review-prompt.md",
        "review-prompt-notools.md",
        "review-checklist.md",
        "review-instructions.md",
    ):
        check(
            f"{name} requires English output",
            english in (REVIEW_DIR / name).read_text(),
            "posted review text must be required to be English",
        )
    check("grounding verifier script invoked in workflow", "verify-review-grounding.py" in text)
    check(
        "grounding receives the changed-file list",
        "review.md review.verified.md --context pr-context.md --files pr-files.txt" in text,
    )
    check("mechanical checks script invoked in workflow", "review-mechanical-checks.py" in text)
    check(
        "mechanical checks section appended to the comment",
        "## Mechanical checks" in text,
    )
    test_coverage_instruction = "flag new or changed production logic that ships without test coverage"
    check(
        "prompt no longer asks the LLM to flag test coverage",
        test_coverage_instruction not in prompt.lower()
        and test_coverage_instruction not in notools_prompt.lower(),
        "test-coverage flagging moved to the mechanical checks script",
    )
    check(
        "mechanical failures fail the job",
        "Fail job on mechanical check failure" in text,
    )
    ifs = re.findall(r"^\s*if:\s*(.+)$", text, re.M)
    check(
        "no secrets.* in any `if:` condition",
        not any("secrets." in i for i in ifs),
        f"if={ifs}",
    )
    check("secret gate uses step outputs", "steps.check.outputs.has_key" in text)
    step_ids = {
        step["id"] for step in doc["jobs"]["review"]["steps"] if "id" in step
    }
    referenced_ids = set(re.findall(r"steps\.([A-Za-z0-9_-]+)\.", text))
    check(
        "the default-agent fallback is detected from stderr only",
        "grep -q 'Falling back to default agent' \"$prefix-$i.stderr.txt\"; then" in race
        and "Falling back to default agent' \"$prefix-$i.md\"" not in race,
        "a review that quotes this workflow contains the phrase",
    )
    check(
        "a bold Verdict line is normalized before the Verdict check",
        all(-1 < s.find("s/^\\*\\*Verdict: (APPROVE|REQUEST_CHANGES)\\*\\*[[:space:]]*$/Verdict: \\1/")
            < s.find("grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)'") for s in (race, chunked)),
    )
    check(
        "an attempt without a Verdict line fails",
        "if ! grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)' \"$prefix-$i.md\"; then" in race,
        "narration with no verdict must not be posted as a review",
    )
    check(
        "every referenced step id exists",
        referenced_ids <= step_ids,
        f"missing ids: {sorted(referenced_ids - step_ids)}",
    )
    check(
        "per-tier key outputs recorded",
        "has_opencode_go_key=" in text
        and "has_zai_key=" in text
        and "has_openrouter_key=" in text
        and "has_opencode_key=" in text
        and "has_groq_key=" in text,
        "the check step must record one output per provider key",
    )
    check("the Groq contestant is conditional on its own key", "REVIEW_GROQ_MODELS: groq/moonshotai/kimi-k2-instruct-0905" in text and 'if [ -n "${GROQ_API_KEY:-}" ]; then' in race_section and 'export REVIEW_MODELS="$REVIEW_MODELS,$groq_models"' in race_section and "GROQ_API_KEY secret is not set; skipping the Groq race contestant" in race_section, "with GROQ_API_KEY set the Groq models are appended to the race list; without it the skip is logged and the race runs unchanged")
    check("built-in groq provider is not redefined", '"groq": (' not in text, "the Groq models run on OpenCode's built-in groq provider, which reads GROQ_API_KEY from the environment")
    check(
        "tiers skipped when their key is missing",
        '"${ZAI_API_KEY:-}"' in text and '"${OPENROUTER_API_KEY:-}"' in text,
        "the attempt list must be built from the keys actually present",
    )
    race_step = text.split("Run OpenCode review (fallback)", 1)[1].split("\n      - name:", 1)[0]
    go_checks = [
        ("opencode go primary gets the head start only with its own key",
         'if [ -n "${OPENCODE_GO_API_KEY:-}" ]; then' in race_step
         and 'export REVIEW_FIRST_MODEL="$REVIEW_PRIMARY_MODEL"' in race_step),
        ("missing go key is logged by secret name and claims no go review",
         "OPENCODE_GO_API_KEY secret is not set" in text
         and "No OpenCode Go review will be claimed" in race_step),
        ("review runs the full diff, never incremental-only",
         "git diff --patch" in text and "pr.diff" in race_step),
        ("model diff omits images",
         all("':(exclude,glob)**/*%s'" % e in text
             for e in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico"))),
    ]
    for name, ok in go_checks:
        check(name, ok)
    check("review marker defined", "<!-- opencode-review -->" in text)
    check(
        "posts a new comment per run",
        "gh pr comment" in text,
    )
    check(
        "never patches an existing comment in place",
        "-X PATCH" not in text,
        "workflow must not PATCH issues/comments",
    )
    check(
        "review header carries the head SHA",
        "github.event.pull_request.head.sha" in text,
    )
    check("secret scrub step exists", "Scrub secrets from review output" in text)
    check(
        "masks every provider secret in logs",
        all(
            "::add-mask::${%s}" % name in text
            for name in ("ZAI_API_KEY", "OPENROUTER_API_KEY", "OPENCODE_ZEN_API_KEY", "OPENCODE_GO_API_KEY", "GROQ_API_KEY")
        ),
        "every provider key must be masked",
    )
    check(
        "masking happens before any LLM output is logged",
        text.index("Mask provider secrets") < text.index("Verify Muse review grounding"),
        "the add-mask step must precede the grounding step, which echoes dropped finding headings",
    )
    check(
        "scrubs review.verified.md before posting",
        "review.verified.md" in text and "***REDACTED***" in text,
        "the scrub step must target the posted artifact review.verified.md, not the raw review.md",
    )
    check(
        "scrubs every provider secret from review.md",
        'for var in ("ZAI_API_KEY", "OPENROUTER_API_KEY", "OPENCODE_ZEN_API_KEY", "OPENCODE_GO_API_KEY", "GROQ_API_KEY"):' in text,
        "the scrub step must iterate over every provider secret env var",
    )
    check("concurrency cancels superseded runs", "cancel-in-progress: true" in text)
    perms = doc["jobs"]["review"].get("permissions", {})
    check(
        "permissions are least-privilege",
        set(perms) <= {"contents", "pull-requests"}
        and perms.get("contents") == "read"
        and perms.get("pull-requests") == "write",
        f"permissions={perms}",
    )
    check("removes .env* before review", "-name '.env*'" in text)
    check(
        "review AI secrets live in the ai-review environment",
        doc["jobs"]["review"].get("environment") == "ai-review",
        "repository secrets are readable by any branch workflow; only a job declaring the environment can read environment secrets (#1459)",
    )
    check(
        "review runs on pull_request, never pull_request_target for secrets",
        "pull_request_target" not in doc.get(True, {})
        and "opened" in triggers,
        "pull_request_target runs base workflow code with secrets; the review stays on pull_request (AGENTS.md)",
    )

    check("PR diff built locally, not via gh pr diff", "gh pr diff" not in text)
    checkout_step = text.split("Checkout PR head", 1)[1].split("\n      - name:", 1)[0]
    collect_step = text.split("Collect PR diff", 1)[1].split("\n      - name:", 1)[0]
    check("PR diff is measured from the merge-base with the base branch", "fetch-depth: 0" in checkout_step and 'base=$(git merge-base "origin/${GITHUB_BASE_REF}" HEAD)' in collect_step and 'base="origin/${GITHUB_BASE_REF}"' not in collect_step, "a two-dot diff against the moving base tip reviews main in reverse")
    check(
        "mechanical checks and heuristics scan the full diff",
        "--diff full.diff --files pr-files.txt" in text
        and "review-heuristics.py --diff full.diff" in text
        and "--diff pr.diff" not in text,
        "the secret scan must see every added line, including lockfiles",
    )
    check(
        "the model diff omits deleted files, lockfiles, snapshots and generated files",
        'git diff --patch --diff-filter=d "$base" HEAD -- . "${omit[@]}"' in text
        and "':(exclude,glob)**/pnpm-lock.yaml'" in text
        and "':(exclude,glob)**/*.snap'" in text
        and "':(exclude)supabase/schema.snapshot.json'" in text
        and "':(exclude,glob)**/*.gen.*'" in text,
    )
    check(
        "omitted files are listed above the truncation point",
        text.find("# Content omitted from this diff") < text.find('git diff --patch --diff-filter=d "$base" HEAD')
        < text.find("MAX_BYTES=200000"),
    )
    ci_path = Path(__file__).resolve().parent.parent / "workflows" / "ci.yml"
    check(
        "review script unit tests run in CI",
        "pytest .github/scripts/tests" in ci_path.read_text(),
        "the review-workflows job must run the script unit tests",
    )
    check("free race runs tool-free with the no-tools prompt", "--agent reviewer-notools" in race and "review-race.sh .github/review/review-prompt-notools.md" in text)
    check(
        "project config and root AGENTS.md are not loaded",
        "OPENCODE_DISABLE_PROJECT_CONFIG=1" in text,
    )
    check(
        "reviewer instructions file is referenced",
        "review-instructions.md" in text,
    )
    check("model chain comes from a repo variable", "vars.REVIEW_MODELS" in text)
    check("heuristic script invoked", "review-heuristics.py" in text)
    check("review context script invoked", "review-context.py" in text)
    gate = text[text.index("Fail job on mechanical check failure") :]
    review_step = next(s for s in doc["jobs"]["review"]["steps"] if s.get("id") == "review")
    check("the LLM review step is advisory and cannot fail the job", review_step.get("continue-on-error") is True)
    check("only the deterministic mechanical checks fail the job", gate.count("fail=1") == 1 and "STEPS_MECHANICAL_OUTPUTS_STATUS" in gate and "advisory" in gate.lower() and text.index("Post review as a new PR comment") < text.index("Fail job on mechanical check failure"))
    check("fully dropped review is advisory, flagged in the gate log", "review-grounding: not-reviewed" in gate)
    upload_uses = [item for item in uses if item.startswith("actions/upload-artifact@")]
    check(
        "upload-artifact pinned to a commit SHA",
        len(upload_uses) == 1
        and re.fullmatch(r"actions/upload-artifact@[0-9a-f]{40}", upload_uses[0]) is not None,
        f"upload uses={upload_uses}",
    )
    check("upload-artifact is not a floating tag", not any(item.startswith("actions/upload-artifact@v") for item in uses))

    root = Path(__file__).resolve().parent.parent.parent
    agent_text = (root / ".opencode" / "agent" / "reviewer.md").read_text()
    frontmatter = agent_text.split("---", 2)[1]
    check(
        "reviewer agent mode is primary",
        re.search(r"^mode:\s*primary\s*$", frontmatter, re.M) is not None
        and "subagent" not in frontmatter,
    )
    check(
        "reviewer agent step budget is 120",
        re.search(r"^steps:\s*120\s*$", frontmatter, re.M) is not None,
        "steps: 40 died on PR #586 (83 files, diff truncated at 200 KB); 120 gives the reviewer room to finish",
    )
    check(
        "reviewer denies edit and bash",
        re.search(r"^  edit:\s*deny\s*$", agent_text, re.M) is not None
        and re.search(r"^  bash:\s*deny\s*$", agent_text, re.M) is not None,
    )
    notools = (root / ".opencode" / "agent" / "reviewer-notools.md").read_text()
    notools_fm = notools.split("---", 2)[1]
    check("retry reviewer is primary with every read tool denied", re.search(r"^mode:\s*primary\s*$", notools_fm, re.M) is not None and all(re.search(rf"^  {t}:\s*deny\s*$", notools_fm, re.M) is not None for t in ("read", "grep", "glob", "list", "edit", "bash", "task")) and "Do not call any tool" in notools, "Beam leaks tool-call markup into read paths and the chunk dies with no verdict; the retry must have no tool surface to poison")
    check("both reviewer agents are installed and asserted loaded", 'cp .opencode/agent/reviewer-notools.md "$cfg/agent/reviewer-notools.md"' in text and "grep -E '^reviewer-notools \\(primary\\)$' agent-list.txt" in text)
    check("free race fallback runs only after the chunked primary fails", "if ! .github/scripts/review-chunked.sh" in race_step and race_step.index("if ! .github/scripts/review-chunked.sh") < race_step.index("falling back to the free race") and "unset REVIEW_FIRST_MODEL" in race_step and race_step.count(".github/scripts/review-race.sh") == 1, "a reserve verdict must never replace a Beam verdict that exists, and the fallback race must not re-run Beam as its first model")
    muse_step = next(s for s in doc["jobs"]["review"]["steps"] if s.get("id") == "muse-review"); muse_script = (Path(__file__).resolve().parent / "review-muse.sh").read_text()
    check("muse gated on MUSE_AUTH_JSON, subscription restore never prints, advisory step", "has_muse_key=" in text and "steps.check.outputs.has_muse_key == 'true'" in text and "MUSE_AUTH_JSON secret is not set" in text and "falls back to OpenCode" in text and "https://api.meta.ai/muse-launcher.sh" in text and "MUSE_LAUNCHER_INSTALL=1" in text and "MUSE_NO_AUTO_UPDATE=1" in text and "dest.chmod(0o600)" in text and "contents not printed" in text and "has no providers.meta.access_token" in text and muse_step.get("continue-on-error") is True and next(s for s in doc["jobs"]["review"]["steps"] if s.get("name") == "Install Muse (launcher, subscription mode)").get("continue-on-error") is True and next(s for s in doc["jobs"]["review"]["steps"] if s.get("name") == "Restore Muse subscription auth").get("continue-on-error") is True and ".github/scripts/review-muse.sh" in muse_step["run"], "without MUSE_AUTH_JSON the Muse primary is skipped by name and the OpenCode fallback runs; a Muse failure never fails the job")
    muse_install = next(s for s in doc["jobs"]["review"]["steps"] if s.get("name") == "Install Muse (launcher, subscription mode)")
    check("muse launcher checksum verified before it can run", re.fullmatch(r"[0-9a-f]{64}", str(muse_install["env"].get("MUSE_LAUNCHER_SHA256", ""))) is not None and "sha256sum -c -" in muse_install["run"] and muse_install["run"].index("sha256sum -c -") < muse_install["run"].index("muse-bin"), "a changed launcher must stop here and leave the review to the fallback")
    check("muse uses subscription exec tool-free with verdict gate and chunk budget", "muse exec" in muse_script and '--model "$model"' in muse_script and "--preset empty" in muse_script and "--disable-write" in muse_script and "--disable-shell" in muse_script and "env -u META_API_KEY" in muse_script and "grep -qE '^Verdict: (APPROVE|REQUEST_CHANGES)' \"muse-chunk-$i.md\"" in muse_script and "limit=15m" in muse_script and "--target-bytes 25000 --max-chunks 6" in muse_script, "the Muse primary must review from the attached chunk only and fail on a missing Verdict line, like the chunked review")
    step_names = [s.get("name") for s in doc["jobs"]["review"]["steps"]]
    opencode_step = next(s for s in doc["jobs"]["review"]["steps"] if s.get("id") == "review")
    check("muse is the primary reviewer and opencode runs only as its fallback", text.index("Run Muse review (primary)") < text.index("Run OpenCode review (fallback)") and "steps.muse-grounding.outputs.ok != 'true'" in opencode_step["if"] and all("steps.muse-grounding.outputs.ok != 'true'" in next(s for s in doc["jobs"]["review"]["steps"] if s.get("name") == name)["if"] for name in ("Install OpenCode (pinned release)", "Verify OpenCode install", "Configure review providers", "Assert reviewer agent loaded")) and all("has_muse_key" not in next(s for s in doc["jobs"]["review"]["steps"] if s.get("name") == name)["if"] for name in ("Collect PR diff", "Run mechanical checks", "Run review heuristics", "Build review context")) and not any("shadow" in (name or "").lower() for name in step_names) and "muse-shadow" not in text and "review-muse-shadow" not in text, "owner decision 2026-12-30: OpenCode runs only when the Muse primary produced no grounded review; the diff/context prep steps are never Muse-key-gated (has_key is set on every run) so the no-secret fallback always has a diff and context to review; no shadow step remains")
    muse_grounding_step = next(s for s in doc["jobs"]["review"]["steps"] if s.get("id") == "muse-grounding")
    muse_promote_step = next(s for s in doc["jobs"]["review"]["steps"] if s.get("id") == "muse-promote")
    check("the muse review is posted only after the shared grounding pipeline approves it", "verify-review-grounding.py" in muse_grounding_step["run"] and "muse-review.md muse-review.verified.md" in muse_grounding_step["run"] and "steps.muse-review.outcome == 'success'" in muse_grounding_step["if"] and 'echo "ok=true" >> "$GITHUB_OUTPUT"' in muse_grounding_step["run"] and "steps.muse-grounding.outputs.ok == 'true'" in muse_promote_step["if"] and "muse-review.verified.md" in muse_promote_step["run"] and "REVIEW_SOURCE=muse" in muse_promote_step["run"] and "REVIEW_SOURCE=opencode" in race_step and "steps.muse-grounding.outputs.ok == 'true'" in next(s for s in doc["jobs"]["review"]["steps"] if s.get("name") == "Post review as a new PR comment")["if"] and "Muse Ember 1.1 (primary reviewer)" in text and "OpenCode fallback" in text, "the posted review is the grounded Muse output; a NOT REVIEWED Muse output (grounding exit 1) leaves ok unset and the OpenCode fallback runs")
    print()
    if FAILURES:
        print(f"{len(FAILURES)} check(s) failed.")
        return 1
    print("All checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
