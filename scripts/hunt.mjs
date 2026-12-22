#!/usr/bin/env node
import { budget, nextDelay, pendingChecks, timeline } from './timebox.mjs';
import { inventory, proposals, prioritize, workflowPlan } from './survey.mjs';
import { spawn, execFileSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  renameSync,
  existsSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const iso = (ms) => new Date(ms).toISOString();
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const safety =
  'Ask before modularizing. No pushes or production data. Never automate CAPTCHA entry, guess answers, use AI, OCR or solving services, or submit a challenge. CAPTCHA·보안문자 자동 입력 금지. CAPTCHA·보안문자를 AI/OCR/외부 풀이 서비스로 해독하거나 추측해 입력·제출하지 않는다. Read-only. No publishing, production access, credentials, external actions or delegation.';
const unsafe =
  /Bearer\s+\S+|https?:\/\/|(?:ghp_|(?<![a-z0-9])sk-|AKIA)[\w-]{16,}|-----BEGIN .*PRIVATE KEY|[\w.-]+@[\w.-]+\.[A-Za-z]+|(?<![\p{L}\p{N}_.@)\]-])\/(?:Users|home)\//iu;

function save(file, value) {
  const temp = file + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function text(value, limit) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !unsafe.test(value);
}

const causeKey = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const unresolved = new Set(['candidate', 'blocked', 'error', 'interrupted']);
const internalId = /^(?:coverage-|(?:verify|revisit)-[0-9]+$)/;
const identity = (p) => JSON.stringify([resolve('/', p.scope), p.question.trim(), p.trigger ?? null]);
const closed = new Set(['fixed', 'decision', 'duplicate', 'rejected', 'deployed']);

function optionalFields({ cause, trigger }) {
  const fields = {};
  if (cause !== undefined) {
    check(text(cause, 80) && causeKey.test(cause), 'Use a short lowercase cause slug');
    fields.cause = cause;
  }
  if (trigger !== undefined) {
    check(text(trigger, 1600), 'Expected a sanitized trigger');
    fields.trigger = trigger;
  }
  return fields;
}

export function carry(previous, decisions = {}) {
  check(
    previous.stop && previous.stop !== 'running' && Array.isArray(previous.attempts),
    'Use a finished run'
  );
  check(decisions && typeof decisions === 'object' && !Array.isArray(decisions), 'Invalid triage');
  const sent = new Set([...previous.attempts, ...(previous.skipped ?? [])].map((a) => a.probe.id));
  const backlog = (previous.revisits ?? [])
    .filter((p) => !sent.has(p.id))
    .map((probe) => ({ probe, status: 'queued' }));
  const all = [...previous.attempts, ...backlog];
  const reserved = new Set(all.map((a) => a.probe.id));
  const rows = [],
    seenIds = new Set(),
    seenQuestions = new Set();
  let number = 0;
  for (const a of all) {
    const id = a.probe.id;
    check(!seenIds.has(id), 'Duplicate prior ID');
    seenIds.add(id);
    const decision = Object.hasOwn(decisions, id) ? decisions[id] : undefined;
    check(decision === undefined || decision === 'pending' || closed.has(decision), 'Unknown triage status');
    if (closed.has(decision)) continue;
    if (!decision && a.status !== 'queued' && (!unresolved.has(a.status) || a.challenge || a.duplicateOf))
      continue;
    const original = a.probe;
    const trigger = original.trigger ?? a.result?.next?.slice(0, 1600);
    const cause = original.cause ?? a.result?.cause;
    const row = {
      id,
      scope: original.scope,
      question: original.question,
      ...optionalFields({ cause, trigger }),
    };
    // Validate before deduplication so malformed prior input cannot hide behind a valid item.
    if (!internalId.test(id)) planFrom([row]);
    if (seenQuestions.has(identity(row))) continue;
    seenQuestions.add(identity(row));
    if (internalId.test(id)) {
      if (original.priorId && !reserved.has(original.priorId)) row.id = original.priorId;
      else {
        do row.id = 'review-' + ++number;
        while (reserved.has(row.id));
      }
      reserved.add(row.id);
    }
    rows.push(row);
  }
  check(
    Object.keys(decisions).every((id) => seenIds.has(id)),
    'Triage references an unknown probe'
  );
  return rows.length ? planFrom(rows) : [];
}

