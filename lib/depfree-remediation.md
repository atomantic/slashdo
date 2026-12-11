## Phase 3: Worktree Remediation

### 3a: Setup

All changes happen in a new worktree, so the user's checkout — its branch, index and uncommitted work — is never touched and needs no stash.

1. Set `DATE` to today's date (YYYY-MM-DD), `BRANCH` to `depfree/{DATE}` and `WORKTREE_DIR` to the absolute path `{parent directory of REPO_DIR}/depfree-{DATE}`. If that branch or directory already exists (an earlier run today left its PR open), append `-2`, `-3`, … to both until the name is free, and mention the earlier one in the final summary.
2. Create the worktree from the branch the PR targets, not from whatever is checked out:
   ```bash
   git fetch origin {DEFAULT_BRANCH}
   git worktree add "{WORKTREE_DIR}" -b {BRANCH} origin/{DEFAULT_BRANCH}
   ```
3. Phases 1–2 read the user's checkout. If it was not at `origin/{DEFAULT_BRANCH}`, confirm in the worktree that each planned package is still in the manifest and still used as analyzed, and drop any that is not.

### 3b: Write replacement code

Dispatch one sub-agent per dependency (or per group) at `REMEDIATION_MODEL_TIER`, with the agent count from the Modes table. Give each a non-overlapping set of files: if two removals would touch the same source files, or share one owned module, give them to one agent. In extreme mode each agent gets one package or one owned-subsystem group, because a large replacement needs the whole context window.

Agents share one worktree, so they only edit files; the orchestrator does all committing and is the only one that edits the manifest and lock file.

Brief each agent with:

```
<context>
Project type: {PROJECT_TYPE}
Build command: {BUILD_CMD}
Test command: {TEST_CMD}
Working directory: {WORKTREE_DIR} (a git worktree; do all work here)
Depfree mode: {DEPFREE_MODE}
Reasoning effort: {max in extreme mode; otherwise omit this line}
</context>

<task>
Remove the dependency on `{PACKAGE_NAME}` and replace it with owned code.

Current usage:
{USAGE_DETAILS from Phase 1b — imported symbols, call sites, files}

Replacement strategy: {STRATEGY from Phase 2, including the owned module location}

1. Write the replacement and update every import of the package to use it.
2. Update tests that mock the package or import helpers from it.
3. Run `{BUILD_CMD}` and the tests covering the files you changed. The manifest still lists the package, so it still resolves; that is expected.
4. Report the files you created and changed, the lines of owned code, and anything you could not replace.
</task>

<guardrails>
- Preserve behavior for every current call site and documented invariant. You may omit input shapes that are provably unreachable from the usage above, but do not narrow behavior for any real call site.
- Do not add a new dependency to replace the old one.
- Do not edit the manifest or lock file, and do not run git add or git commit. Other agents are editing other files in this same worktree; the orchestrator removes the packages from the manifest and commits each replacement after you report. A build or test failure outside your files may be another agent's work in progress — report it and leave it alone.
- Keep the replacement minimal and put shared utilities where the project already keeps such code.
- {Size rule for this mode, from the Modes table: default — if the work exceeds twice the estimate, stop and report instead of forcing a bad replacement; heavy — stop only past 300 lines or when it needs deep domain expertise; extreme — size is never a reason to stop, and a skip must come back with a design sketch of the owned module and what blocks it.}
- {Extreme mode only: for a replacement above about 100 lines, first write the design note (used surface, owned API, parity test plan, reachable and provably unreachable edge cases, risk) to `docs/deps/{PACKAGE_NAME}.md`. Then write parity tests that fail against a stub and pass against the owned code before switching any call site; the work is done only when every call site's behavior has such a test. Read the library's source for the behaviors your call sites depend on — option defaults, error shapes, ordering guarantees, encoding edge cases — instead of inferring them from its README.}
</guardrails>
```

As each agent reports, commit its replacement on its own, staging only the paths it reported, so Phase 4 can revert one replacement without disturbing the others:

```bash
git -C "{WORKTREE_DIR}" add -- {files the agent reported}
git -C "{WORKTREE_DIR}" commit -m "refactor: replace {package} with owned {utility/code}"
```

Follow the project's commit convention where it states one; the subjects in this command are the fallback. If an agent fails, continue with the others and record the gap. In extreme mode, re-dispatch an agent that stalled on a large replacement once, with the design note it produced so far.

