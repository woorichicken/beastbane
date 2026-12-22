// Inventory is local. Never return source, history messages or raw ticket text to a worker.
import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, dirname, basename, extname, relative } from 'node:path';

const code = /\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|rb|php|cs|swift|scala|c|cpp|h|dart|exs?|lua)$/i;
const testPath = /(^|[\/._-])(?:e2e|__tests__|tests?|specs?|fixtures?|mocks?|stories|bench)(?:[\/._-]|$)/i;
const excluded =
  /(^|\/)(?:\.|node_modules\/|vendor\/|dist\/|build\/|generated\/|coverage\/|docs\/|third_party\/)|(?:^|[._\/-])(?:env|secrets?|credentials?|private[-_]?key|generated|config|min|snapshots?|lock|passwords?|tokens?)(?:[.\/_-]|$)|\.d\.[cm]?ts$/i;
const safe = (p) =>
  p.length <= 300 &&
  /^[\p{L}\p{N}_.+()@\[\] /-]+$/u.test(p) &&
  !p.includes('..') &&
  !/(?:ghp_|(?<![a-z0-9])sk-|AKIA)[\w-]{16,}/i.test(p);
const stem = (p) =>
  basename(p, extname(p))
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/(?:^|[._-])(?:test|spec|integration|unit|e2e)(?=[._-]|$)/g, '')
    .replace(/[^a-z0-9가-힣]/g, '');
const axes = [
  [
    'state',
    /queue|cancel|retry|transaction|reconcil|claim|workflow|recover|schedule|job|dispatch|persist|ledger/i,
    'Trace transitions under cancellation, retries and partial completion. Compare stored state with what a subsequent request sees.',
  ],
  [
    'interaction',
    /screen|component|view|form|editor|page|dialog|\.tsx$|\.vue$/i,
    'Trace what users see after an error, rapid navigation or a late response. Check one normal interaction too.',
  ],
  [
    'performance',
    /list|query|search|analytics|feed|index|collect|report|batch|cache|fetch|load/i,
    'Check repeated calls, reads or scans as input grows. Propose a deterministic count and exact output comparison.',
  ],
  [
    'contract',
    /contract|schema|validat|policy|parser|convert|format|status|types/i,
    'Compare the contract with one consumer. Check missing, duplicate and boundary inputs and recovery.',
  ],
  [
    'integration',
    /route|client|cli|adapter|provider|api|upload|import|export|sync/i,
    'Follow a caller through a partial response or interrupted operation. Check propagation of errors, state and effects.',
  ],
  [
    'behavior',
    /.*/,
    'Trace the main user-visible behavior and a boundary input against tests and documented intent.',
  ],
];
const workflows = [
  [
    'automation',
    /sync|detect|watch|restore|recover|poll|monitor|schedule|automation|autofill|import|notify|retry/i,
    'Find one repeated manual recovery or unsafe automatic choice. Identify a trustworthy trigger, conditions for doing nothing and a manual fallback. Do not propose automatic external actions, data loss, permissions or bypassing confirmation.',
  ],
  [
    'steps',
    /wizard|picker|dialog|menu|search|switch|select|setup|onboard|command|shortcut|navigation|toolbar|settings|sidebar/i,
    'Trace one user goal from entry to completion. Identify an unnecessary input, navigation or repeated choice. Check shortcuts and alternatives before claiming saved steps. Keep review, consent, cancel and undo.',
  ],
  [
    'usability',
    /chat|screen|panel|view|form|editor|page|window|composer|toast|empty|error|status|\.tsx$|\.vue$|\.svelte$/i,
    'Trace one user-visible goal. Look for an unclear next action, lost input, inaccessible focus or misleading empty/error state. Give a failing trigger and the expected recovery without losing work.',
  ],
];