function previousProbes(config, base, activePlan) {
  if (!config.previous) return [];
  const prior = read(join(config.previous, 'state.json'));
  const ancestor = prior.driver?.base;
  check(/^[0-9a-f]{40,64}$/.test(ancestor), 'Missing prior commit');
  execFileSync('git', ['-C', config.repo, 'merge-base', '--is-ancestor', ancestor, base], {
    stdio: 'ignore',
  });
  const rows = carry(prior, config.triage ? read(config.triage) : {});
  const allowed = activePlan.map((p) => resolve(config.repo, p.scope));
  for (const row of rows)
    check(
      allowed.some((scope) => {
        const path = relative(scope, resolve(config.repo, row.scope));
        if (path === '..' || path.startsWith('../') || isAbsolute(path)) return false;
        const actual = relative(realpathSync(scope), realpathSync(resolve(config.repo, row.scope)));
        return actual !== '..' && !actual.startsWith('../') && !isAbsolute(actual);
      }),
      'Prior probe outside the new plan scope. Use carry to select allowed rows.'
    );
  return rows.map((row, i) => ({ ...row, id: 'revisit-' + (i + 1), priorId: row.id }));
}

function usageOf(attempts) {
  let tokens = 0,
    turns = 0,
    unknownCalls = 0;
  for (const item of attempts) {
    if (item.status === 'running') continue;
    if (!item.result?.usage) {
      unknownCalls++;
      continue;
    }
    tokens += item.result.usage.tokens;
    turns += item.result.usage.turns;
  }
  return { tokens, turns, unknownCalls };
}

function keyOf(item) {
  return item.probe.cause ?? item.result?.cause;
}

function alreadyAsked(probe, attempts) {
  return attempts.find(
    (a) =>
      !a.challenge &&
      resolve('/', a.probe.scope) === resolve('/', probe.scope) &&
      a.probe.trigger === probe.trigger &&
      (a.probe.question.trim() === probe.question.trim() || (probe.cause && probe.cause === keyOf(a))) &&
      ['candidate', 'known', 'clear'].includes(a.status)
  );
}

export function choose(
  state,
  plan,
  remaining,
  slots = (state.driver.max ?? Infinity) - state.attempts.length
) {
  const { attempts, driver } = state;
  const sent = attempts.concat(state.skipped ?? []);
  const seen = new Set(sent.map((a) => a.probe.id));
  const checked = new Set(attempts.filter((a) => a.challenge).map((a) => a.parent));
  for (const r of state.replays ?? []) if (['refuted', 'reproduced'].includes(r.status)) checked.add(r.id);
  const candidates = attempts.filter(
    (a) => a.status === 'candidate' && a.phase !== 'verify' && !a.duplicateOf && !checked.has(a.probe.id)
  );
  const next = candidates[0];
  const auto = state.survey ? prioritize(state.survey, plan, state, remaining) : null;
  const revisit = state.revisits?.find((p) => !seen.has(p.id));
  const breadthFirst = auto?.firstInArea && !auto.tight && slots > 1;
  const due = !state.survey || attempts.slice(-2).every((a) => a.phase !== 'verify');
  const verify =
    driver.verify &&
    next &&
    (remaining <= driver.reserve ||
      (!breadthFirst && ((due && candidates.length >= 2) || auto?.tight)) ||
      slots === 1);
  const reserveOnly = driver.reserve > 0 && remaining <= driver.reserve;
  if (!verify && !reserveOnly) {
    const probe =
      revisit ??
      (state.survey
        ? auto?.probe ?? (driver.clocked ? nextProbe(plan, sent, true, true) : null)
        : nextProbe(plan, sent, driver.expand));
    if (probe) {
      const duplicate = alreadyAsked(probe, attempts);
      if (duplicate) return { skip: duplicate.probe.id, probe, generated: !plan.includes(probe) };
      const related =
        probe.cause && attempts.find((a) => a.status === 'candidate' && keyOf(a) === probe.cause);
      const phase = related ? 'verify' : revisit ? 'revisit' : 'explore';
      return {
        probe,
        phase,
        generated: !plan.includes(probe),
        ...(related ? { parent: related.probe.id } : {}),
        ...(auto && !revisit
          ? { priority: { score: auto.score, area: auto.area, axis: auto.axis, workflow: auto.workflow } }
          : {}),
      };
    }
  }
  if (driver.verify && next) {
    const cause = keyOf(next);
    return {
      phase: 'verify',
      parent: next.probe.id,
      generated: true,
      challenge: true,
      probe: {
        id: 'verify-' + (attempts.length + 1),
        scope: next.probe.scope,
        question:
          'Independently try to disprove this hypothesis. Specify one failing example and one passing control. ' +
          next.result.summary.slice(0, 500),
        trigger: next.result.next.slice(0, 1000),
        ...(cause ? { cause } : {}),
      },
    };
  }
  return { stop: reserveOnly ? 'reserve' : 'exhausted' };
}

