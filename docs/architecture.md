# Architecture

How the behaviour in [openspec/specs](../openspec/specs/) is built.
`R-nnn` numbers are in the headings there. What is specified and not built yet, such as the sessions tree, is in
[openspec/changes](../openspec/changes/). Facts marked ✅/📄/🔬 are defined in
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
| **ClaudeCli** | Resolve the executable **through to a native binary** (R-701), capability-probe, spawn argv arrays, parse `agents --json`, log every invocation | Build shell strings; spawn any interpreter or `.cmd`/`.ps1`; touch the filesystem state tree |
| **Sandboxes** | Everything `sbx`: list, create, run `claude` inside, read a sandbox's sessions, hold it running while needed (R-650…R-659). `ClaudeCli` sends a reference `<sandbox>/<id>` here, so callers do not tell the two apart | Start a stopped sandbox to read its status; keep one running after VS Code |
| **SessionFileStore** | Read the id from line 1, replace line 1 on write with CAS | Parse, interpret or transmit anything after line 1 |
| **SessionRegistry** | Own the map *file URI → binding + derived state*; emit change events; reconcile files against jobs; hold orphans | Spawn processes or render UI |
| **StatusPoller** | Adaptive cadence, single in-flight poll, filesystem watch trigger, backoff; opportunistic read of a job's `detail` and times for the Sessions view (R-311) | **Derive state** from Tier 2 files — the annotation is cosmetic and its absence is never an error |
| **AttachmentManager** | Create/reveal/dispose terminals, the **advisory** attach registry, reload restoration, eviction detection (R-165) | Write to a session's stdin unbidden; treat the registry as authoritative |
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
- Terminal icons, colours and names are immutable after creation (R-122). The state is on the tab as a
  file decoration, the same one the file has in the Explorer (R-309, §5).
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
        │     ├─ attached elsewhere (registry) ► Peek logs / Take over here / … (R-161)
        │     ├─ job present ────────────────► attach                             (R-120)
        │     ├─ job absent ────────────────► JOB_MISSING, recovery offered       (R-151)
        │     └─ unbound ───────────────────► create ─► resolve id ─► write back  (R-110…114)
        │
        └─ AttachmentManager.attach
              terminal(shellPath=cli, shellArgs=['attach', job], cwd, name=basename)
```

Creation is serialised per file URI by an in-process promise cache, so a double click cannot produce two jobs
for one file (R-113). Two windows can: that is `openspec/changes/coordinate-windows`.

### Identity resolution after dispatch

Because `--bg` ignores `--session-id` ✅, identity is discovered:

```
t0  record dispatchTime  (Date.now(), a NUMBER)
t1  spawn: claude --bg [flags]      → parse "backgrounded · <id> · <name>"   (fast path)
t2  poll  claude agents --json --all every 250ms→2s, ≤60s
        match kind==='background' ∧ cwd ∧ name ∧ startedAt >= dispatchTime, newest first
t3  write the id as line 1 (CAS; bytes after the first line break untouched)
t4  attach
```

The stdout line is never the sole mechanism (R-222): stdout formatting is presentation, `--json` is
contract. Four properties of that poll are load-bearing and each was a real bug avoided (S-10):

- `startedAt` is **epoch milliseconds**, so the comparison is number-vs-number. Against an ISO string it
  coerces to `NaN >= n` → `false`, and binding would silently never happen.
- `startedAt` **mutates once** shortly after the row appears (observed +1289 ms). It is a one-shot
  discovery filter and nothing else — never an identity key, never cached, never diffed on.
- `pid` and `status` are **absent for the first ~2 s** — precisely the window this poll runs in. Both are
  optional or the parser throws on the very first poll.
- The full conversation UUID is right there as `sessionId` on every background row, and
  `id === sessionId.slice(0, 8)` (11/11). Nothing needs to be reconstructed from transcript filenames.

`claude --bg` **exits 0 even when the job fails**, so `DISPATCH_FAILED` is mostly *not* a non-zero exit:
it is the resolved row reaching `state: failed`, or no row appearing at all. A non-zero exit is a
foreground refusal before any job exists. It is final, so no row is polled for. Claude Code's folder trust is
the one users meet, reported as `FOLDER_NOT_TRUSTED` (R-602).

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
DANGLING ──recover: recreate | rebind | resume──────► RESOLVING     (revives)
```

