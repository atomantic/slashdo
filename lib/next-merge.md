**Re-sync only if the base now overlaps this branch, then merge (only when the gate above passed).** Sibling claims can merge during a long review loop. Default-branch movement alone is not a reason to rewrite a ready branch or restart CI and review, but when the base-only commits touch a file this branch also changes (a shared changelog is the usual case; a stale one can resurrect lines siblings removed), integrate the base once more, the way the PR will merge: rebase when `MERGE_METHOD` is `rebase`, because GitHub refuses to rebase-merge a head that contains a merge commit (`This branch can't be rebased`), and merge the base in otherwise. On GitHub, when Parse Arguments left `MERGE_METHOD` unset, resolve it first with the merge gate's step 1 (below) and pass that value to the gate. Skip the re-sync when the two file lists below do not intersect:

```bash
# Re-declare (Conventions; `-C` since we're not cd'd here):
SLUG="issue-<num>"; WORKTREE="../next-${SLUG}"; MERGE_METHOD="<resolved merge method; empty on GitLab>"
DEFAULT_BRANCH="$(git -C "${WORKTREE}" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's@^origin/@@' || true)"
[ -n "$DEFAULT_BRANCH" ] || DEFAULT_BRANCH="$(git -C "${WORKTREE}" remote show origin | sed -n 's/.*HEAD branch: //p')"
cd "${WORKTREE}" && git fetch origin "${DEFAULT_BRANCH}" && \
  if [ -n "$(comm -12 <(git diff --name-only "HEAD...origin/${DEFAULT_BRANCH}" | sort) <(git diff --name-only "origin/${DEFAULT_BRANCH}...HEAD" | sort))" ]; then
    if [ "$MERGE_METHOD" = rebase ]; then
      # The lease names this worktree's own HEAD (the head this run published), not the remote-tracking ref,
      # which a later fetch can advance past a push this run never saw; the push then fails instead of overwriting it.
      PUBLISHED_HEAD="$(git rev-parse HEAD)"
      git rebase "origin/${DEFAULT_BRANCH}" && \
        git push --force-with-lease="refs/heads/next/${SLUG}:${PUBLISHED_HEAD}" origin "HEAD:refs/heads/next/${SLUG}"
    else
      git merge --no-edit "origin/${DEFAULT_BRANCH}"
    fi   # then rerun validation/required checks on the new HEAD
  else
    echo "base moved without touching this branch's files — keeping the validated HEAD"
  fi
```

**If that rebase or merge reports a conflict**, stop and resolve it by hand under Phase 5's deletions-win rule (and its warning about `git add -A` while paths are unmerged), running `GIT_EDITOR=true git rebase --continue` after each resolved rebase stop. Push and merge only once `git status` shows no unmerged paths; a rebase finished by hand still needs the leased push above, with the lease on the pre-rebase head (`git rev-parse ORIG_HEAD` right after the rebase completes).

**Mark a draft PR ready first.** A single-issue run opens its PR ready, but a resumed `/do:next #<num>` can land on a draft left by a swarm worker. Check `gh pr view <PR> --json isDraft -q .isDraft` (GitLab: `glab mr view <PR> -F json`, `.draft`); when it is a draft, and only now that the review gate passed, run `gh pr ready <PR>` (GitLab: `glab mr update <PR> --ready`) before the gate below. A failed read or ready-marking stops the merge with the PR left open. If this run marked it ready and the gate then stops on a failed required check or a conflict (GitHub `state` `OPEN` and `isDraft` false; GitLab `.state == "opened"` and `.draft == false`), run `gh pr ready --undo <PR>` (GitLab: `glab mr update <PR> --draft`) before reporting; a `queued` PR, or one waiting only on a required approving review, stays ready.

**Merge through the shared merge gate**, only once the review gate passed and the tree has no conflicts. `/do:pr` ran with `--no-merge`, so no CI gate has run, and the gate's push publishes a new SHA whose checks have not started: its wait mode pushes, waits on the required checks and then merges, with its own no-checks and flake handling. Run it from inside `${WORKTREE}` with these inputs: `{PR}` is the PR/MR number, `{GIT}` is `git`, `{MODE}` is `wait`, `{LINKED_WORKTREE}` is `1`, and `{MERGE_METHOD}` is the `MERGE_METHOD` from Parse Arguments, or the method the re-sync resolved (it may be unset when no re-sync ran). **Skip the remote delete in the gate's step 5; Phase 7 owns it**, because Phase 7 must delete the local branch first (`git branch -d` checks the branch against its remote-tracking ref). On GitLab the gate's merge already removes the source branch, and Phase 7 treats an already-gone remote ref as success:

!read lib/merge-gate.md
