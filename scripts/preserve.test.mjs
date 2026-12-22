import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare } from './preserve.mjs';

const context = { fixture: 'suite-v1', environment: 'node22', command: 'run local probe' };
const ok = { output: { id: 5 }, error: null, effects: [{ write: 'start' }, { write: 'finish' }] };
const fixed = { output: null, error: 'uncertain', effects: ['hold'] };
const manifest = {
  ...context,
  base: 'a',
  cases: [
    { id: 'good', mode: 'preserve' },
    { id: 'bad', mode: 'fix', basis: 'request must never be retried if unconfirmed', expected: fixed },
  ],
};
const before = {
  ...context,
  revision: 'a',
  exit: 0,
  cases: [
    { id: 'good', observation: ok },
    { id: 'bad', observation: { output: null, error: 'rejected', effects: ['retry'] } },
  ],
};
const after = { ...before, revision: 'b', cases: [before.cases[0], { id: 'bad', observation: fixed }] };
test('fix case order is irrelevant, side effects are ordered', () => {
  assert.deepEqual(compare(manifest, before, { ...after, cases: after.cases.toReversed() }), {
    accepted: true,
    total: 2,
    unchanged: 1,
    corrected: 1,
    failed: [],
  });
  for (const delta of [
    { effects: ok.effects.toReversed() },
    { effects: [...ok.effects, 'duplicate'] },
    { output: { id: '5' } },
    { error: 'hidden' },
  ]) {
    const row = { id: 'good', observation: { ...ok, ...delta } };
    assert.equal(compare(manifest, before, { ...after, cases: [row, after.cases[1]] }).accepted, false);
  }
});
test('cannot silently lose cases or accept missing proof', () => {
  for (const cases of [
    [after.cases[0]],
    [...after.cases, { id: 'extra', observation: ok }],
    [after.cases[0], { id: 'bad', observation: { output: null } }],
    before.cases,
  ]) {
    assert.equal(compare(manifest, before, { ...after, cases }).accepted, false);
  }
  for (const change of [
    { exit: 1 },
    { fixture: 'different' },
    { command: 'different' },
    { revision: 'a' },
    { environment: 'unmatched' },
    { cases: [] },
    { cases: [...after.cases, after.cases[0]] },
  ]) {
    assert.throws(() => compare(manifest, before, { ...after, ...change }));
  }
});
test('a fix requires a contract violation and an unchanged control', () => {
  assert.equal(compare(manifest, { ...before, cases: after.cases }, after).accepted, false);
  assert.throws(() =>
    compare({ ...manifest, cases: [manifest.cases[0], { id: 'bad', mode: 'fix' }] }, before, after)
  );
  const withoutControl = (value) => ({ ...value, cases: value.cases.slice(1) });
  assert.equal(compare(...[manifest, before, after].map(withoutControl)).accepted, false);
});
test('a pure optimization may change only non-observable metrics', () => {
  const one = (value) => ({ ...value, cases: value.cases.slice(0, 1) });
  assert.equal(compare(one(manifest), one(before), { ...one(after), elapsedMs: 10 }).accepted, true);
  assert.equal(
    compare(
      { ...manifest, cases: [{ ...manifest.cases[0], expected: fixed }, manifest.cases[1]] },
      before,
      after
    ).accepted,
    false
  );
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preserve-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) =>
    execFileSync('git', ['-C', join(dir, 'repo'), ...args], { encoding: 'utf8', env }).trim();
  execFileSync('git', ['init', '-q', join(dir, 'repo')], { env });
  function commit(cases) {
    writeFileSync(join(dir, 'repo/response.json'), JSON.stringify({ cases }));
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'fixture'
    );
    return git('rev-parse', 'HEAD');
  }
  const file = join(dir, 'manifest.json');
  const runner = join(dir, 'probe.mjs');
  const lock = join(dir, 'lock.json');
  const source = `
    import { readFileSync } from 'node:fs';
    if (process.env.PRIVATE_MARKER) throw Error('inherited credentials');
    const result = JSON.parse(readFileSync('response.json'));
    result.cases[0].observation.output.private = 'REDACT_ME';
    console.log(JSON.stringify(result));`;
  const testFile = join(dir, 'repo/check.test.mjs');
  writeFileSync(testFile, 'throw Error("regression")');
  const spec = { ...manifest, base: commit(before.cases), changes: ['response.json'] };
  writeFileSync(file, JSON.stringify(spec));
  writeFileSync(runner, source);
  const cli = fileURLToPath(new URL('./preserve.mjs', import.meta.url));
  function run(op, flags, code) {
    const result = spawnSync(
      process.execPath,
      [cli, op, '--manifest', file, '--repo', 'repo', '--runner', runner, ...flags],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...env, PRIVATE_MARKER: 'REDACT_ME' },
      }
    );
    assert.doesNotMatch(result.stdout + result.stderr, /REDACT_ME/);
    assert.equal(result.status, code, result.stderr || result.stdout);
    return code === 2 ? result.stderr : JSON.parse(result.stdout);
  }
  const freeze = (code = 0) => run('freeze', ['--out', lock], code);
  const verify = (pin, code = 0) => run('verify', ['--lock', lock, '--pin', pin], code);
  return { dir, file, runner, lock, testFile, source, spec, commit, freeze, verify };
}