### 3c: Manifest and lock file

After every agent has finished, in the orchestrator:

1. Remove all replaced packages from the manifest(s) in one pass and commit: `chore: remove replaced dependencies from manifest`.
2. Refresh the lock file to match, without running install scripts or upgrading unrelated packages:
   ```bash
   # npm
   npm install --package-lock-only --ignore-scripts
   # yarn Berry (2.x+)
   yarn install --mode=update-lockfile
   # pnpm
   pnpm install --lockfile-only --ignore-scripts
   # Rust — refreshes Cargo.lock for the removed entries only
   cargo update --workspace
   # Poetry 2.x — `poetry lock --no-update` was removed; plain `poetry lock`
   # only touches entries affected by the pyproject.toml change
   poetry lock
   # pip-tools
   pip-compile requirements.in
   ```
   Run only the line for this project's package manager, from `{WORKTREE_DIR}`.
3. Commit the lock file: `chore: update lock file after dependency removal`.

## Phase 4: Verification

### 4a: Build and test

Run `{BUILD_CMD}` and `{TEST_CMD}` in `{WORKTREE_DIR}`. In extreme mode also run the project's end-to-end or smoke suite when it documents one — a framework swap can pass every unit test and still break request handling that only an integration path exercises.

On a failure, identify the replacement responsible and fix it in a new commit. If the fix is not evident, revert that replacement's commit with `git -C "{WORKTREE_DIR}" revert <sha>`, restore its manifest and lock entries, and record the package as reverted with the failing test — a working dependency is better than broken owned code.

### 4b: Diff review

Review `git -C "{WORKTREE_DIR}" diff origin/{DEFAULT_BRANCH}...HEAD` for behavior parity with each removed library: same inputs and outputs, the edge cases the original handled, correct error handling at system boundaries, and no new security or performance regression (a naive regex replacing a sanitization library, O(n²) code replacing an optimized parser).

In extreme mode, give this review to a second `heavy`-tier agent at effort `max`, with each replacement's design note as its checklist: every behavior the design lists as relied upon has a parity test, every edge case it lists as unreachable really is unreachable from the call sites, and the owned module introduces no new dependency.

Fix what the review finds, one commit per fix.

### 4c: Update the decision record

Rewrite `{DEPS_FILE}` in the worktree (create its directory if needed) from this run's decisions plus the reused prior rows:

| This run | Decision | Reason starts with |
|---|---|---|
| policy-kept | `KEPT` | `policy: <pattern>` |
| Foundational | `KEPT` | `foundational` |
| kept after usage analysis | `KEPT` | `audited:` and why |
| downgraded in Phase 1c | `KEPT` | `transitive:` and the chain |
| removed | `REMOVED` | the replacement (file or native API) |
| reverted in Phase 4a | `SKIPPED` | `reverted:` and the failing test |
| not attempted or abandoned as infeasible | `SKIPPED` | `infeasible:` and what blocks it (in extreme mode, the design sketch and issue) |

A reused prior row keeps its date and mode. Drop rows for packages no longer in the manifest, except this run's `REMOVED` rows. When a prior row at a stricter mode reached the same conclusion, keep the stricter mode — a heavy run agreeing with an extreme row does not downgrade it.

```markdown
# Dependency Audit Decisions

Maintained by `/do:depfree`, which reuses these rows to skip packages it has
already audited. A package is audited again after a major version bump, on a
run in a stricter mode than its row records (default < heavy < extreme), or
when its row is deleted. Policy, transitive and reverted rows are re-evaluated
on every run, and extreme runs re-test infeasible ones.

Last updated: {YYYY-MM-DD}

| Package | Major | Decision | Mode | Date | Reason |
|---------|-------|----------|------|------|--------|
| ...     | ...   | KEPT     | ...  | ...  | ...    |
```

Sort rows by package name. Commit the file as `docs: update DEPS.md with audit decisions` if it changed.

### 4d: No remaining references

Search the worktree's source for imports of each removed package and fix any that remain. Match import syntax for the language (`import`/`require`/`from`/`use`), not the bare name: names like `uuid`, `debug` or `color` are also ordinary words and will match comments, identifiers and the replacement files this run just wrote. Exclude vendored and build-output directories.
