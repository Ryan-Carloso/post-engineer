"""A line-numbered zizmor exception must still point at the line it excuses."""

from pathlib import Path

import yaml

GITHUB = Path(__file__).resolve().parents[2]


def test_the_adhoc_packages_exception_points_at_the_pinned_npm_upgrade():
    config = yaml.safe_load((GITHUB / "zizmor.yml").read_text())
    entries = config["rules"]["adhoc-packages"]["ignore"]
    assert len(entries) == 1
    name, line = entries[0].split(":")
    assert (GITHUB / "workflows" / name).read_text().splitlines()[int(line) - 1].strip() == "npm install -g npm@11.6.2"
    assert f"`{entries[0]}`" in (GITHUB / "CI.md").read_text()
