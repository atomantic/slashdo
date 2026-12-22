---
description: Triage a tracker, close completed issues and file new work. Use --interactive to review decisions.
argument-hint: "[--interactive] [--issues-label <name>]"
---

# Replan Command

Audit the backlog against the codebase and project documentation, close completed/stale issues, suggest new work, and leave the backlog lean. The backlog lives in your **GitHub/GitLab issue tracker**, or in a **Jira project** (`/do:config --tracker jira`) — by default replan triages **all open issues** alongside project docs (`GOALS.md`, `PRD.md`, `docs/`) to understand the current plan; pass `--issues-label <name>` to scope it to a single label.

**Default mode: autonomous** — scan, close and file without asking for approval. The one thing it still asks is a decision an item cannot be filed without (Phase 3). **`--interactive`** pauses after evidence gathering for approval.

**Philosophy:** the backlog should be short enough to scan in one screen. Completed work doesn't belong in it — closed issues are the audit trail.

## Parse Arguments

Parse `$ARGUMENTS` for:
- **`--interactive`**: pause after evidence gathering for approval. Record `INTERACTIVE=true` (default `false`).
- **`--issues-label <name>`**: optional label that scopes which issues replan triages and is applied to issues it creates. Record `PLAN_LABEL` from the flag, else the saved `issues-label` default, else empty (no scoping label — replan triages all open issues and files without adding an extra scoping label); per-project `.slashdo.json` overrides the global `~/.claude/.slashdo-config.json`, key by key. A saved `issues` key is ignored.
- **`--issues`**: deprecated no-op. Print once: `--issues is now the default (PLAN.md mode was removed); the flag can be dropped.` and continue.
- **`--no-issues`**: abort with `--no-issues is no longer supported: PLAN.md mode was removed. slashdo records work only in the project's issue tracker.`

**Actionable-issues invariant.** Every issue replan files must be **well-formed and decision-complete**. Before filing an item, replan surfaces any open question or pending decision on it (Phase 3) and asks the human to resolve it, folding the resolution into the issue body. If the human explicitly **defers**, the item is not filed (reported in the summary).

**A `Depends on #N` does not violate this invariant.** "Actionable" means "no unresolved question/decision," not "pickable this very second." A blocked-but-well-formed issue is merely *sequenced* (`/do:next` claims it once #N closes); only an *undecided* item is barred.

**Item IDs.** The **issue number** is the ID; `/do:next` claims it on a `next/issue-<n>` branch. On a Jira tracker the **key** (`PROJ-123`) is the ID everywhere this command says `#<n>` — summaries, comments, dependency lines, commit messages.

## Boundary Rule: Issue Tracker vs GOALS.md

**The tracker is tactical** (what are we building next, the backlog). **GOALS.md is strategic** (why the project exists, what success looks like, what we will never do).

**Plan issues must not contain:**
- Mission statements, core tenets, or non-goals (GOALS.md)
- Detailed documentation (`docs/`)

## Phase 0: Set Up the Issue Tracker

1. **Detect the VCS host.** Read the single selection rule now — it sets
   `VCS_HOST` (`github`/`gitlab`) and `CLI_TOOL` (`gh`/`glab`) from the `origin`
   remote, then confirms that host's credentials (probing `gh auth status` first
   would pick GitHub on any machine logged in to both services), and halts the
   run when the selected CLI cannot reach this repo:

!read lib/vcs-host.md

   **Surface its abort message.** Never fall back to the other CLI.

   **Jira tracker (`TRACKER=jira`) only — read the Jira backend now** and run its
   Pre-flight (`{COMMAND}` = `/do:replan`) in place of the tracker gate; a failed
   Pre-flight stops the run with its message. It alone sets `TRACKER_CLI` to `jira`,
   plus `JIRA_PROJECT` and `LABEL_SEP=:`; its "Serving the backlog and filing
   commands" section (with "`/do:replan` on Jira") then supplies every issue
   operation below — the backlog list, dedup, create, close, comment, labels, epics,
   and dependencies. When `PLAN_LABEL` is set, it must be a single word there (no spaces or quotes).
   Any other tracker skips this read.

