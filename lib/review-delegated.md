## Delegated Review Passes (`--review-with`)

**Skip this section when `REVIEW_AGENTS` is empty.** With `PR_MODE=true` and `--draft`, also skip hosted (`copilot` / `@<login>`) passes and any reviewer publication or push: draft mode publishes nothing.

**Hosted delivery overrides every shared loop, including retries, parallel dispatch and the fix tail.** Pass this restriction to each delegate. In inline or draft mode collect findings only, disable reviewer edits and never commit, rebase or push. In apply mode the orchestrator alone publishes tested fixes through the host partial’s pinned push procedure against the last confirmed reviewed head. Verify each new head before continuing. Skip and record as inconclusive any pass that cannot enforce these constraints. Never use a generic upstream push for a hosted review.

After the host CLI's self-review has fully completed for the active mode (local: fixes applied and Convention Encoding done; PR: review posted, Convention Encoding deliberately skipped), hand off to the **multi-reviewer loop**. Do NOT block delegation on a phase that is intentionally inert for the current mode.

The wrapper takes the values resolved in Parse Arguments (`{REVIEW_AGENTS}`, `{REVIEW_STOP_MODE}`, `{REVIEW_MODE}`, `{REVIEWER_APPLIES}`, `{REVIEW_ITERATIONS}`, `{REVIEW_MODELS}`), plus:

- `{GH_HOST}` — the GitHub API host established in "Determine Scope" (the PR URL's host in PR mode, the `origin` remote's host in local mode).
- `{CODE_HOST}` / `{CR_NOUN}` — in PR mode, the reference's host from Parse Arguments: `github` / `PR` for a GitHub PR, `gitlab` / `MR` for a GitLab MR. Never re-derive them from `origin` there. In local mode, use the `origin` code host from `lib/vcs-host.md`. When the list has a `copilot` or `@<login>` entry and the deferral path has not already resolved it, read and run that partial now. It selects the verb file the host-side loops run, so `@<login>` works on the branch's GitLab MR too.
- `{WAIT_SCHEDULE}` — for each host-side entry, the default for that reviewer kind ("Wait schedules" in the host-reviewer file); this command does not override it.

Per-agent dispatch inside the wrapper:

- `copilot` and `@<login>` — host-side and PR/MR-bound: only meaningful when a PR/MR exists for the current branch (local mode) or when `PR_MODE=true`. `copilot` (GitHub only) requests a review through the shared host-reviewer template plus the Copilot delta; `@<login>` requests a review from the code-host user `{REVIEWER_LOGIN}` through the shared template. If no PR is associated with the current branch in local mode, print `Skipping copilot pass: no open PR on {branch}.` / `Skipping @{REVIEWER_LOGIN} pass: no open PR on {branch}.` and continue to the next agent. In GitLab MR mode, the GitLab verbs resolve the project from `origin`, so an `@<login>` pass runs only when `MR_IN_CHECKOUT=true` (set in `lib/review-mr-mode.md`). Otherwise print `Skipping @{REVIEWER_LOGIN} pass: this checkout is not {GL_PROJECT}; run /do:review from a clone of it to add host reviewers.` and record the pass `skipped`.
- `codex` | `agy` | `claude` | `grok` | `pi` | `cursor` | `opencode` | `cmd` | `ollama` — invoke the local-agent review loop (ollama: the Ollama review loop). The CLI runs a self-contained single-agent review prompt headless (codex: `codex review --base "$BASE_BRANCH"`; the others: `git diff $BASE_BRANCH...HEAD` inside the prompt) — never the `/do:review` multi-sub-agent skill, which hangs headless. The loop publishes nothing to the PR; in review-only mode it emits findings to stdout and the orchestrator owns any PR comment.
  - In **local branch mode**, set the wrapper's `BASE_BRANCH=$BASE_BRANCH` so the inner loop reviews against the same base this self-review used (with the host's just-committed fixes in HEAD).
  - In **PR mode**, a local `git diff` needs a checked-out branch and a resolvable base ref — a PR URL won't resolve — so **these passes are skipped** unless the PR branch is checked out locally with a resolvable base (`copilot` is the PR-by-URL reviewer), printing `Skipping {agent} pass in PR mode: the local-agent loop reviews a local git diff and cannot resolve a PR URL. Use --review-with {agent} against a local branch instead.` Each skip is recorded in the per-pass table as status `skipped`, treated like a non-fix inconclusive for `{OVERALL_STATUS}` purposes.

### Multi-reviewer wrapper

Read when `REVIEW_AGENTS` is non-empty:

!read lib/multi-reviewer-loop.md

### Inner loop bodies (referenced by the wrapper)

Read only the bodies for reviewer kinds present in the agent list.

For every `copilot` or `@<login>` entry, read the shared host-reviewer template (its sub-agent runs the `{CODE_HOST}` verb file):

!read lib/host-reviewer-loop.md

Only for `copilot` entries on GitHub, also read the Copilot delta:

!read lib/copilot-review-loop.md

Only for an entry that is none of `copilot`, `ollama`, or `@<login>` (every other slug — the fixed CLIs and `cmd[<invocation>]` alike — dispatches through this one loop; a future addition needs no new gate here):

!read lib/local-agent-review-loop.md

Only for `ollama` entries:

!read lib/ollama-review-loop.md

### Final report (when delegated passes ran)

After the wrapper exits, append its aggregate report to the self-review summary (self-review = pass 0, delegated passes 1..N). The final overall status is whichever is worse: the self-review's "issues remaining" count or the wrapper's `{OVERALL_STATUS}`.
