import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { inventory, proposals, prioritize, workflowPlan } from './survey.mjs';
import { run, settings, summary, carry } from './hunt.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'beastbane-auto-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const put = (p, body = 'export const x=1;') => {
    const f = join(repo, p);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, body);
  };
  put('apps/web/src/Editor.tsx');
  put('apps/web/src/Editor.test.tsx');
  put('apps/web/src/list.ts');
  put('apps/api/src/jobs.ts');
  put('apps/api/src/other.ts');
  put('packages/ui/src/index.ts', '/* API */\nexport {\n Button,\n} from "./Button";');
  put('packages/ui/src/Button.tsx');
  put('docs/found-defects.md', 'Observed in `apps/api/src/jobs.ts:14` · raw-note-must-not-leak');
  for (const p of [
    'apps/api/src/credentials.ts',
    'apps/api/.env.js',
    'vendor/bundle.js',
    'tests/util.js',
    'public/site.min.js',
    'docs/skip.js',
    'dist/bundle.js',
    'apps/web/generated/out.ts',
  ])
    put(p);
  symlinkSync('../not-tracked', join(repo, 'link.ts'));
  const git = (...args) => execFileSync('git', args, { cwd: repo });
  git('init', '-q');
  git('add', '--', 'apps', 'packages', 'docs', 'vendor', 'tests', 'dist', 'public', 'link.ts');
  git(
    '-c',
    'user.name=Local',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'private-message'
  );
  const worker = join(root, 'test.mjs');
  writeFileSync(
    worker,
    `import {readFileSync} from 'node:fs';const j=JSON.parse(readFileSync(0));if(!j.focused)process.exit(2);
 console.log(JSON.stringify({model:j.model,status:'candidate',summary:'candidate',evidence:j.scope,next:'check output',usage:{tokens:30,turns:1}}))`
  );
  const args = [
    '--auto',
    '--repo',
    repo,
    '--worker',
    worker,
    '--out',
    join(root, 'out'),
    '--model',
    'fixture',
    '--hours',
    '1',
    '--max',
    '5',
    '--pace',
    '0',
  ];
  return { root, repo, args, put };
}
const execute = (config) => run(config, new AbortController().signal);