!read lib/tracker-jira.md

   Otherwise, stop, naming the tracker, if its tracker gate leaves `TRACKER_CLI`
   empty.
2. **Ensure the scoping label exists (only when `PLAN_LABEL` is set)** (skip when `PLAN_LABEL` is empty, and skip on Jira, whose labels need no creation). `gh label create <PLAN_LABEL> --color 428BCA --description "Tracked by /do:replan" 2>/dev/null || true` (glab: `glab label create --name <PLAN_LABEL> --color "#428BCA" --description "Tracked by /do:replan" 2>/dev/null || true` — glab requires a color).
3. **Legacy PLAN.md.** If a `PLAN.md` exists, this run migrates it once (Phases 1, 3, 4): its open items become issues and the plan content is removed.

## Phase 1: Automated Evidence Gathering

Source the item list once, up front:
- When `PLAN_LABEL` is empty (default): `gh issue list --state open --limit 1000 --json number,title,body,labels,createdAt,updatedAt` (glab: `glab issue list --output json --per-page 100 --page <n>`; Jira: "List issues" with no labels).
- When `PLAN_LABEL` is set: add `--label <PLAN_LABEL>` (Jira: "List issues" with `"$PLAN_LABEL"`).

`glab` lists open issues unless told otherwise (it has no `--state` flag) and
returns at most 100 per page: fetch `--page 1`, `2`, … until a page returns fewer
than 100, here and for every other GitLab issue list in this command. Jira's
`created`/`updated` fields stand in below. Only **open** in-scope issues are
triaged. Also read project docs (`GOALS.md`, `PRD.md`, `README.md`, `docs/`)
alongside the open issues to understand the current plan and priorities. For
Agent 5's drift dating, use each issue's `createdAt` as the `<item-date>`; use
`updatedAt` for the Phase 2 staleness window.

**Migration candidates + open-question detection.** If a legacy `PLAN.md` exists,
every open item in it (`- [ ]`, plus open prose/numbered roadmap entries) is a
migration candidate for Phase 3; completed (`- [x]`) items are dropped. Strip any
legacy `[<slug>]` ID from a migrated item's text — the issue title is the plain task,
and the new issue number replaces the slug as its ID. Across the
migration candidates and Agent 3's suggestions, flag every item carrying an **open
question or undecided choice**. Signals: an `## Open Questions` / `## Decisions`
section; a line ending in `?`; markers like `TBD`, `TODO: decide`, `decision needed`,
`unclear`, `needs input`, `should we`, or an unresolved `A vs B` / `either…or`; a
`> QUESTION:` / `> DECISION:` blockquote. Record each as `{item, question, options-if-any}`
for the Phase 3 resolution gate.

Gather the evidence below, in parallel sub-agents where the harness has them. Agents 1–3 and 5 work per open issue (and per migration candidate).

**Agents 1–2: Completion evidence**
For each open issue, settle on `confirmed-done`, `likely-done`, `still-pending` or `stale` from two sources: git history (commits that cite `#<n>` / `Closes #<n>` or match the title, plus recent work the backlog does not reflect yet) and the code itself (the functions, components or features the issue names now exist; tests cover what it called untested).

