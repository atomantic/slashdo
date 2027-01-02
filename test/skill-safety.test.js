'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { transformCommand, parseFrontmatter } = require('../src/transformer');
const { ENVIRONMENTS } = require('../src/environments');

const root = path.join(__dirname, '..');
const lib = path.join(root, 'lib');
const read = file => fs.readFileSync(file, 'utf8');

test('every rendered Codex skill has supported metadata and retains its argument syntax', () => {
  const dir = path.join(root, 'commands', 'do');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.md'))) {
    const source = read(path.join(dir, file));
    const hint = parseFrontmatter(source).frontmatter['argument-hint'];
    const { frontmatter, body } = parseFrontmatter(transformCommand(source, ENVIRONMENTS.codex, lib, 'do/' + file));
    assert.equal(frontmatter.name, 'do-' + path.basename(file, '.md'));
    assert.ok(frontmatter.description && frontmatter.description.length <= 1024);
    assert.doesNotMatch(frontmatter.description, /[<>]/);
    for (const key of Object.keys(frontmatter)) {
      assert.ok(['name', 'description', 'license', 'allowed-tools', 'metadata'].includes(key), file + ': ' + key);
    }
    if (hint) {
      assert.ok(body.includes(hint), file);
      const native = transformCommand(source, ENVIRONMENTS.claude, lib, 'do/' + file);
      assert.equal(parseFrontmatter(native).frontmatter['argument-hint'], hint);
    }
  }
});

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-scope-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_SSH_VARIANT: 'simple' };
  const opts = { cwd, env, encoding: 'utf8', stdio: 'pipe' };
  const git = (...args) => execFileSync('git', args, opts).trim();
  const run = (script, ...args) => execFileSync('bash', [path.join(lib, script), ...args], opts).trim();
  git('init', '-q', '-b', 'local-name');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('commit', '--allow-empty', '-qm', 'initial');
  return { git, run, cwd, env };
}

for (const owner of ['base', 'fork']) {
  test('review publishes only the pinned ' + owner + ' branch with matching push defaults', t => {
    const { git, run, cwd, env } = fixture(t);
    const repo = owner + '/project';
    const sha = git('rev-parse', 'HEAD');
    const remote = path.join(cwd, '.git', 'remote.git');
    git('init', '--bare', remote);
    git('push', remote, 'HEAD:refs/heads/topic', 'HEAD:refs/heads/release');
    // A local transport runs real upload-pack/receive-pack without contacting a host.
    env.GIT_SSH = path.join(cwd, '.git', 'transport');
    env.TEST_REMOTE = remote;
    fs.writeFileSync(env.GIT_SSH, [
      '#!/bin/sh',
      'case "$2" in',
      'git-upload-pack*) exec git upload-pack "$TEST_REMOTE" ;;',
      'git-receive-pack*) exec git receive-pack "$TEST_REMOTE" ;;',
      '*) exit 1 ;;', 'esac',
    ].join('\n'), { mode: 0o755 });
    git('config', 'push.default', 'matching');
    git('remote', 'add', 'author', 'git@example.invalid:' + repo + '.git');
    git('config', 'branch.local-name.remote', 'author');
    git('config', 'branch.local-name.merge', 'refs/heads/topic');
    const review = (mode, ...args) => run('review-push.sh', mode, 'example.invalid', repo, 'topic', sha, ...args);
    review('check');
    git('commit', '--allow-empty', '-qm', 'fix');
    git('branch', 'release');
    const tested = git('rev-parse', 'HEAD');
    const tip = name => git('--git-dir', remote, 'rev-parse', name);
    git('config', 'branch.local-name.merge', 'refs/heads/release');
    assert.throws(() => review('push', tested));
    git('config', 'branch.local-name.merge', 'refs/heads/topic');
    git('config', 'remote.author.pushurl', 'git@example.invalid:another/project.git');
    assert.throws(() => review('push', tested));
    git('config', '--unset', 'remote.author.pushurl');
    git('config', 'remote.author.pushurl', 'git@example.invalid:' + repo + '.git');
    git('config', 'url.git@elsewhere.invalid:.pushInsteadOf', 'git@example.invalid:');
    assert.throws(() => review('push', tested), 'literal push URL would be redirected');
    git('config', '--unset', 'url.git@elsewhere.invalid:.pushInsteadOf');
    assert.throws(() => review('push', sha));
    assert.equal(tip('topic'), sha);
    review('push', tested);
    assert.equal(tip('topic'), tested);
    assert.equal(tip('release'), sha);
    assert.throws(() => review('push', tested), 'stale review must fail');
  });
}

