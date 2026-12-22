---
description: Plan a task by investigating the codebase, then file a robust, decision-complete issue in the repo's tracker — GitHub (gh) or GitLab (glab), auto-detected from the git remote (custom/Enterprise hosts included), or a Jira project (jira). Drafts the issue and shows it for approval before creating; pass --yes to skip the gate.
argument-hint: "[<task description>] [--yes|-y] [--label <name>] [--model <tier>] [--effort <level>] [--enhance-with <list>] [--no-dedup] [--dry-run]"
---

# Plan Task — investigate, draft a robust issue, and file it in the tracker

Turn a rough idea into a **well-formed, claimable tracker issue**: investigate the
codebase to ground the task in reality (affected files, current behavior,
constraints), draft an issue with a clean title and a structured body, show it for
approval, then create it in the repo's tracker — **GitHub via `gh` or GitLab via
`glab`**, detected from the `origin` remote the way `/do:pr` detects its host, or a
**Jira project via `jira`** when `/do:config --tracker jira` selects one.

This is the **single-issue authoring** counterpart to `/do:replan` (which triages a
whole backlog): one specific piece of work, captured as a first-class issue that
`/do:next` can then claim and ship (see Phase 6).

**The bar: decision-complete.** The filed issue must be a *fully specified task, not
an open question* — the same **actionable-issues invariant** `/do:replan` holds itself
to. If planning surfaces a decision only the user can make (which of two approaches,
an ambiguous requirement, an unknown constraint), resolve it in the interactive gate
and fold the answer into the body. Under `--yes` (no gate), if a blocking question
remains unresolved, **stop and ask it** rather than filing a vague issue.

## Parse Arguments

Split `$ARGUMENTS` on whitespace. Tokens starting with `--` (and the short `-y`) are
flags; **everything else, joined, is the free-text task description**. Value flags
accept either `--flag=value` or `--flag value`. Order is free.

- **`<task description>`** — the idea to plan (e.g. `add a --dry-run flag to /do:pr
  that prints the PR body without pushing`). A starting point, not the final title.
  **If no description is given**, ask the user what the task is before doing anything
  else (do not invent one or infer it from recent git activity).
- **`--yes` / `-y`** — **skip the interactive approval gate** and file as soon as the
  draft is ready. A *blocking* open question still stops to ask (see the invariant
  above).
- **`--label <name>`** — add a label to the issue. Repeatable; a single value may be a
  comma-list (`--label bug,area:cli`). **Added to** any label Phase 4 infers, deduped.
  Labels are created if missing (idempotent) exactly as in
  [lib/plan-issue-setup.md](../../lib/plan-issue-setup.md) "Label creation".
- **`--model <tier>`** / **`--effort <level>`** — set the issue's **dispatch hint**
  yourself instead of letting Phase 4 infer it: `<tier>` is `light`, `medium`,
  `heavy` or `ultra`; `<level>` is `low`, `medium`, `high`, `xhigh` or `max` (see
  [lib/plan-issue-setup.md](../../lib/plan-issue-setup.md) "The dispatch hint"). A
  typed value wins for its axis and is not questioned at the gate; the other axis is
  still inferred. `none` suppresses an axis: no label, no inference. Reject anything
  else with `--model must be one of light, medium, heavy, ultra, none (got: {value}).` /
  `--effort must be one of low, medium, high, xhigh, max, none (got: {value}).`
