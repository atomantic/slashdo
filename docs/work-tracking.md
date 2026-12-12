# Work tracking internals

This expands on the [Work tracking](../README.md#work-tracking) section of the README: the reasoning behind dispatch hints, how GitLab's label mechanics differ from GitHub's, and how epics and swarm batches are scheduled. None of it changes which flags you pass — it's here for anyone extending `/do:next`, `/do:plan-task`, or `/do:replan`, or trying to understand behavior they've observed.

## Dispatch hints (`model:` + `effort:`)

Issues filed by slashdo can carry a recommendation for *how to run the work*, on two independent axes: `model:light|medium|heavy|ultra` (how much capability the task needs; `ultra` is opt-in frontier reasoning) and `effort:low|medium|high|xhigh|max` (how hard each step is to reason through). They're deliberately not a size estimate. A mechanical change across forty call sites is `model:light` + `effort:low` with the sites enumerated in the body: thoroughness comes from the checklist, not from more thinking per step. `model:heavy` + `effort:high` is a small change that hinges on a subtle argument.

`/do:plan-task` infers both from what it found in the code and shows them at the approval gate (override with `--model`/`--effort`, or suppress an axis with `none`). The other commands that file issues — `/do:better`, `/do:next`, `/do:replan` — may add a hint when the work they just did justifies one, but never stamp one on speculatively: `/do:replan` in particular is barred from labelling migrated backlog items in bulk, since a hint guessed from a one-line entry is noise that makes the deliberate ones unreadable.

`/do:next --model`/`--effort` filter the queue (`none` matches untiered issues; without it, untiered issues are filtered out). In `--swarm` mode the labels also dispatch: each worker agent runs at the tier its own issue asks for, so a mixed batch doesn't pay one flat rate per agent.

**Filtering is the main event; dispatch is the bonus.** When both labels are present, they are filterable and reported; they remain optional, since issue filers add hints only when the work supports them and /do:plan-task can suppress either axis — picking *which* issue to take is what they're for, and that works identically everywhere. `model:` additionally maps to a real parameter on most hosts, so swarm workers genuinely run at their issue's tier. `effort:` is advisory only: it tells whoever takes the issue how careful it needs to be, and an agent may pass it to a sub-agent where the dispatch API exposes an effort control (where it doesn't, the level travels in the sub-agent's brief).

**The labels name tiers, not models — deliberately.** A concrete slug like `opus` or `gpt-5` is wrong on two axes at once: it ages out while the issue outlives it, and it's meaningless to the other CLIs reading the same tracker. slashdo runs under Claude Code, OpenCode, Antigravity, Codex, and Grok Build (and against local Ollama models), and an issue filed from one is routinely claimed from another, so each host resolves `light`/`medium`/`heavy` against its own lineup at dispatch time. `effort:`'s five levels are a fine-grained scale no host matches exactly, so each clamps to its own nearest level (and a host with no effort control ignores the axis). Everything here is advisory: an unlabelled issue is always claimable, and an explicit `#<num>` overrides the filters.

## GitLab scoped labels

On GitLab, dispatch hints are written as `model::light` / `effort::high` / `priority::<N>` — with double colons. GitLab natively treats a `key::value` label as a **scoped label**: it renders in two tones and, more usefully, only one value per key can be on an issue at a time (applying a second one replaces the first) — so an issue can't carry both `effort::low` and `effort::high` at once. GitHub has no equivalent feature, so its labels stay single-colon (`model:light`). This is automatic — nothing to configure — but it means the exact label name to filter or search on differs by host.

## Epics are child-aware

An `epic` (umbrella) issue — identified by the `epic` label, native GitHub sub-issues, or a body that task-lists other issues — is judged by its **children**, not by code evidence. `/do:next` skips an epic while any child is open; once every child closes it claims the epic's remaining wrap-up tasks (or closes the epic outright if nothing remains). After shipping a child, `/do:next` re-checks the parent and closes it when that child was the last. `/do:replan` applies the same rule during triage. Children are resolved from native sub-issues **and** the `Part of #N` / epic-body task-list convention together, so an epic that mixes the two is never judged by half its children; a child filed under an epic on GitHub gets both links.

## Revalidating a claim

Before editing, `/do:next` checks the tracker, current default branch and prerequisites again. It records why a resolved, non-actionable or dependency-blocked item was skipped and releases its claim when safe. Auto-pick continues through the eligible queue and a named single issue keeps the run bound to that issue. A rename can proceed when repository evidence identifies one replacement. When different plausible targets would change the requested work, the command asks for that scope decision. `--plan` still requires explicit approval before implementation.

## Swarm scheduling

`/do:next --swarm[=N]` claims and ships several independent open issues at once — each in its own worktree subagent running the normal single-issue flow — then serializes only the merge. It picks the first N independent issues off the same priority/oldest queue (skipping ones that depend on or obviously overlap another in the batch), fans out one agent per issue to implement and open a reviewed PR, then merges them one at a time, re-syncing each onto the advancing default branch. Default 3 agents; `--swarm=N` sets the count (clamped `1..6` — N agents cost ≈N× the tokens). A PR that isn't cleanly mergeable is left open rather than force-merged, and a dead agent's claim is released back to the queue.

**Naming an explicit list** (`/do:next --swarm #12 #14 #15` or `--swarm 12,14,15`) makes the named list the batch, in your order. The command reports overrides for parking labels and active queue filters and still applies the `--self` and `--collaborators` author gates to the whole list. Each PR merges as its agent returns and the next issue starts in the freed slot. A dependency within the batch must merge before its dependent starts, and each worker verifies prerequisites outside the batch before editing. Two issues that touch the same files run in sequence. The summary accounts for every number you named, including skipped issues and their reasons. `--swarm=N` caps concurrency, and token cost tracks the length of the list.

### Swarm opt-outs

`/do:next --swarm` honors `--no-merge` and saved `merge=false` on both named and automatic batches, including recovered PRs. Keep open PRs, worktrees and claims. Issues waiting on an unmerged dependency stay on hold. `--plan` requires a single issue. Automatic swarms and named batches reject it before claiming work.
