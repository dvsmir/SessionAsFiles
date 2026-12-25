## Why

Sessions are visible only where their files are. A user with many sessions has to look through the Explorer or open a pick, and sessions started in a terminal are not visible in VS Code at all. This was planned as part of milestone M2 and is not built.

## What Changes

- A view in the Explorer lists all sessions of the workspace, grouped by state.
- It also lists background sessions in the workspace that have no file, and can create a file for one.
- Every row has a chat icon in the colour of its state.
- The actions on a session are available from its row.
- Sessions of other projects can be shown, read-only.
- The status bar item opens this view instead of a pick.

R-numbers: R-310, R-311, R-312, R-313, R-314 (new), R-320, R-811 (changed).

## Capabilities

### New Capabilities
- `sessions-view`: a list of all sessions of the workspace, with or without a file

### Modified Capabilities
- `status-bar`: selecting the item focuses the view
- `status-polling`: the visible view needs a listing, also when no file has a session

## Impact

`SessionRegistry.orphanRows()` exists for this and is not used yet. New settings `sessionFiles.tree.enabled` and `sessionFiles.tree.showOtherProjects`. Rows must not cause a call to Claude Code each (R-803).
