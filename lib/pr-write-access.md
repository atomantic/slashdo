### Can we push to the PR's head branch? (`{CAN_PUSH_HEAD}`)

Choose push-versus-comment from actual branch permissions: same-repo collaborators and
fork authors with maintainer edits can land fixes; otherwise review inline. Probe the
capability, never infer it from matching owner/repo logins.

Requires `{GH_HOST}` (derive it first — see `~/.claude/lib/gh-host.md`), the **base** repo
`{OWNER}/{REPO}`, and `{PR_NUM}`.

#### Probe

```bash
gh pr view {PR_NUM} --repo "$GH_HOST/{OWNER}/{REPO}" \
  --json state,isDraft,isCrossRepository,maintainerCanModify,headRefName,headRepositoryOwner,headRepository
```

Record `HEAD_OWNER` (`.headRepositoryOwner.login`), `HEAD_REPO` (`.headRepository.name`),
and `HEAD_REF` (`.headRefName`). If `state` is not `OPEN`, or `headRepository` is `null`
(the fork was deleted after the PR was opened), set `CAN_PUSH_HEAD=false` and stop here —
there is no live branch to push to.

Then ask the API for the actual permission bits rather than inferring them from a login
comparison (a login match misses org-owned forks and collaborator grants in both
directions):

```bash
HEAD_PUSH=$(gh api --hostname "$GH_HOST" "repos/$HEAD_OWNER/$HEAD_REPO" --jq '.permissions.push // false' 2>/dev/null || echo false)
BASE_PUSH=$(gh api --hostname "$GH_HOST" "repos/{OWNER}/{REPO}" --jq '.permissions.push // false' 2>/dev/null || echo false)
```

#### Decide

Set `CAN_PUSH_HEAD=true` when **either** holds:

1. `HEAD_PUSH=true` — we have push on the repository that owns the head branch. Covers the
   ordinary same-repo PR and the case where we're a collaborator on the fork.
2. `isCrossRepository=true` **and** `maintainerCanModify=true` **and** `BASE_PUSH=true` —
   the fork-PR case: the author allowed maintainer edits and we maintain the base repo.

Otherwise `CAN_PUSH_HEAD=false`.

#### A `false` is a routing signal, never an error

A false `maintainerCanModify` is ordinary for organization-owned forks, disabled settings,
and non-maintainer queries; it routes to inline review rather than aborting. State the
chosen disposition so the downgrade is not mistaken for failure.

#### Pushing

Check out with `gh pr checkout {PR_NUM} --repo "$GH_HOST/{OWNER}/{REPO}"`. Capture the reviewed `HEAD_SHA` and the head owner, repository and branch from the same PR snapshot. Compare them with fresh metadata before checkout and publication. On any change, stop for a fresh review. Run `check` immediately after checkout, before editing. Record `TESTED_SHA` immediately after committing only the verified changes. Require the working tree and index to match what passed validation, repeating checks on that commit if uncertain. Use `push` with the same original inputs and this pinned commit. Supply each value as a quoted argument.

```bash
bash ~/.claude/lib/review-push.sh check "$GH_HOST" "$HEAD_OWNER/$HEAD_REPO" "$HEAD_REF" "$HEAD_SHA"
```

```bash
bash ~/.claude/lib/review-push.sh push "$GH_HOST" "$HEAD_OWNER/$HEAD_REPO" "$HEAD_REF" "$HEAD_SHA" "$TESTED_SHA"
```

The helper requires the tracking branch and push URL to identify the PR head. It checks ancestry, updates only that ref with an exact lease and verifies its new SHA. On failure, do not guess another target or retry with a bare push. Resolve uncertain publication by reading the PR head back. Mark the review incomplete and block approval and merge until verified.

**A push can still be refused at the wire even when the probe said yes** — a token without
the scope for the head repo's owner, a branch protection rule on the fork, a repository
that went archived/read-only, or the author flipping the setting off mid-review. Treat a
failed push as a **downgrade, not an abort**: keep the commits locally, fall back to
posting the very same findings as inline review comments, and state in the review body
that the fixes were prepared but could not be pushed, so the author knows to apply them.