Orthogonal flags, not states (R-303, R-136): `attached` (this window / another window / none) and
`parked` (`pid` absent → dimmed + "process parked" tooltip).

**Derivation is a pure function** (R-304):

```ts
derive(row: AgentRow | undefined, facts: { hasTranscript: boolean; everPrompted: boolean;
                                           needs?: string }): Derived
```

Unit-tested across the full cross-product `state × status × pid-presence × waitingFor-presence ×
hasTranscript × everPrompted`, including unknown future enum values → `unknown` rendered neutrally
(R-713). `needs` is the optional Tier 2 string; it may only *promote* to NEEDS_INPUT, never demote.
With `needsAsk` beside it, the turn is over and the text asks about next steps: that is DONE (S-17).

Three non-obvious rules, forced by measurement (S-10):

- `state=blocked ∧ pid ∧ !everPrompted` → **AWAITING_FIRST**, not NEEDS_INPUT. The CLI groups a
  never-prompted session under `blocked`, and an alarm on every new session is noise (R-302). Note the
  discriminator is *our own* `everPrompted`, corroborated by `!hasTranscript` — `--json` has no field for
  it.
- `state=blocked ∧ pid` with no positive evidence → **IDLE**, not NEEDS_INPUT (R-305). `blocked`
  alone also stands for finished turns and idle sessions, so it would raise an alarm for each of them.
- `state=blocked ∧ !pid` → **IDLE**. That is an `--exec` shell job sitting at a prompt, not an agent
  needing anything. It has a file only when it was imported or bound by hand.

`status: 'waiting'` with a `waitingFor` means that something has to be submitted: a dialog, a permission or
a plan (S-17). Older versions of the CLI do not report it for background sessions (S-10); there a `needs`
text without `needsAsk` is the sign (R-305).

---

## 6. Status pipeline

```
fs.watch(~/.claude/{jobs,sessions,daemon})  ─debounce 150ms─┐
timer (4s active / 15s idle / paused unfocused)  ───────────┤
explicit invalidation (post-dispatch, post-stop) ──────────►┤
                                                            ▼
                                    StatusPoller  (≤1 in flight)
                                                            │
                                    claude agents --json --all   ~430ms ✅
                                                            │
                                    (+ per-row state.json detail, Tier 2, best-effort)
                                                            ▼
                                    Snapshot (immutable, timestamped)
                                                            │
                       ┌────────────────┬───────────────────┼──────────────┐
                       ▼                ▼                   ▼              ▼
                  Decorations     Sessions view         Status bar    Notifications
                (diffed; dots      (one list, all     (counts;      (transitions
                 and tabs,          states)            weak spin,    into a question
                 pink for a                            loud bg)      or an ending)
                 request)
```

- One unscoped `--all` call per poll, filtered client-side by cwd prefix — cheaper than per-folder
  invocations, and it yields orphans (R-312) and cross-project rows (R-314) free (R-803). `--all` is
  measured free (430 vs 436 ms ✅) and is the only way to get a deterministic row set.
- **The poll is one process, and that is not an optimisation — it is the only affordable shape.** ~693 ms
  of any `claude` invocation is process startup (S-7), so anything per-row costs ~780 ms × rows whether
  run serially or concurrently. This is why the row detail comes from a file read rather than
  `claude logs` (R-311), and why nothing in the pipeline may grow a per-row subprocess.
- **When to poll** is the pure `core/pollPlan.ts`. A file that names a session needs it, and so does the visible
  Sessions view, which also makes the poll read the host when all files are for sandboxes (R-811).
- **The Sessions view** is a pure model, `core/sessionTree.ts` (order, icons, texts, the number in the title, and the words of
  `contextValue` that the menus match), and a thin provider, `ui/sessionTree.ts`. While visible, the provider reads
  the record of each listed job, at most 8 at a time. `core/lastChange.ts` works out from it, and from what the registry
  saw itself, when the state last changed (S-18). The number of sessions that need input (R-315) is counted after every
  poll, also while the view is hidden, and then only `blocked` sessions without a file are read. `SessionRegistry.orphanRows()`
  gives the sessions without a file, compared by real path, and `onDidList` fires after every poll, because those can
  change when no file does. The view's `when` is `sessionFiles.viewEnabled`, which the extension sets when it has
  started; without it VS Code would start the extension wherever the Explorer is shown (R-810). It holds the setting
  too: after an update with **Restart Extensions**, `config.…` in a `when` stayed false for a new setting. A command takes a row as its argument, but only
  its id counts, which is checked and looked up again (R-613).