test('tracked inventory excludes private files, generated code, symlinks and raw text', (t) => {
  const { repo, put } = fixture(t);
  const report = inventory(repo);
  assert.equal(report.eligible, 6);
  assert.deepEqual(report.areas.sort(), ['apps/api', 'apps/web', 'packages/ui']);
  assert.equal(report.documented, 1);
  assert.equal(report.ranking[0].scope, 'apps/api/src/jobs.ts');
  assert.equal(report.ranking.find((x) => x.scope.endsWith('Editor.tsx')).signals.noMatchingTest, 0);
  assert.equal(report.ranking.find((x) => x.scope.endsWith('list.ts')).signals.noMatchingTest, 2);
  assert.ok(!JSON.stringify(report).match(/private-message|raw-note|credentials|link.ts/));
  put('untracked.ts');
  assert.throws(() => inventory(repo), /clean/);
});
test('tracker boosts are scoped, capped and independent of raw prompts', (t) => {
  const { repo } = fixture(t);
  const lead = { scope: 'apps/web/src/list.ts', status: 'open', text: 'do not relay this ticket' };
  const report = inventory(repo, [lead, lead]);
  assert.equal(report.ranking[0].scope, lead.scope);
  assert.equal(report.linked, 1);
  assert.ok(!JSON.stringify(proposals(report)).includes(lead.text));
  for (const value of [
    { scope: 'link.ts', status: 'open' },
    { ...lead, status: 'bad' },
    { scope: '../outside', status: 'open' },
  ])
    assert.throws(() => inventory(repo, [value]), /eligible/);
});
test('separate areas precede repeats and implementation beats a re-export index', async (t) => {
  const { args } = fixture(t);
  const config = settings(args);
  assert.equal(config.reserve, 600000);
  const state = await execute(config);
  const first = state.attempts.slice(0, 3);
  assert.equal(new Set(first.map((a) => a.priority.area)).size, 3);
  assert.ok(first.some((a) => a.probe.scope.endsWith('/Button.tsx')));
  assert.deepEqual(summary(state).coverage.uninspected, []);
  assert.equal(state.attempts[3].phase, 'verify');
  assert.equal(state.stop, 'max');
  assert.equal(carry(state).length, 3);
});
test('outcomes change priorities, with clear distinction between failed and inspected areas', (t) => {
  const { repo } = fixture(t);
  const survey = inventory(repo);
  const plan = proposals(survey);
  const state = { driver: { timeout: 60, reserve: 10 }, attempts: [], skipped: [], survey };
  for (const area of survey.areas) {
    const n = survey.ranking.findIndex((r) => r.area === area);
    state.attempts.push({ probe: plan[n], status: 'blocked', phase: 'explore' });
  }
  assert.equal(summary(state).coverage.uninspected.length, 3);
  const first = prioritize(survey, plan, state, 300);
  state.attempts.find(
    (a) => survey.ranking.find((r) => r.scope === a.probe.scope).area === first.area
  ).status = 'candidate';
  const second = prioritize(survey, plan, state, 120);
  assert.equal(second.area, first.area);
  assert.ok(second.score > first.score);
  assert.equal(second.tight, true);
  assert.equal(summary(state).coverage.inspected.length, 1);
});
test('a new model can revisit automatically without re-probing that file in the fresh round', async (t) => {
  const { args, root } = fixture(t);
  const base = settings(args);
  const first = await execute({ ...base, max: 1 });
  const next = await execute({ ...base, out: join(root, 'new'), model: 'fixture-2', previous: base.out });
  assert.equal(next.attempts[0].phase, 'revisit');
  const scope = first.attempts[0].probe.scope;
  assert.equal(next.attempts[0].probe.scope, scope);
  assert.ok(!next.attempts.some((a) => a.phase === 'explore' && a.probe.scope === scope));
});
test('auto rejects ambiguous inputs and respects metering', async (t) => {
  const { args } = fixture(t);
  for (const extra of [['--plan', 'elsewhere'], ['--expand']])
    assert.throws(() => settings([...args, ...extra]));
  const state = await execute(settings([...args, '--tokens', '30']));
  assert.equal(state.stop, 'tokens');
  assert.equal(state.attempts.length, 1);
  assert.equal(summary(state).coverage.uninspected.length, 2);
});

