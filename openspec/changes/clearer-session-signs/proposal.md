# Proposal

## Why

It is easy to miss that a session waits for an answer or has finished. The signs look like git's: `●` is git's mark for a changed folder, and yellow and green file names mean changed and new files. The sign of a question also disappears when the user has looked at the session, although it still waits. And the tab of a session shows nothing, because it was assumed that VS Code does not allow it. Spike S-16 shows that it does.

## What Changes

- Session files have a chat icon.
- The state is a coloured dot that git never uses: 🟡 needs input, 🔵 working, 🟢 finished, 🔴 failed. An idle session has none.
- Only a question colours the file name, in pink, which is unlike git's colours. A finished, failed or working session leaves the name alone.
- The dot and colour of a question stay until it is answered. Those of an ending still go away when the user has looked.
- The tab of an attached session shows the same dot and colour.
- `sessionFiles.decorations.style` offers signs with different shapes (`!`, `✕`, `✓`, `●`) for people who cannot tell the dots apart.

R-numbers: R-122, R-136, R-300, R-301, R-306, R-307, R-900, R-905 (changed), R-308, R-309 (new).

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `explorer-badges`: signs, name colour, how long a question is shown, file icon
- `attached-terminal`: the tab shows the state
- `accessibility`: signs with shapes, and colours that do not come from the theme
- `closing-and-restoring`: a parked session keeps its dot

## Impact

- `src/core/presentation.ts`, `src/ui/decorations.ts`, `src/attach/attachmentManager.ts`, and `package.json` (a language with an icon, a colour, a setting). The new icon files are part of the package.
- Dots in tabs rely on behaviour of VS Code that is not documented. When it goes away, tabs look as they do today.
- `add-sessions-view` uses the same colours for its icons. `coordinate-windows` adds a badge for conflicts, which gives way to a question or an ending.
- The status bar and the notifications stay as they are.
