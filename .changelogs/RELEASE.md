# Release v4.9.0

Released: 2026-12-22

## Highlights

- The default `plan` issue label is retired. Commands now work across all open issues and file new ones without a scoping label unless you ask for one.
- `/do:replan` triages every open issue alongside `GOALS.md`, `PRD.md` and `docs/`, so issues that never carried `plan` are no longer invisible to it.
- To keep a curated queue, pass `--issues-label <name>` or save it with `/do:config --issues-label <name>`.
- The Claude Code statusline reports context usage as Claude Code measures it, so it no longer overstates usage by reserving the compaction buffer a second time.

## Upgrading

- If you relied on the old default, run `/do:config --issues-label plan`. Without it, `/do:replan` can close or label any open issue in the tracker, not only your former `plan` items.

## Changed

- `/do:replan`, `/do:next`, `/do:review`, `/do:rpr`, `/do:depfree`, `/do:goals` and the `/do:better` family apply a scoping label to filed issues only when `--issues-label` or a saved `issues-label` default supplies one.
- The simplify audit's memory of rejected refactors is now found by the `rejected-reframing` label, narrowed by your scoping label when you set one.

## Fixed

- The statusline uses the context percentage reported by Claude Code. When the auto-compact window is smaller than the model's full context, it shows both figures, for example `91% compact · 36% full`.
- The statusline shows no context bar when Claude Code reports no percentage.
- `/do:plan-task` applies a saved `issues-label` default, so issues it files appear in the queue that label scopes.
- On GitLab, issue and merge request listings no longer pass a `--state` flag that `glab` does not support, and `/do:replan` pages through more than 100 open issues.

## Internal

- Bumped `softprops/action-gh-release` to 3.0.6 in the release workflow.

## Full Changelog

[Compare v4.8.0 to v4.9.0](https://github.com/atomantic/slashdo/compare/v4.8.0...v4.9.0)
