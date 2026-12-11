---
description: List all available slashdo commands
---

# slashdo Commands

List all available `/do:*` commands with their descriptions.

## Steps

1. **List commands**: Print a table of all available slashdo commands:

| Command | Description |
|---|---|
| `/do:better` | Unified DevSecOps audit, remediation, per-category PRs, CI verification, and an optional multi-reviewer review loop (`--review-with`) |
| `/do:better-swift` | SwiftUI-optimized DevSecOps audit with multi-platform coverage (iOS, macOS, watchOS, tvOS, visionOS) |
| `/do:config` | View or set saved slashdo defaults (e.g. `--review-with`) so future commands can omit the flag — global or per-project (`--project`) |
| `/do:depfree` | Audit third-party dependencies and remove unnecessary ones by writing replacement code. Use `--heavy` for aggressive mode that targets all non-foundational libraries for replacement where feasible, or `--extreme` for zero-dependency mode — strongest model tier, no size ceiling, large libraries replaced when their used surface can be rebuilt behind parity tests |
| `/do:fpr` | Commit, push to fork, and open a PR against the upstream repo |
| `/do:goals` | Scan codebase to infer project goals and generate GOALS.md (refresh may file tracker issues) — `--prd` generates a detailed PRD.md instead (autonomous by default; `--interactive` to review with you) |
| `/do:help` | List all available slashdo commands |
| `/do:next` | Claim the next unclaimed tracker issue, implement it in an isolated worktree, ship a reviewed PR, and clean up — `--swarm[=N]` ships several independent issues in parallel, auto-picked or named (`--swarm #12 #14`) |
| `/do:omd` | Audit and optimize markdown files (CLAUDE.md, README.md, etc.) against best practices |
| `/do:plan-task` | Plan a task by investigating the codebase, then file a robust, decision-complete issue in the repo's tracker (GitHub `gh` / GitLab `glab`, auto-detected) — with an approval gate you can skip with `--yes` |
| `/do:pr` | Commit, push, and open a PR (GitHub) or merge request (GitLab) against the repo's default branch — `--merge` auto-merges once reviews and CI pass |
| `/do:pr-better` | Run a full do:better audit on the current branch, commit fixes directly, then open a single PR |
| `/do:prd` | Scan codebase to infer product requirements and generate a detailed PRD.md (`/do:goals --prd`) |
| `/do:push` | Commit and push all work, logging it per the project's own changelog convention |
| `/do:release` | Prepare, review and merge a release PR and verify publication |
| `/do:replan` | Automated audit/triage of the issue tracker — close completed issues, file new work, keep the backlog lean (migrates a legacy PLAN.md once) |
| `/do:review` | Review changes, fix and commit locally or push and approve eligible PRs/MRs. Use `--report-only` for findings alone |
| `/do:rpr` | Fix review feedback, push commits and resolve threads |
| `/do:scan` | Read-only safety audit of an unfamiliar directory — flags malware patterns, network calls, and vulnerable deps without executing code |
| `/do:simplify` | Refactor-only audit — architecture, DRY, simplification, and cognitive load — shipped as per-category PRs that must not change behavior (`/do:better --simplify-only`) |
| `/do:update` | Update slashdo commands to the latest version |

2. When npm is present compare `npm view slash-do version` to `~/.claude/.slashdo-version`. On failure, missing marker or absent npm, say the update status is unknown. Check `command -v npx` directly for installation. Codex, Antigravity and Grok require Node.js with npx. Only Claude Code and OpenCode support the curl installer.

## Notes

- **Code host and tracker support**: slashdo runs on GitHub (cloud and Enterprise Server) and GitLab (cloud and self-managed). Issue tracking defaults to your code host; Jira is also supported as a tracker for every tracker-backed command. Auto-detection reads the `origin` remote, and an unrecognized host aborts rather than guessing; override with `/do:config --code-host github|gitlab` or `--tracker github|gitlab|jira` (save globally or per-repo with `--project`; Jira also needs `--jira-project <KEY>`).
- Work is tracked in the project's issue tracker. The default when nothing else is configured is the repo's GitHub/GitLab issues. `--issues-label`, `--self`, `--collaborators`, and `--trusted-authors` still apply. Have a legacy PLAN.md? Run `/do:replan` once to migrate it.
- `--report-only` returns findings without publishing for better, better-swift, simplify, depfree and review. `--scan-only` on audits files issues.
- For more info, see https://github.com/atomantic/slashdo
