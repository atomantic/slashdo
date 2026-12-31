# Merge gate

This is the merge procedure for `/do:pr --merge`, `/do:next` Phase 6, and `/do:next --swarm` Phase C. The caller has already applied its own review gate and decided the PR/MR should merge. This file does the rest: it resolves the method, waits on required CI, runs the merge, and reads the result back. It never overrides branch protection. The wait-mode command is the executable `ci_wait_merge` host verb; callers use this shared partial rather than copying a forge branch.

## Inputs

The caller sets each value before it reads this file:

- `{PR}`: the PR (GitHub) or MR (GitLab) number.
- `{GIT}`: `git` when the working directory is the PR's checkout, or `git -C "<worktree>"` when the caller runs somewhere else (the swarm orchestrator).
- `{MODE}`: `queue` or `wait`.
  - `queue` hands the merge to the host's auto-merge, so it lands even after this session ends. Only `/do:pr` uses it, because nothing it does afterward depends on the merge having landed.
  - `wait` watches CI in this session and then merges directly, so a single read-back gives the final answer. `/do:next` and the swarm use it because their cleanup and issue closure depend on that read-back. A queued merge reads back as `OPEN`/`opened`, which would leave the worktree, branch, and issue stranded on every run.
- `{LINKED_WORKTREE}`: `1` when `{GIT}` runs in a linked `git worktree`, otherwise `0`. `/do:next` and the swarm always run in one (`1`). `/do:pr` resolves it in step 2.
- `{GH_HOST}`: the GitHub API host from `lib/gh-host.md`; the GitHub branch-protection queries pass it as `--hostname`.
- `{MERGE_METHOD}`: the method the caller's Parse Arguments recorded, from an explicit flag or the saved `merge-method` default. It may be unset. Step 1 completes it.

**The gate does not update the branch.** The default branch having advanced is not a reason to rebase, merge the base in, or restart CI/review; merge the head that was validated. Update the branch only when the host refuses the merge for a reason that needs it (the PR conflicts, or an enforced up-to-date requirement reports it behind) or the caller has evidenced semantic integration risk. Update it the way it will merge: with `{MERGE_METHOD}` `rebase`, rebase onto the default branch, because GitHub refuses to rebase-merge a head that contains a merge commit; otherwise merge the default branch in. Then rerun the affected validation, required reviews, and required checks on the new head, and push with `--force-with-lease` only if published history was rewritten. Missing or failing required checks, an unavailable required review, and a merge that is only queued all stay unmerged outcomes; step 5's `MERGED` read-back is the only success signal.

Shell variables do not survive from one Bash call to the next. Write every placeholder, including the resolved method, literally into each block.

## 1. Resolve the merge method (GitHub)

Never hardcode `--merge`. A repo that allows only squash or rebase rejects `gh pr merge --merge` every time. Use the first rule that matches:

1. `{MERGE_METHOD}` as the caller recorded it. It must be `squash`, `rebase`, or `merge`.
2. Otherwise, pick from the repo's allowed methods, preferring `squash`, then `merge`, then `rebase`:
   ```bash
   MERGE_METHOD="$(gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed \
     -q '[(select(.squashMergeAllowed) | "squash"), (select(.mergeCommitAllowed) | "merge"), (select(.rebaseMergeAllowed) | "rebase")] | first // empty')"
   [ -n "$MERGE_METHOD" ] || { echo "Could not resolve an allowed merge method — leaving the PR open."; exit 1; }
   echo "MERGE_METHOD=$MERGE_METHOD"
   ```

If the recorded value is invalid or no method resolves, **do not merge**. Leave the PR open, report why, and treat the result as `left open`. Otherwise, state the chosen method. On GitLab, skip this step: `glab mr merge` takes no method flag and uses the project's default.

## 2. Linked worktree: never `--delete-branch` there

`gh pr merge --delete-branch` also deletes the **local** branch. To do that, `gh` first checks out the default branch. Inside a linked worktree the checkout fails (`fatal: '<default>' is already used by worktree at …`), so `gh` **exits non-zero after the merge has already succeeded**. Any `||` fallback around the merge then fires against a PR that is already merged. The rule:

- `{LINKED_WORKTREE}=0`: append ` --delete-branch` to every `gh pr merge` below.
- `{LINKED_WORKTREE}=1`: never pass `--delete-branch`. Step 5 deletes the remote head once the merge is confirmed, unless the caller's own cleanup owns that deletion. The caller's cleanup also removes the local worktree and branch.

