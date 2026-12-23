---
name: beastbane
description: Revisit existing code with a fresh model to find, reproduce and fix overlooked bugs, performance problems and usability barriers. Use for “review this repo with the new model”, “hunt for regressions for an hour”, “find steps we can safely automate”, or “새 모델로 다시 훑어줘”. Supports timed and automatic investigations. Use ordinary debugging for a single known failing test.
---

# Beastbane

Start in the repository the user selected. Use the requested model, otherwise the current agent. A model change alone proves nothing. Resolve bundled scripts and references relative to this skill directory. Run project checks in an isolated checkout of the target.

A single pass runs in the current agent. It requires no session manager, prior review, external tracker or second model. Use the target repository's own instructions, history and tests. If the user requests a timed review, run the bundled scheduler directly with a trusted worker. Keep integrations optional.

## Choose the work

Pin scope, revision, runtime and model in a clean isolated checkout. Read instructions, tests and recent changes. Include issue comments when available. If a trusted prior run exists for this repository and scope, start with its unresolved triggers unless comparing models blind. Hold policy decisions. Group by failing function, condition and invariant.

- **Unspecified area**. Use [automatic scope](references/automatic.md). Cover different areas and adjust after each result. Respect explicit scope.
- **Workflow review**. Use [workflow checks](references/workflows.md) to find confusing behavior, unnecessary steps and repetitive recovery. Measure the same goal and keep confirmations intact.
- **Single pass** by default. Pick up to three plausible causes and verify one repair. Group reads and checks. Stop when evidence answers the request.
- **N hours**. Follow [timed mode](references/timed.md). Use `scripts/hunt.mjs --auto` for repository-wide work. Keep one deadline. Respect explicit limits. Use gaps and remaining time for local reproduction, repair and regression checks. Report early stops.
- **Compare models** only on request. Freeze inputs, tools, budget and revision. Withhold prior answers from both. Compare reproduced causes only.

## Prove the change

Freeze normal, boundary and target cases before editing. Show the baseline failure or cost. Exclude setup errors. For ambiguity, show conflicting outcomes and hold. Respect read-only requests.

Fix only a confirmed cause. Keep existing assertions. Rerun the reproduction, affected tests, types and relevant workflow. Compare ordered results, errors, writes, retries and persisted state. For multiple paths use Node 20+ and [run records](references/records.md). Run `scripts/preserve.mjs freeze` before changes and `verify` on an isolated candidate. Reject unexpected differences, missing proof or changed controls. Discard only your own failed patch. Inspect the diff before applying.

For a work-count target, use one small diagnostic to compare counts and exact outputs on small, boundary and representative inputs. Skip timing unless claiming latency. For timing or memory, warm up equally and alternate order over five or more pairs. Reject noise and control regressions. Retain raw data. See `scripts/evidence.mjs judge` in run records.

## Report

Lead with impact, proof and limitations in the user's language. Include commands, scope, changes, rejected causes, rollback and next trigger. Save sanitized records outside the repo.

No production actions, real uploads, secrets or automated CAPTCHA solving or entry. Pass restrictions to every helper. Ask before changing policy, permissions, billing, data models, dependencies, public interfaces or architecture. No push, PR creation, merge, deployment or tracker writes without explicit authorization.
