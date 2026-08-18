# VS Code spike harness — S-2 and S-3

Throwaway extension used to settle two research spikes. Kept so the results can be re-run.

- **S-2** — does VS Code restore an extension-created **editor-area** terminal across a window reload or reopen?
  (Findings: `../S-2.md`)
- **S-3** — does `'\x1a'` (Ctrl+Z) reach a process through Windows conpty via `Terminal.sendText`?
  (Findings: `../S-3.md`)

No bundler, no TypeScript, no dependencies: `package.json` + one `extension.js`. `engines.vscode: ^1.75.0`,
verified against the installed **VS Code 1.133.0** and **CLI 2.1.234** on Windows 11 26200.

## Safety — read this first

`launch.ps1` **never touches your real VS Code**. It starts a separate instance with a scratch profile under
`%TEMP%\spike-e-vscode\` (`--user-data-dir` + `--extensions-dir`) and loads the harness with
`--extensionDevelopmentPath`. Nothing is installed into your profile, your `settings.json` is never written, and
your installed `anthropic.claude-code` extension is not loaded into the scratch window.

`close.ps1` matches **only** on the `spike-e-vscode` path marker, so your real windows (which use the default
user-data-dir) can never be selected.

A scratch VS Code window appearing on your desktop is expected. Close it with `close.ps1` when done.

## Quick start

```powershell
$H = 'C:\Users\Dmitriy.Smirnov\Projects\SessionAsFiles\.spikes\vscode-harness'

# 1. A long-lived, zero-token attach target. NOTE: --name MUST come before --exec.
claude --bg --name spike-e-probe --exec "powershell -c Start-Sleep 600"    # prints: backgrounded · <id> · ...
'<id>' | Set-Content "$H\attach-target.txt"

# 2. Run a scenario (opens the scratch window; it drives itself)
& "$H\launch.ps1" -Scenario s3

# 3. Read the evidence, then close the scratch window
Get-Content "$H\observations.log" -Tail 20
& "$H\close.ps1"

