# Proposal

## Why

The Sessions view spends its little room badly: headings for groups of one or two sessions, and texts that are cut off before they say anything. It is collapsed below the files, and nothing outside it tells that a session waits for the user.

## What Changes

- One flat list instead of groups, sorted by the last change of state. A button switches to sorting by name.
- A row shows only the chat icon in the colour of the state, the name, the folder and the time since the state last changed. Everything else moves to the tooltip.
- The title of the view says how many sessions need input, also when the view is collapsed. The icon of the Explorer has a marker with the same number.
- With `sessionFiles.decorations.style` set to `symbols`, the icons differ in shape as well.
- The README says how to drag the view above *Outline*. An extension cannot do that itself.

R-numbers: R-310, R-311, R-314 (changed), R-315 (new).

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `sessions-view`: order, content of a row, number of waiting sessions

## Impact

`src/core/sessionTree.ts`, `src/ui/sessionTree.ts`, `src/model/registry.ts`, `src/model/tier2.ts`, the listing script for sandboxes in `src/core/sandbox.ts`, `package.json` (a command, a title menu, the setting `sessionFiles.tree.sortBy`), README with a new screenshot. The view stays in the Explorer, and the actions on a row stay as they are. The time of the last change comes from an undocumented file of Claude Code, with a fallback.
