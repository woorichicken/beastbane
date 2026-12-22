import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, promptFor } from './claude-worker.mjs';

const model = 'fixture-v1';
const candidate = {
  status: 'candidate',
  summary: 'test candidate',
  evidence: 'a.txt:1',
  next: 'try control',
  cause: 'root-function-invariant',
};
const response = {
  result: JSON.stringify({ ...candidate, usage: { tokens: 1, turns: 99 }, model: 'fake' }),
  modelUsage: { [model]: {} },
  num_turns: 2,
  usage: { input_tokens: 10, cache_creation_input_tokens: 3, cache_read_input_tokens: 2, output_tokens: 5 },
};

test('only CLI counters and model are trusted', () => {
  assert.deepEqual(answer(response, model), { ...candidate, model, usage: { tokens: 20, turns: 2 } });
  const zero = Object.fromEntries(Object.keys(response.usage).map((key) => [key, 0]));
  assert.deepEqual(answer({ ...response, usage: zero }, model).usage, { tokens: 0, turns: 2 });
  for (const num_turns of [undefined, 0, 0.5, '3']) {
    assert.deepEqual(answer({ ...response, num_turns }, model), { ...candidate, model });
  }
  for (const count of [undefined, -1, 1.1, '3', Number.MAX_SAFE_INTEGER]) {
    const usage = { ...response.usage, cache_read_input_tokens: count };
    assert.deepEqual(answer({ ...response, usage }, model), { ...candidate, model });
  }
  assert.throws(() => answer(response, 'other'));
  assert.throws(() => answer({ ...response, is_error: true }, model));
});

test('optional slug never contains arbitrary text and confirmation is not a worker verdict', () => {
  for (const cause of ['a'.repeat(81), 'A-b', 'a b', 'a--b', '-a', 'a-', null]) {
    const result = JSON.stringify({ ...candidate, cause });
    assert.equal(Object.hasOwn(answer({ ...response, result }, model), 'cause'), false);
  }
  const result = JSON.stringify({ ...candidate, status: 'confirmed' });
  assert.throws(() => answer({ ...response, result }, model));
});

function runFixture(t, job, data = response, code = 0) {
  const cwd = mkdtempSync(join(tmpdir(), 'beastbane-worker-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const capture = join(cwd, 'request.json');
  const fake = `#!${process.execPath}
const fs = require('node:fs');
if(process.env.CODEX_THREAD_ID || process.env.CLIMANAGER_SESSION_ID) process.exit(9);
fs.writeFileSync('request.json', JSON.stringify({args: process.argv.slice(2), prompt: fs.readFileSync(0, 'utf8')}));
console.log(JSON.stringify(${JSON.stringify(data)}));
process.exitCode = ${code};`;
  writeFileSync(join(cwd, 'claude'), fake, { mode: 0o700 });
  const worker = fileURLToPath(new URL('./claude-worker.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [worker], {
    cwd,
    env: { PATH: cwd, CODEX_THREAD_ID: 'parent', CLIMANAGER_SESSION_ID: 'interactive' },
    input: JSON.stringify({ model, ...job }),
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(child.error);
  return {
    status: child.status,
    output: child.stdout && JSON.parse(child.stdout),
    request: existsSync(capture) && JSON.parse(readFileSync(capture, 'utf8')),
  };
}

test('fake CLI receives read-only tools, phase context and native turn bound', (t) => {
  const job = {
    phase: 'verify',
    cause: candidate.cause,
    trigger: 'retry',
    remainingTokens: 1000,
    maxTurns: 4,
  };
  const { status, request, output } = runFixture(t, job);
  assert.equal(status, 0);
  assert.deepEqual(output, answer(response, model));
  const { args, prompt } = request;
  for (const [flag, value] of [
    ['--max-turns', '4'],
    ['--model', model],
    ['--tools', 'Read,Grep,Glob'],
    ['--allowedTools', 'Read,Grep,Glob'],
    ['--setting-sources', ''],
  ])
    assert.equal(args[args.indexOf(flag) + 1], value);
  for (const flag of ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'])
    assert.ok(args.includes(flag));
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)), { avoid: [], ...job });
  assert.match(prompt, /disprove.*passing control/);
  assert.match(prompt, /CAPTCHA·보안문자 자동 입력 금지/);
  assert.match(promptFor({ phase: 'revisit' }), /Recheck/);
  assert.match(promptFor({}), /Explore/);
});

test('turn exhaustion keeps billed usage without accepting a partial result', (t) => {
  const limit = { ...response, subtype: 'error_max_turns', is_error: true, result: '' };
  const { status, output } = runFixture(t, { maxTurns: 2 }, limit, 1);
  assert.equal(status, 0);
  assert.equal(output.status, 'blocked');
  assert.deepEqual(output.usage, { tokens: 20, turns: 2 });
  assert.throws(() => answer(limit, 'other'));
  assert.equal(runFixture(t, {}, response, 1).status, 1);
});

test('turn limit is optional and invalid bounds are rejected before dispatch', (t) => {
  const { request } = runFixture(t, {});
  assert.ok(!request.args.includes('--max-turns'));
  for (const maxTurns of [0, -1, 1.5, '3', null]) {
    const child = runFixture(t, { maxTurns });
    assert.equal(child.status, 1);
    assert.equal(child.request, false);
  }
});

test('automatic triage limits the CLI to Read and a bounded source review', (t) => {
  const { request, status } = runFixture(t, { focused: true, scope: 'src/check.ts', phase: 'explore' });
  assert.equal(status, 0);
  for (const flag of ['--tools', '--allowedTools'])
    assert.equal(request.args[request.args.indexOf(flag) + 1], 'Read');
  assert.match(request.prompt, /supplied file only/);
  assert.match(request.prompt, /CAPTCHA·보안문자 자동 입력 금지/);
});