test('time-first mode has no implicit per-minute limit, and an explicit zero pace opts out of spreading', (t) => {
  const { args } = fixture(t);
  const unbounded = settings(args.slice(0, -4));
  assert.equal(unbounded.max, null);
  assert.equal(unbounded.clocked, true);
  assert.equal(settings(args).clocked, false);
});
test('a short real clock run spaces capped calls and performs isolated local checks inside gaps', async (t) => {
  const { args, root } = fixture(t);
  const replay = join(root, 'replay.mjs');
  writeFileSync(
    replay,
    `import {readFileSync} from 'node:fs';
 const j=JSON.parse(readFileSync(0,'utf8'));
 if(j.phase!=='replay'||!j.safety.includes("CAPTCHA·보안문자 자동 입력 금지")||j.model||!j.next)process.exit(1);
 console.log(JSON.stringify({status:'reproduced',evidence:'fixture replay'}))`
  );
  const config = settings([
    ...args.slice(0, -5),
    '0.0012',
    '--max',
    '3',
    '--replay',
    replay,
    '--timeout',
    '2',
    '--reserve',
    '0',
  ]);
  const state = await execute(config);
  assert.equal(state.stop, 'max');
  assert.equal(state.attempts.length, 3);
  assert.ok(Date.parse(state.attempts[2].started) - Date.parse(state.started) >= 2500);
  assert.equal(state.replays[0].status, 'reproduced');
  assert.ok(Date.parse(state.replays[0].ended) < Date.parse(state.attempts[1].started));
  assert.equal(summary(state).usage.tokens, 90);
  assert.equal(state.replays.length, 3);
  assert.deepEqual(summary(state).time.needsReview, []);
});
test('tokens stop the model, then a local replay runs without reopening model allowance', async (t) => {
  const { args, root } = fixture(t);
  const replay = join(root, 'local.mjs');
  writeFileSync(replay, "console.log(JSON.stringify({status:'inconclusive',evidence:'fixture missing'}))");
  const config = settings([...args.slice(0, -4), '--tokens', '30', '--replay', replay]);
  const state = await execute(config);
  assert.equal(state.stop, 'tokens');
  assert.equal(state.attempts.length, 1);
  assert.equal(state.replays.length, 1);
  assert.equal(summary(state).time.needsReview.length, 1);
  await assert.rejects(execute({ ...config, resume: true }), /closed/);
});
test('replay must be external and cannot inject a repair verdict or leak raw evidence', async (t) => {
  const { args, root, repo } = fixture(t);
  const bad = settings([...args, '--replay', join(repo, 'apps/web/src/Editor.tsx')]);
  await assert.rejects(execute(bad), /outside/);
  const replay = join(root, 'invalid.mjs');
  writeFileSync(replay, "console.log(JSON.stringify({status:'fixed',evidence:'never retain raw output'}))");
  const state = await execute(settings([...args, '--tokens', '30', '--replay', replay]));
  assert.equal(state.replays[0].status, 'error');
  assert.ok(!JSON.stringify(state).includes('never retain raw output'));
});
test('local replay drift halts work without reverting user files', async (t) => {
  const { args, root } = fixture(t);
  const replay = join(root, 'changed.mjs');
  writeFileSync(
    replay,
    "import {writeFileSync} from 'node:fs';writeFileSync('changed.txt','unexpected');console.log(JSON.stringify({status:'refuted',evidence:'invalid'}))"
  );
  const state = await execute(settings([...args, '--tokens', '30', '--replay', replay]));
  assert.equal(state.stop, 'drift');
  assert.equal(state.attempts.length, 1);
});

test('a previous checkpoint resumes with its original implicit call limit and deadline', async (t) => {
  const { args } = fixture(t);
  const config = settings(args.slice(0, -4));
  const controller = new AbortController();
  controller.abort();
  const old = await run(config, controller.signal);
  delete old.driver.clocked;
  delete old.replays;
  old.driver.max = 60;
  writeFileSync(join(config.out, 'state.json'), JSON.stringify(old));
  const paused = await run({ ...config, resume: true }, controller.signal);
  assert.equal(paused.stop, 'interrupted');
  assert.equal(paused.legacyTiming, true);
  const resumed = await execute({ ...config, resume: true });
  assert.equal(resumed.driver.max, 60);
  assert.equal(resumed.deadline, old.deadline);
  assert.equal(resumed.stop, 'exhausted');
});
test('an unbounded time budget reaches distinct follow-up angles and stops on exhaustion', async (t) => {
  const { args } = fixture(t);
  const config = settings(args.slice(0, -4));
  writeFileSync(
    config.worker,
    `import {readFileSync} from 'node:fs';const j=JSON.parse(readFileSync(0,'utf8'));
  console.log(JSON.stringify({model:j.model,status:'clear',summary:'no defect',evidence:j.scope,next:'new trigger'}))`
  );
  const state = await execute(config);
  assert.equal(state.stop, 'exhausted');
  assert.equal(state.attempts.length, 42);
  assert.equal(new Set(state.attempts.map((a) => a.probe.scope + '|' + a.probe.question)).size, 42);
  assert.equal(summary(state).paceWaitMs, 0);
});
test('replay cannot inherit caller credentials and input never selects the executable', async (t) => {
  const { args, root } = fixture(t);
  const replay = join(root, 'env-check.mjs');
  const name = 'BEASTBANE_PRIVATE_FIXTURE';
  process.env[name] = 'local-synthetic';
  t.after(() => {
    delete process.env[name];
  });
  writeFileSync(
    replay,
    `if(process.env.BEASTBANE_PRIVATE_FIXTURE)process.exit(4);console.log(JSON.stringify({status:'refuted',evidence:'local checks passed'}))`
  );
  const state = await execute(settings([...args, '--tokens', '30', '--replay', replay]));
  assert.equal(state.replays[0].status, 'refuted');
  assert.equal(state.attempts.length, 1);
});

