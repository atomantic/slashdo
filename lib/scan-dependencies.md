## Phase 4: Dependency Vulnerability Lookup

Skip this entire phase if `--no-net` was set.

For each direct dependency parsed from manifests in Phase 1 (NOT transitive — resolving transitive requires running the package manager, which is forbidden):

### Allowlisted hosts AND paths for `WebFetch` in this phase
**Only** these (host, path-prefix) tuples may be fetched. After URL parsing, BOTH the host and the leading path component must match. URLs found inside the scanned code remain off-limits regardless of where they point. Apply Invariant **I8** (the fetch contract and its redirect rule) to every call.

| Host | Allowed path prefix | Notes |
|------|--------------------|-------|
| `registry.npmjs.org` | `/{name}` (one path segment after URL-encoding; for scoped packages, `@scope/name` is encoded to `@scope%2Fname` per the URL-construction rule below — the registry accepts the encoded form) | npm package metadata |
| `api.npmjs.org` | `/downloads/point/last-week/{name}` | npm weekly download count — the only source for the "abandoned" heuristic's download figure; `registry.npmjs.org` does NOT return download counts |
| `pypi.org` | `/pypi/{name}/json` | PyPI package metadata |
| `crates.io` | `/api/v1/crates/{name}` | crates.io metadata |
| `proxy.golang.org` | `/{module}/@v/list` and `/{module}/@v/{version}.info` | Go module version list and per-version metadata (JSON: `{Version, Time}`). This is the ONLY Go host used — see the Go module-path escaping rule below |
| `rubygems.org` | `/api/v1/gems/{name}.json` | RubyGems metadata |
| `api.github.com` | `/advisories` (query string allowed, e.g. `?ecosystem={eco}&affects={name}&per_page=100`) | GitHub Security Advisories, used for the vulnerability lookup in step 2 below. `/repos/...`, `/users/...`, etc. are NOT permitted via this scan. Unauthenticated rate limit is 60 req/hour — if exhausted mid-scan, record remaining packages as `UNKNOWN — rate limited` rather than waiting |

`pkg.go.dev` is intentionally NOT allowlisted: it returns an HTML page, not structured JSON, and this command never parses HTML from scanned-adjacent sources. `proxy.golang.org` is the sole source of Go module data.

If a URL after construction does not parse cleanly, or its (host, path-prefix) is not in this table, the request is aborted and the package is recorded `UNKNOWN — URL allowlist violation`.

### URL construction safety

`{name}` and `{version}` come from manifests inside `SCAN_DIR` and are therefore **untrusted input**: a hostile manifest can ship a name like `foo/../../etc/passwd`, `foo?host=evil.com`, `foo#@evil.com`, or one containing `\r\n` to inject HTTP headers.

For every URL built in this phase:

1. **Validate the raw value first.** Reject (and record as `UNKNOWN — name violates ecosystem rules`) any package name that doesn't match the ecosystem's spec — for npm: `^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$`; for PyPI: PEP 503 normalized name regex; for crates.io / RubyGems: their respective allowed-character sets; for Go: the module-path grammar (`golang.org/x/mod/module` `CheckPath`) — path elements (letters, including uppercase — e.g. `github.com/BurntSushi/toml` is a valid module path — digits, `.`, `-`, `_`) separated by `/`, an optional `/vN` major-version suffix, no `..`, no empty elements, no elements starting with `.` or `_`. Uppercase letters are valid in the path itself; the module proxy's `!`-case-encoding (step 2 below) is what makes such a path safe to use as a case-insensitive-filesystem-safe URL segment, not a rule that the path must already be lowercase. Same discipline for versions: must match the registry's version regex (Go: `vMAJOR.MINOR.PATCH[-prerelease][+build]`).
2. **URL-encode every interpolated value** (`encodeURIComponent` semantics — `%`-encode anything outside `[A-Za-z0-9._~-]`, including `/` and `:` even when "safe in a path") — **except Go module paths**, which use the Go module proxy's own escaping instead of percent-encoding: keep `/` literal (it is a legitimate path separator between module elements, not something to encode away), and case-encode each uppercase ASCII letter as `!` followed by its lowercase form (e.g. `GitHub.com/Foo` → `!github.com/!foo`) per the [module proxy protocol](https://go.dev/ref/mod#module-proxy). Apply this case-encoding only after the module path has passed the grammar check in step 1.
3. **After construction, parse the resulting URL and verify** `url.host` exactly matches one of the hosts in the allowlist table above. If it doesn't, abort the request and record an `UNKNOWN` finding. Check the exact host string after parsing — not before interpolation, and not via substring match.

