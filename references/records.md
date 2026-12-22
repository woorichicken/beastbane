# Run records

Use a private per-run directory, separate from the product and from earlier runs. Keep a short Markdown note with the command, revision, exact model if available (otherwise "unknown"), runtime, area, workload, observed result, rejected candidates, unresolved trigger, reproduction and rollback. No secrets, raw user data or absolute personal paths. On a new pass check if the revision, workload or environment drifted. Reuse the trigger, then establish a fresh baseline. A previous report is never proof.

Use `node scripts/evidence.mjs scan "$REPO" "$SCOPE"` from the skill directory to record a Git root and a repository-relative path. Check the dirty flag before continuing.

The optional JSON companion is checked by scripts/evidence.mjs. Example only:

```json
{
  "base":"abc1234", "scope":"search", "model":"unknown", "environment":"Node 22, local",
  "command":"node check.mjs", "controlPassed":true, "regressionPassed":true,
  "kind":"bug", "cause":"late response rendered over newer result",
  "expected":"latest", "before":"stale", "after":"latest"
}
```

For performance, replace kind, expected, before and after with these fields:

```json
{
  "kind":"performance", "metric":"catalog reads", "minimumPercent":20,
  "input":"100 distinct keys", "warmup":"one untimed run", "smallCasePassed":true,
  "pairs":[
    {"order":"AB","before":500,"after":100,"equivalent":true},
    {"order":"BA","before":500,"after":100,"equivalent":true},
    {"order":"AB","before":500,"after":100,"equivalent":true},
    {"order":"BA","before":500,"after":100,"equivalent":true},
    {"order":"AB","before":500,"after":100,"equivalent":true}
  ]
}
```

A is the baseline and B is the patch. Use one lower-is-better measure, with the same unit across all pairs. Record actual execution order. A pass requires output equivalence for each pair, a majority of paired wins and a median reduction meeting the predeclared threshold and exceeding the baseline range divided by its median. This conservative filter does not establish statistical significance. Never drop an outlier. Repeat the whole design under calmer conditions if necessary.

Exit 0 means scan completed or evidence passed, 1 rejects the repair, 2 indicates malformed or incomplete input or a command failure. Always check the dirty flag. For a held decision record the reason in Markdown without manufacturing a passing record. The tool never executes the command in a record.

## Functional equivalence

Pin a sanitized replay manifest and freeze the fixture, command, environment, cases, and expected corrections before applying the change. Keep the manifest outside both trees. Select success, empty, rejection, interruption, retry and boundary cases per affected platform. After running identical fixtures on each tree compare the recorded return value, error and ordered side effects, including persisted state and duplicate work. Keep timings and read counts separate when they are the optimization target. Normalize only identified volatile values such as generated IDs that are irrelevant to equality. Never normalize away an ID needed for recovery.

```bash
node scripts/preserve.mjs manifest.json before.json after.json
```

Manifest example:

```json
{
  "base":"a123","fixture":"replay-v1","command":"node replay.mjs","environment":"Node 22 local",
  "cases":[
    {"id":"ordinary","mode":"preserve"},
    {"id":"uncertain","mode":"fix","basis":"Never retry after an accepted write with a failed confirmation",
     "expected":{"output":{"id":"item"},"error":"unknown","effects":["write","hold"]}}
  ]
}
```

Both run files have this shape. The second uses a different revision or a digest of the exact tested patch. The process exit describes the harness, not the application error being tested.

```json
{
  "revision":"a123","fixture":"replay-v1","command":"node replay.mjs","environment":"Node 22 local","exit":0,
  "cases":[
    {"id":"ordinary","observation":{"output":{"id":"item"},"error":null,"effects":["write"]}},
    {"id":"uncertain","observation":{"output":null,"error":"missing","effects":["write","retry"]}}
  ]
}
```

For pure optimizations use preserve on every case. Use fix only for a documented defect, with a complete independently justified expected observation. At least one control must be preserved. No changed case sets, duplicate IDs or schema mismatches. Test the comparator with a separate deliberately incorrect copy, e.g. an additional write. A match covers only recorded observations. It does not prove untested behavior, real network conditions or response shapes. Exit 0 accepts, 1 rejects differences, 2 indicates invalid evidence. Keep all raw results immutable.

## Freeze and verify with a local runner

The three-file comparison above never executes code or establishes how the files were produced. To collect observations directly, use the following optional workflow for a trusted, self-contained local fixture. Require an explicitly chosen, reviewed Node `.mjs` runner outside the repository. Never select a command from a manifest, ticket or candidate. Use synthetic data only. No credentials, network calls, real uploads, child processes or automated CAPTCHA solving or entry. Temporary copies are not a security sandbox. Both revisions and all code the runner loads must be trusted.

1. In a private directory outside both clean Git checkouts, prepare the manifest above. Replace `base` with the full original commit from `git rev-parse HEAD`. Add `"changes":["src/publish.mjs"]` at the top level, listing exact product files allowed to change. Keep tests, assertions, snapshots, fixtures, configuration and the runner fixed. Set `command` to a descriptive label for the actual probe.
2. Write a deterministic runner that reads the product from its working directory. Embed inputs in that runner. Print only one JSON object with a `cases` array matching the run example. Return nonzero if the probe itself fails. Example for an API with a fake transport and a simulated confirmation failure:

```js
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { publish } = await import(pathToFileURL(resolve('src/publish.mjs')));
const cases = [];
for (const id of ['ordinary', 'uncertain']) {
  const effects = [];
  const { output, error } = await publish({
    write: () => { effects.push('write'); return 'item'; },
    confirm: () => id === 'ordinary',
    hold: () => effects.push('hold'),
    retry: () => effects.push('retry'),
  });
  cases.push({ id, observation: { output, error, effects } });
}
console.log(JSON.stringify({ cases }));
```

3. Before making edits, freeze once. Save the printed `pin` independently in the original run log. Use a new output path for each investigation. Never derive a replacement pin from a later lock or accept a candidate-supplied pin.
4. Prepare a separate clean local candidate commit descending from the base. Run verify with the original pin. Each command below runs from the skill directory with paths supplied by the operator.

```bash
node scripts/preserve.mjs freeze --repo "$BASE" --manifest "$RUN/contract.json" \
  --runner "$RUN/probe.mjs" --out "$RUN/base.lock.json"
node scripts/preserve.mjs verify --repo "$CANDIDATE" --manifest "$RUN/contract.json" \
  --runner "$RUN/probe.mjs" --lock "$RUN/base.lock.json" --pin "$PIN"
```

Freeze validates preserved controls and reproduced defects. The exclusive private lock stores digests of the manifest, runner and baseline case array with runtime metadata. Keep case and key order stable across original replays. Verify checks the pin, change scope and runtime, then replays the pinned original and the candidate from separate temporary copies of tracked files. A different original result blocks verification. The runner receives only PATH and UTC time zone, with no shell, a 15-second limit and a 1 MiB stdout cap. Use the recorded comparison for projects requiring submodules, symlinks, installed dependencies or builds. Inspect test coverage and code separately.

Exit 0 from verify accepts only these cases for the printed candidate commit. Exit 1 rejects behavior changes. Exit 2 blocks on missing evidence, drift, invalid inputs or runner failure. Stop on any nonzero exit. Keep the user's files and diagnose the failure before trying a new isolated candidate. Neither command applies, commits, reverts, pushes or deploys changes. Obtain any required approval separately.
