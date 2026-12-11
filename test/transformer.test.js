'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  parseFrontmatter,
  rewriteLibPaths,
  rewriteConfigPath,
  rewriteVersionPath,
  inlineLibReferences,
  applyConditionalBlocks,
  getSkillName,
  getTargetFilename,
  extractCommandDependencies,
  resolveCommandExecRef,
  resolveCommandSiblingRef,
  transformCommand,
  transformLib,
} = require('../src/transformer');

// ── parseFrontmatter ────────────────────────────────────────────────

describe('parseFrontmatter', () => {
  it('parses normal YAML frontmatter', () => {
    const content = '---\ndescription: Hello world\nallowed-tools: foo\n---\nBody text';
    const { frontmatter, body } = parseFrontmatter(content);
    assert.equal(frontmatter.description, 'Hello world');
    assert.equal(frontmatter['allowed-tools'], 'foo');
    assert.equal(body, 'Body text');
  });

  it('parses YAML frontmatter with CRLF line endings', () => {
    const content = '---\r\ndescription: Hello world\r\nallowed-tools: foo\r\n---\r\nBody text';
    const { frontmatter, body } = parseFrontmatter(content);
    assert.equal(frontmatter.description, 'Hello world');
    assert.equal(frontmatter['allowed-tools'], 'foo');
    assert.equal(body, 'Body text');
  });

  it('strips quotes from frontmatter values', () => {
    const content = '---\ndescription: "Quoted value"\nother: \'Single quoted\'\n---\nBody';
    const { frontmatter } = parseFrontmatter(content);
    assert.equal(frontmatter.description, 'Quoted value');
    assert.equal(frontmatter.other, 'Single quoted');
  });

  it('returns empty frontmatter when no frontmatter present', () => {
    const content = 'Just body text\nwith multiple lines';
    const { frontmatter, body } = parseFrontmatter(content);
    assert.deepEqual(frontmatter, {});
    assert.equal(body, content);
  });

  it('returns empty frontmatter for unclosed block', () => {
    const content = '---\ndescription: Hello\nNo closing delimiter';
    const { frontmatter, body } = parseFrontmatter(content);
    assert.deepEqual(frontmatter, {});
    assert.equal(body, content);
  });

  it('handles empty frontmatter block', () => {
    const content = '---\n---\nBody after empty block';
    const { frontmatter, body } = parseFrontmatter(content);
    assert.deepEqual(frontmatter, {});
    assert.equal(body, 'Body after empty block');
  });

  it('skips lines without colon in frontmatter', () => {
    const content = '---\ndescription: Valid\nno-colon-here\n---\nBody';
    const { frontmatter } = parseFrontmatter(content);
    assert.equal(frontmatter.description, 'Valid');
    assert.equal(Object.keys(frontmatter).length, 1);
  });
});

// ── rewriteLibPaths ─────────────────────────────────────────────────

describe('rewriteLibPaths', () => {
  it('replaces ~/.claude/lib/ with target prefix', () => {
    const body = 'Use !`cat ~/.claude/lib/foo.md` here';
    const result = rewriteLibPaths(body, '~/.config/opencode/lib/');
    assert.equal(result, 'Use !`cat ~/.config/opencode/lib/foo.md` here');
  });

  it('is a no-op when no lib paths present', () => {
    const body = 'No lib references here';
    const result = rewriteLibPaths(body, '~/.config/opencode/lib/');
    assert.equal(result, body);
  });

  it('replaces multiple occurrences', () => {
    const body = '~/.claude/lib/a.md and ~/.claude/lib/b.md';
    const result = rewriteLibPaths(body, '~/.config/opencode/lib/');
    assert.equal(result, '~/.config/opencode/lib/a.md and ~/.config/opencode/lib/b.md');
  });
});

// ── rewriteConfigPath ───────────────────────────────────────────────

describe('rewriteConfigPath', () => {
  const codexEnv = { configPath: '~/.codex/.slashdo-config.json' };
  const claudeEnv = { configPath: '~/.claude/.slashdo-config.json' };

  it('rewrites the config-path token to the env config path', () => {
    const body = 'read ~/.claude/.slashdo-config.json now';
    assert.equal(rewriteConfigPath(body, codexEnv), 'read ~/.codex/.slashdo-config.json now');
  });

  it('replaces multiple occurrences', () => {
    const body = '~/.claude/.slashdo-config.json then ~/.claude/.slashdo-config.json';
    assert.equal(
      rewriteConfigPath(body, codexEnv),
      '~/.codex/.slashdo-config.json then ~/.codex/.slashdo-config.json'
    );
  });

  it('is a no-op for claude (token already matches)', () => {
    const body = 'read ~/.claude/.slashdo-config.json now';
    assert.equal(rewriteConfigPath(body, claudeEnv), body);
  });

  it('is a no-op when env has no configPath', () => {
    const body = 'read ~/.claude/.slashdo-config.json now';
    assert.equal(rewriteConfigPath(body, {}), body);
  });
});

// ── rewriteVersionPath ──────────────────────────────────────────────

describe('rewriteVersionPath', () => {
  const codexEnv = { versionPath: '~/.codex/.slashdo-version' };
  const claudeEnv = { versionPath: '~/.claude/.slashdo-version' };

  it('rewrites the version-path token to the env version path', () => {
    const body = 'read ~/.claude/.slashdo-version now';
    assert.equal(rewriteVersionPath(body, codexEnv), 'read ~/.codex/.slashdo-version now');
  });

  it('replaces multiple occurrences', () => {
    const body = '~/.claude/.slashdo-version then ~/.claude/.slashdo-version';
    assert.equal(
      rewriteVersionPath(body, codexEnv),
      '~/.codex/.slashdo-version then ~/.codex/.slashdo-version'
    );
  });

  it('is a no-op for claude (token already matches)', () => {
    const body = 'read ~/.claude/.slashdo-version now';
    assert.equal(rewriteVersionPath(body, claudeEnv), body);
  });

  it('is a no-op when env has no versionPath', () => {
    const body = 'read ~/.claude/.slashdo-version now';
    assert.equal(rewriteVersionPath(body, {}), body);
  });
});

// ── inlineLibReferences ─────────────────────────────────────────────