- **`--enhance-with <list>`** — after the draft is written, pass it through an
  **ordered pipeline of enhancement agents** (Phase 3.5), each refining the previous
  one's output, before the approval gate. The list uses the `agent[model]` grammar of
  `--review-with` ([lib/review-flags.md](../../lib/review-flags.md)), including its
  aliases (`gemini`/`antigravity` → `agy`, `cursor-agent` → `cursor`) and
  first-occurrence dedupe, with the bracket stripped into a per-entry `{ENH_MODEL}`.
  Two things differ:
  - **Where the value ends.** The rest of `$ARGUMENTS` is free-form task text, so the
    value ends at the first whitespace *outside* any `[...]` bracket:
    `--enhance-with 'agy[Gemini 3.8 Flash (High)]' fix the login bug` must not leak
    `3.8 Flash (High)]` into the description.
  - **Which agents.** Only `codex`, `claude`, `agy`, `grok`, `pi`, and `cursor` are
    accepted: the agentic CLIs that take a free-form prompt and return a rewritten
    draft. `ollama` and `copilot` emit findings rather than rewrites and are rejected
    ([lib/enhance-loop.md](../../lib/enhance-loop.md) "Inputs" has the per-entry
    contract). Reject an unknown slug with
    `Unknown --enhance-with value: {value}. Use one of: codex, claude, agy, grok, pi, cursor.`

  Examples: `--enhance-with=grok`; `--enhance-with=codex[o3],grok` (Codex on `o3`
  first, then Grok on Codex's result). `--enhance-with=none` (case-insensitive) skips
  the pipeline, as does leaving the flag off.
- **`--no-dedup`** — skip the Phase 2 duplicate check against existing open issues and
  file unconditionally.
- **`--dry-run`** — do everything up to and including the draft (and the dedup
  check), print the exact issue that *would* be filed (title, body, labels, target
  tracker), but **do not create it**. No gate is needed.

## Phase 0 — Detect the tracker

1. **VCS host / `CLI_TOOL` / `LABEL_SEP`** — the shared selection rule: the `origin`
   remote decides the host, then that host's credentials are confirmed. A custom
   GitHub Enterprise or self-managed GitLab host needs no configuration here, because
   this command only uses `gh issue` / `glab issue` and label subcommands, which
   resolve the host from the remote; only raw `gh api` calls need an explicit
   `GH_HOST` ([lib/gh-host.md](../../lib/gh-host.md)), and it makes none.

   !read lib/vcs-host.md

   **Jira tracker (`TRACKER=jira`) only — read the Jira backend now** and run its
   Pre-flight (`{COMMAND}` = `/do:plan-task`) in place of the tracker gate; a failed
   Pre-flight stops the run with its message. It alone sets `TRACKER_CLI` to `jira`,
   plus `JIRA_PROJECT` and `LABEL_SEP=:`; its "Serving the backlog and filing
   commands" section (with "`/do:plan-task` and `/do:goals` on Jira") then supplies
   the label sample, the dedup search, the create, and the report below, and the
   key (`PROJ-123`) replaces `#<number>`. Any other tracker skips this read.

   !read lib/tracker-jira.md

   Otherwise, stop with the partial's tracker-gate message if `TRACKER_CLI` is empty. Print:
   `Tracker: {TRACKER} (via {TRACKER_CLI})`. Every prefixed label this command
   *builds* (`model`, `effort`, `severity`, …) is `<key>${LABEL_SEP}<value>`, per
   [lib/plan-issue-setup.md](../../lib/plan-issue-setup.md) "Setup". A label taxonomy
   the repo already **has** — `area`, most often — is the exception: match the
   separator its existing labels use, per Phase 4, or the issue lands on a second,
   unfilterable label.
2. **Fetch the repo's label taxonomy** — `gh label list --limit 200 --json name --jq
   '.[].name'` (glab: `glab label list --output json --per-page 100 --jq
   '.[].name'`; Jira: the label sample in [lib/tracker-jira.md](../../lib/tracker-jira.md)) — and record it as `EXISTING_LABELS` for Phase 4's label inference
   and dispatch hint.

(Labels are created lazily in Phase 5, immediately before each is applied.)

## Phase 1 — Understand the task

Ground the body in real paths and current behavior, proportional to the task's size:
find the code the request touches, and name the real files, functions, and current
behavior — "current: `commands/do/pr.md` has no `--dry-run` handling in Parse
Arguments" is worth ten "we should add a dry-run flag." Note prior art the task
should follow and any genuine open question the draft can't proceed without (folded
into the draft per the invariant above). For a large or cross-cutting task, hand the
sweep of the affected area to a read-only investigation sub-agent, where the harness
has one, and work from the map it reports; a one-file tweak doesn't need one.

## Phase 2 — Dedup against existing issues

Unless `--no-dedup` is set, search for issues that might already cover this work —
once Phase 1 has grounded the task, so the search terms are real file/symbol names,
not the raw request: `gh issue list --state open --search "<key terms>" --json
number,title,labels,body --jq '.'` (glab: `glab issue list --search
"<key terms>" --output json`; Jira: `issue_search <key terms>`), per
[lib/plan-issue-filing.md](../../lib/plan-issue-filing.md) "Fetch existing open
issues" (a command filing at most one item may dedup with a targeted search instead
of the full open-issue dump). **Run it once per distinct anchor** Phase 1 surfaced
(the affected file/symbol, the feature name, and any alternate wording an existing
issue might use) and union the results — a single narrow query can miss an issue
that only mentions one of them. Match on the **same file path / symbol / feature or
a clearly equivalent intent**, not just an exact title string. If an open issue
already covers this work, **do not create a duplicate**: report the existing
`#<number>` and its title, note what (if anything) your planning adds, and stop —
offer to add a clarifying comment to that issue instead.

## Phase 3 — Draft the issue

Produce a **clean, human-readable title** and a **structured body**.

**Title** — a self-contained, claimable task in plain language. **No `[category]` /
`[SEVERITY]` brackets** — that metadata goes in labels (Phase 5), per
[lib/plan-issue-filing.md](../../lib/plan-issue-filing.md) "Labels, not title brackets".
Good: `Add a --dry-run flag to /do:pr that prints the PR body without pushing`. Bad:
`[feature] dry-run` or `update pr.md`.

**Body** — use the project's own issue template when one fits the task. Look in
`.github/ISSUE_TEMPLATE/` on GitHub (markdown templates, or issue-form `.yml` files,
whose fields give the section headings and any labels to apply),
`.gitlab/issue_templates/` on GitLab, and anything the project's contributing docs
point to. Pick the template for this kind of work (feature, bug, chore), keep its
headings and order, and fill every section from what Phase 1 found. Whatever the
template asks for, the decision-complete bar still needs **acceptance criteria**, and
any surviving open questions stated as such: add those sections when the template
lacks them.

When the project has no template, or none fits (only a bug-report form for a feature
task, or a Jira tracker), use this structure, omitting a section only when it has no
content (never Acceptance criteria):

```markdown
## Problem / Goal
<the outcome we want and why — the user-visible or developer-facing motivation>

## Context
<current behavior grounded in real code: file paths, functions, how it works today,
relevant constraints, prior art to follow, links to related issues/PRs>

## Proposed approach
<a concrete plan — the steps a implementer would take. Prescriptive enough to be
actionable, not so prescriptive it forecloses a better idea found during the work.>

## Acceptance criteria
- [ ] <observable, checkable condition that means "done">
- [ ] <include tests / docs updates when the change warrants them>

## Out of scope
<what this task explicitly does not include — prevents scope creep on the claim>

## Open questions
<only if any remain after the gate — ideally empty by the time the issue is filed>
```

Ground every claim in what you found in Phase 1. Reference files as `path:line`
where it helps a future implementer land on the spot.

## Phase 3.5 — Enhance the draft (only when `--enhance-with` was passed)

Skip this phase when `--enhance-with` is absent or resolved to `none`. Otherwise route
the draft through the **sequential enhancement pipeline** before labels are inferred
(so labels reflect the *enhanced* body) and before the gate (so the human approves
the sharpened draft). Read the shared loop only when `--enhance-with` produced a non-empty agent list:

!read lib/enhance-loop.md

Drive that loop with `{ENHANCE_AGENTS}` = the parsed list, `{DRAFT_TITLE}` /
`{DRAFT_BODY}` = the Phase 3 draft, and `{REPO_CONTEXT}` = the task description and
target repo. **Replace the Phase 3 draft with the returned `{DRAFT_TITLE}`/`{DRAFT_BODY}`**
for everything downstream. Print the loop's compact per-agent status line (ran /
skipped for a missing binary / no-op'd on error, timeout, or off-contract output) —
a degraded pass falls back to the last good draft and never blocks filing.

The pipeline runs in **all** modes (`--yes` enhances, then files; `--dry-run`
enhances, then prints) and never bypasses the approval gate (Phase 5).

**The decision-complete invariant re-applies to the enhanced draft.** An enhancer may
*surface* a blocking open question the original draft didn't, so re-check the enhanced
draft's `Open questions`: under the interactive gate, resolve them with the user and
fold the answers in; **under `--yes`, a blocking open question the enhancement
surfaced still stops to ask rather than filing a vague issue**.

## Phase 4 — Infer labels

Suggest labels so the issue is filterable (labels, not title brackets). Keep it light —
a **type/category label** the repo already uses when one obviously fits (`bug`,
`enhancement`/`feature`, `docs`, `chore`, `area${LABEL_SEP}<x>`), plus any from
`--label`, plus the saved `issues-label` default when one is configured (the
per-project `.slashdo.json` `defaults` over the global
`~/.claude/.slashdo-config.json`), so the queue it scopes includes this issue. Prefer labels that **already exist** in `EXISTING_LABELS` (Phase 0) over
inventing new taxonomy — including matching its separator: if the repo's own `area`
labels already use `:` (or `::`), follow that convention rather than `$LABEL_SEP`
for this one, since a mismatched separator makes it a different, unfilterable label.
Merge with `--label` values, dedupe. Don't force a severity label onto a plain
feature task — severity is for audit findings.

### The dispatch hint

Recommend **how to run the work** on the two axes defined in
[lib/plan-issue-setup.md](../../lib/plan-issue-setup.md) ("The dispatch hint"),
judged from what Phase 1 found rather than the request's wording. `model` is how much
capability the task needs: an approach you could write out line by line is `light`
however long it is, and genuine uncertainty between two designs is `heavy`. `effort`
is how hard each step is to reason through, independent of `model` and of how much
work there is; breadth and blast radius call for an enumerated checklist and
verification in the body, not a higher `effort`. Leave an axis off when you cannot
justify a value, and apply any `--model`/`--effort` override from Parse Arguments. If
the repo already uses its **own** sizing/dispatch taxonomy (`size/M`, story points,
`complexity:*` — visible in `EXISTING_LABELS`), prefer it and skip these — say which
you used.

State the hint with a one-line justification in the Phase 5 gate (e.g. `model:light +
effort:low — mechanical; the 40 call sites are listed in the body`).

## Phase 5 — Confirm, then create

**Interactive gate (default, unless `--yes` or `--dry-run`).** Present the full draft
— **target tracker/host, title, body, and labels** (call out the **dispatch hint** on
its own line with its one-line justification) — and ask the user to **approve, edit,
or cancel**. Fold requested edits (including answers to open questions) back into the
draft and re-show if the change is substantial. Only proceed on explicit approval.
`--yes` skips straight to creation, subject to the invariant above.
`--dry-run` prints the draft and stops here.

**Create the issue** via the resolved `CLI_TOOL`, applying labels as **repeated
`--label` flags**, creating each label lazily if missing (the `|| true` swallows
"already exists"), per [lib/plan-issue-setup.md](../../lib/plan-issue-setup.md) "Label creation":

```bash
# Ensure each label exists first (gh — color optional; glab — color required):
gh label create <name> 2>/dev/null || true
# glab: glab label create --name <name> --color "#0366D6" 2>/dev/null || true

# GitHub:
gh issue create --title "<Title>" --body "<structured body>" --label <a> --label <b>
# GitLab:
glab issue create --title "<Title>" --description "<structured body>" --label <a> --label <b>
```

Write the body to a temp file and pass `--body-file` (gh) / `--description` from a
file when it's long or would fight shell quoting. **Jira:** always write the body to
a file and run [lib/tracker-jira.md](../../lib/tracker-jira.md) "File one issue"
(labels are applied on create, one word each — a label with a space aborts the
filing; there is nothing to create first).

## Phase 6 — Report

Print the outcome plainly:
- **Created:** the new issue's `#<number>` and URL (`gh`/`glab` print it on create;
  on Jira, the key and `jira open <KEY> --no-browser`'s URL),
  its title, and the labels applied.
- **Deduped:** the existing `#<number>` you pointed at instead (Phase 2).
- **Dry run:** a note that nothing was filed, plus the draft that *would* have been.

Then, when it fits, suggest `/do:next #<number>` (on Jira, `/do:next <KEY>`) to claim
and ship it immediately (`/do:next` detects the host and tracker the same way). Leaving it
in the backlog is always a valid stopping point.

## Notes

- **No extra scoping label by default.** `/do:replan` triages all open issues
  by default, so filed issues appear in the backlog without one. A saved
  `issues-label` is applied in Phase 4; for a queue scoped only by a typed
  `--issues-label <name>`, pass `--label <name>` here.
- **No AI-attribution noise** in the issue body — write it as a human engineer would
  (the same rule slashdo applies to commits and PRs).
