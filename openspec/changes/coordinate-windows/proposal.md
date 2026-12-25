## Why

Two windows can open the same workspace. Today one window can end the other's view after a single question, two windows can start two sessions for one empty file, and two files with the same session are mentioned only in the log.

## What Changes

- The question before taking a session over offers a read-only look first.
- Starting a session for a file is guarded across windows, not only inside one.
- Two files with the same session are marked, and the user can give one of them another session.
- A view that was lost to another window is explained, if VS Code ever makes that detectable.

R-numbers: R-113, R-161, R-163, R-165.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `attached-terminal`: the takeover question, explaining a lost view
- `session-creation`: one start per file across windows
- `session-status`: files that share a session

## Impact

R-165 cannot be built on the stable VS Code API today: the message that Claude Code prints is in the terminal's output, which an extension cannot read (`docs/architecture.md` §7). Leave it out unless that has changed.
