# Architecture

How [Spec.md](../Spec.md) is built. Facts marked ✅/📄/🔬 are defined in
[cli-contract.md](cli-contract.md).

---

## 1. Shape

One extension host process, no daemon, no native modules, no bundled binaries. The detachable-process
problem is solved by the CLI's supervisor (contract B-1…B-9), so everything here is TypeScript over
`vscode` + `child_process`.

```
┌─ VS Code extension host ───────────────────────────────────────┐
│                                                                │
│  SessionEditorProvider ──┐                                     │
│  SessionsTreeProvider ───┤                                     │
│  DecorationProvider ─────┼──► SessionRegistry ◄──► StatusPoller │
│  StatusBarItem ──────────┤     (single source        │          │
│  Commands ───────────────┘      of truth)            │          │
│                                    │                 │          │
│              ┌─────────────────────┼─────────────────┤          │
│              ▼                     ▼                 ▼          │
│      SessionFileStore      AttachmentManager     ClaudeCli      │
│      (parse/write-back)    (terminals+locks)     (argv spawn)   │
│              │                     │                 │          │
└──────────────┼─────────────────────┼─────────────────┼──────────┘
               ▼                     ▼                 ▼
        *.session files      VS Code terminals    claude executable
                                                        │
                                                  supervisor ──► jobs
```

### Components

| Component | Responsibility | Must not |
| --- | --- | --- |
| **ClaudeCli** | Resolve the executable, capability-probe, spawn argv arrays, parse `agents --json`, log every invocation | Build shell strings; touch the filesystem state tree |
| **SessionFileStore** | Read the id from line 1, replace line 1 on write with CAS | Parse, interpret or transmit anything after line 1 |
| **SessionRegistry** | Own the map *file URI → binding + derived state*; emit change events; reconcile files against jobs; hold orphans | Spawn processes or render UI |
| **StatusPoller** | Adaptive cadence, single in-flight poll, filesystem watch trigger, backoff | Derive state from Tier 2 files |
| **AttachmentManager** | Create/reveal/dispose terminals, cross-window attach locks, reload restoration | Write to a session's stdin unbidden |
| **SessionEditorProvider** | `CustomTextEditorProvider` for `*.session`: placeholder → resolve → hand off to a terminal | Render a terminal itself |
| **DecorationProvider / TreeProvider / StatusBarItem / Commands** | Render one immutable snapshot; invoke commands | Call the CLI directly |

**Dependency rule:** UI → Registry → {Cli, FileStore, AttachmentManager}. No UI component calls
`ClaudeCli`. This is what makes the state machine and derivation unit-testable without VS Code.

---

## 2. Custom editor → terminal handoff

`*.session` is claimed by a `CustomTextEditorProvider` with `priority: "default"` (R-100), so opening a
file starts a session rather than showing you its id. The custom editor is *not* a terminal host — VS
Code cannot embed a terminal in a webview — so the provider is a **placeholder that hands off**:

1. Render the placeholder webview: file name, resolved cwd, the exact argv about to run, Cancel.
2. Resolve the file to a job (§3).
3. `AttachmentManager.attach(job, viewColumn)` creates the terminal at the placeholder's view column.
4. Dispose the placeholder tab; the terminal takes its place.

The user sees one tab that becomes a live session. Consequences accepted:

- The tab is a terminal afterwards, so it is *not* re-openable via `Open With` and does not appear as
  a dirty editor. Reopening the file re-runs step 1–4 and reveals the existing terminal (R-130).
- Terminal icons are immutable after creation, so state colour on the tab is a snapshot; live state
  lives in the Explorer badge, tree and status bar (R-122).
- `Open With → Text Editor` and `Sessions: Edit Session File` always reach the raw file — one line of
  hex, plus whatever inert notes you keep below it (R-100, R-213).

---

## 3. Resolution flow (open a file)

```
SessionEditorProvider.resolveCustomTextEditor
        │
        ├─ workspace untrusted? ──────────────► UNTRUSTED_WORKSPACE, render text  (R-600)
        ├─ CLI unavailable? ─────────────────► CLI_NOT_FOUND / CLI_TOO_OLD        (R-500)
        │
        ├─ FileStore.readId   (first line only)
        │     ├─ empty ──────────────────────► unbound                            (R-210)
        │     ├─ short id / UUID ────────────► bound; UUID canonicalised          (R-211, R-201)
        │     └─ anything else ──────────────► open as text + diagnostic          (R-212)
        │
        ├─ Registry.lookup(id)
        │     ├─ attached here ───────────────► reveal terminal, dispose tab      (R-130)
        │     ├─ attached elsewhere (lock) ───► Peek / Attach anyway / Cancel     (R-161)
        │     ├─ job present ────────────────► attach                             (R-120)
        │     ├─ job absent ────────────────► JOB_MISSING, recovery offered       (R-151)
        │     └─ unbound ───────────────────► create ─► resolve id ─► write back  (R-110…114)
        │
        └─ AttachmentManager.attach
              terminal(shellPath=cli, shellArgs=['attach', job], cwd, name=basename)
```

