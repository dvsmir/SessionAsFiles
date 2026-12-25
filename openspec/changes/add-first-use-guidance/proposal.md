## Why

Some things about the extension surprise people once: a closed tab whose session goes on, a session file that git already tracks, conversations that `claude --resume` does not list. The specification asked for a word about each, and for facts in the README that are not there yet.

## What Changes

- The first closed tab in a workspace is explained.
- Session files that git tracks are pointed out.
- A name that is taken can be opened or replaced by another one right away.
- The README gains the missing facts.
- All error messages can be translated.

R-numbers: R-115, R-119, R-131, R-231, R-642, R-723, R-903, R-904.

## Capabilities

### New Capabilities
- `documentation`: what the README has to say

### Modified Capabilities
- `closing-and-restoring`: the first closed tab
- `file-operations`: tracked session files
- `session-creation`: a name that is taken
- `accessibility`: translated errors

## Impact

The notification of R-131 must not appear when the window is closing. Whether git tracks a file is known only to git, and starting must not run a program (R-811), so R-231 is checked when a session is opened or created.