- Watching `~/.claude` is a *trigger* only (Tier 2). Watch failure → timers alone, logged once.
- **Only a question colours a name** (R-306). A badge has the colour of its label, so the states are
  characters with a colour of their own (🟡 🔴 🟢 🔵), or signs with different shapes
  (`decorations.style`). Each state carries an `attention` tier in `core/presentation.ts`: `question`,
  `finished`, `progress` or `none`. `decorations.level` picks how much is shown — `progress` (default:
  all but `none`), `attention` (without `progress`), `all`.
  Folders mirror files at the default, worst state first, with the priority order arranged so the
  sessions that want the user always come first (`done` before `working`); at `attention` a folder rolls
  up questions only. The decision is two pure predicates plus a rollup (`badgesFile`, `badgesFolder`,
  `rollup`), unit tested without an extension host. A settings change repaints every decorated URI
  directly, since the poll that follows only fires for changed states (R-410).
- **Seen is a registry fact** (R-307). `SessionEntry.seen` says the user has looked at the session in
  its current state; `applyRows` resets it on every state change and `markSeen(uri)` sets it and fires.
  `ui/attention.ts` is the only writer: it marks the active attachment's session seen on
  `onDidChangeActiveTerminal` and on window focus, treats a state change on the active terminal as
  seen immediately, and the peek-logs command marks seen too. Persistence is the state the file was
  in when looked at (`workspaceState`), reconciled per change by the pure `reconcileViewed` — a match
  after a reload restores the flag, a different informed state forgets it, an uninformed state
  (`dangling` before the first poll) leaves it alone. Consumers read `seen` through `effectiveAttention`:
  a seen ending renders as `none` at `progress`/`attention`, a question and work are untouched, and
  `level: all` ignores it. The status bar's background goes away for a seen question.
- **Tabs are matched by order** (R-309, S-16). VS Code asks the provider about `vscode-terminal:/<ws>/<n>`,
  and the API does not tell a terminal's number. `core/tabMatch.ts` finds it: one new tab and one new
  number belong together; otherwise the provider is registered again, and VS Code asks about all tabs in
  the order of `window.tabGroups`, followed by the panel's own list in a window that was just loaded.
  When the counts do not fit, there is no match and no sign. `ui/terminalTabs.ts` collects the input.
- **The provider registers again after git** (R-306, `ui/gitDecorations.ts`), because the one registered
  last decides the colour of a name. On a folder with changed files VS Code shows git's dot in place of
  every badge, so a question also colours the folder's name (R-301).
- **The status bar speaks for all sessions** (R-320). `core/summary.ts` turns the states into
  `$(sparkle) 3 · $(sync~spin) 2 · 1!`; `ui/statusBar.ts` renders it and takes the warning background
  only while something needs input. Click → `sessionFiles.showSessions`, a quick pick most urgent first.
- `POLL_FAILED` → backoff 2 s → 60 s, status bar `$(warning)`, decorations **frozen** with a "stale
  since HH:MM" tooltip. Never silently wrong (R-502).
- **Notifications** (`ui/notifications.ts` over the pure rules in `core/transitions.ts`). The last
  *informed* state per file is remembered in `workspaceState`; `announces(previous, next, level)`
  fires only for a real transition into `needs-input` (default) or, at `all`, `done`/`failed`. States
  that carry no information about the job — `unbound`, `dangling`, `unknown` — are neither recorded
  nor treated as a previous state, which is what stops the first poll after activation and every
  window reload from re-announcing (R-333). Suppressed while the session's terminal is the active one
  in a focused window (R-330). One poll's worth of transitions is batched (250 ms) and `coalesce`
  collapses more than two toasts in five seconds into one summary (R-332). *Don't notify
  for this session* is per file, keyed to the bound job id, so a rebind lifts it (R-331).

---

## 7. Attachment management

- **One attachment per job per window**: a `Map<jobId, Terminal>` plus `onDidCloseTerminal` cleanup.
- **Cross-window registry** at `<globalStorage>/attach-locks/<job>.json` = `{pid, windowId, file,
  heartbeat}`, refreshed every 5 s, stale after 20 s, removed on close and on activation sweep (R-160).
  **Advisory, and structurally incapable of being anything else** (R-164): an attach leaves *no* trace
  anywhere — no row change, no CLI-side lock, no `state.json` rewrite, no daemon-log entry ✅ (S-1). So
  this file only ever describes attaches *we* made; a terminal user attaching by hand is invisible to it.
  It warns; it never gates.