function workflowFor(scope) {
  if (
    /^(?:scripts|tools|build)\//i.test(scope) &&
    /(?:^|[-_.\/])(?:ci|prebuilds?|postinstall|rollup|webpack|lint|packaging|build)(?:$|[-_.\/])/i.test(scope)
  )
    return null;
  const name = basename(scope);
  const hint = /^index[.]/i.test(name) ? basename(dirname(scope)) : name;
  return workflows.find(([, pattern]) => pattern.test(hint))?.[0] ?? null;
}

function workflowQuestion(name) {
  return workflows.find(([id]) => name === id)?.[2];
}

// A bounded, read-only first pass. The parent traces callers and measures the
// interaction separately. A missing surface never becomes a made-up finding.
export function workflowPlan(report) {
  return workflows.flatMap(([name]) => {
    const row = report.ranking.find((r) => r.workflow === name && !r.signals.reexports);
    if (!row) return [];
    return [
      {
        id: 'workflow-' + name,
        scope: row.scope,
        question:
          workflowQuestion(name) +
          ' Report one source-backed hypothesis or clear. Never invent UI observations, time or counts.',
      },
    ];
  });
}

function group(file) {
  const parts = file.split('/');
  const size =
    /^(?:apps|packages|services|libs|modules|crates)$/.test(parts[0]) && parts.length > 2
      ? 2
      : parts.length > 1
      ? 1
      : 0;
  return parts.slice(0, size).join('/') || '.';
}
function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}
// A re-export index rarely contains the implementation a single-file probe needs.
// Keep it eligible for explicit leads and repos where it is the only candidate.
function reexportsOnly(root, scope) {
  if (!/(^|\/)index\.[cm]?[jt]sx?$/i.test(scope)) return false;
  const file = join(root, scope);
  if (
    relative(root, realpathSync(file)) !== scope ||
    !lstatSync(file).isFile() ||
    lstatSync(file).size > 64000
  )
    return false;
  const src = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  return (
    /\bexport\b/.test(src) &&
    !src.replace(/\bexport\s+(?:type\s+)?(?:\*|\{[^{}]*\})\s*from\s*['"][^'"\r\n]+['"]\s*;?/g, '').trim()
  );
}

