## Local-agent recipe: `agy`

Prompt-driven reviewer (the Antigravity CLI, successor to the Gemini CLI); always review-only. Binary `agy`. Effort is a model **variant**, never `--effort`.

### Terms boundary

Google's Antigravity terms (clause 6) allow running the unmodified agy harness through its supported interfaces, including headless `agy -p` called from another harness, which is what this loop does. They forbid using agy's OAuth tokens or entitlements directly in other software, modifying the runtime or using it as a raw model proxy, and pooling one entitlement across users. So launch only the installed `agy` binary, unmodified, with its own sign-in. Never read, copy or forward its stored credentials.

### Model pin (pre-flight)

agy always pins a model, resolved against the **live** roster, never a remembered literal: its own default can be a heavy *Thinking* tier that spends many turns exploring the diff, and its roster churns between releases, so a stale name is a launch failure (`model ... is not recognized`), not a verdict. `--model` takes one **leveled** entry exactly as `agy models` prints it — an id (`gemini-3.8-flash-high`) or a display name (`Gemini 3.8 Flash (High)`); a bare base (`Gemini 3.8 Flash`) is not a model. Precedence: `{REVIEW_MODEL}` (bracket or saved `review-models`) > `AGY_REVIEW_MODEL` env > roster default. Run this once, as its own command before the first launch, from the orchestrator's shell (never ask agy itself to run `agy models` — a nested agy inside a print session can stall):

```bash
if [ "$REVIEW_AGENT" = agy ] && [ -z "$AGY_MODEL_RESOLVED" ]; then
  AGY_WANT_MODEL="${REVIEW_MODEL:-${AGY_REVIEW_MODEL:-}}"
  printf 'requested agy model: %s\n--- agy models ---\n' "${AGY_WANT_MODEL:-(none — pick the roster default)}"
  agy models 2>/dev/null
fi
```

**Selecting agy's model, and its effort variant.** Every entry `agy models` prints is already a fixed level, so the pinned model *is* the effort setting. Choose from **that listing** (one entry per line, id then display name), not from a remembered table:

- **Validate the requested model first, exact match.** If it appears as an id or a display name, that entry's base is the **family** for the effort step below.
- **Otherwise, try completing it as a base.** agy itself rejects the bare base (`Gemini 3.8 Flash` / `gemini-3.8-flash`) if passed straight through, but a bare base is not automatically unrecognized: look for leveled entries that share it (`<base>-low|medium|high`, or `Base (Low|Medium|High)`). If any exist, that base is the **family**.
- **Roster default** (the request matched neither an exact entry nor a same-base leveled sibling, or no model was requested): pick a family from what the listing prints, never from a remembered name, because family names change between releases (agy 1.6 lists no `Flash` family at all). A family qualifies when the listing shows leveled entries for it (`<base>-low|medium|high`) and it is a Gemini family outside the `Thinking`, `Pro` and `Orchestrator` tiers. Take the newest `* Flash` family if one qualifies (e.g. `Gemini 3.8 Flash`); otherwise take the first qualifying family in the order `agy models` prints. If no family qualifies, agy is unavailable for this run: say so and do not launch it unpinned. Whenever the pick came from listing order, say so in the run summary and name the family, so the user can save their own choice in `review-models.agy`. When a non-empty request landed here (stale `AGY_REVIEW_MODEL`, stale saved `review-models.agy`, typo'd `agy[...]` bracket), say in the run summary which model you substituted and why.
- **Apply `{REVIEW_EFFORT}` within whichever family was picked above.** This step always runs — on an exact match and on the roster default, not only on a base completion — because agy's model *is* its effort setting: pick the family's entry at the requested level (agy offers only `low`/`medium`/`high`, so `~effort=xhigh`/`max` take High and you say so). With no effort requested, keep an exact match's own level; for a base-completion or roster-default family, prefer Medium, then Low, then High among listed variants. Report the resolution whenever the final pick differs from the literal request, e.g. `resolved agy[gemini-3.8-flash]~effort=low -> gemini-3.8-flash-low`.
- If the family has no variants (e.g. a Claude *Thinking* entry) or `agy models` printed nothing (offline, not signed in), keep the resolved model as-is; effort stays prompt-advisory. Never invent a variant that wasn't listed.
- **Never pass `--effort` alongside `--model`.** agy accepts the pair only when the level agrees with the pinned variant (`--model gemini-3.8-flash-high --effort low` is a hard `conflicts with --effort=low` exit) and a variant-less model rejects `--effort` outright; since this loop always pins a model, the flag is only ever redundant or fatal.
- **A listed entry that agy then rejects** (`model … is not recognized` for a name the listing just printed) is roster churn, not a verdict: re-run `agy models` once, resolve again by the steps above and relaunch. If the second launch is rejected too, report agy as unavailable for this run.
- **Record the choice.** Remember the chosen entry and assign it to `AGY_REVIEW_MODEL` at the top of every launch command in this loop (with `AGY_MODEL_RESOLVED=1`), so later iterations do not re-fetch the roster.

### Isolation and invocation

In agy 1.6.4, [print mode](https://antigravity.google/docs/cli/headless/) supports live NDJSON via `--output-format stream-json`. The [CLI reference](https://antigravity.google/docs/cli/reference/) also documents `--no-server` (embedded server) and `--settings` (session-only overrides from inline JSON or a file). Check the installed CLI help before use. Keep `--disable-slash-commands` so diff content cannot expand as a slash command or skill. agy 1.6.4 warns that `--mode plan` has no effect with slash command expansion disabled. Use the prompt-only review recipe with Steps 1/3's snapshot and restore backstop. The terminal sandbox permits workspace writes, so it does not provide read-only isolation.

Before launching, check `command -v jq`. If it is missing, set `STATUS=no-verdict` with a diagnostic that agy verdict extraction requires jq, and skip the launch.

`{INVOCATION}`:

```bash
agy -p "$LOCAL_PROMPT" --model "$AGY_REVIEW_MODEL" --output-format stream-json --print-timeout 30m --disable-slash-commands
```

`--print-timeout 30m` bounds the print session. A growing stdout log shows live events such as `init` and `step_update`; keep polling with the local CLI runner's `wait` until it reports an exit code. A log that stays empty suggests a startup stall; check stderr and the runner status.

After a successful exit, Step 2 defers **agy post-launch** extraction until Step 3 verifies the tree. The verdict parser receives the extracted response and diagnostics retain the raw stream.
