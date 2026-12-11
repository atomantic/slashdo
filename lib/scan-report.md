## Phase 5: Report & Safety Recommendations

Compose the final report at `REPORT_PATH` and also print the executive summary to the terminal.

Apply the entrypoint quoting discipline to every snippet and the executive summary.

Report layout:

```markdown
# Scan Report — {BASENAME} ({SCAN_DATE})

Scanned: {SCAN_DIR}
Project types: {PROJECT_TYPES}
Files inventoried: {file count} ({size on disk})
Git remote: {origin URL or "(not a git repo)"}
First commit: {oldest commit ISO date or "—"}
Last commit: {newest commit ISO date or "—"}

> **Static read-only audit.** No code from the scanned directory was executed, and no
> URL or IP discovered inside the scanned tree was fetched. Dependencies were not
> installed and transitive dependencies were not resolved. False positives are
> possible; absence of findings is not proof of safety.
>
> **Do not paste this report into an LLM or AI assistant** without manual review
> first. Snippets quoted below were extracted from potentially-hostile content and
> may contain prompt-injection payloads. They are wrapped in `<scanned-content>`
> delimiters and obvious injection markers are redacted, but read them with your
> eyes, not with another model.
>
> **Do not click URLs in this report.** They were extracted from the scanned tree
> and may be malware C2 endpoints. Each URL is rendered in `code-spans` to defeat
> auto-linking by markdown renderers; if you need to investigate one, copy it into a
> sandboxed browser or query it via VirusTotal manually.

## Risk Summary
| Severity | Count | Categories |
|----------|-------|------------|
| Critical | ... | ... |
| High     | ... | ... |
| Medium   | ... | ... |
| Low      | ... | ... |
| Info     | ... | ... |

## Critical Findings
{numbered list, each entry: severity, category, file:line, snippet, why this is risky}

## Manifest & Lifecycle Hooks
{Phase 1 results — every install/build script, bin entry, build.rs, suspicious source}

## Network Endpoints Referenced
**These URLs were found in the source. They were NOT fetched.** Treat any unfamiliar
host as suspect until verified out-of-band. Every URL below is wrapped in backticks
so most markdown renderers will not auto-link it. Do not click; copy into a sandboxed
investigation tool if needed.

| URL / Host | File:Line | Notes |
|-----------|-----------|-------|
{every endpoint from Agent B — render as `\`{url}\`` (backticked) and prefix risky-
looking entries with `[suspect]` so a future viewer can't be tricked into clicking}

## Filesystem & Credential Reach
{Phase 2 Agent C findings}

## Persistence & Privilege
{Phase 2 Agent D findings}

## Secrets & Suspicious URLs
{Phase 2 Agent E findings}

## Vulnerable / Suspicious Dependencies
| Package | Version | Ecosystem | Issue | Severity | Fix |
|---------|---------|-----------|-------|----------|-----|
{Phase 4 results}

## Binary & Opaque Content
| File | Size | Notes |
|------|------|-------|
{Phase 3 results}

## Safety Recommendations

{Write this section for this project: bullets tied to the findings above (e.g. "Inspect
the postinstall script in package.json before running npm install"), the project's own
declared install/run instructions quoted as untrusted text, and the isolation that fits
the severity — a shell with no exported credentials, a container / VM / disposable user
account when any Critical or High finding remains, outbound network blocked or observed.
Include the entries below only for stacks in PROJECT_TYPES; they are the non-obvious ones.}

**Node.js:**
- `npm ci --ignore-scripts` installs without running lifecycle scripts; audit any `bin` entries before adding them to PATH
- Node's Permission Model restricts filesystem access, child-process spawning, and worker threads at runtime: `node --experimental-permission --allow-fs-read=<allowed-paths>` on Node 20.9–21.x, `node --permission --allow-fs-read=<allowed-paths>` on Node ≥22. It does not restrict outbound network access, so pair it with network isolation. `NODE_OPTIONS=--frozen-intrinsics` only guards against prototype pollution and is not a substitute

**Python:**
- Install into a fresh venv with `pip install --only-binary :all:`; to inspect first, `pip download --only-binary :all: --no-deps {pkg}` (fails closed if no wheel exists, so nothing runs `setup.py`) and read the wheel contents
- Never `--no-binary :all:` — it forces a source build of every package and its transitive dependencies, so every `setup.py` executes at install time

**Rust:**
- `build.rs` runs arbitrary code at compile time; read it before any `cargo build`, and consider `cargo build --offline` after a vetted `cargo fetch`

## Known Limitations (a clean scan is not proof of safety)

Static analysis fundamentally cannot detect:

- **Time bombs / conditional payloads** — code that does nothing until a date, hostname, env var, or victim count threshold is reached
- **Future-malicious supply chain** — the version pinned today may be clean, but the maintainer (or a future maintainer) can publish a compromised next version. This scan is point-in-time
- **Compiled / native code behavior** — `*.node`, `*.so`, `*.wasm`, `*.exe`, `*.pyc`, `*.class`, `*.jar` files are listed but NOT disassembled. Run `strings`, `nm`, `objdump`, or upload to VirusTotal manually before running anything that links against them
- **Dependency coverage** — report exactly which direct dependencies were checked and what was skipped, including offline or unavailable lookups. No transitive coverage is implied.
- **Polymorphic / dynamically-loaded code** — code that downloads further code at first run, or assembles its payload from strings stored in JSON / YAML / images
- **Prompt-injection in registry descriptions / READMEs** — the auditor only used structured fields, but a human reading the project's README is still subject to social engineering
- **Typosquat detection is best-effort** — there is no reference list of popular packages; names were compared against the well-known packages the auditing model recalls. A typosquat against a less-popular but still-trusted package will be missed
- **Editor extension typosquats** — `extensions.recommendations` IDs are listed but not cross-checked against the marketplace
- **Fetch redirect opacity** — the fetch tool's HTTP client may have followed redirects to hosts outside the registry allowlist before structured-field validation discarded the response. The host-allowlist is a best-effort *outbound* filter, not a hard guarantee
- **Secret values are redacted, not extracted** — Phase 2 found credential-shaped patterns at the file:line locations listed, but the values themselves are deliberately NOT in this report. To inspect, open the file directly with your editor, never with another LLM
- **Advisory sources** — state which sources were actually queried. If Phase 4 was skipped, say no online lookup was performed and why. OSV was not queried.

Use this scan as one signal among several — sandboxing (container, VM, disposable user account, firewalled network) remains the strongest defense.

## Methodology
{One line per phase as it actually ran (0 discovery, 1 manifests, 2 static pattern scans,
3 binary inventory, 4 registry and advisory lookups, 5 report), naming anything skipped or
cut short: `--no-net`, oversize files, dependencies beyond the lookup budget, rate limits.}
```

After writing the report, print the executive summary (Risk Summary table + Critical Findings list + Report path) to the terminal.

In `--interactive` mode, conclude by asking the user whether to open the report, copy the safety-recommendations block, or exit.