export function planFrom(items) {
  check(Array.isArray(items) && items.length, 'Expected a nonempty plan');
  const ids = new Set(),
    probes = new Set();
  return items.map(({ id, scope, question, ...fields }) => {
    check(
      text(id, 64) && /^[a-zA-Z0-9_-]+$/.test(id) && !internalId.test(id) && !ids.has(id),
      'Duplicate, reserved or unsafe probe ID'
    );
    check(
      text(scope, 300) && !isAbsolute(scope) && !scope.split(/[\\/]/).includes('..'),
      'Use repository-relative paths'
    );
    check(text(question, 1600), 'Expected a sanitized, bounded question');
    const key = identity({ scope, question, trigger: fields.trigger });
    check(!probes.has(key), 'Duplicate question in scope');
    ids.add(id);
    probes.add(key);
    return { id, scope, question, ...optionalFields(fields) };
  });
}

export function validate(result, model) {
  const { status, summary, evidence, next } = result;
  check(['candidate', 'known', 'clear', 'blocked'].includes(status), 'Unknown worker status');
  check(
    [summary, evidence, next].every((x) => text(x, 2000)),
    'Incomplete or sensitive evidence'
  );
  check(result.model === model, 'Worker model mismatch');
  const clean = { status, summary, evidence, next, model, ...optionalFields({ cause: result.cause }) };
  if (result.usage !== undefined) {
    const { tokens, turns } = result.usage;
    check(
      Number.isSafeInteger(tokens) && tokens >= 0 && Number.isSafeInteger(turns) && turns > 0,
      'Bad usage'
    );
    clean.usage = { tokens, turns };
  }
  return clean;
}

function bounded(value, min, max) {
  const n = Number(value);
  check(Number.isFinite(n) && n >= min && n <= max, 'Invalid time or run bound');
  return n;
}

