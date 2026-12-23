# CLI Manager study

We asked what a fresh model could find in a project that had already been reviewed. The clearest example came from a map of related terminal sessions.

## Replay the missing child

A opened C, then B. A legacy link also connects B to C. CLI Manager [keeps existing links of this kind](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/docs/decisions/0020-reaching-a-session-is-not-a-relation.md#L62-L63). The [tree traversal](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/renderer/src/utils/relatedSessions.ts#L224-L239) assigns C to the first path it encounters. The [Around view](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/renderer/src/utils/sessionMap.ts#L217-L227) draws children at depth one.

The following commands use a temporary directory, curl and Node.js 22.23.1. Run both blocks in the same shell. The first downloads two TypeScript files pinned to the tested commit. Review them before running the second block. Only the relative import extension changes in the temporary copy.

```sh
work=$(mktemp -d) && cd "$work" || exit 1
base=https://raw.githubusercontent.com/woorichicken/CLI_manager/dc5516440719abae99410ef990c8909e5dd07d9e/src/renderer/src/utils
curl -fsSL "$base/relatedSessions.ts" -o relatedSessions.mts
curl -fsSL "$base/sessionMap.ts" -o sessionMap.ts
sed "s|from './relatedSessions'|from './relatedSessions.mts'|" sessionMap.ts > sessionMap.mts
```

```sh
node --experimental-strip-types --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { sessionTreeFor } from './relatedSessions.mts'
import { aroundMapLayout } from './sessionMap.mts'

const sessions = ['A', 'B', 'C'].map(id => ({ id, name: id, workspaceId: 'w' }))
const workspaces = [{ id: 'w', name: 'work', sessions }]
const links = [
  { from: 'A', to: 'C', kind: 'opened', at: 100 },
  { from: 'A', to: 'B', kind: 'opened', at: 200 },
  { from: 'B', to: 'C', kind: 'connected', at: 300 }
]
for (const legacy of [false, true]) {
  const input = legacy ? links : links.slice(0, 2)
  for (const order of ['oldest', 'newest']) {
    const tree = sessionTreeFor(input, 'A', workspaces, order)
    const layout = aroundMapLayout(tree, 'A', 'all', 900)
    const visible = layout.nodes.map(n => n.id).sort().join('')
    console.log(legacy ? 'legacy' : 'control', order, visible)
    assert.equal(visible, legacy && order === 'newest' ? 'AB' : 'ABC')
  }
}
JS
```

Only `legacy newest` prints `AB`. Remove the saved B-to-C link and both orders show all three nodes. The session itself still exists. This replay checks the original behavior. A regression test for a repair would require `ABC` in all four cases.

## What each run found

A number marks a run that reported the cause. A dash means no report in these runs. We counted a cause once per model even when the model found it repeatedly.

| Reproduced cause | Opus 5.5 | Opus 5.6 |
| --- | --- | --- |
| [Map filtering](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/renderer/src/components/Map/mapHidden.ts#L107-L134) rebuilds a workspace index for each workspace | 1, 2, 3 | 1, 2, 3 |
| [Tab layout](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/shared/sessionTabs.ts#L213-L223) scans every page at every position | 1 | — |
| [Adding a checklist item](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/main/ChecklistStore.ts#L276-L288) reads the store twice | 1, 2, 3 | — |
| [Lookup by ID](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/main/ChecklistStore.ts#L191-L193) sorts every checklist first | — | 1, 2, 3 |
| Sorting hides a direct child in Around when a legacy link exists | — | 1 |
| [Around](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/renderer/src/utils/sessionMap.ts#L245-L249) labels a displaced automatic link as manually added | — | 2 |
| [A long chain](https://github.com/woorichicken/CLI_manager/blob/dc5516440719abae99410ef990c8909e5dd07d9e/src/renderer/src/utils/relatedSessions.ts#L318-L358) splits into separate roots past the depth limit when the last two entries are reversed | — | 3 |

**One shared finding in numbers.** With 100 workspaces, hiding a project built 10,000 index entries. A test implementation that built the index once created 100. The hidden session IDs and their order matched across 25 test inputs. This measures work performed. We did not measure elapsed time for that operation.

**One finding we held back.** Opus 5.6 twice reported a page tab changing position when its left neighbor closed. We reproduced the movement but could not establish whether the saved index or the end of the row should take priority. We excluded it from both totals.

## How we compared

- We used [Beastbane](https://github.com/woorichicken/beastbane/tree/90c0d0721b1267606af2b0adb33a045fdf901d2f) with [CLI Manager v1.60.0](https://github.com/woorichicken/CLI_manager/tree/dc5516440719abae99410ef990c8909e5dd07d9e). The input covered session tabs, maps and checklists. It included eight complete files and the first 108 lines of `src/shared/bots.ts`.
- Each model saw the same source and instructions within each pair. We rotated the area order between pairs. We requested at most one behavior defect and one source of redundant work per area. Each run used a fresh Claude Code session with no tools, one response, low effort, a 300-second limit and a 24,576-token output setting. A preliminary pair exceeded the one-turn limit after output truncation. We discarded both and restarted with the same settings for both models.
- Independent AI reviewers received anonymized reports, grouped them by cause and checked the actual functions with temporary data. The 18 reports yielded eight candidates, seven confirmed and one held. We also checked controls and compared alternative implementations in isolation.
- Median elapsed time per review, including startup, was 34.36 seconds for 5.5 and 91.85 seconds for 5.6. Median reported token use including cached input was 44,906 and 50,173 respectively. These are observations from three runs each.
- We tested selected functions, not the whole Electron application. We did not change CLI Manager. A missing report in this sample does not establish that a model cannot find the issue.
