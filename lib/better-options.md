# Better options

Parse `$ARGUMENTS` before discovery. Record explicit flags separately so saved defaults cannot override them. Reject missing values, unknown reviewer slugs, malformed suffixes, and invalid numeric/mode values before starting work.

| Option | Effect |
|---|---|
| `--interactive` | Enable decision prompts only with a human available; default autonomous. |
| `--report-only` | Return findings inline without edits, tracker writes or publication. Mutually exclusive with `--scan-only`. |
| `--scan-only` | Stop after planning; no worktree, code changes, or PRs. File every surviving finding as an issue before exit. |
| `--simplify-only`, `--refactor-only` | Set `SIMPLIFY_ONLY=true` and `STRICT_MODE=true`; use the simplify contract. |
| `--strict`, `--nuclear` | Set `STRICT_MODE=true`; structural blocker findings become CRITICAL. |
| `--no-merge` | Stop publication after PR creation; skip CI/review/merge, then safely finalize without touching local edits. |
| `--issues` | Deprecated no-op; print once: `--issues is now the default (PLAN.md mode was removed); the flag can be dropped.` |
| `--no-issues` | Abort: `--no-issues is no longer supported: PLAN.md mode was removed. slashdo records work only in the project's issue tracker.` |
| `--issues-label <name>` | Optional scoping label. Set `PLAN_LABEL` from the flag, else the saved `issues-label` key, else empty (no extra scoping label). |
| `--reviewer-applies` | `REVIEWER_APPLIES=true`; the `codex` pass lets that CLI apply fixes (the only verified write-isolated profile); the loop keeps every other reviewer review-only. |
| Paths / focus areas | Restrict every audit and remediation phase to the requested scope. |

With `--report-only` set `REPORT_ONLY=true`, reject explicit reviewer or editing options and skip all saved defaults and review sections below. Use no reviewers. Preserve explicit audit scope and strictness and return to the caller.

## Saved defaults

Leave omitted configurable values unset until saved defaults have been applied. Explicit flags win, then project-over-global saved values, then built-in defaults:

!read lib/review-config-defaults.md

Under that same precedence this command also reads the `issues-label` key (→ `PLAN_LABEL`). It ignores a saved `issues` key and does not consult `merge`/`merge-method`.

## Review options

Only when `$ARGUMENTS` carries a review flag (`--review-with`, `--review-mode`, `--review-stop-on-findings`/`--review-stop-on-clean`, `--review-iterations`) or the saved defaults carry a `review-*` key, read the shared grammar — entry syntax, `~opt`/`~max=`/`~effort=` suffixes, dedupe, and model-bracket forwarding — before validating those values; do not restate it here:

!read lib/review-flags.md

After defaults, unresolved reviewers become `[]`; unresolved simplify/strict flags become false. No built-in reviewer is selected, including Copilot. Empty reviewers leave PRs open. The review loop and merge run on GitHub and GitLab alike; only the `copilot` reviewer is GitHub-only. The shared review wrapper owns the final aggregate gate; do not reimplement its optional, cap, or stop-mode semantics.
