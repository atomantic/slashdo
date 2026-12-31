'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'lib', 'github-no-pr-ci.sh');
const REPO = 'owner/example', FORK = 'contributor/example';
const HEAD = 'a'.repeat(40), BASE = 'b'.repeat(40);
const PLAN = 'Upgrade to GitHub Pro or make this repository public to enable this feature.';
const POLICY_STATUS = `HTTP/2.0 403 Forbidden\nContent-Type: application/json\r\n\r\n${JSON.stringify({ status: '403', message: PLAN })}\n`;
const SCHEDULED = 'name: Maintenance\non:\n  schedule:\n    - cron: "0 0 * * 1"\n  workflow_dispatch:\njobs:\n  maintenance:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo maintenance\n';
const MANUAL = 'name: Manual\n"on": [workflow_dispatch]\njobs: {}\n';
const PR_CI = 'name: CI\non: [pull_request]\njobs: {}\n';
const sha = value => createHash('sha1').update(value).digest('hex');

function fixture({ baseWorkflows = {}, headWorkflows = baseWorkflows, fork = false, inventoryPaths, baseExternal = false } = {}) {
  const responses = {}, baseRepo = REPO, headRepo = fork ? FORK : REPO;
  const reply = (repo, endpoint, data) => { responses[`repos/${repo}/${endpoint}`] = { value: data }; };
  function revision(repo, commit, workflows, external) {
    const workflowFiles = Object.entries(workflows).map(([name, source]) => {
      const content = Buffer.from(source), blobSha = sha(Buffer.concat([Buffer.from(`blob ${content.length}\0`), content]));
      reply(repo, `git/blobs/${blobSha}`, { sha: blobSha, size: content.length, encoding: 'base64', content: content.toString('base64') });
      return { path: name, type: 'blob', mode: '100644', sha: blobSha };
    });
    const tree = (name, entries) => {
      const hash = sha(`${commit}:${name}`);
      reply(repo, `git/trees/${hash}`, { sha: hash, truncated: false, tree: entries });
      return { path: name, type: 'tree', mode: '040000', sha: hash };
    };
    const rootEntries = [
      ...(workflowFiles.length ? [tree('.github', [tree('workflows', workflowFiles)])] : []),
      ...(external ? [{ path: '.gitlab-ci.yml', type: 'blob', mode: '100644', sha: 'f'.repeat(40) }] : []),
    ];
    const root = tree('root', rootEntries);
    reply(repo, `git/commits/${commit}`, { sha: commit, tree: { sha: root.sha } });
  }
  revision(baseRepo, BASE, baseWorkflows, baseExternal);
  revision(headRepo, HEAD, headWorkflows, false);
  reply(REPO, 'branches/main', { name: 'main', commit: { sha: BASE }, protected: false, protection: { enabled: false } });
  reply(REPO, 'pulls/8', { number: 8, state: 'open', draft: false, head: { sha: HEAD, repo: { full_name: headRepo } }, base: { sha: BASE, ref: 'main', repo: { full_name: REPO } }, mergeable: true, mergeable_state: 'clean' });
  const policies = [`repos/${REPO}/branches/main/protection/required_status_checks`, `repos/${REPO}/rules/branches/main`];
  for (const policy of policies) responses[policy] = { raw: POLICY_STATUS, status: 1 };
  responses['pr-view'] = { value: { number: 8, state: 'OPEN', isDraft: false, headRefOid: HEAD, baseRefOid: BASE, baseRefName: 'main', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: [] } };
  const paths = inventoryPaths || [...new Set([...Object.keys(baseWorkflows), ...Object.keys(headWorkflows)])];
  const inventory = paths.map((name, index) => ({ path: `.github/workflows/${name}`, id: index+1 }));
  // Multiple pages when present, so counting only the first is not enough.
  const pages = inventory.length ? inventory.map(item => ({ total_count: inventory.length, workflows: [item] })) : [{ total_count: 0, workflows: [] }];
  responses[`repos/${REPO}/actions/workflows?per_page=100`] = { pages };
  if (fork) {
    const forkInventory = Object.keys(headWorkflows).map((name, index) => ({ path: `.github/workflows/${name}`, id: index+1 }));
    responses[`repos/${FORK}/actions/workflows?per_page=100`] = { pages: [{ total_count: forkInventory.length, workflows: forkInventory }] };
  }
  return { responses, policies };
}

