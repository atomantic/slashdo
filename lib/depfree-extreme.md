### Extreme rules

These apply only when `DEPFREE_MODE=extreme`, on top of the heavy column.

1. **What stays Foundational.** Only these are kept without a usage audit:
   - The language runtime, its standard library, the package manager, and the compiler or transpiler the build cannot run without.
   - Security-sensitive protocol and primitive implementations: TLS, cryptographic primitives and key exchange, authentication protocols, database wire protocols with authentication (`pg`, `mysql2`, `mongodb`), and compression or media codecs whose conformance suites you cannot run. Reimplementing these trades a reviewed implementation for an unreviewed one. OAuth client flows are not in this class — they are HTTP plus signing, and are candidates.
   - Native bindings to the OS or hardware (PTYs, GPU, USB, sensors), where the replacement would itself be a native addon.
   - Lint, format and test tools that CI requires. Rewriting a test runner is not dependency freedom.

   Everything else is Suspect or Removable, including frameworks, UI libraries, rendering and math libraries, client SDKs, parsers, ORMs and build plugins. A web framework whose used surface is routing, middleware chaining, static files and body parsing is a candidate. A UI framework is a candidate only when the component tree is small enough that a design (rule 3) can name every construct it uses; otherwise record it as skipped with a design sketch and file it (rule 5), so the decision is written down instead of assumed.
2. **Parity gate instead of a size limit.** A replacement ships when every call site's behavior is covered by a test that fails against a stub and passes against the owned code, the full build and test suite pass, and no new dependency was introduced. Size is reported and never used as a reason to stop.
3. **Design before code** for any replacement estimated above about 100 lines. The remediation agent first writes a short design — the exact used surface (symbols, options, behaviors relied on), the owned module's public API, the parity test plan, the edge cases the call sites reach, the edge cases provably unreachable and therefore omitted, and the risk of the swap — into a `docs/deps/<package>.md` note (or the project's equivalent docs location). The design is the reviewer's checklist in Phase 4b.
4. **Consolidate before replacing.** Phase 2 plans the owned-module layout across all removals first (one `http/` module for a framework plus its body parser plus its static server), so three removals do not produce three overlapping utilities.
5. **Nothing is silently skipped.** Every package still in the manifest after an extreme run is kept by policy with its pattern, kept as Foundational under rule 1, kept after audit with a reason a reviewer could argue with (not "popular" or "large"), or skipped as infeasible with a design sketch and a filed tracker issue naming what a future run would need (a conformance suite, a native addon, a product-level rewrite). A reverted replacement is allowed only after a real parity failure the agent could not fix; record the failing test.

Extreme mode is slow and expensive by design. Run it with `--report-only` first when the goal is a plan and not a PR.