test('workflow planning chooses three different surfaces without forwarding ticket text', (t) => {
  const { repo, put } = fixture(t);
  put('apps/web/src/ConnectDialog.tsx');
  put('apps/api/src/SessionSync.ts');
  put('scripts/sync-native-prebuilds.cjs');
  const git = (...args) => execFileSync('git', args, { cwd: repo });
  git(
    'add',
    '--',
    'apps/web/src/ConnectDialog.tsx',
    'apps/api/src/SessionSync.ts',
    'scripts/sync-native-prebuilds.cjs'
  );
  git(
    '-c',
    'user.name=Local',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'synthetic workflow'
  );
  const report = inventory(repo, [
    { scope: 'apps/web/src/Editor.tsx', status: 'open', text: 'private issue content' },
  ]);
  assert.equal(report.ranking.find((x) => x.scope === 'scripts/sync-native-prebuilds.cjs').workflow, null);
  const plan = workflowPlan(report);
  assert.deepEqual(
    plan.map((p) => p.id),
    ['workflow-automation', 'workflow-steps', 'workflow-usability']
  );
  assert.deepEqual(
    plan.map((p) => p.scope),
    ['apps/api/src/SessionSync.ts', 'apps/web/src/ConnectDialog.tsx', 'apps/web/src/Editor.tsx']
  );
  assert.match(plan[0].question, /doing nothing/);
  assert.match(plan[1].question, /consent/);
  assert.match(plan[2].question, /without losing work/);
  assert.ok(!JSON.stringify(plan).includes('private issue content'));
  assert.match(proposals(report).find((p) => p.scope.endsWith('SessionSync.ts')).question, /manual fallback/);
  assert.deepEqual(workflowPlan({ ranking: [] }), []);
});

test('status distinguishes user workflow checks from follow-up challenges', () => {
  const attempts = [
    { probe: { id: 'workflow-usability' }, status: 'candidate' },
    { probe: { id: 'auto-1' }, priority: { workflow: 'steps' }, phase: 'explore', status: 'clear' },
    { probe: { id: 'workflow-steps' }, phase: 'verify', status: 'candidate' },
    { probe: { id: 'auto-2' }, priority: { workflow: 'automation' }, phase: 'explore', status: 'blocked' },
  ];
  const report = summary({ attempts, driver: {}, stop: 'exhausted' });
  assert.deepEqual(report.workflowChecks, {
    usability: { candidate: 1 },
    steps: { clear: 1 },
    automation: { blocked: 1 },
  });
});

test('automatic scheduling includes ordinary users, home and task paths', async (t) => {
  const { repo, put, args } = fixture(t);
  const files = ['src/users/list.ts', 'app/home/page.tsx', 'src/task-notification-service.ts',
    'app/(dashboard)/users/page.tsx', 'app/[locale]/home/page.tsx', 'src/routes/(app)/users/+page.svelte'];
  for (const file of files) put(file);
  const git = (...params) => execFileSync('git', params, {cwd: repo});
  git('add', '--', ...files);
  git('-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'routes');
  const state = await execute({...settings(args), max: 40});
  for (const path of files) assert.ok(state.attempts.some(a => a.probe.scope === path && a.status === 'candidate'));
});