export function settings(argv) {
  const names = [
    'repo',
    'plan',
    'out',
    'worker',
    'replay',
    'model',
    'hours',
    'timeout',
    'pace',
    'max',
    'leads',
    'previous',
    'triage',
    'tokens',
    'max-turns',
    'reserve',
  ];
  const options = Object.fromEntries(names.map((k) => [k, { type: 'string' }]));
  const { values: v } = parseArgs({
    args: argv,
    options: {
      ...options,
      auto: { type: 'boolean' },
      verify: { type: 'boolean' },
      resume: { type: 'boolean' },
      expand: { type: 'boolean' },
    },
  });
  check(
    ['repo', 'out', 'model'].every((k) => v[k]?.trim()) &&
      (v.auto ? !v.plan && !v.expand : v.plan?.trim() && v.worker?.trim() && !v.leads),
    'Use --repo --out --model --hours plus --auto [--leads FILE] or --plan FILE --worker EXEC'
  );
  check(/^[\w.:/@-]{1,150}$/.test(v.model) && !v.model.startsWith('-'), 'Invalid model identifier');
  const duration = Math.round(bounded(v.hours, 1 / 3600, 24 * 30) * 3600000);
  const max = v.max === undefined ? null : bounded(v.max, 1, 5000);
  check(max === null || Number.isInteger(max), 'Use a whole number of probes');
  check(!v.triage || v.previous, '--triage requires --previous');
  const tokens = v.tokens === undefined ? null : bounded(v.tokens, 1, Number.MAX_SAFE_INTEGER);
  const maxTurns = v['max-turns'] === undefined ? null : bounded(v['max-turns'], 1, 1000);
  check(
    (!tokens || Number.isInteger(tokens)) && (!maxTurns || Number.isInteger(maxTurns)),
    'Use whole limits'
  );
  const reserve =
    bounded(v.reserve ?? (v.auto ? Math.floor(duration / 6000) : 0), 0, (duration - 1) / 1000) * 1000;
  return {
    previous: v.previous ? realpathSync(v.previous) : null,
    triage: v.triage ? realpathSync(v.triage) : null,
    tokens,
    maxTurns,
    reserve,
    auto: v.auto === true,
    clocked: v.auto === true && v.pace === undefined,
    replay: v.replay ? realpathSync(v.replay) : null,
    leads: v.leads ? realpathSync(v.leads) : null,
    verify: v.auto === true || v.verify === true,
    repo: realpathSync(v.repo),
    worker: realpathSync(v.worker ?? fileURLToPath(new URL('./claude-worker.mjs', import.meta.url))),
    out: resolve(v.out),
    plan: v.auto ? null : resolve(v.plan),
    model: v.model,
    duration,
    max,
    timeout: bounded(v.timeout ?? 300, 1, 3600) * 1000,
    pace: bounded(v.pace ?? 0, 0, 3600) * 1000,
    resume: v.resume === true,
    expand: v.expand === true,
  };
}
function launch(config, job, budget, signal, parse = validate) {
  return new Promise((done, fail) => {
    const isNodeScript = config.worker.endsWith('.mjs');
    const child = spawn(
      isNodeScript ? process.execPath : config.worker,
      isNodeScript ? [config.worker] : [],
      {
        cwd: config.repo,
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        ...(job.phase === 'replay' ? { env: { PATH: process.env.PATH, TZ: 'UTC' } } : {}),
      }
    );
    let output = '',
      failure,
      killTimer;
    function kill(name) {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, name);
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
      }
    }
    function stop(reason) {
      if (failure) return;
      failure = reason;
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), 1000);
    }
    const cancel = () => stop('interrupted');
    const timer = setTimeout(() => stop('timeout'), budget);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', () => stop('spawn failed'));
    child.stdin.on('error', () => stop('worker input failed'));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (output.length + chunk.length > 32768) stop('oversized output');
      else output += chunk;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal.removeEventListener('abort', cancel);
      if (failure) kill('SIGKILL');
      if (failure || code !== 0) return fail(Error(failure || 'worker exit ' + code));
      let result;
      try {
        result = JSON.parse(output);
      } catch {
        return fail(Error('invalid worker JSON'));
      }
      try {
        done(parse(result, config.model));
      } catch {
        fail(Error('invalid worker evidence or model'));
      }
    });
    child.stdin.end(JSON.stringify(job));
  });
}
function revision(repo) {
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  check(realpathSync(git('rev-parse', '--show-toplevel')) === repo, 'Use the Git root');
  check(!git('status', '--porcelain'), 'Dirty checkout, preserve it and isolate the scan');
  return git('rev-parse', 'HEAD');
}

