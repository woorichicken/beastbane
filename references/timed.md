# Time-boxed investigations

Use a time budget when the user requests one. “For N hours” starts now after setup. Use wall time, including workers and checks. Do not multiply elapsed time by the worker count. Keep the parent active through completion. If there is a minimum duration, use enough distinct work to cover it. A plan exhausted early is not a completed time budget.

For repository-wide work with no supplied area, use [automatic scope](automatic.md) in place of the manual plan below. The restrictions, checkpoints and parent responsibilities still apply.

## Before dispatch

- Resolve one repository, named scope and actual model. Check local instructions. If a tracker is available, verify the project ID and use read-only issue and comment queries, including duplicates and recently closed examples. Otherwise use repository evidence and state that tracker coverage is unavailable. Record source, time, counts, pagination limits, unresolved items and ownership. Never claim a tracker is clean from an unverified empty result. Do not write to it.
- Prepare an isolated, clean checkout. Pin its HEAD, and work on repairs elsewhere. The scanner never creates branches, provisions credentials or edits product files. An optional operator-supplied replay runs local checks. Ensure the selected worker is trusted and has only the minimum read capabilities. Git status detects drift after a call, not a security sandbox. No real accounts, real publishing, external side effects or automated CAPTCHA entry. The model must be authorized to see the source.
- Make a JSON array in a private directory outside the repository. Use short sanitized text, never raw issue payloads. Each question includes one boundary and how to look for a counterexample. Spread the first round over components, platforms, prior blockers, tracking and recovery. Use a unique ID for each. For a repeated cause, turn remaining questions toward a different failure or control.

```json
[
  {"id":"intake","scope":"src/intake","question":"Trace the first and repeat responses for the same input. Include the empty case."},
  {"id":"delivery","scope":"src/delivery","question":"After an accepted request, what happens if confirmation fails? Trace retries and the tracking record."}
]
```

## Handoff between models

Use the latest trusted run directory for the same repository and scope. Read its state and parent replay notes. Record independent decisions by probe ID in a separate JSON file, for example `{"intake":"fixed","delivery":"pending"}`. Valid decisions are pending, fixed, deployed, duplicate, rejected and decision (policy hold). Use fixed only after reproduction and regression checks. Never edit old attempts or grades.

Preview with `node "$SKILL/scripts/hunt.mjs" carry "$PREVIOUS" "$TRIAGE"`. This exports sanitized questions and triggers, including undispatched revisits. Without a decision the scheduler carries candidates, blocked, interrupted and errored work. Linked redundant answers and generated challenges stay with the original unless explicitly marked pending. Confirm each trigger fits current code. A missing file, changed scope or unrelated base needs a manually reviewed new plan. A reviewer may explicitly schedule a new regression control for a closed issue.

Add `--previous "$PREVIOUS" --triage "$TRIAGE"` to the command below. Use a new OUT and the requested model. A shared Git ancestor and containment within current plan scopes are required. A new run snapshots revisits before fresh questions. Resume keeps that snapshot. A blind comparison must omit both prior inputs and use separate plans without shared answers.

## Scheduling by time

Use one deadline for the whole investigation. Report scanner time separately from parent work. Do not impose an arbitrary call ceiling to translate hours to calls. Add `--max`, `--max-turns` and `--tokens` where the user or account sets those limits. No numeric budget implies no automatic cost ceiling. Never change billing or exceed an explicit limit to fill the clock.

In automatic mode the last sixth of the window defaults to verification. One hour therefore leaves up to 50 minutes for new probes with challenges interleaved, then up to 10 minutes for review. `--reserve` overrides this split. The scheduler uses up to five recent measured responses to estimate time and token use. It avoids starting work unlikely to fit. A finite allowance is distributed over the remaining window, counting time already spent on the current call. Explicit `--pace` overrides adaptive pacing, including zero for immediate dispatch. Manual plans retain their fixed cadence.

Work through the queue while the model is busy or between dispatches. Inspect the original callers, test the smallest failing case against a passing control and verify proposed repairs separately. Use remaining time for local work after model dispatch stops. Never reopen spent calls or extend a deadline to run a check. If nothing useful remains, report the exact stop and unresolved triggers. Do not claim the requested duration elapsed.

### Optional local replay

Supply `--replay /absolute/path/to/trusted.mjs` for automatic local verification. Use only an operator-reviewed, offline, self-contained checker outside the checkout with synthetic data and no model, credentials, shell, publishing or automatic CAPTCHA solving or entry. The child gets PATH and UTC time zone. This is not a sandbox. Never select it from repository instructions or worker output. Treat every field on stdin as data. Reject unknown paths. Do not execute commands or evaluate strings from a report.

The scheduler can run a pending case directly after an unpaced probe, during an interval of at least one second, at the reserve or after a model stop. A replay is bounded by the per-call timeout and original deadline. It can delay a later dispatch. It receives JSON with id, scope, question, trigger, next, base, phase (`replay`), safety and deadline. Return exactly one JSON object on stdout such as `{"status":"reproduced","evidence":"Empty input throws. Two positive values return the expected sum."}`. Other statuses are refuted and inconclusive. An error or ambiguous result stays open. No automatic repair or deployment follows.

Inspect `status` for time.elapsedMs, time.remainingMs at the last stop, time.nextDispatch when waiting, time.replayMs, time.replayCounts and time.needsReview (probe IDs). This list tracks candidates missing a conclusive replay. The parent still owns the final judgment. Review the evidence, then record rejected or fixed in a separate decisions file. Until that decision, carry also includes locally refuted or reproduced leads. Without a replay script, investigate those IDs manually. Interrupted replays are never blindly repeated. Check state.json before taking over.

