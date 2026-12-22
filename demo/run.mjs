import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { compare } from '../scripts/preserve.mjs';

const contract = JSON.parse(readFileSync(new URL('./contract.json', import.meta.url)));
function replay(revision) {
  const raw = execFileSync(process.execPath, [fileURLToPath(new URL('./probe.mjs', import.meta.url))], {
    cwd: new URL('./' + revision + '/', import.meta.url), encoding: 'utf8', timeout: 5000, env: { TZ: 'UTC' },
  });
  return { ...contract, revision, exit: 0, cases: JSON.parse(raw).cases };
}
const baseline = replay('original');
for (const name of ['patch-a', 'patch-b']) {
  const result = compare(contract, baseline, replay(name));
  console.log(name, result.accepted ? 'ACCEPT' : 'REJECT', result);
  assert.equal(result.total, 4);
  assert.equal(result.corrected, 2);
  assert.equal(result.accepted, name === 'patch-a');
  assert.equal(result.unchanged, name === 'patch-a' ? 2 : 1);
  assert.deepEqual(result.failed.map(({id}) => id), name === 'patch-a' ? [] : ['independent']);
}