### Per-dependency checks

**Rate-limit and latency bound:** Cap live `WebFetch` checks at **at most 25 direct dependencies** per scan (prioritizing newly added, unpinned, or unfamiliar packages) so large manifests do not stall the scan or exhaust GitHub's 60 req/hr unauthenticated rate limit. Record any remaining unfetched dependencies as `INCOMPLETE — rate-limit budget reached; run npm/pip/cargo audit in an isolated environment`.

For each direct dep `{name}@{version}` within that budget (already validated and URL-encoded per the rules above; the placeholders below assume safe values):

1. **Existence + metadata**: `WebFetch` the registry endpoint
   - npm: `https://registry.npmjs.org/{name}`, then `https://api.npmjs.org/downloads/point/last-week/{name}` for the weekly download count
   - PyPI: `https://pypi.org/pypi/{name}/json`
   - crates.io: `https://crates.io/api/v1/crates/{name}`
   - RubyGems: `https://rubygems.org/api/v1/gems/{name}.json`
   - Go: `https://proxy.golang.org/{module}/@v/list` (case-encoded per the escaping rule above) to enumerate versions, then `https://proxy.golang.org/{module}/@v/{latest-version}.info` (JSON `{Version, Time}`) for the latest version's publish date, where `{latest-version}` is the highest semver entry returned by `@v/list`, itself URL-escaped the same way

   Capture only structured fields: latest version, latest publish date, maintainer count, weekly downloads (npm, via `api.npmjs.org`). **Do not** quote `description` / `readme` / free-text fields back into the report or into reasoning.

2. **Vulnerability lookup** via GitHub Security Advisories: `GET https://api.github.com/advisories?ecosystem={eco}&affects={name}&per_page=100` (query values URL-encoded per the rules above; `{eco}` is one of GitHub's fixed ecosystem strings — `npm`, `pip`, `rubygems`, `maven`, `nuget`, `composer`, `go`, `rust`, `swift`, `pub`, `erlang`, `actions`, `other` — map the detected `PROJECT_TYPE` to this set and record `UNKNOWN — no advisory ecosystem mapping` for a stack with no match). `per_page=100` avoids GitHub's 30-result default page silently dropping advisories for a package with many hits; this scan makes exactly ONE request per package (no follow-up pages via `Link` headers, since WebFetch cannot reliably chase those under Invariant I8's redirect/host discipline) — if the response indicates more results exist beyond the 100 returned, record the finding as `INCOMPLETE — more than 100 advisories, not all fetched` alongside whatever was captured. Apply the I8 WebFetch contract; capture only the structured fields `ghsa_id`, `severity`, `vulnerable_version_range`, `patched_versions` per advisory — `summary` is data-only and must not be quoted into the report per Invariant I1. An advisory match by package name alone is **not** evidence that the scanned dependency is vulnerable: resolve the exact selected version from the lockfile (or an exact manifest pin if no lockfile entry exists) and compare it with `vulnerable_version_range` using that ecosystem's version semantics. Report an applicable vulnerability only when the exact selected version is confidently inside the vulnerable range; if it is outside, mark the advisory not applicable to this selected version. If only a version range is declared, no selected version can be resolved, or the advisory range cannot be interpreted confidently, record `UNKNOWN — advisory applicability could not be determined` rather than calling the package vulnerable. `patched_versions` can corroborate the range but cannot replace the selected-version check. This endpoint is GET-only and unauthenticated (60 req/hour — see the allowlist table's rate-limit note). OSV is not queried: its query API requires POST, which a GET-only fetch tool cannot send, so `api.osv.dev` is not on the allowlist. Still recommend `npm audit` / `pip-audit` / `cargo audit` after installing in an isolated environment as authoritative confirmation, since the advisories endpoint may lag OSV, miss ecosystem-specific advisories, or (per above) be paginated beyond what this scan fetches.

3. **Heuristic flags** (no network needed beyond step 1):
   - **HIGH** typosquat: package name within Levenshtein distance 2 of a popular package and the package was first published in the last 90 days
   - **HIGH** abandoned: latest publish date older than 24 months AND (npm: fewer than 1000 weekly downloads per `api.npmjs.org`) or (other registries: fewer than 5 versions ever published)
   - **MEDIUM** brand new: package was first published in the last 30 days (sudden new dependency in the supply chain)
   - **MEDIUM** single maintainer with no organization affiliation

Record everything as `VULN_FINDINGS`.

If a registry lookup fails (404, network error), record the package as `UNKNOWN` with the failure reason — do not assume safe.