Creation is serialised per file URI by an in-process promise cache plus the on-disk lock, so double
clicks and racing windows cannot produce two jobs for one file (R-113).

### Identity resolution after dispatch

Because `--bg` ignores `--session-id` ✅, identity is discovered:

```
t0  record dispatchTime
t1  spawn: claude --bg [flags]      → parse "backgrounded · <id> · <name>"   (fast path)
t2  poll  claude agents --json --all every 250ms→2s, ≤60s
        match kind==='background' ∧ cwd ∧ name ∧ startedAt ≥ dispatchTime, newest first
t3  write the id as line 1 (CAS; bytes after the first line break untouched)
t4  attach
```

The stdout line is never the sole mechanism (R-222): stdout formatting is presentation, `--json` is
contract.

---

## 4. Write-back

There is exactly one thing to write: the id, on line 1. Two paths, chosen by whether the document is
open (R-221):

- **Open** → `WorkspaceEdit` replacing the range of line 0, so unsaved user edits below it survive.
- **Closed** → read, hash, replace up to the first line break, `workspace.fs.writeFile` only if the hash
  still matches; otherwise re-read, re-apply once, then `FILE_CONFLICT`.

```
find the first line break (\r\n | \n | EOF)
  replace everything before it with the canonical 8-hex id
  leave the break and every following byte untouched
```

No front matter, no key ordering, no YAML — and therefore **no runtime dependency** (§10). CRLF, BOM,
trailing whitespace and unicode below line 1 are byte-preserved, which is what §9's property test
asserts.

---

## 5. State machine

Per session file:

```
      ┌──────────┐  open
      │ UNBOUND  │────────► CREATING ──dispatch ok──► RESOLVING ──id found──► BOUND
      └──────────┘             │                         │
                               └─ fail ──► ERROR ◄───────┘ (timeout)
                                            │ retry
BOUND ──poll──► WORKING │ NEEDS_INPUT │ IDLE │ AWAITING_FIRST │ DONE │ FAILED │ STOPPED
   │                                                                    │
   │ row absent from --json --all                                       │ attach
   ▼                                                                    ▼
DANGLING ──recover: recreate | rebind | resume+fork──► RESOLVING     (revives)
```

Orthogonal flags, not states (R-303, R-136): `attached` (this window / another window / none) and
`parked` (`pid` absent → dimmed + "process parked" tooltip).

**Derivation is a pure function** (R-304):

```ts
derive(row: AgentRow | undefined, hasTranscript: boolean, id: string | undefined): Derived
```

Unit-tested across the full cross-product `state × status × waitingFor × pid × hasTranscript`,
including unknown future enum values → `unknown` rendered neutrally (R-713). The one non-obvious rule:
`state=blocked ∧ status=idle ∧ !hasTranscript` → **AWAITING_FIRST**, not NEEDS_INPUT, because the CLI
groups a never-prompted session under `blocked` and an alarm badge on every new session is noise
(R-302).

---

## 6. Status pipeline

```
fs.watch(~/.claude/{jobs,sessions,daemon})  ─debounce 150ms─┐
timer (4s active / 15s idle / paused unfocused)  ───────────┤
explicit invalidation (post-dispatch, post-stop) ──────────►┤
                                                            ▼
                                    StatusPoller  (≤1 in flight)
                                                            │
                                    claude agents --json --all   ~470ms ✅
                                                            ▼
                                    Snapshot (immutable, timestamped)
                                                            │
                       ┌────────────────┬───────────────────┼──────────────┐
                       ▼                ▼                   ▼              ▼
                  Decorations       Tree rows          Status bar    Notifications
                   (diffed)         (grouped)          (counts)      (transitions)
```

- One unscoped `--all` call per poll, filtered client-side by cwd prefix — cheaper than per-folder
  invocations, and it yields orphans (R-312) and cross-project rows (R-314) free (R-803).
- Watching `~/.claude` is a *trigger* only (Tier 2). Watch failure → timers alone, logged once.
- `POLL_FAILED` → backoff 2 s → 60 s, status bar `$(warning)`, decorations **frozen** with a "stale
  since HH:MM" tooltip. Never silently wrong (R-502).
- Notification transitions are computed from consecutive snapshots and persisted in `workspaceState`
  so a reload does not re-announce (R-333). Coalesced above 2-in-5s (R-332). Suppressed when the
  session's tab is visible and focused (R-330).

---

## 7. Attachment management

- **One attachment per job per window**: a `Map<jobId, Terminal>` plus `onDidCloseTerminal` cleanup.
- **Cross-window** lock at `<globalStorage>/attach-locks/<job>.json` = `{pid, windowId, file,
  heartbeat}`, refreshed every 5 s, stale after 20 s, removed on close and on activation sweep
  (R-160). Advisory only — a stale lock never blocks, it warns.
