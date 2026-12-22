import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budget, nextDelay, timeline, pendingChecks } from './timebox.mjs';
import { choose } from './hunt.mjs';

const start = Date.parse('2026-01-01T00:00:00Z');
const iso = (ms) => new Date(start + ms).toISOString();
const hour = 3600000;
const base = { clocked: true, pace: 0, reserve: 600000, verify: true, max: null, timeout: 300000 };
const make = (driver = {}) => ({
  attempts: [],
  started: iso(0),
  deadline: iso(hour),
  driver: { ...base, ...driver },
});
function add(state, ms = 15000, tokens = 100) {
  const i = state.attempts.length;
  const at = i * 20000;
  state.attempts.push({
    probe: { id: 'p' + i, scope: 'file.js', question: 'q' + i },
    phase: 'explore',
    status: 'candidate',
    started: iso(at),
    ended: iso(at + ms),
    result: { summary: 'defect', next: 'try case', usage: { tokens, turns: 2 } },
  });
}
const usage = { unknownCalls: 0, tokens: 100 };
test('24 fast probes do not stop an hour without an explicit call budget', () => {
  const state = make();
  for (let n = 0; n < 65; n++) add(state);
  const remaining = hour - 1300000;
  const cap = budget(state, remaining, { ...usage, tokens: 6500 });
  assert.equal(cap.slots, Infinity);
  assert.equal(nextDelay(state, remaining, cap, 'explore'), 0);
  assert.equal(cap.estimate, 15000);
  assert.equal(budget({ ...state, driver: { ...base, max: 24 } }, remaining, usage).stop, 'max');
});
test('finite calls are spread over time, slow calls consume their own interval', () => {
  const state = make({ max: 24 });
  add(state);
  const cap = budget(state, hour - 15000, usage);
  assert.equal(cap.slots, 23);
  assert.equal(nextDelay(state, hour - 15000, cap, 'explore'), 110000);
  assert.equal(nextDelay(state, hour - 15000, cap, 'verify'), 135000);
  assert.equal(nextDelay(state, hour - 190000, cap, 'explore'), 0);
});
test('token and call limits compete, telemetry errors cannot enable more calls', () => {
  const state = make({ max: 24, tokens: 600 });
  add(state);
  const cap = budget(state, hour - 15000, usage);
  assert.equal(cap.slots, 5);
  assert.equal(nextDelay(state, hour - 15000, cap, 'explore'), 485000);
  assert.equal(budget(state, hour - 15000, { ...usage, tokens: 510 }).stop, 'token-margin');
  assert.equal(budget(state, hour - 15000, { ...usage, tokens: 600 }).stop, 'tokens');
  assert.equal(budget(state, hour - 15000, { ...usage, unknownCalls: 1 }).stop, 'unmetered');
});
test('forecast uses only the most recent five successful calls and protects the reserve', () => {
  const state = make();
  add(state, 90000);
  for (let n = 0; n < 5; n++) add(state, 5000);
  state.attempts.push({ probe: { id: 'e' }, status: 'error', started: iso(80000), ended: iso(120000) });
  const cap = budget(state, 604000, usage);
  assert.equal(cap.estimate, 5000);
  assert.equal(budget(state, 4000, usage).stop, 'window');
  assert.equal(choose(state, [], 604000 - cap.estimate).phase, 'verify');
});
test('local evidence does not count as a new bug or a model call', () => {
  const state = make();
  add(state);
  add(state);
  state.replays = [
    { id: 'p0', status: 'refuted', started: iso(45000), ended: iso(50000) },
    { id: 'p1', status: 'inconclusive', started: iso(50000), ended: iso(55000) },
  ];
  state.updated = iso(55000);
  state.stop = 'max';
  assert.deepEqual(
    pendingChecks(state).map((a) => a.probe.id),
    ['p1']
  );
  assert.equal(choose(state, [], 5500).parent, 'p1');
  assert.deepEqual(timeline(state).replayCounts, { refuted: 1, inconclusive: 1 });
  assert.equal(timeline(state).replayMs, 10000);
  assert.equal(timeline(state).elapsedMs, 55000);
  assert.equal(timeline(state).remainingMs, hour - 55000);
});
