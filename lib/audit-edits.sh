#!/usr/bin/env bash
# Run from the original checkout. The stash reflog is shared by all worktrees.
set -eu
branch=$(git symbolic-ref --short HEAD)
for state in MERGE_HEAD rebase-apply rebase-merge CHERRY_PICK_HEAD REVERT_HEAD; do
  [ ! -e "$(git rev-parse --git-path "$state")" ] || exit 1
done
status=$(git status --porcelain --untracked-files=all)
case "$1" in
  save)
    [ -n "$status" ] || exit 0
    marker=$(mktemp -d "${TMPDIR:-/tmp}/slashdo-edits.XXXXXXXX")
    rmdir "$marker"
    marker=${marker##*/}
    git stash push --quiet --include-untracked -m "$marker" || {
      echo "Saving edits failed. Check git stash list for $marker." >&2
      exit 1
    }
    id=$(git stash list --format='%H %gs' | awk -v m="$marker" '$NF == m {print $1}')
    [[ "$id" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || {
      echo "Cannot identify stash $marker. Inspect the stash list before continuing." >&2
      exit 1
    }
    echo "$id"
    ;;
  restore)
    [[ "$2" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || exit 1
    [ "$branch" = "$3" ] && [ -z "$status" ] || exit 1
    git stash apply --index "$2"
    ;;
  *) exit 2 ;;
esac
