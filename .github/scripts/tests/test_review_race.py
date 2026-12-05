"""Behaviour of review-race.sh when one model is preferred over the others."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

RACE = Path(__file__).resolve().parent.parent / "review-race.sh"
FAKE_OPENCODE = """#!/usr/bin/env bash
while [ "$#" -gt 0 ]; do
  [ "$1" = "--model" ] && model="$2"
  shift
done
echo "$model" >> "$CALLS"
case "$model" in
  *dies-late) sleep 12; exit 1 ;;
  *fails) exit 1 ;;
  *slow) sleep 60 ;;
  *late) sleep 12 ;;
esac
echo "Verdict: APPROVE"
"""

pytestmark = pytest.mark.skipif(
    sys.platform != "linux" or shutil.which("setsid") is None,
    reason="review-race.sh runs only on the Linux CI runner",
)


def race(tmp_path: Path, models: str, **env: str) -> tuple[str, list[str], str]:
    binary = tmp_path / "opencode"
    binary.write_text(FAKE_OPENCODE)
    binary.chmod(0o755)
    calls = tmp_path / "calls"
    calls.write_text("")
    prompt = tmp_path / "prompt"
    prompt.write_text("review")
    result = subprocess.run(
        ["bash", str(RACE), str(prompt), "title", "attempt", models, str(prompt)],
        cwd=tmp_path,
        env={
            "PATH": f"{tmp_path}:{os.environ['PATH']}",
            "RUNNER_TEMP": str(tmp_path),
            "CALLS": str(calls),
            **env,
        },
        capture_output=True,
        text=True,
        check=True,
        timeout=90,
    )
    winner = (tmp_path / "attempt-winner.txt").read_text().strip()
    return winner, calls.read_text().split(), result.stdout + result.stderr


def test_the_first_model_runs_alone_when_it_answers_in_time(tmp_path):
    winner, calls, _ = race(tmp_path, "free/a,free/b", REVIEW_FIRST_MODEL="own/ok")
    assert winner == "own/ok"
    assert calls == ["own/ok"]


def test_the_others_start_as_soon_as_the_first_model_fails(tmp_path):
    winner, calls, log = race(
        tmp_path, "free/a", REVIEW_FIRST_MODEL="own/fails", REVIEW_HEAD_START_SECONDS="600"
    )
    assert winner == "free/a"
    assert calls == ["own/fails", "free/a"]
    assert "starting the other models" in log


def test_a_quick_reserve_never_beats_a_first_model_that_is_still_running(tmp_path):
    winner, calls, log = race(
        tmp_path, "free/a", REVIEW_FIRST_MODEL="own/late", REVIEW_HEAD_START_SECONDS="1"
    )
    assert winner == "own/late"
    assert sorted(calls) == ["free/a", "own/late"]
    assert "Holding free/a" in log


def test_the_held_reserve_wins_when_the_first_model_fails_afterwards(tmp_path):
    winner, calls, log = race(
        tmp_path, "free/a", REVIEW_FIRST_MODEL="own/dies-late", REVIEW_HEAD_START_SECONDS="1"
    )
    assert winner == "free/a"
    assert sorted(calls) == ["free/a", "own/dies-late"]
    assert "Holding free/a" in log


def test_one_held_reserve_stops_the_other_reserves(tmp_path):
    winner, _, log = race(
        tmp_path,
        "free/a,free/slow",
        REVIEW_FIRST_MODEL="own/late",
        REVIEW_HEAD_START_SECONDS="1",
    )
    assert winner == "own/late"
    assert "Stopping free/slow." in log


def test_the_first_model_is_dropped_at_its_own_time_cap(tmp_path):
    winner, _, log = race(
        tmp_path,
        "free/a",
        REVIEW_FIRST_MODEL="own/slow",
        REVIEW_HEAD_START_SECONDS="1",
        REVIEW_FIRST_TIMEOUT="8s",
    )
    assert winner == "free/a"
    assert "own/slow: exit 124" in log


def test_the_first_model_gets_20_minutes_and_the_others_12(tmp_path):
    shim = tmp_path / "timeout"
    shim.write_text('#!/usr/bin/env bash\necho "$1 $*" >> "$LIMITS"\nshift\nexec "$@"\n')
    shim.chmod(0o755)
    limits = tmp_path / "limits"
    race(
        tmp_path,
        "free/a",
        REVIEW_FIRST_MODEL="own/fails",
        LIMITS=str(limits),
    )
    seen = {line.split(" --model ")[1].split()[0]: line.split()[0] for line in limits.read_text().splitlines()}
    assert seen == {"own/fails": "20m", "free/a": "12m"}


def test_every_model_starts_at_once_without_a_first_model(tmp_path):
    winner, calls, _ = race(tmp_path, "free/slow,free/a")
    assert winner == "free/a"
    assert sorted(calls) == ["free/a", "free/slow"]
