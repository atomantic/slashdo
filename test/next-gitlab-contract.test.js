'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const recipe = fs.readFileSync(path.join(__dirname, '../lib/next-gitlab.md'), 'utf8');
const lookup = recipe.split('## Phase 1 — native blocked-by lookup')[1]
  .match(/```bash\n([\s\S]*?)```/)[1].replaceAll('<N>', '42');

test('/do:next distinguishes unresolved GitLab blockers from an empty result', () => {
  const cases = [
    { response: '[]', apiStatus: 0, expectedStatus: 0 },
    { response: '[]', apiStatus: 1, expectedStatus: 1 },
    { response: '[{"link_type":"is_blocked_by","state":"closed"},{}]', apiStatus: 0, expectedStatus: 1 },
    { response: '', apiStatus: 0, expectedStatus: 1 },
    { response: '[]\n[]', apiStatus: 0, expectedStatus: 1 },
  ];

  for (const { response, apiStatus, expectedStatus } of cases) {
    const result = spawnSync('bash', ['-c', `
glab() { printf '%s' "$RESPONSE"; return "$API_STATUS"; }
${lookup}
`], { encoding: 'utf8', env: { ...process.env, RESPONSE: response, API_STATUS: String(apiStatus) } });
    assert.ifError(result.error);
    assert.equal(result.status, expectedStatus, `glab exit ${apiStatus}, response ${JSON.stringify(response)}`);
    assert.equal(result.stdout, '');
  }
});
