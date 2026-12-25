# Proposal

## Why

A notification says that a session waits for an answer almost every time it finishes. Its last message asks about next steps ("Do you want me to commit this?"), and Claude Code then lists it as `blocked` with that text. The work is done, and nothing is held up. Alarms that are usually wrong hide the real ones: a question dialog, a permission, a plan to approve.

## What Changes

- A session that ended its turn with a question about next steps is *done*: 🟢, no pink name, and no notification at the default level.
- *Needs input* is kept for what has to be submitted before the session can go on.

R-numbers: R-305 (changed).

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `session-status`: what counts as needing input

## Impact

`src/core/derive.ts` and the two places that read Claude Code's record of a job, on this machine and in a sandbox. Measured in S-17.
