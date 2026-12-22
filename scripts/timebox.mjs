// A run has one wall-clock deadline. Only explicit account limits restrict call count.
export function budget(state, remaining, usage) {
  const { driver, attempts } = state;
  const last = attempts.at(-1);
  if ((driver.tokens || driver.maxTurns) && usage.unknownCalls) return { stop: 'unmetered' };
  if (driver.maxTurns && last?.result?.usage?.turns > driver.maxTurns) return { stop: 'turns' };
  if (driver.tokens && usage.tokens >= driver.tokens) return { stop: 'tokens' };
  const calls = driver.max == null ? Infinity : driver.max - attempts.length;
  if (calls <= 0) return { stop: 'max' };

  // Estimate only from actual completed calls. The CLI can still exceed a token target.
  const recent = attempts.filter((a) => a.ended && a.result).slice(-5);
  const mean = (fn) =>
    recent.length ? Math.ceil(recent.reduce((sum, a) => sum + fn(a), 0) / recent.length) : 0;
  const cost = driver.clocked && driver.tokens ? mean((a) => a.result.usage.tokens) : 0;
  const byTokens = cost ? Math.floor((driver.tokens - usage.tokens) / cost) : Infinity;
  const slots = Math.min(calls, byTokens);
  if (!slots) return { stop: 'token-margin' };
  const estimate = driver.clocked
    ? Math.min(
        driver.timeout,
        Math.max(
          150,
          mean((a) => Math.max(0, Date.parse(a.ended) - Date.parse(a.started)))
        )
      )
    : 0;
  if (remaining <= estimate) return { stop: 'window' };
  return { slots, estimate };
}

export function nextDelay(state, remaining, capacity, phase) {
  const { driver, attempts } = state;
  const last = attempts.at(-1);
  if (!last) return 0;
  const untilEnd = Date.parse(state.deadline) - Date.parse(last.started);
  const elapsed = untilEnd - remaining;
  let interval = driver.pace;
  if (driver.clocked && Number.isFinite(capacity.slots)) {
    // Distribute the remaining allowance over useful time. Recompute after slow
    // responses or a restart. Leave room to finish the last expected call.
    const reserve = phase === 'verify' ? 0 : driver.reserve ?? 0;
    const span = Math.max(0, untilEnd - reserve);
    interval = Math.max(
      interval,
      Math.min(span / (capacity.slots + 1), (span - capacity.estimate) / capacity.slots)
    );
  }
  return Math.max(0, Math.ceil(interval - elapsed));
}

export function pendingChecks(state) {
  const done = new Set(
    (state.replays ?? []).filter((x) => ['reproduced', 'refuted'].includes(x.status)).map((x) => x.id)
  );
  return state.attempts.filter(
    (a) => a.status === 'candidate' && !a.duplicateOf && !a.challenge && !done.has(a.probe.id)
  );
}

export function timeline(state, now = Date.now()) {
  const end = Date.parse(state.deadline);
  const at = state.stop === 'running' ? now : Date.parse(state.updated);
  const msLeft = Math.max(0, end - at);
  const replays = state.replays ?? [];
  return {
    elapsedMs: Math.max(0, at - Date.parse(state.started)),
    remainingMs: msLeft,
    reserveMs: state.driver.reserve ?? 0,
    replayMs: replays.reduce(
      (n, r) => n + (r.ended ? Math.max(0, Date.parse(r.ended) - Date.parse(r.started)) : 0),
      0
    ),
    replayCounts: replays.reduce((counts, r) => {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
      return counts;
    }, {}),
    needsReview: pendingChecks(state).map((a) => a.probe.id),
    ...(state.nextDispatch ? { nextDispatch: state.nextDispatch } : {}),
  };
}