**Agent 3: Opportunity Scanner**
Look for untracked work worth a place in the backlog: TODO/FIXME/HACK markers no issue covers, test-coverage gaps, outdated dependencies (the ecosystem's own `outdated` command), GOALS.md goals with nothing in the backlog, and code-quality hot spots. Propose at most three items, and none when nothing clears that bar.

**Agent 4: GOALS.md Boundary Check**
If `GOALS.md` exists:
- Check for checkbox task lists or implementation details that leaked in
- Note any items that should be filed as issues

**Agent 5: Drift Detection**
For every open issue, determine whether executing it as worded would *remove or regress a feature added since it was written*. `likely-done` candidates are included because the Phase 2 rule "Drift takes precedence over done-ness" needs drift signal on them.

For each item, look at:
- Files/modules/functions the item would touch (infer from item text)
- Git history of those paths since the issue was created: `git log --since=<item-date> -- <path>` on each touched path
- New exports, public APIs, tests, or call sites added to those paths
- Whether the item's goal (remove / replace / simplify / consolidate) would delete code that new code now depends on

Classify each item as:
- `drift-safe` — no conflict; executing the item as written is still correct
- `drift-conflict` — executing as written would remove a new feature or break new call sites
- `drift-unclear` — touches recently-changed code but impact is ambiguous

For every `drift-conflict` / `drift-unclear`, record: the item, the conflicting feature/commit(s), and a one-line description of the collision.

**Agent 6: Dependency & Priority Graph**
For every open issue under consideration:
- Parse the body for `Depends on #<N>` / `Blocked by #<N>` lines (case-insensitive; a line may list several `#<N>`) — the portable, cross-host convention. Also read native blocked-by relationships: GitHub's `blockedBy` connection, GitLab's Issue Links API filtered to `link_type == "is_blocked_by"`, and Jira's "is blocked by" links. For GitLab, use `glab api "projects/:id/issues/<N>/links"`, capture and validate that the response is a JSON array before parsing it, and treat any linked issue whose `.state` is not `closed` as open. A failed `glab api` call, non-array response, or matching link without a string `.state` is `UNRESOLVED`, not unblocked; protect that issue from automatic stale closure for this run and report the lookup failure. Record the union of body and native blocker sets.
- Resolve each referenced #N's state with the **detected `CLI_TOOL`** (`gh issue view <N> --json state -q .state`; glab: `glab issue view <N> --output json` then read `.state`), and **normalize the value** before comparing: GitHub reports `OPEN`/`CLOSED`, GitLab `opened`/`closed`. On Jira, the lines name keys (`Depends on PROJ-12`) and the native source is the "is blocked by" link, per [lib/tracker-jira.md](../../lib/tracker-jira.md) "`/do:replan` on Jira". Mark the issue **blocked** if any blocker is still open, **clearable** if a body-line blocker is now closed (a stale marker to strip), **broken** if a body-line reference doesn't exist, and detect **cycles** across the collected edges.
- Note each issue's `priority:<N>` label if present (summary only — not triage evidence).

Feed this graph to Phase 2: `blocked` and `clearable` issues are both kept `still-pending` (never `stale` — a parked issue's old `updatedAt` is expected, and the run that unblocks it must not close it); `clearable`/`broken`/`cycle` findings drive the dependency-marker hygiene fixes in the Phase 2 callout.

For the GitLab native-link lookup, require `jq` before starting the dependency walk:

```bash
command -v jq >/dev/null 2>&1 || {
  echo "/do:replan needs jq to read GitLab issue links safely. Install it and re-run."; exit 1; }
```

## Phase 2: Auto-Triage

Using agent results, classify every open in-scope issue. Staleness is measured from the issue's `updatedAt`.

| Status | Criteria | Action |
|--------|----------|--------|
| `confirmed-done` | Git commit + code exists + tests pass | Close the issue |
| `likely-done` | Strong evidence but not 100% certain | **Never auto-close in Default mode** — comment evidence + label `likely-done` (offer to close in `--interactive`) |
| `stale` | No commits, no code, no recent discussion; item is >30 days old with zero progress | **Never auto-close in Default mode** — comment last-activity date + label `stale` (offer to close in `--interactive`) |
| `drifted` | Agent 5 flagged `drift-conflict` or `drift-unclear` | **Never auto-close** — surface to human (replan / examine / close) |
| `still-pending` | No evidence of completion and no drift | Keep open |

**Drift takes precedence over done-ness.** If an item is both `likely-done` and `drifted`, treat it as `drifted` and surface it — the human needs to confirm what "done" actually means now.

**Epics are classified by their children, not by code evidence.** For any issue
that is an epic (carries `epic`/a repo umbrella label, has native sub-issues, or
task-lists other issues in its body), resolve its children and compute its
completeness state with the shared epic logic.

**GitHub only — derive `GH_HOST` first with the shared snippet below** (skip it entirely
on GitLab, whose `glab` calls resolve the host from the remote themselves and where the
snippet's `gh auth` precheck would abort the run). That logic's `gh api` calls ignore the
repo remote and default to github.com, so pass `--hostname "$GH_HOST"` on every one:

!read lib/gh-host.md

When at least one open issue is an epic, apply the shared epic logic:

!read lib/epic-children.md

Map the epic's state onto the triage table: `epic-done` → `confirmed-done` (close
it); `epic-wrapup` or `epic-open` → `still-pending` (**keep open**); `epic-empty` →
ordinary classification. **Never** close an `epic-open`/`epic-wrapup` epic even if
its title reads as done.

**Blocked or unresolved issues are not stale.** An issue with a `Depends on #<N>` /
`Blocked by #<N>` line, or a native GitHub/GitLab/Jira blocked-by relationship,
where any blocker is still open is `still-pending` (**keep open**) regardless of
`updatedAt` age. If a GitLab native lookup fails, keep the issue open for this run
because its blocker state is unknown. (`/do:next` skips blocked issues for the same
reason — see its Phase 1 step 4.)

**Dependency-marker hygiene.** Reconcile declared dependencies against reality and
fold fixes into Phase 3:
- A `Depends on #N` **or `Blocked by #N`** reference whose **#N is now CLOSED** →
  **strip that reference** from the body (if a line listed several, drop only the
  closed ones). **Classify this just-unblocked issue `still-pending` for this run —
  exempt from the >30-day `stale` rule even though its `updatedAt` is old.**
- A `Depends on #N` referencing a **non-existent / wrong number** → flag it (in
  `--interactive`, surface for correction; autonomously, comment so a human fixes it
  rather than silently deleting a real intent).
- A **dependency cycle** (A↔B, or longer) → flag it as a planning error; both ends
  stay blocked until a human breaks it.

**Priority labels and dispatch hints (`priority:<N>`, `model:`, `effort:`) are
advisory, never a triage signal.** They only steer `/do:next`; don't add, remove, or
read them as evidence here. Replan may set `Depends on #N` (hard predecessor),
`priority:<N>` (soft sequencing), or a dispatch hint (per
[lib/plan-issue-setup.md](../../lib/plan-issue-setup.md) "The dispatch hint") on
**new** work it investigated well enough to justify, but must **not** stamp hints
onto migrated PLAN.md items or existing issues in bulk. A `Depends on #N` issue is
**deferred, not un-actionable** — see the invariant note above.

## Phase 3: Apply Changes (or Checkpoint if Interactive)

**Resolve open questions first.** For each item from Phase 1 carrying an unresolved
question or decision, ask the human to resolve it — in autonomous runs too, since this
is the one question the invariant requires. Quote the item and its open question, and
offer the choices it names (each one files the issue scoped to that choice) plus
"Defer — don't file yet"; when it names none, offer "Decide now" with a free-text
answer and "Defer". Fold the decision into the issue body (e.g. a `## Decision` line).
If the human **defers**, do not file a new suggestion — list it under
"deferred — needs a decision" in the summary. A deferred **migrated PLAN.md item**
is still filed (so it isn't lost when PLAN.md is removed), with the open question
under a `## Open question` heading in its body and a `needs-decision` label.

**Issue operations.** The steps below name these operations; run the detected host's
form (Jira: [lib/tracker-jira.md](../../lib/tracker-jira.md) "`/do:replan` on Jira",
which files through its "File one issue" block and closes by transition):

- **comment** — `gh issue comment <n> --body "<text>"` (glab: `glab issue note <n> -m "<text>"`)
- **close with a comment** — `gh issue close <n> --comment "<text>"` (glab: the note above, then `glab issue close <n>`)
- **label** — create the label, then add it: `gh label create <label> --color <hex> 2>/dev/null || true` and `gh issue edit <n> --add-label <label>` (glab: `glab label create --name <label> --color "#<hex>" 2>/dev/null || true` and `glab issue update <n> --label <label>`). Colors: `likely-done` `0E8A16`, `stale` `D4C5F9`, `drift` `E8A33D`, `needs-decision` `FBCA04`.
- **create** — `gh issue create --title "<title>" --body "<body incl. any ## Decision>"` (glab: `glab issue create --title "<title>" --description "<body>"`), appending `--label <PLAN_LABEL>` only when `PLAN_LABEL` is set; capture the returned number.
- **rewrite** — `gh issue edit <n> --body "<body>"` (glab: `glab issue update <n> --description "<body>"`)

**Dedup before every create.** Fetch the open issues once
([lib/plan-issue-filing.md](../../lib/plan-issue-filing.md) "Fetch existing open issues" —
`gh issue list --state open --limit 1000 --json number,title,labels,body`, glab:
`glab issue list --output json --per-page 100 --page <n>`, all pages) as `EXISTING_ISSUES`.
Before filing a migration candidate or a new suggestion, check whether an open
issue already covers it — match on the same file path/symbol or a clearly
equivalent title, not just an exact string. On a match, **skip creation** and
reuse that issue's `#<number>` (optionally comment if the new item adds detail).
`EXISTING_ISSUES` is **every** open issue (the same list as Phase 1 when
`PLAN_LABEL` is empty). When `PLAN_LABEL` is set, a reused match may not carry
it yet — **add it** (`gh issue edit <n> --add-label <PLAN_LABEL>`; glab:
`glab issue update <n> --label <PLAN_LABEL>`) so Phase 4's backlog print and
future scoped replan runs see it; skip the add if `PLAN_LABEL` is empty or the
issue already carries it. Only file when nothing existing covers it.

### Default Mode (autonomous)

Apply the triage decisions. **Only `confirmed-done` and `epic-done` are closed in
Default mode; `likely-done`, `stale`, and `drifted` items are never closed without
human confirmation:**

- `confirmed-done` → **close with a comment**: `Closed by /do:replan — <evidence>`.
- **epic in state `epic-done`** → **close with a comment** listing the closed children:
  `All children closed (#a, #b, …) and wrap-up complete — closing epic. (/do:replan)`.
  An `epic-wrapup`/`epic-open` epic is never closed here (for `epic-wrapup`, optionally
  comment that only the epic's own wrap-up remains).
- `likely-done` → **comment** the completion evidence and **label** it `likely-done`.
- `stale` → **comment** the reason, with the last-activity date, and **label** it `stale`.
- `drifted` → **comment** `⚠️ DRIFT: <collision> — conflicting commit <sha>` and
  **label** it `drift`.
- new suggestions **and every pending PLAN.md item being migrated** → dedup against
  `EXISTING_ISSUES` (above), then **create**. Keep the issue number (created or
  reused) for the summary.

The audit trail is the issue's close/comment event — **not** git log. Then print a
brief summary (list the actual numbers; include `(label: {PLAN_LABEL})` on the
heading when `PLAN_LABEL` is set):

```
Replan complete:
- Closed {N} confirmed-done issue(s): #a, #b, …
- Flagged {M} likely-done issue(s) (labeled `likely-done`, re-run with --interactive to close): #c, …
- Flagged {S} stale issue(s) (labeled `stale`, re-run with --interactive to close): #d, …
- Created {P} new issue(s): #e, …  ({Mg} migrated from PLAN.md, {Op} from the opportunity scan)
- {GOALS.md tactical items filed as issues, and any proposed GOALS.md removals awaiting approval}

⚠️ {D} drifted issue(s) require human review — commented + labeled `drift`: #f, …
   Re-run with --interactive to resolve (replan / examine / close).

⏸️ {Q} item(s) deferred — need a decision before they can be filed:
   {one line each}
```

Omit the deferred block when `{Q}` is 0. List the migrated-vs-scanner split only when a PLAN.md was migrated, and add the migration mapping (`PLAN.md item → #n`, noting reused duplicates).

If `D > 0`, emphasize the drift count visually (bold + the `⚠️` prefix). Do **not** exit non-zero — `/do:replan` is often chained into other commands. Do not resolve drifted items silently.

### Interactive Mode (`--interactive`)

Present one consolidated summary, referring to items by `#<number>`, in these groups:
confirmed done, to close ({N}); likely done, with the evidence ({M}); stale, with
last-activity dates ({S}); drifted, with the collision details ({D}); and new
suggestions, numbered, with rationale ({P}). Then ask the user which actions to take,
allowing several: close the confirmed-done issues; also close the likely-done ones;
close the stale ones; file the suggested items; walk through the drifted items. If
they ask for details, print the full evidence and ask again. Each chosen action runs
the matching Default Mode operation.

Filing migrated PLAN.md items and Phase 4 run regardless of those choices, still gated by the open-question resolution.

If the user chooses to file suggestions, present each one individually so they can accept, reject, or modify it.

**Drifted items are never bundled.** Walk through them one at a time. For each, show
the issue title, the collision in one line, the conflicting commits (SHAs and
subjects) and the new features at risk, and ask the user to pick one:

- **Replan** — draft a revised issue body that accounts for the new feature, and ask
  the user to accept, edit or reject it before the **rewrite** lands. Never apply a
  rewrite unapproved.
- **Examine** — keep the issue with its `⚠️ DRIFT` comment and `drift` label so they
  can investigate offline.
- **Close** — the new feature supersedes the item.

## Phase 4: Retire the Legacy PLAN.md

Skip this phase when no `PLAN.md` exists. Otherwise, once every open item has been
filed (or matched to an existing issue) in Phase 3:

- **Delete `PLAN.md`** if nothing remains but plan items and boilerplate (title,
  headings, links to GOALS.md/PRD.md, notes about how the plan is managed).
- **Otherwise remove only the plan sections** (checkbox lists, `Next Up` / `Backlog` /
  `Future` roadmap entries) and leave the rest — the user may keep other notes there.

Then print the open backlog (`gh issue list --state open --limit 1000`,
glab: `glab issue list --per-page 100 --page <n>`, all pages, adding `--label <PLAN_LABEL>`
only when `PLAN_LABEL` is set) as the post-replan backlog.

## Phase 5: Absorb GOALS.md Violations

If Agent 4 found tactical items (checkboxes, implementation details) in GOALS.md,
file an issue for each (**create**, deduped as in Phase 3). Removing that content
from GOALS.md is an edit to the user's strategy document, so it needs their approval:
in `--interactive`, show the lines you would remove and apply the edit on a yes; in
Default mode leave GOALS.md unchanged and list the proposed removals in the summary,
each with the issue number that now carries it.

## Phase 6: Commit

The tracker is the audit trail, not a commit. Commit **only** exact paths this
run changed (the Phase 4 `PLAN.md` removal, an approved Phase 5 `GOALS.md` edit, or specific
`docs/` files). Stage those paths by name — never stage an entire directory,
which could include unrelated user changes. For example, list only the changed
paths in `git add -- PLAN.md GOALS.md docs/path-you-edited.md`, then commit with
`git commit -m "docs: replan — migrated PLAN.md to issues #c, #d"` (Jira: the
keys, `PROJ-3, PROJ-4`). Omit any example path that this run did not change.
If nothing on disk changed, there is no commit. Do not push unless explicitly asked.

## Notes

- If there are no open in-scope issues (and no PLAN.md to migrate), the opportunity scan is the run's whole output. Suggest only what is worth filing; an empty scan is a fine result for a lean backlog.
