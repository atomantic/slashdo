---
description: Update slashdo commands to the latest version
---

# Update slashdo

Re-install slashdo commands from the latest published npm version.

## Steps

1. Read `~/.claude/.slashdo-version` if available. A missing marker means the installed version is unknown. Identify this environment (claude, opencode, codex, antigravity or grok).
2. Check `command -v npx` directly. When available, resolve the latest version with `npm view slash-do version` if npm is present. Run `npx slash-do@<resolved-version> --env <environment>`, using `@latest` if lookup is unavailable. Stop on installer failure. Pass through its output.
3. Without npx, Codex, Grok and Antigravity require Node.js with npx. Report that requirement and stop without running curl. Only for Claude Code or OpenCode, use the source installer below. It updates all detected supported environments from main and may leave the version marker unchanged. Report its scope and distinguish a source install from verified npm publication.

   ```bash
   set -o pipefail
   curl -fsSL https://raw.githubusercontent.com/atomantic/slashdo/main/install.sh | bash
   ```

4. Read `~/.claude/.slashdo-version` again. For npm installs require a nonempty marker matching the requested version before claiming success. If latest was unresolved, report the actual installed version and that latest is unverified. For source installs report the installer outcome and any unverified version explicitly.