If the caller did not supply `{LINKED_WORKTREE}` (this happens only for `/do:pr`, which is often invoked from inside a worktree), resolve it:

```bash
GIT_DIR_ABS="$(cd "$(git rev-parse --git-dir)" && pwd -P)"
GIT_COMMON_ABS="$(cd "$(git rev-parse --git-common-dir)" && pwd -P)"
if [ "$GIT_DIR_ABS" = "$GIT_COMMON_ABS" ]; then
  LINKED_WORKTREE=0
else
  LINKED_WORKTREE=1
fi
echo "LINKED_WORKTREE=$LINKED_WORKTREE"
```

**Read the printed value and carry it forward yourself.** Re-expanding `$LINKED_WORKTREE` in a later Bash call yields an empty string, which silently takes the not-a-worktree path. Normalizing both paths with `cd … && pwd -P` is required:
- Unnormalized, `--git-common-dir` is *relative* when run from a subdirectory of a plain clone, so the plain clone is misreported as a linked worktree.
- `--path-format=absolute` is rejected by git < 2.31. Both outputs are then empty, they compare equal, and the probe fails *open* into `LINKED_WORKTREE=0`.

## Upstream target (steps 3-5)

Steps 3-5 push to, watch, and delete the ref named by the branch's upstream config. A bare `git push` pushes every same-named local branch under `push.default=matching`, and `origin` plus the local branch name is the wrong ref when the upstream is `upstream/feature-x` or `origin/pr-123-head`. Resolve the target once, before step 3, whenever `{MODE}=wait` or `{LINKED_WORKTREE}=1`. This is `lib/upstream-push.md`'s guard with `{GIT}` in place of `git`; that file explains each case:

```bash
BR="$({GIT} branch --show-current)"
UP_REMOTE="$({GIT} config --get "branch.$BR.remote")"
UP_REF="$({GIT} config --get "branch.$BR.merge")"   # already a full refs/heads/<name>
# Inherited base tracking (a worktree cut from origin/main auto-tracks it) is not a publication
# target: treat it as unpublished so feature commits never reach the default branch.
BASE_BRANCH="$({GIT} symbolic-ref --quiet --short "refs/remotes/$UP_REMOTE/HEAD" 2>/dev/null | sed "s@^$UP_REMOTE/@@")"
[ -n "$BASE_BRANCH" ] || BASE_BRANCH="$({GIT} remote show "$UP_REMOTE" 2>/dev/null | sed -n '/HEAD branch: (unknown)$/d; s/.*HEAD branch: //p')"
if { [ "$UP_REF" = "refs/heads/${BASE_BRANCH:-main}" ] || { [ -z "$BASE_BRANCH" ] && [ "$UP_REF" = refs/heads/master ]; }; } && [ "$BR" != "${UP_REF#refs/heads/}" ]; then UP_REMOTE=""; fi
if [ -z "$UP_REMOTE" ] || [ "$UP_REMOTE" = "." ] || [ -z "$UP_REF" ]; then
  echo "UPSTREAM=none (no remote upstream for '$BR')"
else
  echo "UP_REMOTE=$UP_REMOTE UP_REF=$UP_REF"
fi
```

Read the printed values and write them literally as `{UP_REMOTE}` and `{UP_REF}` below. On `UPSTREAM=none`, a `wait`-mode merge has nothing to push: do not merge, and report `left open`; step 5 deletes no remote branch.

## 3. Merge (GitHub)

**`{MODE}=queue`:** first try GitHub-native auto-merge: `gh pr merge {PR} --auto --{MERGE_METHOD}`. It lands when the required checks pass, even if this session ends. If it errors because auto-merge is not enabled on the repo, fall through to `wait`.

**`{MODE}=wait`:** push, wait on the **required** checks, then merge. Chain the steps with `&&` so that a failed push (which would leave CI watching the stale SHA) or a red check stops before the merge:

```bash
{GIT} push "{UP_REMOTE}" "HEAD:{UP_REF}" && \
  gh pr checks {PR} --required --watch --fail-fast && \
  gh pr merge {PR} --{MERGE_METHOD}
```

The watch covers **required** checks only, so an optional job cannot block a merge that branch protection would allow.