function run(responses, { host = 'github.com', localHead = HEAD } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slashdo-no-pr-ci-'));
  try {
    const data = path.join(dir, 'fixture.json'), calls = path.join(dir, 'calls.jsonl');
    fs.writeFileSync(data, JSON.stringify(responses));
    fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const previous = fs.existsSync(process.env.CALL_LOG) ? fs.readFileSync(process.env.CALL_LOG, 'utf8').trim().split('\\n').filter(Boolean).map(JSON.parse) : [];
fs.appendFileSync(process.env.CALL_LOG, JSON.stringify(args) + '\\n');
if (args[0] === 'auth' && args[1] === 'token' && args[2] === '--hostname' && args[3] === 'github.com') process.exit(process.env.FAIL_AUTH ? 1 : 0);
let key;
if (args[0] === 'api' && args[1] === '--hostname' && args[2] === 'github.com') key = args[args.length-1];
else if (args[0] === 'pr' && args[1] === 'view' && args[2] === '8' && args[3] === '--repo' && args[4] === 'github.com/${REPO}') key = 'pr-view';
else process.exit(2);
let answer = JSON.parse(fs.readFileSync(process.env.FIXTURE, 'utf8'))[key];
if (!answer) process.exit(2);
if (answer.afterFirst && previous.some(call => call[call.length-1] === key)) answer = answer.afterFirst;
if (answer.pages) {
  if (!args.includes('--paginate')) process.exit(2);
  process.stdout.write(answer.pages.map(page => JSON.stringify(page)).join('\\n'));
} else process.stdout.write(answer.raw === undefined ? JSON.stringify(answer.value) : answer.raw);
process.exit(answer.status || 0);
`, { mode: 0o755 });
    const result = spawnSync('bash', [SCRIPT, host, REPO, '8', localHead, 'main', BASE], {
      env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, FIXTURE: data, CALL_LOG: calls },
      encoding: 'utf8', timeout: 15000,
    });
    const invocations = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
    assert.ok(invocations.every(call => call[0] === 'api' || call[0] === 'auth' || call[0] === 'pr' && call[1] === 'view'), 'the proof must never mutate the forge');
    return { status: result.status, out: result.stdout, err: result.stderr, invocations };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const approved = result => {
  assert.equal(result.status, 0, result.err);
  assert.equal(result.out.trim(), `NO_HOSTED_PR_CI\tHEAD=${HEAD}\tBASE_SHA=${BASE}`);
};
const blocked = result => {
  assert.notEqual(result.status, 0, result.out);
  assert.doesNotMatch(result.out, /NO_HOSTED_PR_CI/);
};

const parserReady = spawnSync('ruby', ['-rpsych', '-e', 'exit 0']).status === 0;
if (process.env.CI) assert.ok(parserReady, 'CI must have the standard Ruby Psych parser to exercise this fallback');

describe('read-only proof for plan-restricted GitHub policies', { skip: !parserReady && 'Ruby Psych parser unavailable locally' }, () => {
  it('proves no hosted workflow when both exact revisions have none', () => {
    approved(run(fixture().responses));
  });

  it('reads complete immutable workflow source from exact base and a fork head and all inventory pages', () => {
    const { responses } = fixture({ baseWorkflows: { 'maintenance.yml': SCHEDULED }, headWorkflows: { 'maintenance.yml': SCHEDULED, 'manual.yaml': MANUAL }, fork: true });
    const result = run(responses);
    approved(result);
    assert.ok(result.invocations.some(call => call.at(-1) === `repos/${FORK}/git/commits/${HEAD}`));
    assert.ok(result.invocations.some(call => call.at(-1) === `repos/${REPO}/git/commits/${BASE}`));
  });

  it('refuses any different policy error, SSO challenge, rate limit or malformed response', () => {
    const altered = [
      POLICY_STATUS.replace(PLAN, 'Resource not accessible by integration'),
      POLICY_STATUS.replace('403 Forbidden', '404 Not Found'),
      POLICY_STATUS.replace('403 Forbidden', '401 Unauthorized'),
      POLICY_STATUS.replace('Content-Type:', 'X-GitHub-SSO: required; url=example\r\nContent-Type:'),
      POLICY_STATUS.replace('Content-Type:', 'Retry-After: 60\r\nContent-Type:'),
      POLICY_STATUS.replace('Content-Type:', 'X-RateLimit-Remaining: 0\r\nContent-Type:'),
      POLICY_STATUS.replace(JSON.stringify({ status: '403', message: PLAN }), 'not json'),
      POLICY_STATUS + JSON.stringify({ status: '403', message: PLAN }),
    ];
    for (const raw of altered) {
      const { responses, policies } = fixture();
      responses[policies[1]] = { raw, status: 1 };
      blocked(run(responses));
    }
    const { responses, policies } = fixture();
    responses[policies[0]] = { value: {} }; // The ordinary verified-policy gate owns this case.
    blocked(run(responses));
  });

  it('refuses nonempty, null or unreadable checks and protected or stale PRs', () => {
    for (const rollup of [null, [{ name: 'CI', status: 'IN_PROGRESS' }], [{ name: 'CI', conclusion: 'FAILURE' }], [{ conclusion: 'SUCCESS' }]]) {
      const { responses } = fixture();
      responses['pr-view'].value.statusCheckRollup = rollup;
      blocked(run(responses));
    }
    for (const field of [{ protected: true }, { protected: null }, { commit: { sha: HEAD } }, { protection: { enabled: true } }, { protection: { required_status_checks: { contexts: false } } }]) {
      const { responses } = fixture();
      Object.assign(responses[`repos/${REPO}/branches/main`].value, field);
      blocked(run(responses));
    }
    for (const field of [{ mergeable: false }, { draft: true }, { mergeable_state: 'unknown' }, { head: { sha: BASE, repo: { full_name: REPO } } }]) {
      const { responses } = fixture();
      Object.assign(responses[`repos/${REPO}/pulls/8`].value, field);
      blocked(run(responses));
    }
  });

  it('does not waive a PR workflow introduced by the head or removed from it', () => {
    blocked(run(fixture({ baseWorkflows: { 'ci.yml': PR_CI }, headWorkflows: { 'maintenance.yml': SCHEDULED } }).responses));
    blocked(run(fixture({ baseWorkflows: { 'maintenance.yml': SCHEDULED }, headWorkflows: { 'ci.yml': PR_CI } }).responses));
  });

  it('fails closed on possible push or indirect CI, malformed YAML and ambiguous YAML triggers', () => {
    for (const source of [
      'on:\n  push:\n    branches: [main]\njobs: {}\n',
      'on: pull_request_target\njobs: {}\n',
      'on: workflow_run\njobs: {}\n',
      'on: [schedule, pull_request]\njobs: {}\n',
      'on: [schedule\njobs: {}\n',
      'on: schedule\non: pull_request\njobs: {}\n',
      'on: &x schedule\njobs: {}\n',
      'on:\n  schedule: {}\n  <<: {pull_request: {}}\njobs: {}\n',
      'on: !unknown schedule\njobs: {}\n',
      'on: schedule\njobs: {}\n---\non: pull_request\njobs: {}\n',
    ]) blocked(run(fixture({ headWorkflows: { 'possible-ci.yml': source } }).responses));
  });

  it('fails closed on incomplete source, unknown registered inventory and external CI markers', () => {
    const { responses } = fixture({ baseWorkflows: { 'maintenance.yml': SCHEDULED } });
    const tree = Object.keys(responses).find(key => key.includes('/git/trees/'));
    responses[tree].value.truncated = true;
    blocked(run(responses));
    const blobFixture = fixture({ baseWorkflows: { 'maintenance.yml': SCHEDULED } }).responses;
    const blob = Object.keys(blobFixture).find(key => key.includes('/git/blobs/'));
    blobFixture[blob].value.content = Buffer.from('on: workflow_dispatch\njobs: {}').toString('base64');
    blocked(run(blobFixture));
    const inventoryFixture = fixture({ baseWorkflows: { 'maintenance.yml': SCHEDULED }, headWorkflows: {} }).responses;
    inventoryFixture[`repos/${REPO}/actions/workflows?per_page=100`].pages[0].total_count = 2;
    blocked(run(inventoryFixture));
    blocked(run(fixture({ inventoryPaths: ['removed-or-unknown.yml'] }).responses));
    const malformed = fixture().responses;
    malformed[`repos/${REPO}/actions/workflows?per_page=100`].pages = [{ total_count: 1, workflows: [{ path: '' }] }];
    blocked(run(malformed));
    blocked(run(fixture({ baseExternal: true }).responses));
  });

  it('revalidates head, base and policy after reading the inventory', () => {
    const { responses } = fixture();
    const key = `repos/${REPO}/branches/main`;
    responses[key].afterFirst = { value: { name: 'main', commit: { sha: HEAD }, protected: false } };
    blocked(run(responses));
    const second = fixture().responses;
    const pr = `repos/${REPO}/pulls/8`;
    second[pr].afterFirst = { value: { ...second[pr].value, mergeable: false } };
    blocked(run(second));
  });
});
