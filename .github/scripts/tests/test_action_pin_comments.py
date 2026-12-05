"""Version comments after SHA-pinned actions must not contradict each other."""

import re
from collections import defaultdict
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parents[2] / "workflows"
PIN = re.compile(r"uses:\s+(\S+)@([0-9a-f]{40})\s+#\s+v(\d+)")


def test_one_pinned_sha_is_labelled_with_one_major_version():
    majors = defaultdict(set)
    for path in sorted(WORKFLOWS.glob("*.yml")):
        for action, sha, major in PIN.findall(path.read_text()):
            majors[(action, sha)].add(major)
    assert majors
    assert {key: found for key, found in majors.items() if len(found) > 1} == {}
