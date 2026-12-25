## Why

Opening a file whose session is gone starts a terminal that fails and closes. The way out, Recover Session, exists but has to be known. Recovery also cannot continue the old conversation, although Claude Code keeps it and can resume it (spike S-4). Deleting a session file never removes the session from Claude Code's list.

## What Changes

- Opening a file whose session is not listed offers recovery instead of a failing terminal.
- A failed attach is recognised and explained.
- Recovery can resume the old conversation in a new session.
- Deleting can also remove the session itself (`claude rm`).

R-numbers: R-101, R-123, R-142, R-150, R-202.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `opening-files`: a missing session leads to recovery
- `session-lifecycle`: resuming a conversation, deleting the session

## Impact

`ClaudeCli.remove` exists and is not used. `claude rm` also removes the job's worktree. Facts for resuming, all from S-4: a resumed session has a new id, so the file is rewritten. `--fork-session` has no effect with `--bg`. The prompt has to be given at the start. A later restart does not resume again.