- **Reload restoration** (R-134): open attachments are recorded in `workspaceState`. On activation, for
  each recorded file either adopt VS Code's restored terminal (matched via `window.tabGroups` /
  `TabInputTerminal`) or create a fresh attach — idempotent and cheap, since `attach` is a client. 🔬 S-2
  decides which branch dominates.
- **Detach** (R-132): write `\x1a`, wait ≤ 2 s for exit, then dispose. Hard dispose is documented-safe
  (D-5), so this is comfort, not correctness. 🔬 S-3.
- The manager never writes to stdin except for explicit user commands (R-124).

---

## 8. Error taxonomy

Every error is `{ code, message, primaryAction, detail }`. `detail` goes to the output channel, never
into a notification body (R-500). Full user-facing wording lives in `troubleshooting.md`.

| Code | Detected by | Primary action | Degraded state |
| --- | --- | --- | --- |
| `UNTRUSTED_WORKSPACE` | `workspace.isTrusted` | Trust workspace | No CLI execution at all; text editing only |
| `CLI_NOT_FOUND` | Resolution exhausted | Set path… | Commands disabled; files open as text |
| `CLI_TOO_OLD` | Capability probe | Open install docs | As above, naming the missing capability |
| `AGENT_VIEW_DISABLED` | `settings.json` / env / policy 📄 | Open settings | Explain; offer a plain interactive terminal marked **not detach-safe** |
| `SUPERVISOR_UNREACHABLE` | `daemon status` exit 1 **and** a job expected | Retry | Any dispatch restarts it; offer `daemon.log`. Not an error when no jobs exist (R-511) |
| `DISPATCH_FAILED` | Non-zero `--bg` exit | Retry | Verbatim output; **no binding written** |
| `RESOLVE_TIMEOUT` | No matching row in 60 s | Show Output | No binding; suggest `claude agents` |
| `JOB_MISSING` | Binding absent from `--json --all` | Recover… | `?` badge, waits for the user (R-151) |
| `ATTACH_FAILED` | `No job matching …` | Recover… | Immediate reconcile first |
| `POLL_FAILED` | Spawn/parse failure ×N | Show Output | Backoff; decorations frozen + stale tooltip |
| `FILE_CONFLICT` | CAS mismatch after retry | Reload file | Binding not written; session still running and recoverable via orphan import |
| `FILE_UNPARSEABLE` | First line is neither empty nor an id | Edit file | Open as text + diagnostic; never dispatched from (R-212, R-613) |
| `ELEVATED_DEFAULTS` | `defaults.permissionMode` is `auto`/`dontAsk`/`bypassPermissions` | Review… | Modal confirm once per workspace, else fall back to `default` (R-622) |

Invariant: no code path reports success it has not verified. A binding is written only after a
`--json` row confirms the job; an attach is reported only after the terminal exists.

---

## 9. Testing strategy

| Layer | Approach |
| --- | --- |
| **Pure units** | `derive()` cross-product; id reading (bare short id, UUID, `id:` prefix, whitespace, garbage → R-212); argv builders (assert no shell metacharacter ever reaches a command line, and that the only file-derived argument matches `/^[0-9a-f]{6,8}$/`); cwd resolution |
| **Property tests** | First-line replacement over a generated corpus (CRLF, LF, no trailing newline, empty file, BOM, unicode, long inert bodies) — assert byte-identity from the first line break onward, and that the written form is always canonical |
| **Fake CLI harness** | A script named `claude` (`.cmd` shim on Windows) replaying scripted `--json` sequences, delays, non-zero exits, malformed JSON, unknown enum values. Covers the whole error taxonomy deterministically with no real agents |
| **Integration (real CLI)** | `@vscode/test-electron` in CI where the CLI is installed, using **`--exec` jobs** as free stand-ins (real supervisor, real ids, real states, zero token cost). Asserts: create → bind → attach → **close tab → job still `working`** (the R-130 gate) → reattach → stop → rm |
| **Manual matrix** | Reload, reboot, two windows, moved/renamed/deleted files, `CLAUDE_CONFIG_DIR` set, alongside `anthropic.claude-code`, high-contrast + light/dark, screen reader |

`R-130` is the release gate: if closing a tab ever stops a job on any platform, the release stops.

---

## 10. Packaging

- TypeScript, bundled with esbuild to a single file; `.vscodeignore` trims to bundle + assets +
  README/CHANGELOG/LICENSE + `package.nls*.json`.
- **Zero runtime dependencies.** The file format needs no parser (§4), so the shipped bundle is our own
  code against the `vscode` API and nothing else.
- `engines.vscode ^1.90.0`; `extensionKind: ["workspace"]`; `capabilities.untrustedWorkspaces:
  "limited"`; activation strictly lazy (R-810).
- Contributions: `customEditors` (`*.session`, `priority: default`), `views` + `viewsContainers`,
  `commands`, `menus`, `configuration`, `colors` for badge tokens, `l10n`.
- CI: lint → typecheck → unit → fake-CLI integration → real-CLI integration (matrix) → package →
  publish on tag via `vsce` with an OIDC-authenticated token.
