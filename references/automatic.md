# Choosing scope without a hand-written plan

When given a repository and no area, first read the project instructions, product map, local defects, recent changes and tests. Identify the user's main journeys, persistence boundaries and high-cost operations. Check the actual tracker and related comments through a trusted read-only connector if available. Distinguish defects from requests and ongoing work. Record what could not be accessed. Never send raw ticket text, user data or secrets to a worker. No automated CAPTCHA solving, guessing or entry.

## Preview

Run from the skill directory using Node 20+ with a clean Git root. Keep output and notes private and outside it.

Set `REPO` to the absolute path of the clean Git checkout and `RUN` to an existing private directory outside it. Use a fresh directory for each review.

```bash
node scripts/hunt.mjs survey "$REPO" > "$RUN/inventory.json"
```

The inventory lists eligible paths and score components. The optional second argument is a JSON file of sanitized tracker links. The parent maps each verified lead to an existing eligible file and passes only its scope and status. The CLI does not query accounts or trackers. Example:

```json
[{"scope":"apps/web/src/Editor.tsx","status":"open"}]
```

- Open, review and recent links contribute 12, 7 and 3 points, taking the highest per file. A path referenced in a local found-defects, known-issues or bugs Markdown file adds 6. These are leads, including potentially stale entries.
- Each touch in the last 40 non-merge commits adds a point up to 6. Absence of a matching test name in the same area adds 2. State and retry paths add 4, other recognized paths 2. A pure re-export index loses 20 without a tracker link. Names are heuristics, not measured coverage or severity.
- Automated groups are top-level directories or package names below common workspace roots. The scheduler favors unvisited groups, new directories and different checks before revisiting an area. It discounts repeated probes and known or blocked results and adjusts priority after candidate reports. Challenges never count as new discoveries.
- Only recognized tracked source extensions are considered. Generated, vendor, secret-like and test paths are filtered heuristically. Check eligibility before using a model. An inventory of paths never means every file was read. No eligible files or private subtrees requiring strict boundaries call for a reviewed manual plan.

The inventory also tags likely workflow surfaces by filename. Unvisited usability, steps and automation checks each add 4 scheduling points. Technical axes still apply. See [workflow checks](workflows.md) for a focused first pass.

## Execute

For one pass, read the top relevant source in each of up to three distinct areas and follow the main guide. For a requested duration, set HOURS to the requested budget, MODEL to the exact authorized model, and OUT to a fresh external directory. The example below sets a ceiling of 12 worker calls and 8 turns per call. Adjust these limits to fit the account before running. The built-in worker requires a trusted Claude Code CLI. Use an authorized alternative worker for other models. Keep the same model if a limit is hit.

```bash
node scripts/hunt.mjs --auto --repo "$REPO" --model "$MODEL" --hours "$HOURS" --out "$OUT" --max 12 --max-turns 8
node scripts/hunt.mjs status "$OUT"
```

Pass `--leads FILE` when mapped leads exist. Add `--previous DIR --triage FILE` for previous unresolved work. Do not supply a manual plan or expansion in automatic mode. Follow [time limits and handoff](timed.md) for duration, token accounting, resumption and exit codes. Automatic mode enables challenges and reserves the final sixth for verification unless overridden by `--reserve SECONDS`. Fresh probes first spread across areas when time permits, then interleave up to two more with a challenge. Approaching the reserve or last slot moves verification earlier. Once the initial inventory is covered the time-based scheduler can add up to six distinct angles per eligible file. The inventory and assignments stay in state.json.

Time drives automatic mode. Without an explicit call budget the clock, useful work, metering and safety stops determine when to finish. With `--max` or `--tokens`, the scheduler spreads calls over the useful window. An explicit `--pace` selects the original fixed interval behavior instead. The parent should use the intervals for tests, including when no automatic replay is configured. Never wait merely to inflate elapsed time.

Automatic workers get a focused hint. The bundled worker exposes only Read and requests one short read plus one optional follow-up in the assigned file. This is a prompt limit, not filesystem isolation. Keep a clean, authorized scan checkout. The parent inspects callers, tests, issue ownership and conflicts independently. Reproduce in an isolated checkout while scanning continues. Freeze controls, verify each repair and keep holds separate. Cap total calls and metered tokens across restarts. Never silently reset the clock or change a closed record.

Report per-area examples, unanswered questions, actual worker time, stop reason and verified changes. Distinguish a read-only challenge, local reproduction, accepted repair and deployment. Preserve earlier runs. Hand the next run a fresh decisions file linked to the original probe IDs.
