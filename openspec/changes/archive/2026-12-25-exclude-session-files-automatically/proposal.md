## Why

A session file is of use on one machine only, so nobody wants it in git. The extension asks about it in a notification, which is easy to miss, and then the files show up as new in git for good. It also asks when git ignores them already, and in a worktree the answer has no effect.

## What Changes

- Creating a session file adds `*.session` to the local exclude file of the repository without a question. `ask` and `never` can still be chosen.
- Nothing is written when git ignores the file already, by whatever rule.
- In a worktree the exclude file of the main repository is used, the one git reads.

R-numbers: R-230.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `file-operations`: session files are kept out of git without a question

## Impact

`src/flows/gitExclude.ts`, the default of `sessionFiles.gitExclude`, README, CHANGELOG. `.gitignore` of this repository loses `*.session`, which its own comment says does not belong there.