- **`no required checks reported` / `no checks reported`**: `gh pr checks` exits non-zero in both cases (the latter right after a push before the first workflow registers), and the empty report has two different causes. Do not merge on the report alone. Ask the forge whether the PR's base branch requires status checks: read `gh api --hostname "{GH_HOST}" repos/{owner}/{repo}/branches/{BASE}/protection/required_status_checks` (a `404` whose error body says the branch is not protected or has no required status checks is verified absence of classic requirements, not a failure; any other `404`, a `403` outside the narrow plan-tier fallback below, a rate limit, or malformed data is unresolved) and `gh api --hostname "{GH_HOST}" repos/{owner}/{repo}/rules/branches/{BASE}` with `--paginate`, reading every page before declaring the set empty (look for a `required_status_checks` rule). Treat any other failed or unreadable query as unresolved, never as an empty set: leave the PR open and report `left open`. The sole fallback for two explicitly plan-tier-restricted queries is below.
  - **Both policy endpoints return HTTP 403 with the exact GitHub.com message `Upgrade to GitHub Pro or make this repository public to enable this feature.`**: a plan-tier API limitation is not the same as a permission denial, and is not itself evidence of an empty required set. Use the fallback only if the caller has independently read the repository's CI contract and verified that no external or hosted PR check is expected (see [release CI gate](./release-ci-gate.md) for identifying expected CI). Record the open PR's exact head SHA, base branch and base SHA as `{VALIDATED_HEAD}`, `{BASE}` and `{VALIDATED_BASE_SHA}`. Require the clean local checkout's `{GIT} rev-parse HEAD` to equal that PR head and the repository's aggregate pre-merge validation to have passed on that exact head/base combination (use a disposable integration checkout if base has advanced); include every caller-required review of the validated head. Do not treat an omitted, failed or unknown local check/review as a pass. Then run the read-only proof and normal merge together, with the linked-worktree rule from step 2:

    ```bash
    bash ~/.claude/lib/github-no-pr-ci.sh "{GH_HOST}" "{owner}/{repo}" "{PR}" "{VALIDATED_HEAD}" "{BASE}" "{VALIDATED_BASE_SHA}" &&
      gh pr merge "{PR}" --repo "{GH_HOST}/{owner}/{repo}" --{MERGE_METHOD} --match-head-commit "{VALIDATED_HEAD}"
    ```

    The helper uses only authenticated forge reads, requiring explicit `protected:false`, the same clean/mergeable and non-draft PR head/base, empty unfiltered check rollup, complete workflow inventory (including the head repository on fork PRs) and immutable workflow source at both revisions. Its narrow YAML syntax proof accepts only scheduled, manual and release-only workflows (or no workflows); a possible PR, push, indirect, unknown, or unreadable workflow or common external CI configuration holds the merge. It requires `jq` and Ruby's standard Psych parser; missing tools, malformed/incomplete responses, authentication/permission refusals, rate limits, or a changed head/base all hold the merge. Do not install a parser or execute repository code just to prove workflow absence. If the helper prints `NO_HOSTED_PR_CI`, the immediately chained normal merge is allowed; GitHub remains the merge authority. If it refuses, leave the PR open and report the reason, never retry the merge alone or with `--admin`. This fallback does not replace the late-registration wait for expected checks and never waives a real hosted check; a changed head/base invalidates the local validation/review and must be checked again.
  - **The forge requires status checks, but none have registered for this head yet** (late registration: an aggregator such as `CI Gate` can stay absent for many minutes while its selected jobs run). First read `gh pr view {PR} --json mergeable --jq .mergeable`: `CONFLICTING` means GitHub starts no `pull_request` workflow for this head until the conflict is resolved, so no required check can attach however long you wait. Stop waiting and treat it as a conflict: a swarm re-syncs it in Phase C step 2; anywhere else, leave the PR open and report the conflicting files. `UNKNOWN` means GitHub is still computing it; read it again after a short wait. Otherwise keep polling `gh pr checks {PR} --required --watch --fail-fast`, re-running it after each short wait, for up to 30 minutes, and do not merge. If the required check attaches, follow the pass/fail paths below. If it never attaches inside the window, **do not merge**: leave the PR open, report the wait as incomplete, and treat the result as `left open`. Never change branch protection or bypass it as an admin to get past the wait.
  - **The forge requires no status checks** (each query either succeeded with an empty required set or verified absence as above, which is the same no-required-checks case `lib/release-ci-gate.md` accepts): the gate is vacuously satisfied. Run `gh pr merge {PR} --{MERGE_METHOD}` alone.
