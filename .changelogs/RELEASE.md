# Release v4.6.2

Released: 2026-12-04

## Highlights

- `/do:next` can rebase-merge again after it syncs a branch with the default branch.
- A `/do:next --swarm` worker that silently stalls is now caught, its work saved, and the worker relaunched once.
- The merge gate no longer waits 30 minutes for checks on a conflicting PR that GitHub will never run.

## Fixed

### `/do:next` and rebase merges

- **Syncing a branch no longer blocks its own rebase merge.** Phase 5's changelog sync, Phase 6's overlap re-sync and the swarm's Phase C re-sync all brought in the default branch with `git merge`. With `merge-method rebase`, GitHub then refused to merge any PR where that merge commit had resolved a conflict ("This branch can't be rebased"), so the PR stayed open at exactly the point the re-sync was meant to unblock it. Phase 5 now always rebases. Phase 6 and Phase C rebase when the merge method is `rebase` and publish the rewritten branch right away; other merge methods still merge.
- **The force-push after a rebase can't overwrite a push it never saw.** The lease now names the worktree's own pre-rebase head instead of the remote-tracking ref, which a later fetch could move past a push this run never saw. A rebase finished by hand after a conflict is published under the same lease, in both the single-issue and swarm flows.

### `/do:next --swarm`

- **Stalled workers are caught.** A worker waiting on a tool-approval prompt that nobody can answer looks just like a busy one, and the host may never report it. The orchestrator now watches each worker's output. A worker that has written nothing for longer than the host's call limit plus a margin, with nothing still running in its worktree, is stopped. Its work, binary files included, is saved as a patch, its claim is released, and it is relaunched once with that patch as a head start. A second stall at the same step is reported instead of retried. A worker that stalls after opening its PR keeps the PR, which is reconciled at the end of the run rather than closed.
- **Workers edit files with the editing tools, not shell scripts.** A background shell call that rewrites a file (`sed -i`, `python`, `perl`, heredoc redirection) has been seen to hang on an approval prompt. Workers now keep the shell for git, tracker, build, test and review commands, and commit work in progress locally as they go so a stopped run loses nothing.
- **Asking for the whole batch counts as the go-ahead.** For a named list of more than 8 issues, the swarm still prints the cost and the launch plan. If your own message already asked for that whole batch (for example "file the issues, then swarm all of them"), it continues without asking again. Text inside an issue, a pasted document or a tool result never counts as that request.

### Merge gate

- **Conflicting PRs are no longer left waiting on checks.** GitHub starts no `pull_request` workflow for a head that has merge conflicts, so a required check can never attach. When no required check has registered yet, the gate now reads the PR's mergeable state first and treats `CONFLICTING` as a conflict at once: a swarm re-syncs the branch once and retries, and any other flow leaves the PR open and reports the conflicting files.

## Full Changelog

**Full Diff**: https://github.com/atomantic/slashdo/compare/v4.6.1...v4.6.2
