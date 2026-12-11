## Pre-Release Checks

1. Check out the source branch and bring it up to date (`git pull --rebase --autostash`).
2. Fetch the target: `git fetch origin "refs/heads/{target}:refs/remotes/origin/{target}"`. Every later diff and history check reads `origin/{target}`, so the target is never checked out locally.
3. Run the project's test suite and, if it has one, its build (per the project conventions already in context, or its package manifest).

## Recover Prepared Release State

An interrupted run must resume the version it already prepared rather than bump again. Before determining a version, look for prepared state in this order. A forge query that fails or returns malformed data is INCOMPLETE, never "nothing found".

1. **A pending admission {CR_NOUN}.** When `{source}` is gated (see **Resolve Source Branch Admission**), an earlier run may have pushed the preparation to a temporary `release-prep/*` branch that has not merged. Read all pages of open {CR_NOUN}s targeting `{source}` (GitHub: `gh api --hostname "{GH_HOST}" --paginate "repos/{owner}/{repo}/pulls?state=open&per_page=100"`, GitLab: `glab api --paginate "projects/:id/merge_requests?state=opened"`). Filter by exact target, same-repo source and `release-prep/` head prefix. With exactly one, fetch its branch from origin, require `FETCH_HEAD` to match the recorded head SHA, then `git merge --ff-only FETCH_HEAD` and verify HEAD equals that SHA. Reuse that admission request. More than one, or a failed fast-forward, is INCOMPLETE: name the stale {CR_NOUN}s for the user to close.

2. **A preparation commit**, found by its subject:
   ```bash
   git fetch origin "refs/heads/{target}:refs/remotes/origin/{target}" \
     || { echo "INCOMPLETE — Prepared release state is unverified; origin/{target} could not be fetched."; exit 1; }
   TAB="$(printf '\t')"
   pending=$(git log --format='%H%x09%s' "origin/{target}..HEAD") || exit 1
   landed=$(git log --format='%H%x09%s' "origin/{target}") || exit 1
   echo "UNMERGED=$(grep -m1 -E "${TAB}{release_subject_regex}\$" <<< "$pending")"
   echo "ON_TARGET=$(grep -m1 -E "${TAB}{release_subject_regex}\$" <<< "$landed")"
   ```
   - **`UNMERGED` is set** — a release was prepared and has not reached `{target}`. Resume it: `{PREPARED_RELEASE_SHA}` is its SHA, `{version}` the version in its subject, `{TARGET_RECOVERY}=false`.
   - **Only `ON_TARGET` is set** — that is the newest release already merged. Check that it was published: its tag exists on the remote (`git ls-remote origin "refs/tags/<its tag>"`) and, when `{publishes_release}=true`, its release object is published (`gh release view <its tag> --json isDraft,isPrerelease,publishedAt` shows a non-draft, non-prerelease release with a publish time; on GitLab `glab release view <its tag> -F json`, where there is no draft state, `upcoming_release` is the prerelease flag and `released_at` the publish time). Tell "not found" apart from a failed lookup; only the first means unpublished. If both are present there is nothing to recover. If either is missing, the merge happened but publication was never verified: resume with `{PREPARED_RELEASE_SHA}` and `{version}` from that commit and `{TARGET_RECOVERY}=true`, and identify its release {CR_NOUN} — the merged `{source}` → `{target}` {CR_NOUN} whose head contains that commit (`git merge-base --is-ancestor`). Exactly one must qualify; record its `{PR_NUMBER}` and URL. Zero or several is INCOMPLETE.
   - **Neither is set** — no prepared release; determine a new version below.

When resuming, confirm the checked-out package version equals `{version}`; a mismatch is INCOMPLETE, and the prepared state is left as it is for investigation. Then skip **Determine Version and Finalize Changelog** — no new bump, no rewritten notes, no second release commit — and continue at **Local Code Review**. With `{TARGET_RECOVERY}=true` the release {CR_NOUN} is already merged, so continue directly at **Post-Merge** (Checkpoint 3).
