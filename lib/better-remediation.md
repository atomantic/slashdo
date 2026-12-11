## Phase 3: Worktree Remediation

Only CRITICAL, HIGH, and MEDIUM findings are remediated. LOW findings are filed as issues, not auto-remediated. Test Quality & Coverage findings belong to Phase 4c.

### 3a: Setup

- Record `START_SHA` from HEAD and the original branch. Leave the user's index, tracked edits, untracked files and stash stack untouched. Base the worktree on committed HEAD, revalidate findings against that snapshot and report changes that exist only in the dirty tree. Keep all category operations in isolated worktrees. Only direct integration may require saving edits.
- Reuse the `DATE` recorded in [0d](./better-discovery.md), suffix included — never recompute it here. The staging worktree is the directory `{BRANCH_PREFIX}-{DATE}` beside `{REPO_DIR}`, on a new branch `{BRANCH_PREFIX}/{DATE}`. Record `WORKTREE_DIR` as its absolute path, because sub-agents do not share your working directory and a relative path would resolve somewhere else for them.

### 3b: Foundation Utilities

Skip when Phase 2 identified no Foundation work. Otherwise you (the orchestrator), not an agent, create every Foundation utility before any worker spawns. On exit:
- Code extracted from an existing module has its importers updated in the same commit. Keep a re-export at the old location only where it is public API that code outside the repository may import.
- `{BUILD_CMD}` passes in `{WORKTREE_DIR}`.
- The utilities are committed with only their specific files staged (fallback subject `refactor: add shared utilities for {purpose}`).

### 3c: Parallel Remediation

One worker per actionable category in the caller's Phase 2 map, batched to the host's available slots (cap concurrency, not coverage). Resolve `REMEDIATION_MODEL_TIER` per the model-tier guidance for each worker. <!-- if:teams -->Use `TeamCreate` named `{BRANCH_PREFIX}-{DATE}` with one `TaskCreate` per category; each teammate marks its task complete via `TaskUpdate`.<!-- else -->Spawn them as parallel sub-agents and wait for all to return.<!-- /if:teams -->

Category rules (a caller with a narrower roster supplies its own):
- Dependency Freedom — write the replacement, update every import, remove the package from the manifest, and regenerate the lock file; no source file may still reference it.
- UX — fix layout, markup, and CSS mechanics without redesigning, above-the-fold first; consolidation preserves rendered output, copy, and design intent. A needed design decision picks the variant with the most call sites, noted in the commit message.
- Structural Ambition — apply the specific reframing each finding names; a "cleaner version of the same idea" does not count. An infeasible reframing is left as-is with the reason in the commit message, never replaced by a cosmetic change.
- Cognitive Load — apply the named transformation and nothing else; a rename covers every call site in the same commit.

**Ownership:** every file has exactly one worker. When two categories touch the same file, one worker gets both sets of findings — Security takes validation logic, DRY takes import consolidation, and Dependency Freedom takes files that are solely import/usage sites of a removed package. Build `{FINDINGS}` from the spool per [lib/better-issue-mode.md](./better-issue-mode.md)'s Phase 3 rule. Because all workers share `{WORKTREE_DIR}`, each worker first registers newly created owned files with `git add -- <new-owned-files>` (explicit paths only), then commits only its owned files atomically via `git commit --only -m "<subject>" -- <owned-files>` (retrying once on a transient `.git/index.lock`), and Phase 4 runs the authoritative full-worktree `{BUILD_CMD}` and `{TEST_CMD}` after all parallel workers finish.

Instantiate each worker from this template:

!read lib/remediation-agent-template.md