const angles = [
  'Trace the input boundary, empty values and partial payloads. Find a missed failure case.',
  'Check out-of-order completion, cancellation and two independent requests.',
  'Follow a partial success into retry, repeated side effects and recovery.',
  'Trace large workloads for repeated copies, repeated I/O or nested lookups. Suggest a deterministic counter.',
  'Check what the consumer actually shows after errors or stale results. Include the tracking path.',
  'Review test gaps where fixtures diverge from the real data shape. Identify a falsifiable example.',
];

export function nextProbe(plan, attempts, expand, followupOnly = false) {
  const seen = new Map(attempts.map((a) => [a.probe.id, a.probe]));
  for (const probe of plan) {
    if (!followupOnly && !seen.has(probe.id)) return probe;
  }
  if (!expand) return null;
  const scopes = [...new Set(plan.map((p) => p.scope))];
  for (const [i, question] of angles.entries()) {
    for (const [n, scope] of scopes.entries()) {
      const id = 'coverage-' + (i + 1) + '-' + (n + 1);
      if (!seen.has(id) && !plan.some((p) => p.scope === scope && p.question === question))
        return { id, scope, question };
    }
  }
  return null;
}

function coverage(state) {
  const { ranking, areas, eligible, linked, documented } = state.survey;
  const lookup = new Map(ranking.map((r) => [r.scope, r.area]));
  const covered = new Set(),
    selected = new Set();
  for (const a of state.attempts) {
    const area = lookup.get(a.probe.scope);
    if (!area || a.challenge) continue;
    selected.add(area);
    if (['candidate', 'clear', 'known'].includes(a.status)) covered.add(area);
  }
  return {
    eligible,
    linked,
    documented,
    areas,
    attempted: [...selected],
    inspected: [...covered],
    uninspected: areas.filter((area) => !covered.has(area)),
  };
}

export function summary(state) {
  const counts = {};
  const workflowChecks = {};
  let activeMs = 0;
  const dispatched = new Set([...state.attempts, ...(state.skipped ?? [])].map((a) => a.probe.id));
  const phases = {},
    causes = new Set();
  for (const a of state.attempts) {
    const phase = a.phase ?? 'explore';
    phases[phase] = (phases[phase] ?? 0) + 1;
    const workflow = a.priority?.workflow ?? /^workflow-(steps|automation|usability)$/.exec(a.probe.id)?.[1];
    if (['steps', 'usability', 'automation'].includes(workflow) && phase === 'explore') {
      const bucket = (workflowChecks[workflow] ??= {});
      bucket[a.status] = (bucket[a.status] ?? 0) + 1;
    }
    if (a.status === 'candidate' && phase !== 'verify') causes.add(keyOf(a) ?? a.probe.id);
    counts[a.status] = (counts[a.status] ?? 0) + 1;
    if (a.ended) activeMs += Math.max(0, Date.parse(a.ended) - Date.parse(a.started));
  }
  return {
    stop: state.stop,
    started: state.started,
    deadline: state.deadline,
    updated: state.updated,
    model: state.driver.model,
    base: state.driver.base,
    attempts: state.attempts.length,
    counts,
    ...(state.survey ? { coverage: coverage(state) } : {}),
    phases,
    ...(Object.keys(workflowChecks).length ? { workflowChecks } : {}),
    distinctCandidates: causes.size,
    skipped: state.skipped?.length ?? 0,
    pendingRevisits: (state.revisits ?? []).filter((p) => !dispatched.has(p.id)).length,
    duplicateResults: state.attempts.filter((a) => a.duplicateOf).length,
    usage: usageOf(state.attempts),
    activeMs,
    time: timeline(state),
    paceWaitMs: state.paceWaitMs ?? 0,
  };
}