- **Attach is a takeover** (R-161). A second `attach` evicts the first client (9/9 ✅) and leaves the job
  untouched, so there is nothing to protect — only someone to warn. Peek logs is the default offer.
- **Eviction detection** (R-165): our client exiting with **code 0** plus stderr `Session opened in
  another window`, or the APC sequence `ESC _ cc-detach-msg;E<reason> ESC \`. Indistinguishable from a
  clean exit if only the code is checked — and it **MUST NOT** be reported as a crash.

  **Not implementable as written, and M1 does not implement it** (found while building the attachment
  manager). Both signals live in the client's *output*: a `vscode.Terminal` created with
  `shellPath`/`shellArgs` gives no access to its stdout or stderr — there is no read API, and
  `onDidWriteTerminalData` remains proposed, so an extension cannot see the stderr line or the APC
  sequence at all. Only `exitStatus` is observable, and it is `{code: 0, reason: 3}` for a detach, an
  eviction and a self-exit alike (S-3). The one usable signal is therefore the advisory attach registry
  (`attachLocks`): if another window's lock for the job appeared after ours, our client leaving was
  probably an eviction. That is a guess about *another window*, never about a terminal user attaching by
  hand (R-164 — an attach leaves no trace anywhere), which is why nothing here asserts it. What M1 does
  instead: the exit is logged verbatim and uninterpreted, and no closed attachment is ever reported as a
  crash. Reconsider if `onDidWriteTerminalData` is finalised, or if the CLI grows a way to ask who is
  attached.
- **Reload restoration** (R-134): open attachments are recorded in `workspaceState` as
  `{file, jobId, terminalName, position}`. Restoration is real but **conditional and lossy** ⚠️→✅ (S-2), so the
  activation algorithm is fixed:

  1. Read `terminal.integrated.enablePersistentSessions` via `inspect()`. Effectively `false` → skip
     adoption entirely, fresh attach (R-134b). With it off, a reload leaves `window.terminals` **and**
     `tabGroups` empty — not even the tab survives.
  2. Otherwise scan `window.terminals` for `t.name === terminalName` (R-134a). **Not** `creationOptions`:
     after a reload it is rewritten to the default profile (`shellPath` becomes `pwsh.exe`, key set
     changes, `location` disappears), so `shellArgs` can no longer yield the job id. **Not**
     `window.tabGroups` either — `TabInputTerminal` has no properties at all, so a tab yields strictly
     less than `window.terminals` already does. The name is the only surviving key, which is what makes
     R-122a load-bearing.
  3. Liveness-check the candidate via `Terminal.state.shell` (`"claude"` vs a stray `"pwsh"`), driven by
     `onDidChangeTerminalState` with a timeout — it is **eventually consistent**, absent at t+0 and
     present by t+3 s, so a single sample would reject a good terminal (R-134c).
  4. On any failure, fresh attach — idempotent and cheap, since `attach` is a client and known harmless
     to the job. `restoreMissing` does this after activation, in the background, for every record without
     a terminal; it first checks the file's binding, one `agents --json` listing, and the attach lock.
     A lock counts only if its owner is alive and its heartbeat advances, so a killed window's note does
     not block its own restart.
  5. Close the empty shell VS Code left in a lost session's tab, recognised by position (`core/restore.ts`,
     S-12). Positions are matched before anything is opened, because every new tab shifts them.

  Two things the sweep must tolerate (R-134d): a *reopen* (as opposed to a reload) kills the client and
  **re-executes the original command line**, so a live attachment may already exist before this code
  runs — do not create a second; and abnormally terminated windows leave unowned editor-area `pwsh`
  terminals behind, which must be ignored but **not disposed**.
- **Detach** (R-132): `sendText('\x1a', false)`, wait ≤ 2 s for the terminal to leave `window.terminals`,
  then dispose in both branches. ✅ S-3: delivered through conpty, client exits in **593–770 ms** (4/4,
  including on a terminal adopted after a reload), job stays `working`. The eviction confound was
  excluded by captured stderr (empty vs `Session opened in another window`) and an OS-level client
  poller — which is also the shape any regression test must take, since a successful detach and an
  eviction are **identical** in `exitStatus`: `{code: 0, reason: 3}` for a detach, an eviction *and* a
  self-exiting process alike. Hence R-132a: success is "the terminal is gone within the timeout", never
  an exit code. Hard dispose remains the fallback and is safe on its own — documented (D-5), observed
  nine times over (S-1).
- The manager never writes to stdin except for explicit user commands (R-124).

---

## 8. Error taxonomy

Every error is `{ code, message, primaryAction, detail }`. `detail` goes to the output channel, never
into a notification body (R-500). `CLI_TOO_OLD`, `SUPERVISOR_UNREACHABLE`, `SUPERVISOR_ENV_STALE` and
`ATTACH_FAILED` are defined and not raised yet; see `report-environment-problems` and `complete-recovery` in
[openspec/changes](../openspec/changes/).

| Code | Detected by | Primary action | Degraded state |
| --- | --- | --- | --- |
| `UNTRUSTED_WORKSPACE` | `workspace.isTrusted` | Trust workspace | No CLI execution at all; text editing only |
| `CLI_NOT_FOUND` | Resolution exhausted | Set path… | Commands disabled; files open as text |
| `CLI_TOO_OLD` | Capability probe | Open install docs | As above, naming the missing capability |
| `AGENT_VIEW_DISABLED` | `settings.json` / env / policy 📄 | Open settings | Explain; offer a plain interactive terminal marked **not detach-safe** |
| `SUPERVISOR_UNREACHABLE` | `daemon status` exit 1 **and** a job expected | Retry | Any dispatch restarts it; offer `daemon.log`. Not an error when no jobs exist (R-511) |
| `DISPATCH_FAILED` | Mostly **not** a non-zero exit — `claude --bg` exits 0 when the job fails ✅. Detected by the resolved row reaching `state: failed`, or by no row appearing at all; a non-zero exit other than trust also lands here | Retry; for a `failed` row, run `claude logs <id>` (R-504) | Verbatim output and the real command line in the placeholder; **no binding written** |
| `FOLDER_NOT_TRUSTED` | `--bg` exit 1 with `Workspace not trusted …` on stderr ✅ (issue #1) | Run `claude` in the folder | Interactive `claude` in the dispatch cwd shows the trust prompt. The placeholder re-attempts every 2 s and opens the session once trusted. **No binding written** until then (R-504, R-602) |
| `SUPERVISOR_ENV_STALE` | Dispatch fails or the job lands `failed` while an attached session in the same cwd works | Restart the supervisor | Names the cause: a `--bg` worker inherits the daemon's environment frozen at daemon start, not ours ✅ (R-503) |
| `RESOLVE_TIMEOUT` | No matching row in 60 s | Run `claude agents --cwd <folder>` | No binding; the agent view shows the job that was not matched (R-504) |
| `JOB_MISSING` | Binding absent from `--json --all` | Recover… | `?` badge, waits for the user (R-151) |
| `ATTACH_FAILED` | `No job matching …` | Recover… | Immediate reconcile first |
| `POLL_FAILED` | Spawn/parse failure ×N | Show Output | Backoff; decorations frozen + stale tooltip |
| `SANDBOX_UNAVAILABLE` | `sbx` not found, or it exits non-zero | Follow `sbx`'s own message | Sandboxed sessions keep their last state or show `?`; host sessions are unaffected |
| `SANDBOX_MISSING` | The named sandbox is not in `sbx ls --json` | Recover… | Its sessions are gone with it. Recovery asks for another sandbox |
| `FILE_CONFLICT` | CAS mismatch after retry | Reload file | Binding not written; session still running and recoverable via orphan import |
| `FILE_UNPARSEABLE` | First line is neither empty nor an id | Edit file | Open as text + diagnostic; never dispatched from (R-212, R-613) |
| `ELEVATED_DEFAULTS` | `defaults.permissionMode` is `auto`/`dontAsk`/`bypassPermissions` | Review… | Modal confirm, remembered per mode; without it no session starts (R-622) |
| `CWD_INVALID` | The directory is outside the workspace, not shared with the sandbox, or gone | Show log | No session starts (R-117, R-654) |

**Explicitly not errors**, each of which naively looks like one:

- Our attach client exiting 0 with `Session opened in another window` — a takeover elsewhere, reported as
  information (R-165).
- `claude daemon status` → not running with no jobs expected — the supervisor self-exits when idle
  (R-511).
- `claude logs <id>` → *"job not found"* while the row still exists — a retention window, not a dead job
  (⚠️ its length is UNDETERMINED, so nothing may branch on the timing).
- `pid`/`status` missing from a row — normal for the first ~2 s of any job and permanent for `--exec`
  jobs (R-303).
- A detach that times out without the terminal closing — the dispose runs anyway and the outcome equals
  hard dispose, which never harms the job (R-132b).
- **Any** `TerminalExitStatus`. `{code: 0, reason: 3}` is what a graceful detach, an eviction and a
  self-exiting process all produce, so the value carries no information about intent (R-132a). Only
  `reason: 1` (`Shutdown`) is unambiguous, and it means the window is closing: suppress the R-131
  notification and skip reconciliation.
- Editor-area terminals at activation that the extension never created — unowned leftovers after an
  abnormal window exit. Ignore them; do not dispose them (R-134d).

Invariant: no code path reports success it has not verified. A binding is written only after a
`--json` row confirms the job; an attach is reported only after the terminal exists. Its dual matters just
as much: no code path reports failure it has not verified either — most of the cases above would be false
alarms, and one of them (eviction) fires every time the user attaches from a second window.

---

## 9. Testing strategy

| Layer | Approach |
| --- | --- |
| **Pure units** | `derive()` cross-product; id reading (bare short id, UUID, `id:` prefix, whitespace, garbage → R-212); argv builders (assert no shell metacharacter ever reaches a command line, and that the only file-derived arguments are an id matching `/^[0-9a-f]{6,8}$/` and a valid sandbox name); cwd resolution |
| **Property tests** | First-line replacement over a generated corpus (CRLF, LF, no trailing newline, empty file, BOM, unicode, long inert bodies) — assert byte-identity from the first line break onward, and that the written form is always canonical |
| **Fake CLI harness** | A scenario replayer **injected at the `ClaudeCli` seam** — scripted `--json` sequences, delays, malformed JSON, unknown enum values, a mutating `startedAt`, a key set that grows between polls. Covers the whole error taxonomy deterministically with no real agents. It is *not* a script on `PATH`: R-701 resolves to a native executable and `.cmd` + `shell:false` fails by design (S-9), so a shim fake could not exercise the production spawn path anyway |
| **Spawn-path tests** | The part the fake cannot cover: resolution against the four real shim shapes (`.cmd`, `.ps1`, extensionless, native) must reach the native `.exe`, and direct `shell:false` spawns of the first three must fail (`EINVAL`/`EFTYPE`/`ENOENT`) — pinning *why* resolution exists. Plus the injection canary: an argv element of exactly `&&`, and one of exactly `\|`, must have no side effect and lose no stdout (R-610) |
| **Integration (real CLI)** | `@vscode/test-electron` in CI where the CLI is installed, using **`--exec` jobs** as free stand-ins (real supervisor, real ids, real states, zero token cost). Asserts: create → bind → attach → **close tab → job still `working`** (the R-130 gate) → reattach → stop → rm |
| **Terminal lifecycle** | Reload and detach are **automatable** — no clicks (S-2/S-3 pattern, reusable from `.spikes/vscode-harness/`): the test extension drives `workbench.action.reloadWindow` itself and straddles the extension-host restart via an append-only log plus a disk-persisted step counter. Asserts (a) adoption by name after a reload, in both `enablePersistentSessions` states, plus a fresh attach when off; (b) graceful detach **with the two controls S-3 needed** — a benign non-submitting write must *not* kill the client, and a forced second attach must produce the eviction stderr — because a detach and an eviction are identical in `exitStatus`; (c) an unowned `pwsh` terminal at activation is neither adopted nor disposed |
| **Manual matrix** | Reboot, two windows, moved/renamed/deleted files, `CLAUDE_CONFIG_DIR` set, alongside `anthropic.claude-code`, high-contrast + light/dark, screen reader. *Reload is deliberately absent* — it is covered above |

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
  `commands`, `menus`, `configuration`, `colors` (the name of a waiting session), `languages` (the file icon), `l10n`.
- CI: lint → typecheck → unit → fake-CLI integration → real-CLI integration (matrix) → package →
  publish on tag via `vsce` with an OIDC-authenticated token.
