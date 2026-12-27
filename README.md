> [!IMPORTANT]
> **This repository is archived (2026-12-27). The skill moved to [woorichicken/skills](https://github.com/woorichicken/skills)**, where updates, issues and pull requests continue.
> Install or reinstall from there: `npx skills add woorichicken/skills@beastbane`
> The demo below still runs from this repository.

![Beastbane — New model. New beast. Unleash it. A horned wolf breaks its chain and stalks a tiny bug.](assets/chainbreaker.png)

# Beastbane

**New model. New beast. Unleash it.**

Beastbane is a standalone skill for Claude Code and Codex. Use it on your own repository to find overlooked bugs, measure wasted work and check that a fix preserves the behavior people rely on.

[Run the demo](#two-patches-which-one-ships) · [Install](#install) · [Try it](#usage) · [Timed reviews](references/timed.md)

> Use Beastbane to review this repository. Reproduce one issue, show a passing control and tell me how to verify a fix. Do not edit any files.

Start with the agent you already use. A single review needs no session manager, background service, issue tracker or previous model run.

## Two patches. Which one ships?

Two search boxes are open. You type in the first, then the second. Both patches prevent an old response from overwriting a newer one. Only one patch lets both boxes finish their own searches.

![Synthetic replay of two simultaneous searches. The shared counter loses the left result. Separate counters retain both.](assets/two-searches.gif)

Run this synthetic example with Git and Node.js 20+. Once cloned, the demo runs offline without an API key, model or package install.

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
npx skills add woorichicken/skills@beastbane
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

## Optional model comparison

To compare models on your own project, give each one the same revision, tools and budget in separate sessions. Reproduce each claim and count a cause once, even if it appears in multiple runs.

[Read a worked example from an open-source project](references/cli-manager.md). The example is optional and uses a separate repository.

## Safety

Only use workers authorized to see the selected code. A read-only instruction is not a sandbox. Keep secrets and live accounts out of fixtures. The skill calls for explicit approval before external writes, pushes or deployment. Never automate CAPTCHA entry.

## License

[MIT](LICENSE) for the code, examples and documentation. The [cover artwork and branding](assets/NOTICE.md) are separate.

[Design references](ACKNOWLEDGMENTS.md) · [Report a security concern](SECURITY.md)
