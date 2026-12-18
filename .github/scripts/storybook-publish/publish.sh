#!/usr/bin/env bash
set -euo pipefail

mode="${1:?}"
dest="${2:?}"
branch="${STORYBOOK_PAGES_BRANCH:-storybook-previews}"
remote="${STORYBOOK_PAGES_REMOTE:-$(git remote get-url origin)}"

if [ "$mode" = "publish" ]; then
  built="$(realpath "${3:?built dir required for publish}")"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pages="$work/pages"
mkdir -p "$pages"
cd "$pages"
git init -q -b "$branch"
git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"
git remote add origin "$remote"
if git fetch -q --depth 1 origin "$branch"; then
  git checkout -q -B "$branch" FETCH_HEAD
else
  git checkout -q --orphan "$branch"
  git rm -rfq . 2>/dev/null || true
fi

if [ "$mode" = "publish" ]; then
  label="${4:?commit label required for publish}"
  rm -rf "$dest"
  mkdir -p "$dest"
  cp -R "$built"/. "$dest"/
elif [ "$mode" = "cleanup" ]; then
  rm -rf "$dest"
else
  echo "unknown mode: $mode" >&2
  exit 1
fi

{
  echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Post Engineer Storybook previews</title></head><body>'
  echo '<h1>Post Engineer Storybook previews</h1><ul>'
  for dir in main pr-*; do
    if [ -d "$dir" ]; then
      echo "<li><a href=\"./$dir/\">$dir</a></li>"
    fi
  done
  echo '</ul></body></html>'
} > index.html
touch .nojekyll

git add -A
if git diff --cached --quiet; then
  echo "no changes for $dest"
  exit 0
fi
if [ "$mode" = "publish" ]; then
  git commit -qm "storybook: publish $dest ($label)"
else
  git commit -qm "storybook: remove $dest"
fi
git push -q origin "HEAD:$branch"
echo "published $dest to branch $branch"
