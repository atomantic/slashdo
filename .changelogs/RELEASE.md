# Release v4.8.0

Released: 2026-12-12

## Highlights

- `/do:next --swarm` workers now open their PRs as drafts. The orchestrator marks each one ready only after its review gate passes, so nothing that merges green PRs can land one before it has been reviewed.
- `/do:next` re-checks an issue against the tracker and the current default branch before editing. It skips work that is already resolved, no longer actionable or waiting on an unshipped prerequisite, records why, and moves on to the next eligible issue.
- Naming an issue no longer overrides its blockers. A named issue still bypasses parking labels and queue filters, but its prerequisites must have shipped before implementation starts.

## Swarm PRs

- `/do:pr` accepts `--draft` to open a new PR or merge request as a draft. It applies only at creation, is never read from saved defaults and cannot be combined with merging.
- A PR that is marked ready and then stopped by a failed required check or a conflict goes back to draft. A queued PR, or one waiting only on a required approving review, stays ready.
- A resumed `/do:next #<issue>` that lands on a draft left by a swarm worker marks it ready after its own review gate passes.
- Swarm workers wait for slow reviewers instead of cutting them short, use every review round the iteration cap allows, and return `/do:pr`'s aggregate status unchanged.

## Claim validation

- Skipped issues release their claim only when it is safe: the claim is still yours, no PR exists and there is no work to preserve. The run summary lists every skipped issue with its reason, even when a later issue ships.
- Auto-pick continues past a skipped issue with the original filters. A named single issue reports the skip and stops. A swarm worker returns the skip, or a `needs-input` question, to the orchestrator so independent work continues.
- A renamed file or function no longer stops the run when repository history identifies one replacement. The command asks only when different plausible targets would change the work.
- Prerequisites are verified in the claim branch itself. A closed predecessor issue or an open PR alone does not count as shipped.
- GitLab and Jira blocker lookups require exactly one JSON document, so a concatenated or partial response is treated as unresolved rather than unblocked.

## Full Changelog

[Compare v4.7.0 to v4.8.0](https://github.com/atomantic/slashdo/compare/v4.7.0...v4.8.0)
