## Why

Two windows can open the same workspace. Today one window can end the other's view after a single question, two windows can start two sessions for one empty file, and two files with the same session are mentioned only in the log.

## What Changes

- The question before taking a session over offers a read-only look first.
- Starting a session for a file is guarded across windows, not only inside one.
- Two files with the same session are marked, and the user can give one of them another session.
- A view that was lost to another window is explained.

R-numbers: R-113, R-161, R-163, R-164, R-165.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `attached-terminal`: the takeover question, explaining a lost view
- `session-creation`: one start per file across windows
- `session-status`: files that share a session

## Impact

The windows already leave each other notes about attached sessions (`src/attach/attachLocks.ts`), and the note of the window that took a session over says who has it now. So R-165 works between windows with this extension, without reading the terminal. A session that is attached in another program stays unnoticed, as today.
