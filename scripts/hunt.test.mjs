import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { carry, choose, nextProbe, planFrom, run, settings, summary, validate } from './hunt.mjs';
import { answer, promptFor } from './claude-worker.mjs';

const model = 'fixture-v1';
const planRows = Array.from({ length: 4 }, (_, i) => ({
  id: 'task-' + i,
  scope: 'a.txt',
  question: 'area ' + i,
}));
const result = {
  model,
  status: 'candidate',
  summary: 'test candidate',
  evidence: 'a.txt:1',
  next: 'try control',
};

function prepare(t, code, rows = planRows) {
  const root = mkdtempSync(join(tmpdir(), 'beastbane-hunt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  const worker = join(root, 'worker.mjs');
  const plan = join(root, 'plan.json');
  const out = join(root, 'run');
  mkdirSync(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo });
  git('init', '-q');
  writeFileSync(join(repo, 'a.txt'), 'control');
  git('add', '--', 'a.txt');
  git(
    '-c',
    'user.name=Local',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'base'
  );
  writeFileSync(plan, JSON.stringify(rows));
  writeFileSync(
    worker,
    [
      '#!/usr/bin/env node',
      "import {readFileSync,writeFileSync} from 'node:fs';",
      "const job=JSON.parse(readFileSync(0,'utf8'));",
      'const result=' + JSON.stringify(result) + ';',
      code,
    ].join('\n'),
    { mode: 0o700 }
  );
  const args = [
    '--worker',
    worker,
    '--repo',
    repo,
    '--plan',
    plan,
    '--out',
    out,
    '--model',
    model,
    '--hours',
    '1',
  ];
  return { args, reader: () => JSON.parse(readFileSync(join(out, 'state.json'))), config: settings(args) };
}
const print = 'console.log(JSON.stringify(result))';
const execute = (config) => run(config, new AbortController().signal);

test('rejects duplicate questions, private values and model swaps', () => {
  for (const value of [
    [planRows[0], planRows[0]],
    [planRows[0], { ...planRows[0], id: 'other' }],
    [{ ...planRows[0], scope: '../outside' }],
    [{ ...planRows[0], question: 'inspect https://example.invalid' }],
    [],
  ])
    assert.throws(() => planFrom(value));
  for (const value of [
    { summary: '' },
    { status: 'fixed' },
    { model: 'different' },
    { evidence: 'https://example.invalid' },
  ])
    assert.throws(() => validate({ ...result, ...value }, model));
  assert.throws(() => answer({ result: '{}', modelUsage: { other: {} } }, model));
  assert.deepEqual(answer({ result: JSON.stringify(result), modelUsage: { [model]: {} } }, model), result);
  assert.match(promptFor(planRows[0]), /CAPTCHA·보안문자 자동 입력 금지/);
});

test('strict timer, private output directory, cap and excluded prior causes', async (t) => {
  const { args, reader, config } = prepare(
    t,
    "if(job.id==='task-1' && job.avoid[0]!==result.summary) process.exit(4); " + print
  );
  for (const n of ['-3', '0', 'Infinity', 'bad']) assert.throws(() => settings([...args.slice(0, -1), n]));
  assert.equal(settings([...args.slice(0, -1), '1.5']).duration, 5400000);
  await assert.rejects(execute({ ...config, out: join(config.repo, 'artifacts') }));
  const state = await execute({ ...config, max: 2 });
  assert.equal(state.stop, 'max');
  assert.equal(summary(reader()).counts.candidate, 2);
  assert.equal(existsSync(join(config.out, 'running.pid')), false);
  await assert.rejects(execute(config));
  await assert.rejects(execute({ ...config, max: 2, resume: true }));
});

test('a short plan expands into distinct questions only within its scope', async (t) => {
  const { config } = prepare(t, print, planRows.slice(0, 1));
  const state = await execute({ ...config, max: 3, expand: true });
  assert.equal(new Set(state.attempts.map((x) => x.probe.question)).size, 3);
  assert.ok(state.attempts.every((x) => x.probe.scope === 'a.txt'));
  assert.equal(nextProbe(planRows.slice(0, 1), state.attempts, false), null);
});

test('continuation preserves the deadline and rejects changed dispatched work', async (t) => {
  const { config, reader } = prepare(t, print, planRows.slice(0, 1));
  const first = await execute(config);
  assert.equal(first.stop, 'exhausted');
  writeFileSync(config.plan, JSON.stringify(planRows.slice(1)));
  await assert.rejects(execute({ ...config, resume: true }), /dispatched/);
  writeFileSync(config.plan, JSON.stringify(planRows.slice(0, 2)));
  await execute({ ...config, resume: true });
  assert.equal(reader().deadline, first.deadline);
  assert.equal(reader().attempts.length, 2);
});

test('a worker changing the checkout halts the run without reverting files', async (t) => {
  const { config } = prepare(t, "writeFileSync('a.txt','preserve'); " + print);
  const state = await execute(config);
  assert.equal(state.stop, 'drift');
  assert.equal(readFileSync(join(config.repo, 'a.txt'), 'utf8'), 'preserve');
});

test('repeated invalid responses are recorded as errors without including raw output', async (t) => {
  const { config } = prepare(t, "console.log('unparseable-private-output')");
  const state = await execute(config);
  assert.equal(state.stop, 'errors');
  assert.equal(state.attempts.length, 3);
  assert.ok(!JSON.stringify(state).includes('unparseable-private-output'));
});

test('deadline kills a hanging worker and its child', async (t) => {
  const { config } = prepare(
    t,
    `import {spawn} from 'node:child_process';
  const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
  writeFileSync('../child.pid',String(child.pid)); setInterval(()=>{},1000);`
  );
  const state = await execute({ ...config, duration: 1200 });
  assert.equal(state.stop, 'deadline');
  assert.equal(state.attempts[0].error, 'timeout');
  const child = Number(readFileSync(join(config.repo, '..', 'child.pid'), 'utf8'));
  assert.throws(() => process.kill(child, 0), { code: 'ESRCH' });
});

test('cancellation stops one worker, resume does not replay an interrupted attempt', async (t) => {
  const { config } = prepare(
    t,
    `if(job.id==='task-0') setInterval(()=>{},1000); else ${print}`,
    planRows.slice(0, 2)
  );
  const abort = new AbortController();
  const pending = run(config, abort.signal);
  await assert.rejects(execute({ ...config, resume: true }), { code: 'EEXIST' });
  setTimeout(() => abort.abort(), 200);
  const state = await pending;
  assert.equal(state.stop, 'interrupted');
  const resumed = await execute({ ...config, resume: true });
  assert.deepEqual(
    resumed.attempts.map((a) => a.status),
    ['interrupted', 'candidate']
  );
});

test('exports unresolved leads only and rejects invalid decisions or unsafe triggers', () => {
  const attempts = [
    'fixed',
    'duplicate',
    'decision',
    'rejected',
    'deployed',
    'pending',
    'blocked',
    'clear',
    'error',
    'interrupted',
  ].map((value, i) => ({
    probe: { id: value, scope: '.', question: 'check ' + i },
    status: i < 6 ? 'candidate' : value,
    result,
  }));
  const previous = { stop: 'max', attempts };
  const decisions = Object.fromEntries(attempts.slice(0, 6).map((a) => [a.probe.id, a.probe.id]));
  const rows = carry(previous, decisions);
  assert.deepEqual(
    rows.map((p) => p.id),
    ['pending', 'blocked', 'error', 'interrupted']
  );
  assert.equal(rows[0].trigger, result.next);
  assert.throws(() => carry(previous, { missing: 'fixed' }), /unknown probe/);
  assert.throws(() => carry(previous, { fixed: 'stale' }), /status/);
  assert.throws(() => carry({ ...previous, stop: 'running' }), /finished/);
  attempts[5].result = { ...result, next: 'inspect https://example.invalid' };
  assert.throws(() => carry(previous, decisions), /trigger/);
});

test('cross-model handoff keeps unassigned work, validates scope and prior revision', async (t) => {
  const { config } = prepare(t, 'result.model=job.model; ' + print);
  await execute(config);
  const triage = config.plan + '.decisions';
  writeFileSync(triage, JSON.stringify({ 'task-0': 'fixed', 'task-2': 'decision' }));
  const next = {
    ...config,
    previous: config.out,
    out: config.out + '-next',
    model: 'fixture-v2',
    max: 1,
    triage,
  };
  writeFileSync(config.plan, JSON.stringify([{ id: 'fresh', scope: 'a.txt', question: 'new area' }]));
  const run2 = await execute(next);
  assert.equal(run2.attempts[0].phase, 'revisit');
  assert.equal(run2.attempts[0].probe.priorId, 'task-1');
  assert.equal(run2.attempts[0].result.model, 'fixture-v2');
  assert.equal(summary(run2).pendingRevisits, 1);
  assert.deepEqual(
    carry(run2).map((p) => p.id),
    ['task-1', 'task-3']
  );
  assert.deepEqual(
    carry(run2).map((p) => p.question),
    ['area 1', 'area 3']
  );
  writeFileSync(config.plan, JSON.stringify([{ id: 'z', scope: 'b.txt', question: 'elsewhere' }]));
  await assert.rejects(execute({ ...next, out: next.out + '-other' }), /scope/);
  const state = join(config.out, 'state.json');
  const prior = JSON.parse(readFileSync(state));
  prior.driver.base = '0'.repeat(40);
  writeFileSync(state, JSON.stringify(prior));
  await assert.rejects(execute({ ...next, out: next.out + '-bad' }), /merge-base/);
});

test('same cause skips one call but different scopes and triggers remain controls', async (t) => {
  const first = { ...planRows[0], cause: 'renderer-late', trigger: 'two panes' };
  const rows = [
    first,
    { ...first, id: 'dupe', question: 'another phrasing' },
    { ...first, id: 'alternate', scope: '.' },
    { ...first, id: 'new', trigger: 'two equal queries' },
  ];
  const { config } = prepare(t, print, rows);
  const state = await execute(config);
  assert.equal(state.stop, 'exhausted');
  assert.deepEqual(
    state.attempts.map((a) => a.phase),
    ['explore', 'verify', 'verify']
  );
  assert.equal(summary(state).skipped, 1);
  assert.equal(summary(state).distinctCandidates, 1);
  assert.equal(state.skipped[0].duplicateOf, first.id);
  const resumed = await execute({ ...config, resume: true });
  assert.equal(resumed.attempts.length, 3);
  rows[1].trigger = 'changed';
  writeFileSync(config.plan, JSON.stringify(rows));
  await assert.rejects(execute({ ...config, resume: true }), /dispatched/);
});

test('candidate repeats discovered after the call count once, challenge slot avoids prior answer', async (t) => {
  const { config } = prepare(
    t,
    "result.cause='same-root'; if(job.phase==='verify' && (job.avoid.length || job.question.includes(result.evidence))) process.exit(4); " +
      print
  );
  const state = await execute({ ...config, max: 3, verify: true });
  assert.deepEqual(summary(state).phases, { explore: 2, verify: 1 });
  assert.equal(state.attempts[2].parent, 'task-0');
  assert.equal(state.attempts[2].status, 'candidate');
  assert.equal(summary(state).duplicateResults, 1);
  assert.equal(carry(state).length, 1);
});

test('verification reserve stops new exploration and prioritizes a pending challenge', () => {
  const state = { driver: { verify: true, reserve: 200, max: 20 }, attempts: [] };
  assert.equal(choose(state, planRows, 200).stop, 'reserve');
  state.attempts.push({ probe: planRows[0], status: 'candidate', result });
  assert.equal(choose(state, planRows, 201).phase, 'explore');
  assert.equal(choose(state, planRows, 200).phase, 'verify');
  state.attempts.push({ probe: planRows[1], status: 'candidate', result });
  assert.equal(choose(state, planRows, 9999).phase, 'verify');
});

test('token threshold stops between calls, with exact remaining budget and per-call turn limit', async (t) => {
  const { config, args } = prepare(
    t,
    "if(job.maxTurns!==3||job.remainingTokens!==(job.id==='task-0'?15:5)) process.exit(4);result.usage={tokens:10,turns:2};" +
      print
  );
  const state = await execute(settings([...args, '--max-turns', '3', '--tokens', '15']));
  assert.equal(state.stop, 'tokens');
  assert.deepEqual(summary(state).usage, { tokens: 20, turns: 4, unknownCalls: 0 });
  assert.equal(state.attempts.length, 2);
  await assert.rejects(execute({ ...config, resume: true, maxTurns: 3, tokens: 15 }), /closed/);
  for (const opts of [
    ['--tokens', '0'],
    ['--max-turns', '1.1'],
    ['--reserve', '3600'],
    ['--triage', 'absent'],
  ])
    assert.throws(() => settings([...args, ...opts]));
});

test('missing telemetry and turn overages stop further paid calls', async (t) => {
  const { config } = prepare(t, print);
  const state = await execute({ ...config, tokens: 30 });
  assert.equal(state.stop, 'unmetered');
  assert.equal(state.attempts.length, 1);
  const over = prepare(t, 'result.usage={tokens:10,turns:5};' + print);
  assert.equal((await execute({ ...over.config, maxTurns: 4 })).stop, 'turns');
  for (const usage of [
    { tokens: -1, turns: 1 },
    { tokens: 0, turns: 0 },
    { tokens: 1.5, turns: 1 },
  ])
    assert.throws(() => validate({ ...result, usage }, model));
});

test('different pending triggers survive the same worker follow-up and an early cap', async (t) => {
  const rows = ['one provider', 'two providers'].map((trigger, i) => ({
    ...planRows[0],
    id: 'angle-' + i,
    trigger,
    cause: 'same-order',
  }));
  const { config } = prepare(t, print, rows);
  const state = await execute(config);
  assert.deepEqual(carry(state), rows);
  const next = await execute({ ...config, out: config.out + '2', previous: config.out, max: 1 });
  assert.deepEqual(carry(next), rows);
});

test('reserve returns unused exploration time to parent during pacing', async (t) => {
  const { config } = prepare(t, print);
  const state = await execute({ ...config, duration: 5000, reserve: 3700, pace: 5000 });
  assert.equal(state.stop, 'reserve');
  assert.equal(state.attempts.length, 1);
  assert.ok(summary(state).paceWaitMs > 0);
  assert.ok(Date.parse(state.updated) < Date.parse(state.deadline));
});

test('accepts repository users and home directories but rejects home paths in evidence', () => {
  for (const scope of ['src/users/list.ts', 'app/home/page.tsx', 'src/task-notification-service.ts',
    'app/(dashboard)/users/page.tsx', 'app/[locale]/home/page.tsx', 'src/routes/(app)/users/+page.svelte']) {
    const probe = { id: 'read', scope, question: 'Inspect changes' };
    assert.equal(planFrom([probe])[0].scope, scope);
    const evidence = scope + ':14';
    assert.equal(validate({ ...result, evidence }, model).evidence, evidence);
  }
  for (const evidence of ['found in /' + 'home/demo/src', 'at (/' + 'Users/demo/app)', 'Bearer short', 'key=' + 'sk-' + 'x'.repeat(20)]) {
    assert.throws(() => validate({ ...result, evidence }, model));
  }
});
