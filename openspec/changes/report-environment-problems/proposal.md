## Why

Some failures come from the environment and not from the session, and the user cannot tell. Claude Code is run with VS Code's environment while the attached terminal gets the one from VS Code's terminal settings, so the two can disagree about the sign-in. An unsuitable Claude Code version is noticed only in the diagnostics. The setting `sessionFiles.poll.useInternalFastPath` has no effect: the folder is always watched.

## What Changes

- Claude Code runs with the same environment as the terminals.
- The first use checks what the installed Claude Code can do, and names what is missing.
- A session that fails because its supervisor has an old environment is explained.
- The status bar also shows that Claude Code is missing or its supervisor cannot be reached.
- `useInternalFastPath` works.

R-numbers: R-114, R-321, R-503, R-702, R-714, R-802.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `claude-code-cli`: environment and check of abilities
- `errors`: old environment of the supervisor
- `session-creation`: `claude doctor` after a failed start
- `status-bar`: more kinds of trouble
- `status-polling`: the setting for watching

## Impact

Settings that point Claude Code to another folder (`CLAUDE_CONFIG_DIR` in `terminal.integrated.env`) reach only the attached terminal today, so the extension then lists the sessions of one supervisor and attaches to another. The codes `CLI_TOO_OLD`, `SUPERVISOR_UNREACHABLE` and `SUPERVISOR_ENV_STALE` exist and are never used. `ClaudeCli.probe` runs only for the diagnostics. The environment given to a program does not reach a background session (S-6), so R-702 is only about the commands themselves.
