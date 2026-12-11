# Release v4.7.0

Released: 2026-12-11

## Highlights

- Use `--report-only` with `/do:review`, `/do:better`, `/do:better-swift`, `/do:simplify` or `/do:depfree` to get findings in the conversation without editing the project or publishing anything. The existing `--scan-only` audit option still files issues.
- `/do:next` now respects `--no-merge` and saved `merge=false` settings across a swarm, including PRs recovered after a worker stops.
- Reviews use policy from the target revision. Audit fixes stay separate from your staged, unstaged and untracked files.

## Review and delivery

- GitHub reviews verify the head repository, branch and commit before applying fixes. They push only the tested commit to the reviewed branch and stop if the remote moves. GitLab reviews also check the head and stop when required source is missing.
- Local reviews recognize GitLab and support a Git-only comparison with an explicit local base in report mode.
- `/do:push` handles outgoing commits on a clean tree and preserves unrelated staged paths. `/do:fpr` checks the upstream diff and existing PRs even when the fork is up to date.
- Release recovery checks the source repository and commit across paginated results and refreshes the target branch after automation creates a tag.

## Audits and issue batches

- Isolated audits leave the original checkout alone. When direct integration needs a clean tree, it records the exact stash, restores the index and keeps a backup. `/do:pr-better` keeps unrelated changes out of PR creation.
- Swarms keep opted-out PRs and their claims open and report dependencies waiting on a merge. Use `--plan` with a single named issue. Automatic and multi-issue batches reject it before claiming work.
- Abandoning a claim requires the remote branch to match its original published commit.

## Installation and maintenance

- All 21 Codex skills keep argument syntax in the body and use compatible metadata. Five large skills load optional procedures only when needed.
- Help and update instructions explain which environments require npx, check the installed version and identify tracker writes. The OpenCode curl installer now points to its own version file.
- Added regression tests for branch selection, stash restoration, incomplete reviews, swarm decisions and generated skills. Bounded installer test concurrency on busy hosts.
- Updated the GitHub Release action to 3.0.5 in [#561](https://github.com/atomantic/slashdo/pull/561).

## Full Changelog

[Compare v4.6.2 to v4.7.0](https://github.com/atomantic/slashdo/compare/v4.6.2...v4.7.0)