describe('inlineLibReferences', () => {
  // A dangling `~/.claude/lib/<name>.md` file reference is what an Agent Skills
  // (libDir: null) install must never emit — this is the acceptance predicate.
  const DANGLING_LIB_REF = /~\/\.claude\/lib\/[A-Za-z0-9._-]+\.md/;

  function withLibs(libs, fn) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-libref-'));
    for (const [name, content] of Object.entries(libs)) {
      fs.writeFileSync(path.join(tmpDir, name), content, 'utf8');
    }
    try {
      return fn(tmpDir);
    } finally {
      fs.rmSync(tmpDir, { recursive: true });
    }
  }

  it('inlines a `!cat` include and rewrites its prose refs to bare names', () => {
    withLibs({ 'outer.md': 'Outer body.' }, (dir) => {
      const body = 'Intro.\n!`cat ~/.claude/lib/outer.md`\nSee `~/.claude/lib/outer.md` again.';
      const result = inlineLibReferences(body, dir);
      assert.ok(result.includes('Outer body.'), 'cat content inlined');
      assert.ok(!result.includes('!`cat'), 'no runtime cat literal remains');
      // The prose citation of the now-inlined lib becomes a bare doc name, not a path.
      assert.ok(result.includes('See `outer` again.'), 'prose ref rewritten to bare name');
      assert.ok(!DANGLING_LIB_REF.test(result), 'no dangling lib file reference');
    });
  });

  it('inlines the content of a cited-but-not-included lib as an appendix', () => {
    withLibs({ 'gate.md': 'Gate decision rules.' }, (dir) => {
      // gate.md is referenced only in prose (never `!cat`-included) — its detail
      // would otherwise be absent from the skill.
      const body = 'Body text. Apply `~/.claude/lib/gate.md` before continuing.';
      const result = inlineLibReferences(body, dir);
      assert.ok(!DANGLING_LIB_REF.test(result), 'no dangling lib file reference');
      assert.ok(result.includes('## Referenced libraries'), 'appendix section added');
      assert.ok(result.includes('### gate'), 'referenced lib appears under its name');
      assert.ok(result.includes('Gate decision rules.'), 'referenced lib content inlined');
      assert.ok(result.includes('Apply `gate` before'), 'prose ref rewritten to bare name');
    });
  });

  it('resolves NESTED prose refs transitively (a cited lib citing another lib)', () => {
    withLibs({
      'outer.md': 'Outer rules. See `~/.claude/lib/gate.md`.',
      'gate.md': 'Gate rules. Details in `~/.claude/lib/host.md`.',
      'host.md': 'Host detection specifics.',
    }, (dir) => {
      const body = 'Intro.\n!`cat ~/.claude/lib/outer.md`';
      const result = inlineLibReferences(body, dir);
      assert.ok(result.includes('Gate rules.'), 'first-level nested ref inlined');
      assert.ok(result.includes('Host detection specifics.'), 'second-level nested ref inlined');
      assert.ok(result.includes('### gate') && result.includes('### host'), 'both appended once');
      assert.ok(!DANGLING_LIB_REF.test(result), 'no dangling lib file reference at any depth');
    });
  });

  it('does not duplicate a prose-cited lib that was already `!cat`-inlined', () => {
    withLibs({
      'a.md': 'A content. Cross-ref `~/.claude/lib/b.md`.',
      'b.md': 'B content.',
    }, (dir) => {
      const body = '!`cat ~/.claude/lib/a.md`\n!`cat ~/.claude/lib/b.md`';
      const result = inlineLibReferences(body, dir);
      // b.md is present via its own `!cat`; a.md's prose ref to it must NOT append it again.
      assert.equal(result.match(/B content\./g).length, 1, 'B content appears exactly once');
      assert.ok(!result.includes('## Referenced libraries'), 'no appendix — all content already inlined');
      assert.ok(result.includes('Cross-ref `b`.'), 'prose ref still de-pathed to bare name');
      assert.ok(!DANGLING_LIB_REF.test(result), 'no dangling lib file reference');
    });
  });

  it('terminates on a citation cycle (a -> b -> a), appending each once', () => {
    withLibs({
      'a.md': 'A body. See `~/.claude/lib/b.md`.',
      'b.md': 'B body. See `~/.claude/lib/a.md`.',
    }, (dir) => {
      const body = 'Start. See `~/.claude/lib/a.md`.';
      const result = inlineLibReferences(body, dir);
      assert.equal(result.match(/### a\b/g).length, 1, 'a appended exactly once');
      assert.equal(result.match(/### b\b/g).length, 1, 'b appended exactly once');
      assert.ok(!DANGLING_LIB_REF.test(result), 'no dangling lib file reference');
    });
  });

  it('leaves a bare `~/.claude/lib/` directory mention (no filename) untouched', () => {
    withLibs({}, (dir) => {
      const body = 'Loop bodies live under `~/.claude/lib/` for Claude.';
      const result = inlineLibReferences(body, dir);
      assert.equal(result, body, 'directory-only mention is explanatory, not a file ref');
    });
  });

  it('de-paths a reference even when the target lib is missing on disk', () => {
    withLibs({}, (dir) => {
      const body = 'See `~/.claude/lib/ghost.md` for details.';
      const result = inlineLibReferences(body, dir);
      assert.ok(!DANGLING_LIB_REF.test(result), 'no dangling path even for a missing target');
      assert.ok(result.includes('`ghost`'), 'rewritten to bare name');
      assert.ok(!result.includes('## Referenced libraries'), 'missing file is not appended');
    });
  });

  // A relative Markdown link like `[lib/gh-host.md](../../lib/gh-host.md)` is the
  // GitHub-clickable form command files use; its `../../lib/…` target doesn't
  // exist in an Agent Skills install and must be resolved like a prose citation.
  const DANGLING_REL_LINK = /\((?:\.\.\/)+lib\/[A-Za-z0-9._-]+\.md\)/;

  it('resolves a relative Markdown lib link and inlines its content as an appendix', () => {
    withLibs({ 'gh-host.md': 'Host detection specifics.' }, (dir) => {
      const body = 'Derive the host — see [lib/gh-host.md](../../lib/gh-host.md).';
      const result = inlineLibReferences(body, dir);
      assert.ok(!DANGLING_REL_LINK.test(result), 'no dangling relative link target remains');
      assert.ok(result.includes('see gh-host.'), 'link collapsed to bare doc name');
      assert.ok(result.includes('## Referenced libraries'), 'appendix section added');
      assert.ok(result.includes('### gh-host'), 'referenced lib appears under its name');
      assert.ok(result.includes('Host detection specifics.'), 'referenced lib content inlined');
    });
  });

  it('resolves a relative link with a single `../` segment', () => {
    withLibs({ 'gate.md': 'Gate rules.' }, (dir) => {
      const body = 'Apply [lib/gate.md](../lib/gate.md) first.';
      const result = inlineLibReferences(body, dir);
      assert.ok(!DANGLING_REL_LINK.test(result), 'single-segment relative link resolved');
      assert.ok(result.includes('Apply gate first.'), 'link collapsed to bare doc name');
      assert.ok(result.includes('Gate rules.'), 'content inlined as appendix');
    });
  });

  it('does not duplicate a relative-linked lib already `!cat`-inlined', () => {
    withLibs({ 'b.md': 'B content.' }, (dir) => {
      const body = '!`cat ~/.claude/lib/b.md`\nMore in [lib/b.md](../../lib/b.md).';
      const result = inlineLibReferences(body, dir);
      assert.equal(result.match(/B content\./g).length, 1, 'B content appears exactly once');
      assert.ok(!result.includes('## Referenced libraries'), 'no appendix — content already inlined');
      assert.ok(result.includes('More in b.'), 'relative link still de-pathed to bare name');
      assert.ok(!DANGLING_REL_LINK.test(result), 'no dangling relative link target remains');
    });
  });

  // A lib doc citing a SIBLING lib uses `./<name>.md` — `../../lib/` would be the
  // wrong relative path from inside lib/. That target is equally unresolvable in an
  // Agent Skills install, so it resolves like the other forms — but only when it
  // really is a lib, since `./x.md` carries no `lib/` marker to prove intent.
  const DANGLING_SIBLING_LINK = /\(\.\/[A-Za-z0-9._-]+\.md\)/;

  it('resolves an intra-lib sibling link and inlines its content as an appendix', () => {
    withLibs({
      'plan-issue-mode.md': 'Issue mode rules. Tiers in [model-tiers.md](./model-tiers.md).',
      'model-tiers.md': 'Tier resolution rules.',
    }, (dir) => {
      const body = '!`cat ~/.claude/lib/plan-issue-mode.md`';
      const result = inlineLibReferences(body, dir);
      assert.ok(!DANGLING_SIBLING_LINK.test(result), 'no dangling sibling link target remains');
      assert.ok(result.includes('Tiers in model-tiers.'), 'sibling link collapsed to bare doc name');
      assert.ok(result.includes('## Referenced libraries'), 'appendix section added');
      assert.ok(result.includes('Tier resolution rules.'), 'transitively cited lib content inlined');
    });
  });

  it('resolves a sibling link cited directly from a command body', () => {
    withLibs({ 'model-tiers.md': 'Tier resolution rules.' }, (dir) => {
      const body = 'Resolve per [model-tiers.md](./model-tiers.md).';
      const result = inlineLibReferences(body, dir);
      assert.ok(!DANGLING_SIBLING_LINK.test(result), 'sibling link resolved');
      assert.ok(result.includes('Resolve per model-tiers.'), 'collapsed to bare doc name');
      assert.ok(result.includes('Tier resolution rules.'), 'content inlined as appendix');
    });
  });

  // The guard that separates this form from the other two: `./x.md` has no `lib/`
  // in its path, so a link to an ordinary sibling doc must survive untouched rather
  // than being mangled into a bare word pointing at nothing.
  it('leaves a sibling link alone when the target is not a lib file', () => {
    withLibs({ 'model-tiers.md': 'Tier rules.' }, (dir) => {
      const body = 'See [the changelog](./CHANGELOG.md) and [notes](./notes.md).';
      const result = inlineLibReferences(body, dir);
      assert.equal(result, body, 'non-lib sibling links are untouched');
      assert.ok(!result.includes('## Referenced libraries'), 'nothing appended');
    });
  });

  it('does not duplicate a sibling-linked lib already `!cat`-inlined', () => {
    withLibs({ 'model-tiers.md': 'Tier rules.' }, (dir) => {
      const body = '!`cat ~/.claude/lib/model-tiers.md`\nAlso [model-tiers.md](./model-tiers.md).';
      const result = inlineLibReferences(body, dir);
      assert.equal(result.match(/Tier rules\./g).length, 1, 'content appears exactly once');
      assert.ok(!result.includes('## Referenced libraries'), 'no appendix — already inlined');
      assert.ok(!DANGLING_SIBLING_LINK.test(result), 'no dangling sibling link target remains');
    });
  });

  // Sibling links make a MUTUAL citation natural — plan-issue-mode.md points at
  // model-tiers.md for the resolution rules, and model-tiers.md points back for the
  // label semantics. The appendix drain must terminate on that cycle and emit each
  // lib exactly once; a regression here hangs the installer rather than failing it.
  it('terminates on a bidirectional sibling-link cycle, appending each lib once', () => {
    withLibs({
      'a.md': 'A body. See [b.md](./b.md).',
      'b.md': 'B body. See [a.md](./a.md).',
    }, (dir) => {
      const result = inlineLibReferences('Start at [a.md](./a.md).', dir);
      assert.equal(result.match(/### a\b/g).length, 1, 'a appended exactly once');
      assert.equal(result.match(/### b\b/g).length, 1, 'b appended exactly once');
      assert.equal(result.match(/A body\./g).length, 1, 'a content not duplicated');
      assert.equal(result.match(/B body\./g).length, 1, 'b content not duplicated');
      assert.ok(!DANGLING_SIBLING_LINK.test(result), 'both directions of the cycle resolved');
    });
  });

  // The sibling-link guard resolves `./<name>.md` by BASENAME against lib/, not by
  // resolving the link relative to the file that wrote it. That is unambiguous only
  // while no command shares a basename with a lib — otherwise a command's link to
  // its own sibling would be rewritten into a lib citation and an unrelated lib
  // appended. Assert the invariant so the ambiguity fails CI instead of silently
  // mis-rewriting; a future name collision must either be renamed or the guard
  // taught to resolve paths relative to the citing file.
  it('keeps commands/do and lib basenames disjoint (sibling-link guard invariant)', () => {
    const cmdDir = path.join(__dirname, '..', 'commands', 'do');
    const libDir = path.join(__dirname, '..', 'lib');
    const names = (d) => new Set(fs.readdirSync(d).filter((f) => f.endsWith('.md')));
    const cmds = names(cmdDir);
    const collisions = [...names(libDir)].filter((n) => cmds.has(n));
    assert.deepEqual(collisions, [], `basename collision between commands/do and lib: ${collisions.join(', ')}`);
  });

  it('has no command sibling-link that collides with a lib basename', () => {
    const cmdDir = path.join(__dirname, '..', 'commands', 'do');
    const libDir = path.join(__dirname, '..', 'lib');
    const offenders = [];
    for (const f of fs.readdirSync(cmdDir).filter((n) => n.endsWith('.md'))) {
      const body = fs.readFileSync(path.join(cmdDir, f), 'utf8');
      for (const m of body.matchAll(/\]\(\.\/([A-Za-z0-9._-]+\.md)\)/g)) {
        if (fs.existsSync(path.join(libDir, m[1]))) offenders.push(`${f} -> ./${m[1]}`);
      }
    }
    assert.deepEqual(offenders, [], `command sibling-link shadowed by a lib file: ${offenders.join(', ')}`);
  });

  // The real repo pair, guarding the shipped citation cycle rather than a synthetic one.
  it('terminates on the real plan-issue-setup <-> model-tiers citation cycle', () => {
    const repoLibs = path.join(__dirname, '..', 'lib');
    const result = inlineLibReferences('See [plan-issue-setup.md](../../lib/plan-issue-setup.md).', repoLibs);
    assert.equal(result.match(/### plan-issue-setup/g).length, 1, 'plan-issue-setup appended once');
    assert.equal(result.match(/### model-tiers/g).length, 1, 'model-tiers appended once');
    assert.ok(!DANGLING_SIBLING_LINK.test(result), 'no dangling sibling link in either lib');
  });
});

// ── getTargetFilename ───────────────────────────────────────────────

describe('applyConditionalBlocks', () => {
  const teamsOn = { supportsTeams: true };
  const teamsOff = { supportsTeams: false };

  it('keeps the if-branch and strips the else-branch when the flag is true', () => {
    const content = 'before\n<!-- if:teams -->\nTEAM\n<!-- else -->\nSOLO\n<!-- /if:teams -->\nafter';
    assert.equal(applyConditionalBlocks(content, teamsOn), 'before\nTEAM\nafter');
  });

  it('keeps the else-branch when the flag is false', () => {
    const content = 'before\n<!-- if:teams -->\nTEAM\n<!-- else -->\nSOLO\n<!-- /if:teams -->\nafter';
    assert.equal(applyConditionalBlocks(content, teamsOff), 'before\nSOLO\nafter');
  });

  it('removes an else-less block entirely when the flag is false', () => {
    const content = 'a\n<!-- if:teams -->\nTEAM-ONLY\n<!-- /if:teams -->\nb';
    assert.equal(applyConditionalBlocks(content, teamsOff), 'a\nb');
    assert.equal(applyConditionalBlocks(content, teamsOn), 'a\nTEAM-ONLY\nb');
  });

  it('resolves multiple independent blocks in one document', () => {
    const content = 'X<!-- if:teams -->A<!-- else -->a<!-- /if:teams -->Y<!-- if:teams -->B<!-- else -->b<!-- /if:teams -->Z';
    assert.equal(applyConditionalBlocks(content, teamsOn), 'XAYBZ');
    assert.equal(applyConditionalBlocks(content, teamsOff), 'XaYbZ');
  });

  it('collapses an own-line block without leaving a blank line', () => {
    const content = 'before\n<!-- if:teams -->\nTEAM-ONLY\n<!-- /if:teams -->\nafter';
    assert.equal(applyConditionalBlocks(content, teamsOff), 'before\nafter');
  });

  it('leaves unknown capabilities untouched', () => {
    const content = '<!-- if:flux -->X<!-- else -->Y<!-- /if:flux -->';
    assert.equal(applyConditionalBlocks(content, teamsOn), content);
  });

  it('leaves plain content without conditional markers unchanged', () => {
    const content = 'just some text\nwith lines';
    assert.equal(applyConditionalBlocks(content, teamsOff), content);
  });
});

describe('getTargetFilename', () => {
  it('subdirectory: preserves path structure', () => {
    const env = { namespacing: 'subdirectory', ext: '.md' };
    assert.equal(getTargetFilename('do/push.md', env), path.join('do', 'push.md'));
  });

  it('flat: flattens with namespace prefix', () => {
    const env = { namespacing: 'flat', ext: '.md' };
    assert.equal(getTargetFilename('do/push.md', env), 'do-push.md');
  });

  it('flat: no namespace when relPath has no directory', () => {
    const env = { namespacing: 'flat', ext: '.md' };
    assert.equal(getTargetFilename('push.md', env), 'push.md');
  });

  it('directory: creates namespace-basename/SKILL.md', () => {
    const env = { namespacing: 'directory', ext: null };
    assert.equal(getTargetFilename('do/push.md', env), path.join('do-push', 'SKILL.md'));
  });

  it('directory: no namespace for top-level file', () => {
    const env = { namespacing: 'directory', ext: null };
    assert.equal(getTargetFilename('push.md', env), path.join('push', 'SKILL.md'));
  });

  it('default: returns relPath unchanged', () => {
    const env = { namespacing: 'unknown' };
    assert.equal(getTargetFilename('do/push.md', env), 'do/push.md');
  });
});

// ── transformCommand ────────────────────────────────────────────────

describe('transformCommand', () => {
  const claudeEnv = {
    format: 'yaml-frontmatter',
    supportsCatInclusion: true,
    libPathPrefix: '~/.claude/lib/',
    supportsTeams: true,
  };
  // OpenCode-style: YAML frontmatter with runtime !cat lib inclusion.
  const catInclusionEnv = {
    format: 'yaml-frontmatter',
    supportsCatInclusion: true,
    libPathPrefix: '~/.config/opencode/lib/',
    supportsTeams: false,
  };
  const codexEnv = {
    format: 'yaml-frontmatter',
    supportsCatInclusion: false,
    libPathPrefix: null,
    supportsTeams: false,
  };
  // Agent Skills (Antigravity/agy, Codex) — directory namespacing requires a
  // `name` field in SKILL.md frontmatter.
  const skillEnv = {
    format: 'yaml-frontmatter',
    namespacing: 'directory',
    supportsCatInclusion: false,
    libPathPrefix: null,
    supportsTeams: false,
  };

  it('produces yaml-frontmatter format for claude', () => {
    const content = '---\ndescription: Test cmd\n---\nBody text';
    const result = transformCommand(content, claudeEnv);
    assert.ok(result.startsWith('---\n'));
    assert.ok(result.includes('description: "Test cmd"'));
    assert.ok(result.includes('Body text'));
  });

  it('produces yaml-frontmatter format for codex', () => {
    const content = '---\ndescription: Test cmd\n---\nBody';
    const result = transformCommand(content, codexEnv);
    assert.ok(result.startsWith('---\n'));
    assert.ok(result.includes('description: "Test cmd"'));
    assert.ok(result.includes('Body'));
  });

  it('quotes native command frontmatter values with colons', () => {
    const content = '---\ndescription: Test: cmd\nargument-hint: [foo:bar]\n---\nBody';
    const result = transformCommand(content, catInclusionEnv);
    assert.ok(result.includes('description: "Test: cmd"'));
    assert.ok(result.includes('argument-hint: "[foo:bar]"'));
  });

  it('rewrites lib paths for environments with supportsCatInclusion', () => {
    const content = '---\ndescription: Test\n---\n!`cat ~/.claude/lib/foo.md`';
    const result = transformCommand(content, catInclusionEnv);
    assert.ok(result.includes('~/.config/opencode/lib/foo.md'));
    assert.ok(!result.includes('~/.claude/lib/'));
  });

  it('inserts custom Claude roots literally when they contain replacement syntax', () => {
    const content = '---\ndescription: Test\n---\n!`cat ~/.claude/lib/foo.md`';
    const env = {
      ...claudeEnv,
      claudeRootPath: '/tmp/$&/profile',
      platform: 'linux',
    };
    const result = transformCommand(content, env);
    assert.ok(result.includes("!`cat '/tmp/$&/profile/lib/foo.md'"));
  });

  it('rewrites bare custom Claude roots as well as rooted paths', () => {
    const content = '---\ndescription: Test\n---\nProtect ~/.claude and read ~/.claude/commands/do.md.';
    const env = {
      ...claudeEnv,
      claudeRootPath: '/tmp/custom profile',
      platform: 'linux',
    };
    const result = transformCommand(content, env);
    assert.ok(result.includes("Protect '/tmp/custom profile' and read '/tmp/custom profile/commands/do.md'."));
    assert.ok(!result.includes('~/.claude'));
  });

  it('quotes complete custom-root paths on Windows', () => {
    const content = '---\ndescription: Test\n---\n!`cat ~/.claude/lib/foo.md`';
    const env = {
      ...claudeEnv,
      claudeRootPath: 'C:\\Claude Data',
      platform: 'win32',
    };
    const result = transformCommand(content, env);
    assert.ok(result.includes('!`cat "C:\\Claude Data\\lib\\foo.md"`'));
  });

  it('inlines lib content for environments without supportsCatInclusion', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-test-'));
    fs.writeFileSync(path.join(tmpDir, 'foo.md'), 'Inlined content\n', 'utf8');

    const content = '---\ndescription: Test\n---\n!`cat ~/.claude/lib/foo.md`';
    const result = transformCommand(content, codexEnv, tmpDir);
    assert.ok(result.includes('Inlined content'));
    assert.ok(!result.includes('!`cat'));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('de-paths cross-lib prose refs for Agent Skills envs (no dangling ~/.claude/lib/*.md)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-test-'));
    fs.writeFileSync(path.join(tmpDir, 'loop.md'), 'Loop body. Apply `~/.claude/lib/gate.md`.\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'gate.md'), 'Convergence gate rules.\n', 'utf8');

    const content = '---\ndescription: Test\n---\nRun it:\n!`cat ~/.claude/lib/loop.md`';
    const result = transformCommand(content, skillEnv, tmpDir, 'do/pr');
    assert.ok(result.includes('Loop body.'), 'the !cat lib is inlined');
    assert.ok(result.includes('Convergence gate rules.'), 'the prose-cited lib is inlined as appendix');
    assert.ok(!/~\/\.claude\/lib\/[A-Za-z0-9._-]+\.md/.test(result), 'no dangling lib file reference remains');
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('leaves cross-lib prose refs as runtime paths for cat-inclusion envs (no appendix)', () => {
    // Claude keeps ~/.claude/lib/ at runtime; OpenCode rewrites the prefix. Neither
    // should inline or annotate a prose ref — this locks "no change to Claude/OpenCode".
    const content = '---\ndescription: Test\n---\nSee `~/.claude/lib/gate.md` for the rules.';

    const claudeResult = transformCommand(content, claudeEnv);
    assert.ok(claudeResult.includes('~/.claude/lib/gate.md'), 'claude keeps the runtime lib path');
    assert.ok(!claudeResult.includes('Referenced libraries'), 'claude gets no appendix');

    const openCodeResult = transformCommand(content, catInclusionEnv);
    assert.ok(openCodeResult.includes('~/.config/opencode/lib/gate.md'), 'opencode rewrites the prefix');
    assert.ok(!openCodeResult.includes('Referenced libraries'), 'opencode gets no appendix');
  });

  it('rewrites the config-path token, including tokens from inlined lib content', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-test-'));
    fs.writeFileSync(path.join(tmpDir, 'defaults.md'), 'read ~/.claude/.slashdo-config.json\n', 'utf8');
    const env = { ...codexEnv, configPath: '~/.codex/.slashdo-config.json' };

    const content = '---\ndescription: Test\n---\nglobal: ~/.claude/.slashdo-config.json\n!`cat ~/.claude/lib/defaults.md`';
    const result = transformCommand(content, env, tmpDir);
    assert.ok(result.includes('global: ~/.codex/.slashdo-config.json'), 'direct token rewritten');
    assert.ok(result.includes('read ~/.codex/.slashdo-config.json'), 'inlined token rewritten');
    assert.ok(!result.includes('~/.claude/.slashdo-config.json'), 'no claude token remains');
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('rewrites the version-path token, including tokens from inlined lib content', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-test-'));
    fs.writeFileSync(path.join(tmpDir, 'defaults.md'), 'read ~/.claude/.slashdo-version\n', 'utf8');
    const env = { ...codexEnv, versionPath: '~/.codex/.slashdo-version' };

    const content = '---\ndescription: Test\n---\ninstalled: ~/.claude/.slashdo-version\n!`cat ~/.claude/lib/defaults.md`';
    const result = transformCommand(content, env, tmpDir);
    assert.ok(result.includes('installed: ~/.codex/.slashdo-version'), 'direct token rewritten');
    assert.ok(result.includes('read ~/.codex/.slashdo-version'), 'inlined token rewritten');
    assert.ok(!result.includes('~/.claude/.slashdo-version'), 'no claude token remains');
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('keeps the team branch for environments that support teams', () => {
    const content = '---\ndescription: Test\n---\n<!-- if:teams -->\nTeamCreate\n<!-- else -->\nsub-agents\n<!-- /if:teams -->';
    const result = transformCommand(content, claudeEnv);
    assert.ok(result.includes('TeamCreate'));
    assert.ok(!result.includes('sub-agents'));
    assert.ok(!result.includes('if:teams'));
  });

  it('swaps in the sub-agent branch for environments without teams', () => {
    const content = '---\ndescription: Test\n---\n<!-- if:teams -->\nTeamCreate\n<!-- else -->\nsub-agents\n<!-- /if:teams -->';
    const result = transformCommand(content, codexEnv);
    assert.ok(result.includes('sub-agents'));
    assert.ok(!result.includes('TeamCreate'));
    assert.ok(!result.includes('if:teams'));
  });

  it('injects a name field matching the skill directory for directory namespacing', () => {
    const content = '---\ndescription: Help cmd\n---\nBody';
    const result = transformCommand(content, skillEnv, null, 'do/help');
    // name must come first (Agent Skills convention) and match the skill dir.
    assert.ok(result.startsWith('---\nname: "do-help"\n'));
    assert.ok(result.includes('description: "Help cmd"'));
  });

  it('does not inject a name field without directory namespacing', () => {
    const content = '---\ndescription: Help cmd\n---\nBody';
    const result = transformCommand(content, codexEnv, null, 'do/help');
    assert.ok(!result.includes('name:'));
  });

  it('does not inject a name field when relPath is absent', () => {
    const content = '---\ndescription: Help cmd\n---\nBody';
    const result = transformCommand(content, skillEnv);
    assert.ok(!result.includes('name:'));
  });

  it('preserves an existing name field rather than overwriting it', () => {
    const content = '---\nname: custom-name\ndescription: Help cmd\n---\nBody';
    const result = transformCommand(content, skillEnv, null, 'do/help');
    assert.ok(result.includes('name: "custom-name"'));
    assert.ok(!result.includes('do-help'));
  });
});

// ── command-delegation reference resolution ────────────────────────

describe('command reference resolution', () => {
  // Mirrors the four real non-claude environments' commandsPathPrefix +
  // namespacing combinations, so the tests exercise the actual shapes
  // wrapper commands are installed into.
  const flatEnv = { namespacing: 'flat', ext: '.md', commandsPathPrefix: '~/.config/opencode/commands/' };
  const skillEnv = { namespacing: 'directory', ext: null, commandsPathPrefix: '~/.codex/skills/' };
  const claudeEnv = { namespacing: 'subdirectory', ext: '.md' };

  describe('extractCommandDependencies', () => {
    it('finds an execution-instruction reference', () => {
      const content = 'Run the workflow defined in `~/.claude/commands/do/goals.md` verbatim.';
      const deps = extractCommandDependencies(content, new Set(['goals', 'prd']));
      assert.deepEqual([...deps], ['goals']);
    });

    it('finds a sibling section-link reference', () => {
      const content = 'See [PRD.md Structure](goals.md#prdmd-structure---prd) for details.';
      const deps = extractCommandDependencies(content, new Set(['goals', 'prd']));
      assert.deepEqual([...deps], ['goals']);
    });

    it('finds both forms and de-duplicates', () => {
      const content = '`~/.claude/commands/do/better.md` and `~/.claude/commands/do/pr.md` and again `~/.claude/commands/do/better.md`';
      const deps = extractCommandDependencies(content, new Set(['better', 'pr']));
      assert.deepEqual([...deps].sort(), ['better', 'pr']);
    });

    it('ignores a reference to a name outside the known command set', () => {
      const content = 'See [Contributing](contributing.md) for details.';
      const deps = extractCommandDependencies(content, new Set(['goals', 'prd']));
      assert.equal(deps.size, 0);
    });
  });

  describe('resolveCommandExecRef', () => {
    it('is a no-op for claude subdirectory namespacing', () => {
      assert.equal(resolveCommandExecRef('do/goals.md', claudeEnv), '~/.claude/commands/do/goals.md');
    });

    it('resolves to the flat installed filename for opencode', () => {
      assert.equal(resolveCommandExecRef('do/goals.md', flatEnv), '~/.config/opencode/commands/do-goals.md');
    });

    it('resolves to the skill directory for Agent Skills envs', () => {
      assert.equal(resolveCommandExecRef('do/goals.md', skillEnv), '~/.codex/skills/do-goals/SKILL.md');
    });
  });

  describe('resolveCommandSiblingRef', () => {
    it('stays a bare sibling filename for claude', () => {
      assert.equal(resolveCommandSiblingRef('do/prd.md', 'do/goals.md', claudeEnv), 'goals.md');
    });

    it('renames to the flat sibling filename for opencode', () => {
      assert.equal(resolveCommandSiblingRef('do/prd.md', 'do/goals.md', flatEnv), 'do-goals.md');
    });

    it('crosses into the sibling skill directory for Agent Skills envs', () => {
      assert.equal(resolveCommandSiblingRef('do/prd.md', 'do/goals.md', skillEnv), '../do-goals/SKILL.md');
    });
  });

  describe('transformCommand integration', () => {
    // Existence is checked against this in-memory Set (the same one the
    // installer builds from `collectCommands`) rather than the filesystem —
    // no fixture directory needed.
    const goalsKnown = new Set(['goals', 'prd']);

    it('rewrites an execution reference with no dangling ~/.claude for a skill env', () => {
      const content = '---\ndescription: PRD\n---\nRun the workflow defined in `~/.claude/commands/do/goals.md` verbatim.';
      const result = transformCommand(content, skillEnv, null, 'do/prd.md', { commandNames: goalsKnown });
      assert.ok(result.includes('~/.codex/skills/do-goals/SKILL.md'));
      assert.ok(!result.includes('~/.claude'), 'no dangling ~/.claude reference for a Claude-less host');
    });

    it('rewrites a sibling section link with its anchor preserved', () => {
      const content = '---\ndescription: PRD\n---\nIts [PRD.md Structure](goals.md#prdmd-structure---prd) section is the spec.';
      const result = transformCommand(content, skillEnv, null, 'do/prd.md', { commandNames: goalsKnown });
      assert.ok(result.includes('[PRD.md Structure](../do-goals/SKILL.md#prdmd-structure---prd)'));
    });

    it('collects the referenced command name into commandDependencies', () => {
      const content = '---\ndescription: Simplify\n---\nRun the workflow defined in `~/.claude/commands/do/better.md` verbatim.';
      const deps = new Set();
      transformCommand(content, skillEnv, null, 'do/simplify.md',
        { commandNames: new Set(['better', 'simplify']), commandDependencies: deps });
      assert.deepEqual([...deps], ['better']);
    });

    it('leaves a sibling link alone when the target is not a real command', () => {
      const content = '---\ndescription: PRD\n---\nSee [Contributing](contributing.md) for details.';
      const result = transformCommand(content, skillEnv, null, 'do/prd.md', { commandNames: new Set(['prd']) });
      assert.ok(result.includes('[Contributing](contributing.md)'));
    });

    it('throws on an execution reference to a command that does not exist', () => {
      const content = '---\ndescription: PRD\n---\nRun the workflow defined in `~/.claude/commands/do/nonexistent.md` verbatim.';
      assert.throws(
        () => transformCommand(content, skillEnv, null, 'do/prd.md', { commandNames: new Set(['prd']) }),
        /Missing required slashdo command/);
    });

    it('relocates a claude custom root for an execution reference too', () => {
      const content = '---\ndescription: PRD\n---\nRun the workflow defined in `~/.claude/commands/do/goals.md` verbatim.';
      const env = { ...claudeEnv, claudeRootPath: '/tmp/custom-root', platform: 'linux' };
      const result = transformCommand(content, env, null, 'do/prd.md', { commandNames: goalsKnown });
      assert.ok(result.includes("'/tmp/custom-root/commands/do/goals.md'"));
      assert.ok(!result.includes('~/.claude'));
    });

    it('is permissive when no commandNames set is given (existence unchecked)', () => {
      const content = '---\ndescription: PRD\n---\nRun the workflow defined in `~/.claude/commands/do/anything.md` verbatim.';
      const result = transformCommand(content, skillEnv, null, 'do/prd.md');
      assert.ok(result.includes('~/.codex/skills/do-anything/SKILL.md'));
    });
  });
});

describe('getSkillName', () => {
  it('joins namespace and basename with a hyphen', () => {
    assert.equal(getSkillName('do/better'), 'do-better');
  });

  it('strips the .md extension', () => {
    assert.equal(getSkillName('better-swift.md'), 'better-swift');
  });

  it('returns the basename for a top-level file', () => {
    assert.equal(getSkillName('help'), 'help');
  });
});

// ── transformLib ────────────────────────────────────────────────────

describe('transformLib', () => {
  it('rewrites paths when env supports cat inclusion', () => {
    const env = { supportsCatInclusion: true, libPathPrefix: '~/.config/opencode/lib/' };
    const result = transformLib('See ~/.claude/lib/foo.md', env);
    assert.equal(result, 'See ~/.config/opencode/lib/foo.md');
  });

  it('returns content unchanged when env does not support cat inclusion', () => {
    const env = { supportsCatInclusion: false, libPathPrefix: null };
    const content = 'See ~/.claude/lib/foo.md';
    assert.equal(transformLib(content, env), content);
  });

  it('resolves team conditionals in lib content per environment', () => {
    const content = '<!-- if:teams -->team note<!-- else -->solo note<!-- /if:teams -->';
    assert.equal(
      transformLib(content, { supportsCatInclusion: false, libPathPrefix: null, supportsTeams: true }),
      'team note'
    );
    assert.equal(
      transformLib(content, { supportsCatInclusion: false, libPathPrefix: null, supportsTeams: false }),
      'solo note'
    );
  });
});

// ── deferred (bundled) reviewer-backend libs ────────────────────────

describe('deferred lib bundling (bundlesLibs)', () => {
  const { DEFERRED_LIBS, BUNDLED_LIB_DIR } = require('../src/transformer');

  // Use a real deferred name so the production DEFERRED_LIBS set is exercised
  // rather than a fixture-only substitute.
  const BACKEND = 'ollama-review-loop.md';
  const SENTINEL = 'OLLAMA-BACKEND-BODY-SENTINEL';

  function withLibs(libs, fn) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-defer-'));
    for (const [name, content] of Object.entries(libs)) {
      fs.writeFileSync(path.join(tmpDir, name), content, 'utf8');
    }
    try {
      return fn(tmpDir);
    } finally {
      fs.rmSync(tmpDir, { recursive: true });
    }
  }

  it('names every deferred lib as a file that exists in the repo', () => {
    for (const name of DEFERRED_LIBS) {
      assert.ok(
        fs.existsSync(path.join(__dirname, '..', 'lib', name)),
        `DEFERRED_LIBS names ${name}, which is not a file under lib/`);
    }
  });

  it('leaves the dispatcher out of the deferred set', () => {
    // multi-reviewer-loop is always on the taken path and is what tells the agent
    // which backend to load — deferring it would defer the instruction to defer.
    assert.ok(!DEFERRED_LIBS.has('multi-reviewer-loop.md'));
  });

  it('replaces a deferred `!cat` with a read directive instead of the body', () => {
    withLibs({ [BACKEND]: SENTINEL }, (dir) => {
      const body = `Intro.\n!\`cat ~/.claude/lib/${BACKEND}\`\nOutro.`;
      const result = inlineLibReferences(body, dir, { bundlesLibs: true });
      assert.ok(!result.includes(SENTINEL), 'deferred body must not be inlined');
      assert.ok(result.includes(`${BUNDLED_LIB_DIR}/${BACKEND}`), 'must cite the bundled path');
      assert.match(result, /Read .*now — required/);
    });
  });

  it('reports the deferred lib so the installer knows to write it', () => {
    withLibs({ [BACKEND]: SENTINEL }, (dir) => {
      const bundled = new Set();
      inlineLibReferences(`!\`cat ~/.claude/lib/${BACKEND}\``, dir, { bundlesLibs: true, bundled });
      assert.deepEqual([...bundled], [BACKEND]);
    });
  });

  it('keeps a deferred lib out of the Referenced-libraries appendix', () => {
    // A prose citation must not smuggle the body back in via the appendix — that
    // path is what the deferral exists to close.
    withLibs({ [BACKEND]: SENTINEL }, (dir) => {
      const body = `See [lib/${BACKEND}](../../lib/${BACKEND}) for the loop.`;
      const result = inlineLibReferences(body, dir, { bundlesLibs: true });
      assert.ok(!result.includes(SENTINEL), 'appendix must not re-inline a deferred lib');
      assert.ok(result.includes(`${BUNDLED_LIB_DIR}/${BACKEND}`));
    });
  });

  it('does not defer when the environment lacks bundlesLibs', () => {
    withLibs({ [BACKEND]: SENTINEL }, (dir) => {
      const body = `!\`cat ~/.claude/lib/${BACKEND}\``;
      assert.ok(inlineLibReferences(body, dir).includes(SENTINEL));
    });
  });

  it('cites a sibling backend relatively from inside the bundle dir', () => {
    withLibs({ [BACKEND]: SENTINEL }, (dir) => {
      const body = `Falls back to [lib/${BACKEND}](../../lib/${BACKEND}).`;
      const result = inlineLibReferences(body, dir, { bundlesLibs: true, fromLibDir: true });
      assert.ok(result.includes(`./${BACKEND}`), 'sibling ref must be ./-relative');
      assert.ok(!result.includes(`${BUNDLED_LIB_DIR}/${BACKEND}`), 'must not nest lib/lib/');
    });
  });

  it('does not re-inline a lib the parent skill already carries', () => {
    // Without the present-set, every bundled backend re-appends the dispatcher it
    // was split away from and the split saves nothing at read time.
    withLibs({ [BACKEND]: SENTINEL, 'shared.md': 'SHARED-BODY' }, (dir) => {
      const body = 'Consult [lib/shared.md](../../lib/shared.md).';
      const present = new Set(['shared.md']);
      const result = inlineLibReferences(body, dir, { bundlesLibs: true, present });
      assert.ok(!result.includes('SHARED-BODY'), 'already-present lib must not be re-inlined');
    });
  });

  it('reports what it made present so children can skip those', () => {
    withLibs({ 'shared.md': 'SHARED-BODY' }, (dir) => {
      const presentOut = new Set();
      inlineLibReferences('!`cat ~/.claude/lib/shared.md`', dir, { presentOut });
      assert.ok(presentOut.has('shared.md'));
    });
  });

  it('emits no dangling ~/.claude/lib ref when deferring', () => {
    withLibs({ [BACKEND]: SENTINEL }, (dir) => {
      const body = `!\`cat ~/.claude/lib/${BACKEND}\`\nAlso \`~/.claude/lib/${BACKEND}\`.`;
      const result = inlineLibReferences(body, dir, { bundlesLibs: true });
      assert.doesNotMatch(result, /~\/\.claude\/lib\/[A-Za-z0-9._-]+\.md/);
    });
  });
});

describe('backticked lib citations', () => {
  function withLibs(libs, fn) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-tick-'));
    for (const [name, content] of Object.entries(libs)) {
      fs.writeFileSync(path.join(tmpDir, name), content, 'utf8');
    }
    try { return fn(tmpDir); } finally { fs.rmSync(tmpDir, { recursive: true }); }
  }

  it('does not drag a name-dropped lib into the appendix', () => {
    // Regression: resolving the see-also form through the appendix queue inflated
    // /do:config from 19KB to 91KB by pulling in a doc it only mentions.
    withLibs({ 'shared.md': 'SHARED-BODY-SENTINEL' }, (dir) => {
      const result = inlineLibReferences('Full mechanics in `lib/shared.md`.', dir,
        { bundlesLibs: true });
      assert.ok(!result.includes('SHARED-BODY-SENTINEL'), 'see-also must pull in nothing');
      assert.ok(!result.includes('Referenced libraries'), 'no appendix for a mere mention');
      assert.ok(result.includes('`lib/shared.md`'), 'citation points at a bundled file');
    });
  });

  it('cites the bundled path when the skill actually bundles that lib', () => {
    const backend = 'ollama-review-loop.md';
    withLibs({ [backend]: 'BODY' }, (dir) => {
      const body = `!\`cat ~/.claude/lib/${backend}\`\nFull mechanics in \`lib/${backend}\`.`;
      const result = inlineLibReferences(body, dir, { bundlesLibs: true });
      assert.ok(result.includes(`\`lib/${backend}\``), 'bundled lib keeps a real path');
    });
  });

  it('leaves an unrelated lib/-looking path alone', () => {
    withLibs({}, (dir) => {
      const body = 'Run `lib/not-a-slashdo-doc.md` from the project.';
      assert.equal(inlineLibReferences(body, dir, { bundlesLibs: true }), body);
    });
  });
});