export async function run(config, signal) {
  const { repo, out, worker, model, plan, duration, pace, max, timeout, expand } = config;
  const base = revision(repo);
  const survey =
    config.auto && !config.resume ? inventory(repo, config.leads ? read(config.leads) : []) : undefined;
  const initial = config.resume ? [] : planFrom(survey ? proposals(survey) : read(plan));
  const root = realpathSync(existsSync(out) ? out : resolve(out, '..'));
  check(relative(repo, root).split('/')[0] === '..', 'Keep run artifacts outside the checkout');
  const driver = { repo, base, worker, model, plan, duration, pace, max, timeout, expand };
  if (config.replay)
    check(
      relative(repo, config.replay).split('/')[0] === '..' && config.replay !== worker,
      'Use a distinct trusted replay outside the checkout'
    );
  for (const key of [
    'previous',
    'triage',
    'tokens',
    'maxTurns',
    'reserve',
    'verify',
    'auto',
    'leads',
    'clocked',
    'replay',
  ])
    if (config[key]) driver[key] = config[key];
  const revisits = config.resume ? null : previousProbes(config, base, initial);
  const stateFile = join(out, 'state.json');
  if (!config.resume) mkdirSync(out, { mode: 0o700 });
  const lock = join(out, 'running.pid');
  writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    const now = Date.now(),
      mono = performance.now();
    const state = config.resume
      ? read(stateFile)
      : {
          driver,
          started: iso(now),
          deadline: iso(now + duration),
          attempts: [],
          failures: 0,
          revisits,
          survey,
          skipped: [],
          paceWaitMs: 0,
        };
    if (config.auto) check(state.survey?.base === base, 'Missing or stale inventory');
    const autoPlan = state.survey ? planFrom(proposals(state.survey)) : null;
    // Preserve the original per-minute ceiling when resuming an earlier state.
    if (config.resume && (state.legacyTiming || !Object.hasOwn(state, 'replays'))) {
      state.legacyTiming = true;
      if (driver.max === null && state.driver.max === Math.min(5000, Math.ceil(duration / 60000)))
        driver.max = state.driver.max;
      if (!state.driver.clocked) delete driver.clocked;
    }
    state.revisits ??= [];
    state.skipped ??= [];
    state.paceWaitMs ??= 0;
    state.replays ??= [];
    delete state.nextDispatch;
    check(JSON.stringify(state.driver) === JSON.stringify(driver), 'Run inputs changed');
    check(
      ![
        'deadline',
        'max',
        'errors',
        'drift',
        'tokens',
        'unmetered',
        'turns',
        'reserve',
        'window',
        'token-margin',
      ].includes(state.stop),
      'Run already closed'
    );
    const end = Date.parse(state.deadline);
    check(Number.isFinite(end) && end === Date.parse(state.started) + duration, 'Invalid deadline');
    const left = () => end - Math.max(Date.now(), now + performance.now() - mono);
    function checkpoint(stop) {
      if (stop !== 'running') delete state.nextDispatch;
      state.stop = stop;
      state.updated = iso(Date.now());
      save(stateFile, state);
    }
    if (state.replays.at(-1)?.status === 'running')
      Object.assign(state.replays.at(-1), { status: 'interrupted', ended: iso(now) });
    if (state.attempts.at(-1)?.status === 'running') {
      Object.assign(state.attempts.at(-1), { status: 'interrupted', ended: iso(now) });
    }
    async function replayOne(gap = Infinity) {
      if (!driver.replay || gap < 1000 || left() <= 150 || signal.aborted) return false;
      const pending = pendingChecks(state).find((a) => !state.replays.some((r) => r.id === a.probe.id));
      if (!pending) return false;
      try {
        check(revision(repo) === base, 'Checkout drift');
      } catch {
        checkpoint('drift');
        return true;
      }
      if (signal.aborted || left() <= 150) return true;
      delete state.nextDispatch;
      const item = { id: pending.probe.id, started: iso(Date.now()), status: 'running' };
      state.replays.push(item);
      checkpoint('running');
      try {
        const input = {
          ...pending.probe,
          base,
          deadline: state.deadline,
          phase: 'replay',
          safety,
          trigger: pending.probe.trigger ?? pending.result.next,
          next: pending.result.next,
        };
        const result = await launch(
          { ...config, worker: driver.replay },
          input,
          Math.max(1, Math.min(timeout, left())),
          signal,
          ({ status, evidence }) => {
            check(
              ['reproduced', 'refuted', 'inconclusive'].includes(status) && text(evidence, 2000),
              'Bad replay'
            );
            return { status, evidence };
          }
        );
        check(left() > 0, 'timeout');
        Object.assign(item, result);
      } catch {
        item.status = signal.aborted ? 'interrupted' : 'error';
      }
      item.ended = iso(Date.now());
      checkpoint('running');
      try {
        check(revision(repo) === base, 'Checkout drift');
      } catch {
        item.status = 'error';
        delete item.evidence;
        checkpoint('drift');
      }
      return true;
    }
    checkpoint('running');
    try {
      while (true) {
        if (state.stop === 'drift') break;
        if (signal.aborted) {
          checkpoint('interrupted');
          break;
        }
        if (left() <= 0) {
          checkpoint('deadline');
          break;
        }
        if (state.failures >= 3) {
          if (await replayOne()) continue;
          checkpoint('errors');
          break;
        }
        const used = usageOf(state.attempts);
        const capacity = budget(state, left(), used);
        if (capacity.stop) {
          if (await replayOne()) continue;
          checkpoint(capacity.stop);
          break;
        }
        const current = autoPlan ?? planFrom(read(plan));
        const assigned = state.attempts
          .filter((a) => !a.generated)
          .concat(state.skipped.filter((a) => !a.generated));
        const byId = new Map(current.map((p) => [p.id, p]));
        check(
          assigned.every((a) => JSON.stringify(a.probe) === JSON.stringify(byId.get(a.probe.id))),
          'Do not change dispatched probes'
        );
        const reviewNow =
          (driver.clocked && !Number.isFinite(capacity.slots)) ||
          (driver.reserve && left() - capacity.estimate <= driver.reserve);
        if (reviewNow && (await replayOne())) continue;
        const decision = choose(state, current, left() - capacity.estimate, capacity.slots);
        if (decision.stop) {
          if (await replayOne()) continue;
          checkpoint(decision.stop);
          break;
        }
        const { probe, generated, phase, parent } = decision;
        if (decision.skip) {
          state.skipped.push({ probe, generated, duplicateOf: decision.skip });
          checkpoint('running');
          continue;
        }
        const pause = nextDelay(state, left(), capacity, phase);
        if (pause > 0) {
          state.nextDispatch = iso(Date.now() + pause);
          if (await replayOne(pause)) continue;
          checkpoint('running');
          const idle = performance.now();
          const limit = phase === 'verify' ? left() : left() - (driver.reserve ?? 0);
          await delay(Math.max(1, Math.min(limit, pause, 2147483647)), null, { signal }).catch(() => {});
          state.paceWaitMs += Math.round(performance.now() - idle);
          delete state.nextDispatch;
          continue;
        }
        delete state.nextDispatch;
        try {
          check(revision(repo) === base, 'Changed HEAD');
        } catch {
          checkpoint('drift');
          break;
        }
        if (left() <= capacity.estimate + (phase === 'verify' ? 0 : driver.reserve ?? 0) || signal.aborted)
          continue;
        const scoped = relative(repo, realpathSync(resolve(repo, probe.scope)));
        check(!isAbsolute(scoped) && scoped.split('/')[0] !== '..', 'Scope must stay inside the checkout');
        const avoid = state.attempts
          .filter(
            (a) =>
              a.phase !== 'verify' &&
              !a.duplicateOf &&
              a.probe.id !== parent &&
              ['known', 'candidate'].includes(a.status)
          )
          .slice(-8)
          .map((a) => a.result.summary.slice(0, 180));
        const item = {
          probe,
          generated,
          phase,
          parent,
          challenge: decision.challenge,
          priority: decision.priority,
          started: iso(Date.now()),
          status: 'running',
        };
        state.attempts.push(item);
        checkpoint('running');
        try {
          const job = {
            ...probe,
            base,
            model,
            deadline: state.deadline,
            avoid,
            safety,
            phase,
            ...(driver.auto ? { focused: true } : {}),
            ...(driver.maxTurns ? { maxTurns: driver.maxTurns } : {}),
            ...(driver.tokens ? { remainingTokens: driver.tokens - used.tokens } : {}),
          };
          const result = await launch(
            config,
            job,
            Math.max(1, Math.min(timeout, left() - (phase === 'verify' ? 0 : driver.reserve ?? 0))),
            signal
          );
          check(left() > 0, 'timeout');
          item.result = result;
          item.status = result.status;
          const key = keyOf(item);
          if (key && phase !== 'verify' && result.status === 'candidate') {
            const prior = state.attempts.find(
              (a) => a !== item && a.phase !== 'verify' && a.status === 'candidate' && keyOf(a) === key
            );
            if (prior) item.duplicateOf = prior.probe.id;
          }
          state.failures = result.status === 'blocked' ? state.failures + 1 : 0;
        } catch (error) {
          item.status = signal.aborted ? 'interrupted' : 'error';
          item.error = error.message;
          state.failures++;
        }
        item.ended = iso(Date.now());
        console.log(item.ended, probe.id, item.status);
        checkpoint('running');
        try {
          check(revision(repo) === base, 'Changed HEAD');
        } catch {
          checkpoint('drift');
          break;
        }
      }
    } catch (error) {
      checkpoint('invalid');
      throw error;
    }
    return state;
  } finally {
    unlinkSync(lock);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => controller.abort());
  try {
    if (process.argv.includes('--help')) {
      console.log(
        'Usage: hunt.mjs --hours N --repo ROOT --model ID --out DIR (--auto [--leads FILE] [--worker EXEC] | --plan FILE --worker EXEC) [--max CALLS] [--replay TRUSTED_EXEC] [--pace SECONDS] [--timeout SECONDS] [--expand] [--resume] [--previous DIR [--triage FILE]] [--verify] [--reserve SECONDS] [--tokens N] [--max-turns N]\n       hunt.mjs survey ROOT [LEADS_JSON]\n       hunt.mjs workflows ROOT [LEADS_JSON]\n       hunt.mjs status DIR\n       hunt.mjs carry PREVIOUS_DIR [TRIAGE_JSON]'
      );
    } else if (process.argv[2] === 'workflows') {
      const rows = workflowPlan(inventory(process.argv[3], process.argv[4] ? read(process.argv[4]) : []));
      console.log(JSON.stringify(rows.length ? planFrom(rows) : [], null, 2));
    } else if (process.argv[2] === 'survey') {
      console.log(
        JSON.stringify(inventory(process.argv[3], process.argv[4] ? read(process.argv[4]) : []), null, 2)
      );
    } else if (process.argv[2] === 'carry') {
      const [, , , previous, triage] = process.argv;
      console.log(
        JSON.stringify(carry(read(join(previous, 'state.json')), triage ? read(triage) : {}), null, 2)
      );
    } else if (process.argv[2] === 'status') {
      console.log(JSON.stringify(summary(read(join(process.argv[3], 'state.json'))), null, 2));
    } else {
      const state = await run(settings(process.argv.slice(2)), controller.signal);
      console.log(JSON.stringify(summary(state), null, 2));
      process.exitCode =
        state.stop === 'interrupted'
          ? 130
          : ['errors', 'drift', 'turns', 'unmetered'].includes(state.stop)
          ? 1
          : [...state.attempts, ...state.replays].some((a) =>
              ['error', 'interrupted', 'blocked', 'inconclusive'].includes(a.status)
            )
          ? 3
          : 0;
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid input JSON' : error.message);
    process.exitCode = 2;
  }
}
