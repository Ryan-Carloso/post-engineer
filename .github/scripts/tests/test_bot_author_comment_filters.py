"""Pin that workflow comment lookups only reuse github-actions[bot] comments.

api-naming.yml, ci.yml (UI coverage gates) and storybook.yml find their
earlier PR comment by marker text and PATCH (ci.yml also DELETEs) it. Every
one of those steps posts with ``GH_TOKEN: ${{ github.token }}``, i.e. as
``github-actions[bot]``, so the lookup must require that author: a
marker-only lookup would rewrite or delete a comment written by someone
else who quoted the marker (#1443). If a step ever stops posting with
``github.token``, this test fails on purpose so the filter is updated to
the new poster's login in the same change.
"""

from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"
BOT_LOGIN_EXPR = '.user.login == "github-actions[bot]"'

# (workflow file, marker text its comment lookup searches for)
LOOKUPS = [
    ("api-naming.yml", "<!-- api-naming-lint -->"),
    ("ci.yml", "<!-- ui-coverage-gates -->"),
    ("storybook.yml", "<!-- storybook-preview -->"),
]


def _steps(workflow):
    data = yaml.safe_load((WORKFLOWS_DIR / workflow).read_text())
    steps = []
    for job in (data.get("jobs") or {}).values():
        steps.extend(job.get("steps") or [])
    return steps


def _lookup_steps(workflow, marker):
    return [
        step
        for step in _steps(workflow)
        if isinstance(step.get("run"), str)
        and marker in step["run"]
        and "--jq" in step["run"]
    ]


def test_comment_lookups_require_the_bot_author():
    for workflow, marker in LOOKUPS:
        lookups = _lookup_steps(workflow, marker)
        assert lookups, f"{workflow}: no --jq comment lookup found for {marker}"
        for step in lookups:
            # storybook.yml embeds the jq program in a double-quoted shell
            # string, so its quotes stay backslash-escaped after YAML parsing.
            normalized_run = step["run"].replace('\\"', '"')
            assert BOT_LOGIN_EXPR in normalized_run, (
                f"{workflow}: comment lookup for {marker} does not require "
                f"github-actions[bot] as author"
            )


def test_lookup_steps_post_with_github_token():
    for workflow, marker in LOOKUPS:
        for step in _lookup_steps(workflow, marker):
            env = step.get("env") or {}
            assert env.get("GH_TOKEN") == "${{ github.token }}", (
                f"{workflow}: lookup step for {marker} must post with "
                "github.token (github-actions[bot]); update the author "
                "filter if the poster changes"
            )