export function inventory(repo, leads = []) {
  const root = realpathSync(repo);
  if (git(root, 'rev-parse', '--show-prefix').trim() || git(root, 'status', '--porcelain').trim())
    throw Error('Survey needs a clean Git root');
  const paths = git(root, 'ls-files', '--stage', '-z')
    .split('\0')
    .flatMap((row) => (/^100(?:644|755) /.test(row) ? [row.slice(row.indexOf('\t') + 1)] : []));
  const source = paths.filter((p) => code.test(p) && safe(p) && !excluded.test(p));
  const files = source.filter((p) => !testPath.test(p));
  if (!files.length) throw Error('No eligible source files. Use a reviewed manual plan.');
  const tracked = new Set(files);
  if (
    !Array.isArray(leads) ||
    leads.some((x) => !x || !tracked.has(x.scope) || !['open', 'review', 'recent'].includes(x.status))
  )
    throw Error('Use only eligible tracked source paths with open, review or recent status');
  const links = new Map();
  for (const { scope, status } of leads)
    links.set(scope, Math.max(links.get(scope) || 0, { open: 12, review: 7, recent: 3 }[status]));
  const history = git(root, 'log', '-40', '--no-merges', '--format=', '--name-only', '-z', 'HEAD').split(
    '\0'
  );
  const churn = new Map();
  for (const p of history) if (tracked.has(p)) churn.set(p, (churn.get(p) || 0) + 1);
  const tests = new Set(source.filter((p) => testPath.test(p)).map((p) => group(p) + '/' + stem(p)));
  const known = new Set();
  for (const p of paths.filter((p) => /^(docs\/)?(found-defects|known-issues|bugs)\.md$/i.test(p))) {
    const f = join(root, p);
    if (relative(root, realpathSync(f)) !== p || !lstatSync(f).isFile() || lstatSync(f).size > 512000)
      continue;
    for (const [, ref] of readFileSync(f, 'utf8').matchAll(/`([^`\n]{1,300})`/g)) {
      const name = ref.replace(/:\d+(-\d+)?$/, '');
      if (tracked.has(name)) known.add(name);
    }
  }
  const ranking = files
    .map((scope) => {
      const area = group(scope),
        dir = dirname(scope);
      const [axis] = axes.find(([, pattern]) => pattern.test(scope));
      const signals = {
        tracker: links.get(scope) || 0,
        documented: known.has(scope) ? 6 : 0,
        recent: Math.min(6, churn.get(scope) || 0),
        noMatchingTest: tests.has(area + '/' + stem(scope)) ? 0 : 2,
        reexports: !links.has(scope) && reexportsOnly(root, scope) ? -20 : 0,
        impact: axis === 'state' ? 4 : axis === 'behavior' ? 0 : 2,
      };
      const score = Object.values(signals).reduce((a, b) => a + b, 0);
      return { scope, area, dir, axis, score, signals, workflow: workflowFor(scope) };
    })
    .sort((a, b) => b.score - a.score || a.scope.localeCompare(b.scope, 'en'));
  const areas = [...new Set(ranking.map((x) => x.area))];
  const base = git(root, 'rev-parse', 'HEAD').trim();
  return {
    base,
    tracked: paths.length,
    eligible: ranking.length,
    areas,
    tests: source.length - files.length,
    linked: links.size,
    documented: known.size,
    ranking,
  };
}

export function proposals(report) {
  return report.ranking.map(({ scope, axis, signals, workflow }, n) => {
    const lens = axes.find(([name]) => name === axis)[2];
    const lead =
      signals.tracker || signals.documented
        ? 'A tracker or local defect reference exists. Distinguish known behavior from a distinct overlooked cause. '
        : '';
    return {
      id: 'auto-' + (n + 1),
      scope,
      question:
        lead +
        lens +
        (workflow ? ' ' + workflowQuestion(workflow) : '') +
        ' Inspect this source. Identify the caller or test the parent should verify. Stay read-only. Report in the user language.',
    };
  });
}

// Spend one fresh probe per area before deepening. Re-evaluate after every response.
export function prioritize(report, plan, state, remaining) {
  const byPath = new Map(report.ranking.map((r) => [r.scope, r]));
  const seen = new Set(),
    areas = new Map(),
    dirs = new Set(),
    axesUsed = new Set(),
    workflowsUsed = new Set(),
    outcomes = new Map();
  for (const a of [...state.attempts, ...state.skipped]) {
    seen.add(a.probe.scope);
    const row = byPath.get(a.probe.scope);
    if (!row || a.challenge) continue;
    if (a.phase === 'explore') areas.set(row.area, (areas.get(row.area) || 0) + 1);
    dirs.add(row.dir);
    axesUsed.add(row.axis);
    if (row.workflow) workflowsUsed.add(row.workflow);
    const weight =
      a.duplicateOf || a.status === 'known'
        ? -5
        : a.status === 'candidate'
        ? 3
        : a.status === 'blocked'
        ? -3
        : a.status === 'clear'
        ? -1
        : 0;
    outcomes.set(row.area, Math.max(-8, Math.min(6, (outcomes.get(row.area) || 0) + weight)));
  }
  const tight = remaining - (state.driver.reserve || 0) < state.driver.timeout * 2;
  let best;
  for (const probe of plan) {
    if (seen.has(probe.scope)) continue;
    const row = byPath.get(probe.scope),
      count = areas.get(row.area) || 0;
    const score =
      row.score +
      (count ? 0 : 40) +
      (dirs.has(row.dir) ? 0 : 4) +
      (axesUsed.has(row.axis) ? 0 : 5) +
      (row.workflow && !workflowsUsed.has(row.workflow) ? 4 : 0) +
      (outcomes.get(row.area) || 0) -
      count * 3;
    if (!best || score > best.score)
      best = { probe, score, area: row.area, axis: row.axis, workflow: row.workflow, firstInArea: !count };
  }
  if (best) best.tight = tight;
  return best;
}
