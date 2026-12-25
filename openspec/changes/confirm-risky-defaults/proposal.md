## Why

`sessionFiles.defaults` can weaken the protection of new sessions, and settings can come from a repository or from settings sync. Two safeguards are weaker than they were specified to be: a permission mode that was confirmed once is accepted in every workspace from then on, although the setting's description says "once per workspace", and extra directories outside the workspace are never confirmed.

## What Changes

- An elevated permission mode is confirmed once per workspace.
- Extra directories outside the workspace are confirmed.

R-numbers: R-622, R-623.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `security`: when the user is asked about the defaults

## Impact

`src/flows/dispatch.ts` keeps the answer in `globalState`. `sessionFiles.defaults` has the scope `resource`, so a trusted workspace can set it.