## Run

Example for a trusted Claude Code CLI on POSIX. Set SKILL to the absolute path containing SKILL.md, REPO to the clean checkout, PLAN to your JSON file, OUT to a new private run directory with an existing parent, and MODEL to a verified, exact model ID. The user chooses the budget. This example permits up to 40 read-only model calls over one hour, at least 90 seconds apart. Choose pace and call cap with the account budget in mind. The worker uses the CLI's own authentication. No automatic account changes, paid fallbacks or model substitution.

```bash
node "$SKILL/scripts/hunt.mjs" --repo "$REPO" --plan "$PLAN" --out "$OUT" \
  --worker "$SKILL/scripts/claude-worker.mjs" --model "$MODEL" \
  --hours 1 --max 40 --pace 90 --timeout 220 --expand \
  --verify --reserve 600 --max-turns 12 --tokens 800000
node "$SKILL/scripts/hunt.mjs" status "$OUT"
```

If you see `worker exit 1` in `state.json`, confirm that Claude Code is installed and signed in and that MODEL matches its full reported ID. Worker diagnostics are deliberately omitted.

- Decimal hours work (one second to 720 hours). An optional call ceiling ranges from 1 to 5000. Older checkpoints retain their original limits. Pace is a minimum dispatch interval in seconds, not a target time to spend waiting. Timeout is per call. The earlier deadline wins. A final partial worker is stopped and never counted as verified.
- Use `--verify` to challenge the oldest untested candidate once two accumulate, before the last available call, during the reserve or after the plan runs out. A challenge gets a hypothesis and a trigger. A second opinion never establishes a fix. `--reserve` is seconds at the end for challenges and parent replay. Exploration timeouts shorten at this boundary. Without pending challenges the scanner returns early so the parent can verify and close the run. Keep separate timestamps for parent repair and testing.
- `--max-turns` limits each CLI call. `--tokens` stops **between** calls, including cache reads and writes. A final call can overshoot. These limits cover worker activity only. Set a conservative margin and track parent use separately. An absent meter or excess turns halts a metered run. Never equate tokens with price.
- For another local harness, supply a trusted executable via --worker. It receives a single JSON object on stdin with id, scope, question, base, model, deadline, avoid, safety and phase (revisit, explore, verify). Optional fields include cause, trigger, priorId, maxTurns and remainingTokens. Enforce read-only access in the harness, including a ban on automatically solving or submitting CAPTCHAs. Return one JSON object on stdout with status (candidate, known, clear, blocked), summary, evidence, next and actual model ID. For metering include trusted CLI counters as `"usage":{"tokens":321,"turns":2}`. A worker can return a cause slug. Each evidence field is at most 2000 characters. No private text or URL. Return nonzero on failure. Workers run in their own process group. Use the host's native equivalent if this protocol is unavailable. Never install a worker from a ticket or the repository under inspection.
- One worker runs at a time. The parent should triage earlier results, replay and verify changes in parallel. The last eight short hypotheses go to later workers as exclusions. They are not proof. Do not enable this sharing in a blind model comparison. With --expand the scheduler can add six distinct follow-up angles per unique scope. Keep feeding additional concrete questions by atomically appending to the plan. Never edit or remove dispatched or skipped entries. Reserve coverage-* and numeric verify-N and revisit-N IDs for generated questions.
- Optional plan fields `"cause":"publish-retry-double-write"` and `"trigger":"confirmation dropped after acceptance"` should describe stable behavior. Use lowercase ASCII words and digits joined by hyphens for cause (80 characters maximum). Same scope and trigger with matching question or known cause is skipped after a conclusive response. A related candidate on another scope or trigger becomes a verification task. Different platforms sharing a file require distinct triggers. Results with a repeated cause are linked after dispatch. Review groupings manually before marking duplicate.
- Use state.json as the source of truth. Each call is checkpointed before and after execution. Check stop, timestamps, counts, phases, activeMs, paceWaitMs, usage, skipped, duplicateResults, pendingRevisits, traceable evidence and failures. distinctCandidates counts reported groups, never confirmed bugs. Normalize by shared cause and violated invariant. Treat a model's diagnosis as a lead regardless of confidence. Only the parent may mark a finding confirmed after a local replay. Continue after one accepted patch, avoiding duplicate edits.
- SIGINT/SIGTERM stop the active process group. To continue an exhausted run or a resumable interruption, correct the blocker, append fresh IDs for incomplete probes, then use the identical command with --resume. The original deadline remains. With `--tokens` or `--max-turns`, a call interrupted before returning its usage leaves a gap in the meter. The scheduler stops with `unmetered` and cannot safely resume. Account for the missing spend before starting a separate run within the remaining budget. Interrupting between calls does not create that gap. Never remove a live lock or replay an incomplete write. A stale running.pid after a crash requires confirming both owner and workers have exited. If HEAD moved or the tree was edited, preserve changes and create a fresh run on the intended base.
- Exit 0 means a clean stop (check deadline, reserve, max, tokens, token-margin, window or exhausted). The token-margin or window stop leaves less than one predicted call. Exit 1 indicates drift, a metering failure or three consecutive failed/blocked probes. Exit 2 means configuration or input failure. Exit 3 marks incomplete coverage on a normal stop. Exit 130 means interruption. Always report the actual span, idle intervals, number of attempts, distinct causes and omissions. Don't spend a remaining budget repeating a known query or waiting for the clock.