test('direct integration restores exactly the saved index, unstaged edits and untracked paths', t => {
  const { git, run, cwd } = fixture(t);
  const write = (file, text) => fs.writeFileSync(path.join(cwd, file), text);
  git('worktree', 'add', '-q', '-b', 'sibling', '.git/sibling', 'HEAD');
  write('partial', 'staged');
  git('add', 'partial');
  write('partial', 'unstaged');
  write('user', 'untracked');
  const before = git('status', '--porcelain');
  const saved = run('audit-edits.sh', 'save');
  assert.equal(git('status', '--porcelain'), '');
  write('.git/sibling/other', 'other session');
  git('-C', '.git/sibling', 'stash', 'push', '-u', '-m', 'sibling');
  const sibling = git('rev-parse', 'refs/stash');
  write('audit', 'fix');
  git('add', 'audit');
  git('commit', '-qm', 'publish');
  assert.equal(git('ls-tree', '-r', '--name-only', 'HEAD'), 'audit');
  assert.throws(() => run('audit-edits.sh', 'restore', saved, 'wrong-branch'));
  run('audit-edits.sh', 'restore', saved, 'local-name');
  assert.equal(git('status', '--porcelain'), before);
  assert.equal(git('show', ':partial'), 'staged');
  assert.equal(read(path.join(cwd, 'partial')), 'unstaged');
  assert.equal(read(path.join(cwd, 'user')), 'untracked');
  assert.equal(git('rev-parse', 'refs/stash'), sibling);
});

test('GitLab review rejects incomplete source and never installs a partial response', t => {
  const { cwd, env } = fixture(t);
  const snippet = read(path.join(lib, 'review-mr-mode.md')).split('5. **Fetch each changed file')[1]
    .match(/```bash\n([\s\S]*?)\n *```/)[1];
  const run = exit => spawnSync('bash', ['-c', 'glab() { echo data; return ' + exit + '; }\n' + snippet], {
    cwd, env: { ...env, FILE_PATH: 'dir/a b', REVIEW_TMP: cwd },
  });
  const dest = path.join(cwd, 'files', 'dir', 'a b');
  assert.notEqual(run(1).status, 0);
  assert.equal(fs.existsSync(dest), false);
  assert.equal(run(0).status, 0);
  assert.equal(read(dest), 'data\n');
});

test('swarm admission keeps opted-out PRs open and refuses missing intent', () => {
  const body = read(path.join(lib, 'next-swarm.md'));
  const decision = body.match(/```bash\n(case "\$MERGE_ENABLED"[\s\S]*?esac)\n```/)[1];
  const run = value => spawnSync('bash', ['-c', decision], {
    env: { MERGE_ENABLED: value }, encoding: 'utf8',
  });
  assert.equal(run('false').stdout.trim(), 'KEEP_OPEN');
  assert.equal(run('true').stdout.trim(), 'CHECK_REVIEW');
  for (const invalid of ['', '0', 'yes']) assert.notEqual(run(invalid).status, 0);
});

test('an abandoned claim cannot delete a different remote tip', t => {
  const { cwd, git, env } = fixture(t);
  const code = read(path.join(lib, 'next-cleanup.md')).split('**Abandoned a claim.**')[1]
    .match(/```bash\n([\s\S]*?)\n```/)[1];
  const original = git('rev-parse', 'HEAD');
  const remote = path.join(cwd, '.git', 'remote.git');
  git('init', '--bare', remote);
  git('remote', 'add', 'origin', remote);
  git('worktree', 'add', '-q', '-b', 'next/issue-7', '.git/claim', original);
  git('commit', '--allow-empty', '-qm', 'later');
  git('push', 'origin', 'HEAD:refs/heads/next/issue-7');
  const run = () => spawnSync('bash', ['-c', code.replace('<num>', '7')
    .replace('../next-$SLUG', '.git/claim').replace('<original published claim SHA>', original)], { cwd, env });
  assert.notEqual(run().status, 0);
  assert.equal(git('--git-dir', remote, 'rev-parse', 'next/issue-7'), git('rev-parse', 'HEAD'));
  git('--git-dir', remote, 'update-ref', 'refs/heads/next/issue-7', original);
  assert.equal(run().status, 0);
  assert.equal(git('ls-remote', 'origin', 'refs/heads/next/issue-7'), '');
});

test('swarm workers open draft PRs that only the orchestrator marks ready', () => {
  const swarm = read(path.join(lib, 'next-swarm.md'));
  const pr = read(path.join(lib, '..', 'commands', 'do', 'pr.md'));
  const merge = read(path.join(lib, 'next-merge.md'));
  assert.match(swarm, /Ship via `\/do:pr --no-merge --draft`/);
  assert.match(swarm, /`gh pr ready <pr_number>`, GitLab `glab mr update <pr_number> --ready`/);
  assert.match(swarm, /Never wrap a reviewer in a timeout shorter than its recipe's own limit/);
  assert.match(swarm, /Return `\/do:pr`'s aggregate unchanged/);
  assert.match(swarm, /gh pr ready --undo <pr_number>/);
  assert.match(pr, /add `--draft` when `DRAFT=true`/);
  assert.match(merge, /gh pr ready <PR>/);
});

test('swarm stops merging on a default branch it broke, and continues a cut-off agent before rebuilding its state', () => {
  const swarm = read(path.join(lib, 'next-swarm.md'));
  const [merging, closing] = swarm.split('### Swarm Phase C')[1].split('### Swarm Phase D');
  assert.match(merging, /`gh run list --branch <default> --event push --status completed [^`]+`, GitLab `glab ci list --ref <default> [^`]+`/);
  assert.match(merging, /on a commit that contains a merge of this batch, \*\*stop merging\*\*/);
  assert.ok(closing.indexOf('Continue the same agent first') < closing.indexOf('tracker state, not its last words'));
  assert.match(closing, /never while the limit still holds/);
});
