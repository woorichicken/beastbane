![Beastbane — New model. New beast. Unleash it. A horned wolf breaks its chain and stalks a tiny bug.](assets/chainbreaker.png)

# Beastbane

**New model. New beast. Unleash it.**

Beastbane is a skill for Claude Code and Codex. Give a new model a project you already know. Ask it to find a missed bug, a slow path or a frustrating workflow, then check a proposed fix against the behavior you want to keep.

[Install](#install) · [Try it](#usage) · [Run the demo](#two-patches-which-one-ships) · [Timed reviews](references/timed.md)

## What did the new model catch?

In [CLI Manager v1.60.0](https://github.com/woorichicken/CLI_manager/tree/dc5516440719abae99410ef990c8909e5dd07d9e), switching a session map from **oldest first** to **newest first** could make a direct child disappear from view.

Session A opened B and C. An older saved link also connected B to C. When the traversal visited B first, it placed C under B. The map only shows one level, so C became a count under B.

| Sort order | Direct children shown under A |
| --- | --- |
| Oldest first | C and B |
| Newest first | B, with one more session below it |

We ran three paired reviews with Opus 5.5 and 5.6 on code from nine files. Independent AI reviewers checked the reports against the actual functions without seeing model names. Across the six runs, we confirmed **seven distinct causes**.

| Reported by | Confirmed causes |
| --- | ---: |
| Opus 5.5 only | 2 |
| Both models | 1 |
| Opus 5.6 only | 4 |

Opus 5.6 found the sorting issue in **one of its three runs**. Opus 5.5 alone caught a duplicate store read when adding checklist items. Each model reported two causes consistently across all three runs. These counts describe this selection and budget.

[Reproduce the map issue and see all six runs](references/cli-manager.md) · No model or API key required for the replay.

## Two patches. Which one ships?

This separate, synthetic example tests whether a fix preserves existing behavior. Both patches keep stale search results off the screen. One breaks an unrelated search box.

![Synthetic replay of two simultaneous searches. The shared counter loses the left result. Separate counters retain both.](assets/two-searches.gif)

Try the four-case example with Node.js 20+ and Git. It needs no API key, model or package install.

```sh
git clone https://github.com/woorichicken/beastbane.git
cd beastbane
node demo/run.mjs
```

Expect `patch-a ACCEPT` and `patch-b REJECT`. Seeing both means the demo worked.

| Scenario | Original | [Patch A](demo/patch-a/lib.mjs) | [Patch B](demo/patch-b/lib.mjs) |
| --- | --- | --- | --- |
| One ordinary search | Pass | Pass | Pass |
| A slow older result arrives last | Fail | Pass | Pass |
| An older result arrives after the newest request fails | Fail | Pass | Pass |
| Two search boxes work independently | Pass | Pass | Fail |
| **Verdict** | Baseline | **Accept** | **Reject** |

<details>
<summary>What went wrong?</summary>

Patch A gives each search box a request counter. Patch B shares one across both boxes. Starting a search on the right can silently suppress the result on the left.

We deliberately built B as a negative control. These are two scenarios for one bug. The [fixture](demo/probe.mjs) runs the same observations through the [real comparator](scripts/preserve.mjs). It tests four cases and makes no claim about which model performs better.

</details>

## Install

[![Beastbane on skills.sh](https://skills.sh/b/woorichicken/beastbane)](https://skills.sh/woorichicken/beastbane/beastbane)

From your project directory, run the skills CLI and choose your agent.

```sh
npx skills add woorichicken/beastbane@beastbane
```

Or install from a local checkout with `npx skills add /path/to/beastbane`. Review the files before enabling the skill. The demo above works independently of the agent.

## Usage

Project installs can add untracked files. Keep the skill installed where your agent can find it, then point it at a separate, clean checkout of the revision under review. Run this inside the repository you want to inspect, using a new directory name:

```sh
git worktree add --detach ../beastbane-review HEAD
```

Ask your agent to review `../beastbane-review`. Keep any edits in another worktree while the scanner runs. To get a report without edits, say “Do not edit.”

- **Investigate** — “Use Beastbane to inspect search for stale results. Show a minimal reproduction. Do not edit.”
- **Verify** — “Use Beastbane to repair one confirmed bug. Preserve independent searches, error handling and existing tests.”
- **Explore** — “Use Beastbane for an hour. Look for bugs, performance bottlenecks and unnecessary steps. Limit worker calls to 12. Keep the last 10 minutes for verification. Do not edit.”

Start from a clean, isolated Git checkout. The scripts use Node.js 20+ and Git. The optional [timed scheduler](references/timed.md) needs a POSIX environment and a trusted worker. Single-pass reviews use the current agent by default. The bundled timed worker uses an authenticated Claude Code CLI even when invoked from another agent. You can supply a different trusted worker. Model calls can incur charges. Set a call limit or token budget explicitly. A time limit alone does not cap cost.

## What gets checked

| Question | Evidence |
| --- | --- |
| Did it actually fail? | Reproduce on the original revision, then replay the same inputs on the patch. |
| Is it faster? | Compare equivalent results, count operations or use repeated paired measurements. |
| Is the workflow easier? | Count actions for the same goal and keep consent, recovery and undo intact. |
| Did the newer model find something different? | Compare on the same commit with matched budgets and tools. Count independently reproduced causes. |

Read [automatic scope](references/automatic.md), [workflow checks](references/workflows.md) and [replay contracts](references/records.md). From the Beastbane checkout, run the local tests with `node --test scripts/*.test.mjs`.

## Safety

Only use workers authorized to see the selected code. A read-only instruction is not a sandbox. Keep secrets and live accounts out of fixtures. The skill calls for explicit approval before external writes, pushes or deployment. Never automate CAPTCHA entry.

## License

[MIT](LICENSE) for the code, examples and documentation. The [cover artwork and branding](assets/NOTICE.md) are separate.

[Design references](ACKNOWLEDGMENTS.md) · [Report a security concern](SECURITY.md)