test('live verification binds runner, contract and baseline, detects regression and leaves edits alone', (t) => {
  const { file, runner, lock, testFile, source, spec, commit, freeze, verify } = fixture(t);
  const { pin } = freeze();
  assert.match(pin, /^[a-f0-9]{64}$/);
  const bytes = readFileSync(lock, 'utf8');
  assert.doesNotMatch(bytes, /REDACT_ME|retry|uncertain/);
  assert.equal(statSync(lock).mode & 0o077, 0);
  freeze(2);
  assert.equal(readFileSync(lock, 'utf8'), bytes);
  verify(pin, 2);
  const candidate = commit(after.cases);
  assert.deepEqual(verify(pin), { ...compare(manifest, before, after), base: spec.base, candidate });
  writeFileSync(file, JSON.stringify({ ...spec, cases: [spec.cases[0]] }));
  assert.match(verify(pin, 2), /Manifest/);
  writeFileSync(file, JSON.stringify(spec));
  writeFileSync(runner, 'process.exit(0)');
  assert.match(verify(pin, 2), /runner/);
  writeFileSync(runner, source);
  writeFileSync(lock, bytes + ' ');
  assert.match(verify(pin, 2), /pin/);
  writeFileSync(lock, bytes);
  commit([{ id: 'good', observation: { ...ok, effects: ['duplicate'] } }, after.cases[1]]);
  assert.equal(verify(pin, 1).accepted, false);
  writeFileSync(testFile, 'uncommitted user edit');
  assert.match(verify(pin, 2), /clean/);
  assert.equal(readFileSync(testFile, 'utf8'), 'uncommitted user edit');
  commit(after.cases);
  assert.match(verify(pin, 2), /Unexpected file/);
});

test('live replay rejects unproven fixes, weakened fixtures, forged metadata, writes and excessive output', (t) => {
  const { dir, file, runner, spec, source, freeze } = fixture(t);
  writeFileSync(file, JSON.stringify({ ...spec, changes: ['check.test.mjs'] }));
  assert.match(freeze(2), /tests/);
  writeFileSync(file, JSON.stringify(spec));
  const product = join(dir, 'repo/response.json');
  const original = readFileSync(product, 'utf8');
  for (const script of [
    'console.log(' + JSON.stringify(JSON.stringify({ cases: after.cases })) + ')',
    'console.log(JSON.stringify({cases:[], exit:0}))',
    source + ';import { writeFileSync } from "node:fs";writeFileSync("response.json","changed")',
    'console.log("REDACT_ME".repeat(200000))',
    'console.error("REDACT_ME"); process.exit(1)',
  ]) {
    writeFileSync(runner, script);
    freeze(2);
    assert.equal(readFileSync(product, 'utf8'), original);
  }
});

test('a different baseline replay is rejected before candidate evaluation', (t) => {
  const { dir, runner, source, commit, freeze, verify } = fixture(t);
  const data = join(dir, 'external-input');
  writeFileSync(data, 'first');
  writeFileSync(runner, source.replace("'REDACT_ME'", `readFileSync(${JSON.stringify(data)}, 'utf8')`));
  const { pin } = freeze();
  commit(after.cases);
  writeFileSync(data, 'second');
  assert.match(verify(pin, 2), /Baseline replay/);
});