- **A required check fails**: apply the CI flake handling routine, which re-runs the failed jobs once on the same commit. Read it only in this case:

!read lib/ci-flake-handling.md

  If the same SHA passes on the re-run, it was a flake: run `gh pr merge {PR} --{MERGE_METHOD}` alone and log which check flaked. If it fails again, **do not merge**. Leave the PR open, report the failing check with its run URL, and treat the result as `left open`.

Every path that ran `gh pr merge` continues to step 5.

## 4. Merge (GitLab)

GitLab has no separate list of required checks. The project's pipeline-must-succeed setting applies instead.

**`{MODE}=queue`:** run `glab mr merge {PR} --auto-merge --yes --remove-source-branch`, which merges when the pipeline succeeds. If the installed `glab` does not support `--auto-merge`, fall through to `wait`.

**`{MODE}=wait`:** push, wait on the branch's pipeline, then merge. Pass `--branch` with `{UP_BRANCH}`, the `{UP_REF}` name without its `refs/heads/` prefix, so the wait watches the MR's branch, not whatever branch is checked out in the caller's working directory:

```bash
{GIT} push "{UP_REMOTE}" "HEAD:{UP_REF}" && glab ci status --wait --branch "{UP_BRANCH}" && glab mr merge {PR} --yes --remove-source-branch
```

**Why `wait` avoids `--auto-merge`:** `--auto-merge` only sets merge-when-pipeline-succeeds on the server and returns while the MR is still `opened`. A `wait`-mode caller's read-back would then see `opened` on every run and never clean up or close an issue. If a `wait`-mode caller must use `--auto-merge` anyway (for example, a very long pipeline), replace the single read-back in step 5 with a bounded poll of the MR state. Treat "still `opened` at the deadline" as queued, not merged. `--remove-source-branch` deletes the head branch on the server when the MR merges. It never touches a local checkout, so it is safe inside a worktree, and step 5 has nothing to delete on GitLab.

## 5. Read back, then delete the remote head

Never trust the merge command's exit status. `gh pr merge` exits zero on a repo with a **merge queue** while the PR is only queued, and both `--auto` and `--auto-merge` return before anything lands. After every merge path, read the state back:

- GitHub: `gh pr view {PR} --json state -q .state`. Expect `MERGED`.
- GitLab: `glab mr view {PR} --output json --jq .state`. Expect `merged`.

Any other value means the PR is **queued**, if `queue` mode or a merge queue accepted it, or **left open**. Report which one, and **delete nothing**: GitHub auto-closes a PR whose head branch disappears, which destroys both the open PR and a queued merge. Whether the PR is queued or left open, the repo's "automatically delete head branches" setting or the caller owns its branch.

On GitHub, once the PR reads `MERGED` with `{LINKED_WORKTREE}=1`, delete the remote head here, unless the caller says its own cleanup owns that deletion. Delete the resolved upstream target, never a hardcoded `origin` plus the local branch name, which could be an unrelated remote branch:

```bash
if [ "$(gh pr view {PR} --json state -q .state)" = "MERGED" ]; then
  if ! {GIT} push "{UP_REMOTE}" --delete "{UP_REF}"; then
    # rc 2 means "no such ref": the branch is already gone (the repo auto-deletes
    # merged heads), which counts as success. Any other rc is a transport or auth
    # failure that proves nothing, so do not report the branch as deleted.
    {GIT} ls-remote --exit-code --heads "{UP_REMOTE}" "{UP_REF}" >/dev/null 2>&1; RC=$?
    if [ "$RC" -eq 2 ]; then
      echo "note: remote branch {UP_REF} was already gone"
    else
      echo "ERROR: could not confirm {UP_REF} is gone (ls-remote rc=$RC) — delete it manually"
    fi
  fi
else
  echo "PR {PR} is not MERGED — keeping its head branch"
fi
```

Return one outcome to the caller: **merged**, **queued**, or **left open** (with the reason).

## 6. Close the issue (caller)

Closing the linked issue is the caller's step, and only on **merged**. A `Closes #<num>`
trailer closes a GitHub/GitLab issue on merge to the default branch; the caller
confirms with `issue_state`. On a Jira tracker nothing closes on merge, so the caller
runs [tracker-jira.md](./tracker-jira.md)'s "Close after merge" (transition to Done
with the PR URL). **queued** and **left open** close nothing.
