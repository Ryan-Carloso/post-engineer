#!/usr/bin/env bash
set -euo pipefail

cd "${1:-.}"

fail() {
  echo "::error::$1" >&2
  exit 1
}

[ -f VERSION ] || fail "The repo-root VERSION file is missing."
release_line="$(tr -d '[:space:]' < VERSION)"
if [[ ! "$release_line" =~ ^([0-9]+)\.([0-9]+)(\.[0-9]+)?$ ]]; then
  fail "VERSION \"$release_line\" is not MAJOR.MINOR."
fi
base="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}"

[ "$(git rev-parse --is-shallow-repository 2>/dev/null || true)" = "false" ] ||
  fail "The checkout is shallow, so apps/mcp/ has no ordinals (use fetch-depth: 0)."

sha="$(git log -1 --format=%H -- apps/mcp/)" || fail "git log over apps/mcp/ failed."
[ -n "$sha" ] || fail "No commit touches apps/mcp/ (shallow checkout? use fetch-depth: 0)."

ordinal="$(git rev-list --count "$sha" -- apps/mcp/)" || fail "git rev-list over apps/mcp/ failed."
[[ "$ordinal" =~ ^[1-9][0-9]*$ ]] ||
  fail "Could not count the apps/mcp/ commits up to ${sha}."

printf '%s.%s\n' "$base" "$ordinal"
