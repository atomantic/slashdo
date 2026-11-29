# Release v4.6.0

Released: 2026-11-29

## Highlights

- **`/do:next --swarm` runs a named list as a rolling pool.** Before, a batch larger than the concurrency cap ran in fixed waves, and each wave waited for its slowest member. Now the next issue starts as soon as a slot frees, and each PR merges as soon as its agent returns. An issue that depends on another named issue waits for that issue to merge. Two issues predicted to touch the same files never run at the same time.
- **Every issue you name is reserved, and existing reservations are adopted.** Every vetted swarm member is now labeled in-progress right away, so the first issues to launch no longer sit unmarked until their workers claim them. If a named issue (in a swarm or `/do:next #N`) carries only a bare `in-progress` label, with no assignee, branch or PR, the run adopts that reservation instead of dropping the issue as already claimed.
- **New `model:ultra` dispatch tier.** An opt-in tier for frontier-level reasoning. It falls back to `heavy`, or to the session model, when unavailable. `/do:next --model` and `/do:plan-task --model` both accept it.
- **The agy reviewer warns about personal Google sign-ins.** Google's Antigravity terms allow suspending an account whose personal login is driven by other software. The agy loop checks which sign-in agy will use and, when it is a personal account, warns and names the alternatives: a Gemini API key, Application Default Credentials, or a Google Cloud project. It still runs the review.
- **The merge gate handles "no checks reported" right after a push.** Before the first workflow registers, `gh pr checks` reports `no checks reported`. The gate now checks branch protection in that case, exactly as it does for `no required checks reported`.
- **Documented release procedures set their own review range and local test scope.** On the documented-procedure path, `/do:release` now runs only what the project's procedure requires locally and reviews the range it names. Projects whose release PR CI already runs the full suite no longer repeat it before every release.

## Changed

- Swarm workers, and the single-issue `/do:next` flow, now run the repository's post-`git worktree add` dependency-linking command when `CLAUDE.md` / `AGENTS.md` defines one, so tests run against linked dependencies instead of a fresh install.
- Swarm worker briefs now say to:
  - return an issue whose premise turns out to be false as `skipped`, with evidence
  - stop only processes they started themselves, never by name
  - search the repository for tests and docs that pin any text they change
  - pass the review flags through unchanged
- Harnesses that return sub-agent results only as a group keep grouped scheduling under the same launchable rules. The swarm summary table drops its `wave` column.
- When the documented-procedure release path narrows the review range, it passes that base to every configured local reviewer, and the full commit log is still read for the version and notes.

## Full Changelog

**Full Diff**: https://github.com/atomantic/slashdo/compare/v4.5.0...v4.6.0
