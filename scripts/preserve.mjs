#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same, parseArgs } from 'node:util';

const validText = (value) => typeof value === 'string' && value.trim().length > 0;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function index(rows, label) {
  if (!Array.isArray(rows) || rows.length === 0) throw Error('Missing ' + label);
  const result = new Map();
  for (const row of rows) {
    if (!isObject(row) || !validText(row.id) || result.has(row.id))
      throw Error('Missing or duplicate case ID in ' + label);
    result.set(row.id, row);
  }
  return result;
}

function observable(value) {
  return (
    isObject(value) &&
    ['output', 'error', 'effects'].every((key) => Object.hasOwn(value, key)) &&
    (Array.isArray(value.effects) || isObject(value.effects))
  );
}

export function compare(manifest, baseline, candidate) {
  if (!candidate) throw Error('Missing candidate');
  return check(manifest, baseline, candidate);
}

function check(manifest, baseline, candidate) {
  const run = candidate ?? baseline;
  const cases = index(manifest.cases, 'case manifest');
  for (const key of ['fixture', 'environment', 'command']) {
    if (!validText(manifest[key]) || manifest[key] !== baseline[key] || manifest[key] !== run[key])
      throw Error('Missing or different ' + key);
  }
  if (
    !validText(manifest.base) ||
    manifest.base !== baseline.revision ||
    (candidate && (!validText(candidate.revision) || candidate.revision === baseline.revision))
  )
    throw Error('Use the pinned base and a distinct candidate ID');
  if (baseline.exit !== 0 || run.exit !== 0) throw Error('Failed or incomplete replay');
  const before = index(baseline.cases, 'baseline');
  const after = index(run.cases, 'candidate');
  const failed = [];
  let controls = 0,
    unchanged = 0,
    corrected = 0;
  for (const id of new Set([...cases.keys(), ...before.keys(), ...after.keys()])) {
    const spec = cases.get(id);
    if (!spec || !before.has(id) || !after.has(id)) {
      failed.push({ id, reason: 'case set differs' });
      continue;
    }
    const a = before.get(id).observation,
      b = after.get(id).observation;
    if (!observable(a) || !observable(b)) {
      failed.push({ id, reason: 'missing observable' });
      continue;
    }
    if (spec.mode === 'preserve') {
      controls++;
      if (!same(a, b)) failed.push({ id, reason: 'unexpected behavior change' });
      else if (Object.hasOwn(spec, 'expected') && !same(a, spec.expected))
        failed.push({ id, reason: 'control disagrees with contract' });
      else unchanged++;
    } else if (spec.mode === 'fix' && validText(spec.basis) && observable(spec.expected)) {
      if (same(a, spec.expected)) failed.push({ id, reason: 'baseline did not reproduce' });
      else if (candidate && !same(b, spec.expected))
        failed.push({ id, reason: 'candidate disagrees with contract' });
      else if (candidate) corrected++;
    } else {
      throw Error('Each case needs preserve or fix with a basis and complete expected observation');
    }
  }
  if (!controls) failed.push({ reason: 'no preservation control' });
  return { accepted: !failed.length, total: cases.size, unchanged, corrected, failed };
}

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function execute(cwd, program, args, env = {}) {
  const result = spawnSync(program, args, {
    cwd,
    env: { PATH: process.env.PATH, TZ: 'UTC', ...env },
    shell: false,
    timeout: 15000,
    killSignal: 'SIGKILL',
    maxBuffer: program === 'git' ? 32 * 1024 * 1024 : 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0)
    throw Error(
      program === 'git' ? 'Git check or isolated checkout failed' : 'Runner failed or exceeded limits'
    );
  return result.stdout;
}

function replay(repo, runner, revision, manifest) {
  const temp = mkdtempSync(join(tmpdir(), 'beastbane-'));
  try {
    const cwd = join(temp, 'tree');
    mkdirSync(cwd);
    const git = (...args) =>
      execute(repo, 'git', ['--work-tree', cwd, ...args], { GIT_INDEX_FILE: join(temp, 'index') });
    git('read-tree', revision);
    if (/^(?:120000|160000) /m.test(git('ls-files', '--stage')))
      throw Error('Use recorded comparison for symlinks or submodules');
    git('checkout-index', '--all');
    const result = JSON.parse(execute(cwd, process.execPath, [runner]));
    if (!isObject(result) || Object.keys(result).length !== 1 || !Array.isArray(result.cases))
      throw Error('Runner must report only cases');
    git('diff', '--quiet', revision, '--');
    if (git('ls-files', '--others', '-z')) throw Error('Runner created files');
    const { fixture, command, environment } = manifest;
    return { fixture, command, environment, revision, exit: 0, cases: result.cases };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function guard(op, args) {
  const freeze = op === 'freeze';
  const names = ['manifest', 'repo', 'runner', ...(freeze ? ['out'] : ['lock', 'pin'])];
  const options = Object.fromEntries(names.map((name) => [name, { type: 'string', multiple: true }]));
  const { values } = parseArgs({ args, options });
  if (names.some((name) => values[name]?.length !== 1 || !validText(values[name][0])))
    throw Error('Required flags: --' + names.join(' --'));
  const repo = realpathSync(values.repo[0]);
  const runner = realpathSync(values.runner[0]);
  const file = realpathSync(values.manifest[0]);
  const lock = freeze ? values.out[0] : realpathSync(values.lock[0]);
  const external = (path) => relative(repo, path) === '..' || relative(repo, path).startsWith('..' + sep);
  if (![runner, file, realpathSync(dirname(lock))].every(external) || !runner.endsWith('.mjs'))
    throw Error('Use a trusted external .mjs and external manifest and lock');
  const inputs = () => ({
    manifest: digest(readFileSync(file)),
    runner: digest(readFileSync(runner)),
    runtime: [process.version, process.platform, process.arch],
  });
  const frozen = inputs();
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const git = (...args) => execute(repo, 'git', args, { GIT_OPTIONAL_LOCKS: '0' });
  const cleanHead = () => {
    if (git('rev-parse', '--show-prefix').trim() || git('status', '--porcelain', '--untracked-files=all'))
      throw Error('Require a clean Git root');
    return git('rev-parse', '--verify', 'HEAD').trim();
  };
  const head = cleanHead();
  const { base, changes } = manifest;
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base) || (freeze ? head !== base : head === base))
    throw Error('Pin the original full commit and verify a distinct candidate');
  if (
    !Array.isArray(changes) ||
    !changes.length ||
    changes.some(
      (path) =>
        !validText(path) ||
        /(^|[\/._-])(tests?|specs?|fixtures?|snapshots?|e2e|mocks?)([\/._-]|$)|\.snap$/i.test(path)
    )
  )
    throw Error('Predeclare exact product files in changes, excluding tests and fixtures');
  let snapshot;
  if (!freeze) {
    const bytes = readFileSync(lock);
    if (digest(bytes) !== values.pin[0]) throw Error('Lock differs from original pin');
    snapshot = JSON.parse(bytes);
    if (!same(snapshot.inputs, frozen)) throw Error('Manifest, runner or runtime changed');
    git('merge-base', '--is-ancestor', base, head);
    const paths = git('diff', '--name-only', '--no-renames', '-z', base, head, '--')
      .split('\0')
      .filter(Boolean);
    if (!paths.length || paths.some((path) => !changes.includes(path)))
      throw Error('Unexpected file changes');
  }
  const run = (revision) => {
    const result = replay(repo, runner, revision, manifest);
    if (!same(frozen, inputs()) || cleanHead() !== head) throw Error('Input or checkout drift');
    return result;
  };
  const before = run(base);
  const baseline = digest(JSON.stringify(before.cases));
  if (freeze) {
    if (!check(manifest, before).accepted) throw Error('Baseline does not satisfy replay requirements');
    const bytes = JSON.stringify({ inputs: frozen, baseline }) + '\n';
    writeFileSync(lock, bytes, { flag: 'wx', mode: 0o600 });
    return { pin: digest(bytes), base, total: before.cases.length };
  }
  if (baseline !== snapshot.baseline) throw Error('Baseline replay differs from frozen observations');
  const verdict = compare(manifest, before, run(head));
  const known = new Set(manifest.cases.map((row) => row.id));
  const failed = verdict.failed.map(({ id, reason }) => (known.has(id) ? { id, reason } : { reason }));
  return { ...verdict, base, candidate: head, failed };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const live = ['freeze', 'verify'].includes(args[0]);
  try {
    if (!live && args.length !== 3)
      throw Error('Usage: preserve.mjs manifest.json baseline.json candidate.json');
    const result = live
      ? guard(args[0], args.slice(1))
      : compare(...args.map((file) => JSON.parse(readFileSync(file, 'utf8'))));
    console.log(JSON.stringify(result, null, 2));
    if (result.accepted === false) process.exitCode = 1;
  } catch (error) {
    console.error(
      error instanceof SyntaxError
        ? 'Invalid JSON'
        : live && error.code
        ? 'Check flags, files and new lock path'
        : error.message
    );
    process.exitCode = 2;
  }
}