# 4. Clean up the job
claude stop <id> ; claude rm <id>
```

Each run appends to `observations.log` — it is never truncated (that is how evidence survives the extension host
restarting). `DONE.txt` is written when a scenario finishes, so you can tell a completed run from a hung one.

## `launch.ps1`

```
-Scenario  idle | s2 | s3 | s3ctl | s3wrap | s3evict | s2reopen      (default: idle)
-Variant   version | sleep | attach                                  (s2 only, default: version)
-PersistentSessions  default | true | false                          (seeds the SCRATCH profile only)
-CtrlZAfterReload    switch — after an s2 reload, send \x1a to the restored terminal
-KeepRunner          switch — relaunch without resetting runner.json (needed for s2reopen step 1)
-Reset               switch — delete observations.log first
```

| Scenario | What it does |
|---|---|
| `idle` | Activates and writes one snapshot. Use this to inspect a window's state. |
| `s2` | Creates an editor-area terminal, snapshots, **reloads the window itself**, snapshots again at t+0/+3s/+10s. |
| `s3` | Creates a `claude attach <id>` terminal, waits 12 s, sends `\x1a`, snapshots at +2s/+10s. |
| `s3ctl` | Negative control for S-3: identical, but sends the benign non-submitting string `spikecontrol`. Zero tokens. |
| `s3wrap` | Like `s3`, but launches attach through `attach-wrapper.cmd` so the client's **stderr** is captured to `s3wrap-stderr.log`. |
| `s3evict` | Positive control: wrapper client, then a **second** attach terminal to force a real eviction into `s3evict-stderr.log`. |
| `s2reopen` | Creates an attach terminal, then issues `workbench.action.closeWindow`. Relaunch with `-KeepRunner` for step 1. |

`s2 -Variant`: `version` runs `claude.exe --version` (exits in ~1.5 s — useful only to show that a dead process
leaves nothing to restore); `sleep` runs a long-lived `powershell -NoProfile -Command "Start-Sleep 600"`;
`attach` runs `claude attach <id>` from `attach-target.txt`.

**One window at a time.** Windows focuses an already-open folder instead of opening a second window for it, which
would skip extension activation — so run `close.ps1` between runs.

### Two-step scenarios

`s2` and `s2reopen` straddle an extension-host restart, so state lives on disk in `runner.json`
(`{scenario, variant, step, ctrlzAfterReload}`). Step 0 sets up and reloads; step 1 observes. `s2` reloads itself,
so one `launch.ps1` call is enough. `s2reopen` *closes* the window, so it needs a second call:

```powershell
& "$H\launch.ps1" -Scenario s2reopen                # step 0: attach, then close the window
& "$H\launch.ps1" -Scenario s2reopen -KeepRunner    # step 1: observe what came back
```

## Commands (Command Palette in the scratch window, prefix "Spike:")

Available for manual poking; the scenarios above do not need them.

| Command | Effect |
|---|---|
| `spike.createTerminal` | Editor-area terminal running `claude.exe --version`, then snapshots at +1.5 s. |
| `spike.createAttachTerminal` | Editor-area terminal running `claude attach <attach-target.txt>`, then snapshots at +3 s. |
| `spike.sendCtrlZ` | `sendText('\x1a', false)` to `window.terminals[0]`, then snapshots at +2 s with `exitStatus`. |
| `spike.dump` | Appends one snapshot on demand. |
| `spike.reload` | Snapshots, then `workbench.action.reloadWindow`. |

Terminals are always created exactly as the real extension will (spec R-120):

```js
vscode.window.createTerminal({ location: { viewColumn: vscode.ViewColumn.Active }, shellPath, shellArgs, name });
```

## Other scripts

- **`close.ps1`** — kills only the scratch instance. Prints the pids it closed and what remains.
- **`poll-clients.ps1 <jobid> [seconds]`** — independent OS-level witness: samples `Win32_Process` for
  `claude.exe` command lines matching `*attach <jobid>*` every 500 ms into `attach-clients-poll.log`. This is what
  distinguishes a Ctrl+Z detach (count → 0, no replacement) from an eviction (count stays 1, pid swaps). Run it
  **detached**, or it dies between shell invocations:
  ```powershell
  Start-Process pwsh -ArgumentList '-NoProfile','-File',"$H\poll-clients.ps1",'<jobid>','75' -WindowStyle Hidden
  ```
  It appends, so rename the file between runs you want to keep.
- **`attach-wrapper.cmd <jobid> <stderr-log>`** — runs `claude attach` with stdout still on the conpty (TUI intact)
  but stderr redirected to a file. Absence of `Session opened in another window` in that file is what proves an
  exit was not an eviction.

## Files written

| File | Contents |
|---|---|
| `observations.log` | Append-only JSON lines: every snapshot and terminal open/close event, from every run. `=== RUN x ===` marker lines were inserted between runs by hand. |
| `runner.json` | The step machine's state. |
| `attach-target.txt` | Job id used by the `attach` variant and the s3 scenarios. |
| `DONE.txt` | Written when a scenario completes. |
| `s3wrap-stderr.log` | Captured client stderr from `s3wrap` — **0 bytes** after a Ctrl+Z detach. |
| `s3evict-stderr.log` | Captured client stderr from `s3evict` — `Session opened in another window\n`. |
| `attach-clients-poll.log` | Poller samples. |
| `attach-clients-poll-RUN-I-evict.log` | Preserved poller samples for the eviction positive control. |

The logs currently in this directory are the evidence quoted in `../S-2.md` and `../S-3.md` (runs A–L,
2026-08-18 14:39–15:00 UTC). Use `-Reset` if you want a clean `observations.log`; otherwise new runs simply append.

## Snapshot fields worth knowing

- `creationOptions.__ownKeys` — `Object.keys(terminal.creationOptions)`. This is the field that revealed VS Code
  **rewrites** `creationOptions` to the default profile after a reload (S-2 finding (c)).
- `tabs[].isTabInputTerminal` / `inputOwnKeys` — `TabInputTerminal` carries no data; `inputOwnKeys` is always `[]`.
- `enablePersistentSessions` — the full `inspect()` result, so you can see whether an observed value came from the
  default or from an override.
- `extHostPid` — `process.pid` of the extension host. A change proves the host really restarted.
- `SCENARIO_ERROR: "Canceled: Canceled"` right after `issuing-reloadWindow` is expected noise: the host is torn
  down mid-`await`.

## Hard-won gotchas

- **`--name` must precede `--exec`** on `claude --bg`, or it is swallowed into the exec command string and the job
  ends up named after the command (and `failed`).
- `--exec` is real but **undocumented** in 2.1.234 (`claude --help` has zero occurrences of `exec`).
- An `--exec` job sits in `state: "working"` while its command runs; a no-prompt `claude --bg -n <name>` job sits
  idle. Either works as an attach target.
- `claude attach` **steals** the session: a second attach evicts the first client, which exits with code 0 —
  visibly identical to a Ctrl+Z detach. Never run two attach terminals against one job unless that is the point.
- When filtering processes in PowerShell, exclude your own shell (`$_.ProcessId -ne $PID`) — a `CommandLine -like`
  filter will match the command you are currently running and kill your own session.
