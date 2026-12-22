# Usability, unnecessary steps and automation

Start with a user goal and a clear end state. Try the existing shortcut and the documented route. Read relevant tickets and their comments, including prior decisions, then check the behavior locally with synthetic data. Keep active work owned by others separate. Code alone yields a hypothesis.

## Pick a first pass

From the skill folder, with a clean, authorized Git checkout, run:

Set `REPO` to the absolute path of the clean Git checkout and `RUN` to an existing private directory outside it. Use a fresh directory for each review.

```bash
node scripts/hunt.mjs workflows "$REPO" > "$RUN/plan.json"
```

Optionally pass a second path with [mapped tracker leads](automatic.md). The planner selects up to one source per lens by repository evidence and filename. It excludes recognized build helpers from the workflow lanes while keeping technical checks available. It does not guess missing screens. Check the proposed entry points against actual routes, then follow callers and tests. If the list is empty or incomplete, map the missing user journey by hand. Run a single pass by default. Only use the [timed scheduler](timed.md) for a requested duration. Automatic timed runs include these lenses in relevant questions.

1. **Usability.** Does a person know what happened and what they can actually do? Try empty, slow, denied and interrupted states. Check keyboard focus, touch, reader labels, visible controls and the state after returning. Prefer specific observed barriers over taste.
2. **Steps.** Count deliberate actions from the same starting state until the same outcome. One continuous entry counts once. Include navigation, repeated selection and recovery. Record retries and hidden prerequisites. A failed path has no comparable completion count. Preserve review, permission, destructive confirmation, manual recovery and undo.
3. **Automation.** Identify the trigger, owner and prerequisite for each repeated manual correction. Prefer preventing a wrong automatic choice. Check a normal run, an ambiguous input, a repeated trigger, cancellation and recovery. If the target is uncertain, leave state unchanged. Never introduce automatic external writes, account changes or approval bypass. Never solve or enter CAPTCHAs automatically.

Report each as observed, unverified, already supported or held. One observation can inform multiple lenses. Use status.workflowChecks to audit first-pass assignments by lens. Count the underlying issue once. Confirm the repair with the same fixture, outcome, side effects and named controls. Follow local approval requirements.

## Check the evidence

Use `node scripts/evidence.mjs judge "$RUN/workflow.json"` on a pair of distinct saved observations. Example with synthetic values:

```json
{
  "kind":"workflow", "workflow":"steps", "goal":"open the selected draft",
  "scope":"draft picker", "base":"abc1234", "model":"unknown",
  "environment":"isolated desktop", "command":"node check-picker.mjs", "cause":"duplicate selection",
  "before":{"completed":true,"actions":["open","pick","pick","confirm-open"],"obstacles":["reentry"],"proof":"baseline.json"},
  "after":{"completed":true,"actions":["open","pick","confirm-open"],"obstacles":[],"proof":"candidate.json"},
  "requiredActions":["confirm-open"], "outcomeVerified":true,"effectsPreserved":true,
  "controlPassed":true,"regressionPassed":true
}
```

Use stable lowercase hyphenated labels and repeat each occurrence. Record required actions before editing. Preserve their order and multiplicity. Prefix reviews and confirmations with review, confirm, approve, authorize, permission or consent. Use an empty requiredActions list only if none exist. Unexpected new obstacles or additional actions block acceptance. Steps requires fewer actions on two completed paths. Usability requires a newly completed goal or an observed barrier removed. Automation additionally requires manualFallback, ambiguousInputSafe, repeatSafe and noExternalAction all true and a measured benefit. Pass only when these assertions were tested.

The checker validates declarations, not the referenced files. Inspect raw evidence separately. Pair with [functional replay](records.md) for persisted state, outputs and effects. Do not manufacture an after record for a proposal. Exit 0 accepts the supplied comparison, 1 rejects it and 2 indicates invalid input.
