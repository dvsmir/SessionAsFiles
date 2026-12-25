# Design

## Context

- `runProcess` starts programs with VS Code's own environment. `resolveClaude` already merges `terminal.integrated.env.*` to find the executable (`mergeEnv`), but the result is not used for the calls. `Tier2` reads `CLAUDE_CONFIG_DIR` from VS Code's environment as well.
- `ClaudeCli.probe` runs `--version` and the listing, and reports every failure as `AGENT_VIEW_DISABLED`.
- `StatusPoller` turns a failed listing into text, so its error code is lost.
- What Claude Code prints when the listing is switched off is measured (`docs/cli-contract.md` §9). What it prints without a reachable supervisor, and how a session without a sign-in fails, is **not**.

## Goals / Non-Goals

**Goals:**
- Commands, terminals and the watched folder all belong to the same Claude Code configuration.
- An error names its cause only when there is evidence for it.

**Non-Goals:**
- Changing the environment of background sessions. They get the supervisor's (S-6).
- Stopping or restarting the supervisor. That can end the user's sessions.

## Decisions

**One function builds the environment.** `mergeEnv` moves to `src/core/env.ts`, and `ClaudeCli`, `Sandboxes`, `resolveClaude` and `Tier2` use its result. `runProcess` gets `env` as an option. On Windows names are compared without case: a plain object with both `Path` and `PATH` would give the process only one of them, and not reliably the user's. `${env:NAME}` is replaced as today. Other variables of VS Code are left as they are, and the log names the setting. Values never go to the log, only names.

When the configuration folder changes with the settings, the watcher is started again on the new one.

**The first successful listing is the proof.** Before a start, `ClaudeCli.ensureUsable()` returns at once when any listing has succeeded with this executable (path, time, size), and otherwise runs the probe. With files that have sessions the poller has already done it, so the check costs time only for the very first session. A probe at activation would break R-811. `--bg` itself cannot be tried without creating a session, so the listing stands for both, as in the contract.

**The reason is read from the listing's failure.** "is disabled by" in the output means `AGENT_VIEW_DISABLED`, and the message quotes what disabled it. Any other failure of the listing after a working `--version` means `CLI_TOO_OLD`, and the message names `claude agents --json`. Version numbers are shown but never compared.

**`SUPERVISOR_UNREACHABLE` waits for a measurement.** S-15 runs against a supervisor of its own with a separate `CLAUDE_CONFIG_DIR` (B-9), so the user's sessions are not touched. Expected rule: two failed listings in a row that are neither a missing executable nor a disabled or missing listing. If the spike shows that Claude Code always starts a new supervisor, the code is removed from `src/errors.ts` and from the requirement.

**An old environment is named as a possibility.** The error becomes `SUPERVISOR_ENV_STALE` when all of this holds: a new session on the host failed right after its start, and the listing has another session in the same folder that is older and has a running process. The text says that the supervisor *may* have an old environment, that it ends by itself when no sessions are left, and that `claude daemon stop --any` ends it now together with its sessions. The extension shows the command and does not run it. The failed session's own output stays the first fix that is offered.

**`claude doctor` is one more fix.** `Remedy` gets the kind `doctor`, offered for `DISPATCH_FAILED` on the host when no other fix is known. It is a closed set, so `parseRemedy` learns it too.

**The registry carries the kind of trouble, the status bar words it.** `markPollFailure` gets the error code. The item keeps the warning sign it has for outdated numbers, and the tooltip adds one sentence per code, with the setting's name for `CLI_NOT_FOUND`. A failed listing with that code also resets the found executable, so that a new installation is picked up without a reload.

**`useInternalFastPath` decides about the watcher** at the start and on every change of the setting (R-410).

## Risks / Trade-offs

- [A proxy or `PATH` for terminals now also reaches the commands] → That is the purpose. A value that breaks the commands also breaks the terminals, so the two at least agree.
- [`CLAUDE_CONFIG_DIR` in the terminal settings now changes which sessions are listed] → They are the ones that attaching already used. The CHANGELOG says so.
- [The old environment is blamed for another failure, such as a wrong model] → The wording says "may", and the session's output is shown first.
