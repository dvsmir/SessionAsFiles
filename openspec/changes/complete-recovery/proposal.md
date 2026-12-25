## Why

Opening a file whose session is gone starts a terminal that fails and closes. The way out, Recover Session, exists but has to be known. Recovery also cannot continue the old conversation, although Claude Code keeps it and can resume it (spike S-14). Deleting a session file never removes the session from Claude Code's list.

## What Changes

- Opening a file whose session is not listed offers recovery instead of a failing terminal.
- A failed attach is recognised and explained.
- Recovery can continue the old conversation.
- **Delete Session…** can also remove the session itself (`claude rm`).

R-numbers: R-101, R-123, R-142, R-150, R-711.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `opening-files`: a missing session leads to recovery
- `session-lifecycle`: continuing a conversation, removing the session
- `claude-code-cli`: titles of conversations may be read for a list

## Impact

`ClaudeCli.remove` exists and is not used. `claude rm` also removes the session's worktree. A resumed session usually comes back with its old id (S-14, which corrects S-4), so the file often does not change.
