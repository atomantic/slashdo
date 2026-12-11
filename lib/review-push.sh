#!/usr/bin/env bash
# Use the PR head from the forge, independently of local push defaults.
set -euo pipefail
mode=$1
host=$2
repo=$3
ref="refs/heads/$4"
reviewed=$5
git check-ref-format "$ref"
[[ "$reviewed" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || exit 1
branch=$(git symbolic-ref --short HEAD)
remote=$(git config --get "branch.$branch.remote")
[ "$(git config --get-all "branch.$branch.merge")" = "$ref" ] || exit 1
case "$remote" in
  ''|.|-*) exit 1 ;;
  https://*|git@*|ssh://*) url=$remote ;;
  *) url=$(git remote get-url --push --all "$remote") ;;
esac
# Reject multiple push URLs and remotes pointing to the base instead of the fork.
case "${url%.git}" in
  "https://$host/$repo"|"git@$host:$repo"|"ssh://git@$host/$repo") ;;
  *) echo "Unverified PR push destination" >&2; exit 1 ;;
esac
# Check how Git resolves the literal URL for both ls-remote and push. Some Git
# versions omit command-scoped remotes from get-url, but list them in remote -v.
effective=$(LC_ALL=C git -c "remote.slashdo-check.url=$url" remote -v |
  awk -F '\t' '$1 == "slashdo-check" {print $2}')
[ "$effective" = "$(printf '%s (fetch)\n%s (push)' "$url" "$url")" ] || exit 1
head=$(git rev-parse HEAD)
tip() {
  git ls-remote --exit-code --refs "$url" "$ref" | cut -f1
}
[ "$(tip)" = "$reviewed" ] || exit 1
case "$mode" in
  check) [ "$head" = "$reviewed" ] ;;
  push)
    [ "$head" = "$6" ] || exit 1
    git merge-base --is-ancestor "$reviewed" "$head"
    # Require both a fast-forward and an unchanged remote, including after a rewind.
    git -c push.followTags=false push --force-with-lease="$ref:$reviewed" "$url" "$head:$ref"
    [ "$(tip)" = "$head" ]
    ;;
  *) exit 2 ;;
esac
