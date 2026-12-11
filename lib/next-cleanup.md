## Phase 7: Clean up

**If this run opened and merged a PR, confirm it actually merged before touching
anything.** (A run that never opened one — a Phase 2 race hard-stop, a Phase 3 skip, or a
Phase 3.5 reject — has no PR to read back: skip this gate entirely and go straight to the
**Abandoned a claim** teardown below.) This phase removes the worktree first, so it relies on the merge gate's step 5 read-back. If that read-back returned anything other than **merged** (for example, a merge queue accepted the PR while it is still open), **run none of this phase** — leave the worktree, branch, issue, and `in-progress` marker exactly as they are, and report the PR as queued/left-open.

From the **main repo** (not the worktree), as a single Bash invocation, re-substituting the issue number and worktree path stashed in Phase 2:

```bash
MERGED_HEAD="<confirmed PR head SHA>" && \
SLUG="issue-<num>" && \
WORKTREE="../next-${SLUG}" && \
# Sync the default branch ref without switching the main repo's checkout.
DEFAULT_BRANCH="$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's@^origin/@@' || true)" && \
DEFAULT_BRANCH="${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}" && \
git worktree remove "${WORKTREE}" && \
if [ "$(git branch --show-current)" = "${DEFAULT_BRANCH}" ]; then
  git pull --ff-only --autostash
else
  git fetch origin "${DEFAULT_BRANCH}:${DEFAULT_BRANCH}" || {
    echo "note: local ${DEFAULT_BRANCH} could not fast-forward (or is checked out elsewhere) — leaving it alone"
    git fetch origin "${DEFAULT_BRANCH}"
  }
fi && \
git branch -d "next/${SLUG}" && \
if ! git push --force-with-lease="refs/heads/next/$SLUG:$MERGED_HEAD" origin ":refs/heads/next/$SLUG"; then
  # An already-gone branch is success; every other failure blocks cleanup.
  git ls-remote --exit-code --heads origin "next/${SLUG}" >/dev/null 2>&1; RC=$?
  if [ "$RC" -eq 2 ]; then
    echo "note: remote branch next/${SLUG} was already gone"
  else
    echo "ERROR: could not confirm next/${SLUG} is gone (ls-remote rc=$RC) — retain it and verify ownership"; false
  fi
fi
```

Each step is `&&`-gated and the remote delete runs last.

**Abandoned a claim.** Run once from the main repo only after confirming this run published the claim, the branch is still owned, no PR exists, and no unpublished work or changes need preserving. On any uncertainty retain everything. If Phase 2 never published a claim, skip this procedure. A failed lease must never trigger an unconditional delete.

```bash
SLUG="issue-<num>"
WORKTREE="../next-$SLUG"
CLAIM_SHA="<original published claim SHA>"
ref="refs/heads/next/$SLUG"
[ "$(git -C "$WORKTREE" symbolic-ref HEAD)" = "$ref" ] &&
  [ "$(git -C "$WORKTREE" rev-parse HEAD)" = "$CLAIM_SHA" ] &&
  status=$(git -C "$WORKTREE" status --porcelain) && [ -z "$status" ] &&
  git push --force-with-lease="$ref:$CLAIM_SHA" origin ":$ref" &&
  git worktree remove "$WORKTREE" &&
  git update-ref -d "$ref" "$CLAIM_SHA" || exit 1
```

On failure report the remaining state. Never repeat a successful remote deletion if a later local step failed.

**Confirm closed, then clear the marker — but only for a PR that actually merged.** Anything other than `MERGED`/`merged` on the read-back means nothing shipped — leave the issue open with its `in-progress` label and assignee, and report the PR as queued/left-open. For a merged PR, `Closes #<num>` auto-closes the issue on merge to the **default branch**. Verify with `issue_state <num>`; if the result is not closed, run `issue_close_note <num> "Shipped in PR #<PR_NUM>."`. Then run `label_rm "$ISSUE_NUM" in-progress 2>/dev/null || true`. Leave the assignee — it records who shipped it. **On a Jira tracker, a merged PR runs [lib/tracker-jira.md](./tracker-jira.md) "Close after merge" in place of that verify-close-unlabel sequence** — the transition to Done with the PR URL; there is no label to remove, and a failed transition is reported, not retried.

**Re-evaluate the parent epic (the shipped issue may have been an epic's last child).** Once the issue is confirmed closed, resolve its parent epic with the shared epic logic ("Resolving a child's parent epic" in [lib/epic-children.md](./epic-children.md)) — read that file now if this run never loaded it (Phase 1 step 3 only reads it on-demand, when a candidate is itself an epic, which a non-epic claim never triggers). If a parent epic `#P` exists, re-classify it:
- `epic-done` (this was the last open child and `#P` has no remaining wrap-up tasks) → **close it** using [lib/epic-children.md](./epic-children.md)'s "Closing an epic" step, noting the just-closed child (`incl. #<num>`) in the evidence comment.
- `epic-wrapup` (children all closed but wrap-up tasks remain) → **don't close**; call `issue_comment "$P" "The children are complete and the wrap-up tasks remain, so a later `/do:next` can surface it."`.
- `epic-open` (other children still open) → leave it untouched.

Skip this step when the shipped issue was *itself* an epic (its `Closes #<N>` already closed it).

Print a one-line summary:

```
Shipped issue #<num> "<Title>". PR #<PR_NUM>. Issue closed. Worktree + branch cleaned.
```
