'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const statusline = path.resolve(__dirname, '../hooks/slashdo-statusline.js');

function runStatusline(input, options = {}) {
  return spawnSync(process.execPath, [statusline], {
    encoding: 'utf8',
    input,
    timeout: 2000,
    ...options,
  });
}

describe('slashdo statusline', () => {
  it('renders the model, directory, and reported context usage', () => {
    const result = runStatusline(JSON.stringify({
      model: { display_name: 'Sonnet' },
      workspace: { current_dir: '/x/y' },
      context_window: { remaining_percentage: 90 },
    }));

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /Sonnet/);
    assert.match(result.stdout, /\x1b\[2my\x1b\[0m/);
    assert.match(result.stdout, /█░{9} 10%/);
  });

  it('uses modern compact-window percentages without applying a second reserve', () => {
    const session = 'statusline-compact-' + process.pid;
    const bridgePath = path.join(os.tmpdir(), `claude-ctx-${session}.json`);
    try {
      const result = runStatusline(JSON.stringify({
        version: '2.1.355', session_id: session,
        context_window: { used_percentage: 91, remaining_percentage: 9, context_window_size: 1000000, total_input_tokens: 362000 },
      }));
      assert.equal(result.status, 0);
      assert.match(result.stdout, /█{9}░ 91% compact · 36% full/);
      assert.doesNotMatch(result.stdout, /100%/);
      const bridge = JSON.parse(fs.readFileSync(bridgePath, 'utf8'));
      assert.equal(bridge.used_pct, 91);
      assert.equal(bridge.remaining_percentage, 9);
      assert.equal(bridge.full_used_pct, 36);
    } finally {
      fs.rmSync(bridgePath, { force: true });
    }
  });

  it('shows no context bar when the harness does not report a percentage', () => {
    const result = runStatusline(JSON.stringify({ context_window: { used_percentage: null, remaining_percentage: null } }));
    assert.equal(result.status, 0);
    assert.doesNotMatch(result.stdout, /%/);
  });

  it('exits promptly and silently when stdin closes without data', () => {
    const result = runStatusline('');

    assert.equal(result.error, undefined);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  it('exits silently when stdin emits an error', () => {
    const result = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(statusline)}); process.stdin.emit('error', new Error('broken pipe'));`], {
      encoding: 'utf8',
      timeout: 2000,
    });

    assert.equal(result.error, undefined);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  it('ignores malformed JSON without writing or throwing', () => {
    const result = runStatusline('{not json');

    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  it('renders an update-check notice badge from the cache', () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-statusline-notice-'));

    try {
      fs.mkdirSync(path.join(configDir, 'cache'));
      fs.writeFileSync(path.join(configDir, 'cache', 'slashdo-update-check.json'), JSON.stringify({
        update_available: false,
        command: '/do:update',
        update_check: 'npm-unavailable',
        notice: 'slashdo update check needs npm on PATH',
      }));

      const result = runStatusline(JSON.stringify({
        model: { display_name: 'Opus' },
        workspace: { current_dir: '/project/root' },
      }), {
        env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
      });

      assert.equal(result.status, 0);
      assert.match(result.stdout, /⚠ slashdo update check needs npm on PATH/);
      assert.doesNotMatch(result.stdout, /⬆/);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  });

  it('strips control characters from cache-supplied badge text', () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-statusline-escape-'));

    try {
      fs.mkdirSync(path.join(configDir, 'cache'));
      fs.writeFileSync(path.join(configDir, 'cache', 'evil-update-check.json'), JSON.stringify({
        update_available: true,
        command: '/x\u001b[31mRED\u001b[0m',
      }));

      const result = runStatusline(JSON.stringify({
        model: { display_name: 'Opus' },
        workspace: { current_dir: '/project/root' },
      }), {
        env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
      });

      assert.equal(result.status, 0);
      assert.match(result.stdout, /⬆ \/x \[31mRED \[0m/);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  });

  it('reads the current task from CLAUDE_CONFIG_DIR', () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-statusline-'));
    const todosDir = path.join(configDir, 'todos');
    const sessionId = `statusline-${process.pid}`;
    const bridgePath = path.join(os.tmpdir(), `claude-ctx-${sessionId}.json`);

    try {
      fs.mkdirSync(todosDir);
      fs.writeFileSync(path.join(todosDir, `${sessionId}-agent-test.json`), JSON.stringify([
        { status: 'pending', activeForm: 'Ignore pending task' },
        { status: 'in_progress', activeForm: 'Exercise config override' },
      ]));

      const result = runStatusline(JSON.stringify({
        model: { display_name: 'Opus' },
        workspace: { current_dir: '/project/root' },
        session_id: sessionId,
      }), {
        env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
      });

      assert.equal(result.status, 0);
      assert.equal(result.stderr, '');
      assert.match(result.stdout, /Exercise config override/);
      assert.doesNotMatch(result.stdout, /Ignore pending task/);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.rmSync(bridgePath, { force: true });
    }
  });

  it('reads update notifications from CLAUDE_CONFIG_DIR', () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-statusline-update-'));
    const cacheDir = path.join(configDir, 'cache');

    try {
      fs.mkdirSync(cacheDir);
      fs.writeFileSync(path.join(cacheDir, 'slashdo-update-check.json'), JSON.stringify({
        update_available: true,
        command: '/do:update',
      }));

      const result = runStatusline(JSON.stringify({
        model: { display_name: 'Opus' },
        workspace: { current_dir: '/project/root' },
      }), {
        env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
      });

      assert.equal(result.status, 0);
      assert.equal(result.stderr, '');
      assert.match(result.stdout, /⬆ \/do:update/);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  });
});
