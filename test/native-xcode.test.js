'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { spawn } = require('node:child_process');

const WRAPPER = resolve(__dirname, '../lib/native-xcode.sh');
const SIM = '11111111-2222-3333-4444-555555555555';
const delay = ms => new Promise(r => setTimeout(r, ms));

// Only synthetic commands are executed. On macOS use its real lockf(fd)
// implementation; Linux CI uses an equivalent BSD flock on the inherited fd.
function fixture(t, { state = 'Shutdown', bootFails = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'slashdo-native-test-'));
  const bin = join(root, 'bin');
  mkdirSync(bin); mkdirSync(join(root, 'home'));
  const log = join(root, 'events');
  const stateFile = join(root, 'device-state');
  writeFileSync(stateFile, state);
  const executable = (name, content) => writeFileSync(join(bin, name), content, { mode: 0o700 });
  executable('uname', '#!/bin/sh\nprintf "Darwin\\n"\n');
  if (process.platform !== 'darwin') {
    executable('lockf', `#!/usr/bin/env python3
import fcntl, sys, time
fd = int(sys.argv[-1]); until = time.monotonic() + 30
while True:
    try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB); sys.exit(0)
    except BlockingIOError:
        if time.monotonic() >= until: sys.exit(75)
        time.sleep(.02)
`);
  }
  executable('xcrun', `#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
s = Path(os.environ['STATE_FILE']); args = sys.argv[1:]
with open(os.environ['LOG'], 'a') as f: f.write(json.dumps(['simctl', *args]) + '\\n')
assert args[0] == 'simctl'
if args[1] == 'list':
    print(json.dumps({'devices': {'iOS': [{'udid': '${SIM}', 'isAvailable': True, 'state': s.read_text()}]}}))
elif args[1] == 'boot':
    assert args[2] == '${SIM}' and s.read_text() == 'Shutdown'
    if os.environ['BOOT_FAILS'] == '1': sys.exit(1)
    s.write_text('Booted')
elif args[1] == 'bootstatus': assert args[2] == '${SIM}' and s.read_text() == 'Booted'
elif args[1] == 'shutdown':
    assert args[2] == '${SIM}' and s.read_text() == 'Booted'; s.write_text('Shutdown')
else: sys.exit(99)
`);
  executable('xcodebuild', `#!/usr/bin/env python3
import json, os, signal, sys, time
from pathlib import Path
name = os.environ['JOB_NAME']
def event(*args):
    with open(os.environ['LOG'], 'a') as f: f.write(json.dumps(args) + '\\n')
def terminate(signum, frame):
    event('cancelled', name); sys.exit(143)
signal.signal(signal.SIGTERM, terminate)
event('start', name, *sys.argv[1:])
if os.environ.get('HOLD_FILE'):
    limit = time.monotonic() + 10
    while not Path(os.environ['HOLD_FILE']).exists() and time.monotonic() < limit: time.sleep(.02)
event('end', name)
sys.exit(int(os.environ.get('XCODE_EXIT', '0')))
`);
  const env = { ...process.env, HOME: join(root, 'home'), PATH: `${bin}:${process.env.PATH}`, LOG: log, STATE_FILE: stateFile, BOOT_FAILS: bootFails ? '1' : '0' };
  const children = [];
  t.after(async () => {
    for (const { proc, done } of children) {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM');
      await done;
    }
    rmSync(root, { recursive: true, force: true });
  });
  function run(args, options = {}) {
    const name = options.JOB_NAME ?? 'job';
    const worktree = join(root, name);
    mkdirSync(worktree, { recursive: true });
    const proc = spawn('bash', [WRAPPER, ...args], { env: { ...env, ...options, JOB_NAME: name }, cwd: worktree, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', data => { stderr += data; });
    const done = new Promise((resolve, reject) => {
      proc.once('error', reject);
      proc.once('close', (code, signal) => resolve({ code, signal, stderr }));
    });
    const child = { proc, done }; children.push(child); return child;
  }
  const events = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  async function until(predicate) {
    for (let i = 0; i < 300; i++) { if (predicate(events())) return; await delay(20); }
    assert.fail('synthetic native action did not reach expected event');
  }
  return { root, run, events, until, state: () => readFileSync(stateFile, 'utf8') };
}
const simulatorTest = ['-scheme', 'App', '-destination', `platform=iOS Simulator,id=${SIM}`, 'test', '-only-testing:AppTests/Example'];

test('bounds compiler jobs, serializes testing without changing explicit stricter jobs or test target', async t => {
  const f = fixture(t);
  const a = await f.run(['-scheme', 'App', '-destination', 'generic/platform=iOS Simulator', 'build', '-jobs', '9']).done;
  assert.equal(a.code, 0, a.stderr);
  assert.deepEqual(f.events()[0], ['start', 'job', '-scheme', 'App', '-destination', 'generic/platform=iOS Simulator', 'build', '-jobs', '4']);
  const b = await f.run(['test', '-destination', 'platform=macOS', '-jobs', '1', '-parallel-testing-enabled', 'YES', '-only-testing:AppTests'], { JOB_NAME: 'mac' }).done;
  assert.equal(b.code, 0, b.stderr);
  assert.deepEqual(f.events().find(e => e[0] === 'start' && e[1] === 'mac'), ['start', 'mac', 'test', '-destination', 'platform=macOS', '-jobs', '1', '-parallel-testing-enabled', 'NO', '-only-testing:AppTests']);
});

test('explicitly boots and shuts down only the exact owned simulator even if Xcode fails', async t => {
  const f = fixture(t);
  const r = await f.run(simulatorTest, { XCODE_EXIT: '42' }).done;
  assert.equal(r.code, 42, r.stderr);
  assert.deepEqual(f.events().filter(e => e[0] === 'simctl'), [
    ['simctl', 'simctl', 'list', 'devices', 'available', '-j'],
    ['simctl', 'simctl', 'boot', SIM], ['simctl', 'simctl', 'bootstatus', SIM], ['simctl', 'simctl', 'shutdown', SIM],
  ]);
  assert.deepEqual(f.events().find(e => e[0] === 'start').slice(-4), ['-jobs', '4', '-parallel-testing-enabled', 'NO']);
  assert.equal(f.state(), 'Shutdown');
});

test('preserves existing booted device; never guesses name or owns a failed competing boot', async t => {
  const f = fixture(t, { state: 'Booted' });
  assert.equal((await f.run(simulatorTest).done).code, 0);
  assert.equal(f.state(), 'Booted');
  assert.ok(!f.events().some(e => e[2] === 'boot' || e[2] === 'shutdown'));
  const invalid = await f.run(['test', '-destination', 'platform=iOS Simulator,name=iPhone']).done;
  assert.equal(invalid.code, 64); assert.match(invalid.stderr, /UDID/);
  const g = fixture(t, { bootFails: true });
  const failed = await g.run(simulatorTest).done;
  assert.equal(failed.code, 64); assert.ok(!g.events().some(e => e[2] === 'shutdown' || e[0] === 'start'));
});

test('same user, different worktrees: second job cannot start until first releases the lane', async t => {
  const f = fixture(t);
  const release = join(f.root, 'release');
  const a = f.run(['build'], { JOB_NAME: 'first', HOLD_FILE: release });
  await f.until(e => e.some(x => x[0] === 'start' && x[1] === 'first'));
  const b = f.run(['build'], { JOB_NAME: 'second' });
  await delay(180);
  assert.ok(!f.events().some(e => e[1] === 'second'));
  writeFileSync(release, '');
  const results = await Promise.all([a.done, b.done]);
  assert.deepEqual(results.map(r => r.code), [0, 0]);
  assert.deepEqual(f.events().map(e => e.slice(0, 2)), [['start', 'first'], ['end', 'first'], ['start', 'second'], ['end', 'second']]);
  assert.ok(existsSync(join(f.root, 'home', '.slashdo-native-build.lock')));
});

test('handled cancellation terminates only its child and cleans owned simulator before next job starts', async t => {
  const f = fixture(t);
  const a = f.run(simulatorTest, { JOB_NAME: 'first', HOLD_FILE: join(f.root, 'never') });
  await f.until(e => e.some(x => x[0] === 'start' && x[1] === 'first'));
  const b = f.run(['build'], { JOB_NAME: 'second' });
  a.proc.kill('SIGTERM');
  const [cancelled, next] = await Promise.all([a.done, b.done]);
  assert.equal(cancelled.code, 143, cancelled.stderr); assert.equal(next.code, 0, next.stderr);
  const events = f.events();
  assert.ok(events.some(e => e[0] === 'cancelled' && e[1] === 'first'));
  assert.ok(events.findIndex(e => e[2] === 'shutdown') < events.findIndex(e => e[0] === 'start' && e[1] === 'second'));
  assert.equal(f.state(), 'Shutdown');
});

test('forced parent loss retains inherited lane descriptor until its own child exits', async t => {
  const f = fixture(t);
  const release = join(f.root, 'release');
  const a = f.run(['build'], { JOB_NAME: 'first', HOLD_FILE: release });
  await f.until(e => e.some(x => x[0] === 'start' && x[1] === 'first'));
  a.proc.kill('SIGKILL');
  const b = f.run(['build'], { JOB_NAME: 'second' });
  await delay(180);
  assert.ok(!f.events().some(e => e[1] === 'second'), 'the original child still owns its inherited lock');
  writeFileSync(release, '');
  const results = await Promise.all([a.done, b.done]);
  assert.equal(results[0].signal, 'SIGKILL'); assert.equal(results[1].code, 0);
  assert.deepEqual(f.events().map(e => e.slice(0, 2)), [['start', 'first'], ['end', 'first'], ['start', 'second'], ['end', 'second']]);
});
