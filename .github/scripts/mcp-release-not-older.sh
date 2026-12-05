#!/usr/bin/env bash
set -euo pipefail

version="${1:-}"
published="${2:-}"
[ -n "$published" ] || exit 0

parse() {
  [[ "$1" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || return 1
  printf '%s %s %s' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}"
}
version_parts="$(parse "$version")" || { echo "::error::Release version \"$version\" is not MAJOR.MINOR.PATCH." >&2; exit 1; }
published_parts="$(parse "$published")" || { echo "::error::npm latest \"$published\" is not MAJOR.MINOR.PATCH." >&2; exit 1; }
read -r v1 v2 v3 <<< "$version_parts"
read -r p1 p2 p3 <<< "$published_parts"

if [ "$v1" -lt "$p1" ] ||
  { [ "$v1" -eq "$p1" ] && [ "$v2" -lt "$p2" ]; } ||
  { [ "$v1" -eq "$p1" ] && [ "$v2" -eq "$p2" ] && [ "$v3" -lt "$p3" ]; }; then
  echo "::error::Release version ${version} is lower than npm latest ${published}: the release line in VERSION is behind the one already published, or main's apps/mcp/ history was rewritten. Cut a new release line in VERSION (MAJOR.MINOR) to publish above ${published}." >&2
  exit 1
fi
