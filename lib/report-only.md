## Report only

This is a terminal path. Preserve `REPORT_ONLY=true` across handoffs and compaction. Reject combinations with `--scan-only`, publication, editing or external reviewer flags before discovery. Ignore saved reviewers, approval and merge settings. Keep all scope, evidence, policy and severity rules of the chosen audit.

These rules override every conflicting filing, spooling, design-note and rejection step. For audits set `TRACKER_AVAILABLE=false` and `PRIOR_REJECTIONS=[]`. Inspect Swift project files and dependency graphs statically. Skip package managers and Xcode invocation, including implicit package resolution.

Use read-only inspection. Return findings directly in the conversation. Do not create files, spools, worktrees, branches, labels, issues, comments or reviews, edit code, run builds or installs, commit, push, approve or merge. Apply these limits to every worker. No external review loop. Report missing evidence and coverage gaps instead of inferring a clean result.

- **Better, Swift and Simplify** — use the selected Phase 0 local project discovery and Phase 1 audit scopes, including Swift or simplify restrictions. Skip forge/tracker setup and spool procedures. Workers return full findings inline. Validate and deduplicate them in memory using Phase 2 criteria. Return severity, file and line, evidence, impact and a proposed fix for each, with category counts. Stop before disposition or filing.
- **Depfree** — skip Phase 0a and the forge default-branch lookup. Use manifests, lockfiles and existing evidence for Phases 0b–1. Skip commands that can write project state. Use Phase 2 steps 2–5 only. Show decisions, reasons, policy matches and estimated replacements. Stop before tracker setup or any Phase 2 gate.
- **Review** — use only scope resolution, source inspection, review lenses, deduplication and verification. A hosted review may fetch metadata, diffs and source into private temporary scratch for this run. Skip write probes and checkout. Report the reviewed revision, findings, severity, evidence and proposed fixes. Stop immediately after verification.
