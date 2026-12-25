# CLI dependency contract

Every fact this extension depends on, how it was established, and what happens when it stops being
true. If a behaviour is not in this document, no code may rely on it.

**Environment of record:** Claude Code CLI `2.1.234` (native binary, `~/.local/bin/claude.exe`),
VS Code `1.133.0`, Windows 11 Pro 26200, `anthropic.claude-code` extension installed.

**Legend** — ✅ verified here · 📄 documented at `code.claude.com/docs` · 🔬 unverified, spike exists.

---

## 1. Dependency tiers

The CLI's agent view is a **research preview**: *"the interface and keyboard shortcuts may change."* 📄
So the contract is tiered, and the tier of every fact below is stated.

### Tier 1 — may depend on (documented surface)

`claude --bg`, `claude attach`, `claude logs`, `claude stop`, `claude rm`, `claude respawn`,
`claude agents --json`, `claude daemon status`, and the flag set in §3. Breakage here is a real
regression in a documented interface, and we fail loudly with an actionable error.

### Tier 2 — optional fast path, must degrade silently

Files under `~/.claude` (or `$CLAUDE_CONFIG_DIR`): `jobs/<id>/state.json`, `sessions/<pid>.json`,
`daemon/roster.json`, `projects/<mangled>/<uuid>.jsonl`.

**Permitted uses, exhaustively:**
1. As a **watch trigger** — a change means "poll now" (R-802).
2. To **enrich a tooltip** with a last-activity line, clearly best-effort.
3. To answer "does a transcript exist yet?" for the *Awaiting first prompt* state (R-302).
4. To **recover a conversation UUID** for a dangling file by matching `projects/<mangled-cwd>/<shortid>*.jsonl`
   — best-effort, since the file no longer stores the UUID (R-202); failure falls back to a quick-pick
   over that folder's transcripts.

**Forbidden:** deriving displayed state, job identity, or any lifecycle decision. Enforced by a
verified inconsistency: for one session, `jobs/<id>/state.json` said

```json
{ "state": "working", "lastActivity": … }
```

while `claude agents --json` said `"state": "blocked"` ✅. The internal vocabulary is not the API's
vocabulary. Any missing/renamed file is logged once at debug level and the extension proceeds on
timers alone.

### Tier 3 — forbidden

The daemon named pipe (`\\.\pipe\cc-daemon-*`), `~/.claude/daemon/pipe.key`, the peer/RPC protocol,
TUI screen scraping, synthesising TUI keystrokes beyond the documented detach keys, and writing
`~/.claude/ide/<port>.lock`.

---

## 2. Background sessions and the supervisor

| # | Fact | Status | Consequence if it breaks |
| --- | --- | --- | --- |
| B-1 | `claude --bg [prompt]` dispatches a session hosted by a per-user supervisor process, printing `backgrounded · <id> · <name>` | ✅ | `DISPATCH_FAILED`, verbatim output, no binding written (R-114) |
| B-2 | `claude --bg` with **no prompt** is valid: `backgrounded · 3e11066a · <name> (idle — send a prompt to start)` | ✅ | Creation would need a synthetic prompt — refused; we would instead ship create-on-first-open-with-prompt and change the UX |
| B-3 | The supervisor auto-starts on first `--bg` and **self-exits when no sessions remain** | ✅ | `daemon status` → `not running` must stay non-alarming (R-511) |
| B-4 | A job is a child of the supervisor, not of the invoking terminal | 📄 | The whole premise (R-130). Detected in M0 by the close-safety test; would be a release blocker |
| B-5 | Jobs survive VS Code exit and window reload | ✅ | As B-4 |
| B-6 | After a machine reboot, jobs are stopped but rows remain resumable | 📄 | Render `stopped`; attach revives (R-135) |
| B-7 | An idle job's process is reaped after ~1 h; `pid` disappears from `--json` | 📄 | Must render as parked, never failed (R-136) |
| B-8 | `claude daemon status` reports the supervisor; `claude daemon stop --any [--keep-workers]` stops it | ✅ | Diagnostics only; the extension never stops the daemon |
| B-9 | `CLAUDE_CONFIG_DIR` relocates the entire state tree and yields a separate supervisor instance | 📄 | All path derivation goes through one resolver (R-703) |

---

## 3. Dispatch flags

Used at dispatch (`--bg`), verified present in `claude --help` on 2.1.234 ✅:

**No flag is ever derived from file content** (R-200). Session files hold an id; flags come from
settings or are derived from the file's *location* and *name*.

| Flag | Source | Notes |
| --- | --- | --- |
| `--name <s>` | **File basename**, sanitised | Display only — `attach` rejects names ✅ (R-112) |
| `--model <s>` | `sessionFiles.defaults.model` | Passed through unvalidated except for shape |
| `--effort <e>` | `sessionFiles.defaults.effort` | `low\|medium\|high\|xhigh\|max` |
| `--permission-mode <m>` | `sessionFiles.defaults.permissionMode` | Elevated modes confirmed once per workspace (R-622) |
| `--agent <s>` | `sessionFiles.defaults.agent` | |
| `--add-dir <p>` | `sessionFiles.defaults.addDirs[]` | Repeatable; outside-workspace paths confirmed (R-623) |
| `--settings <json>` | `sessionFiles.terminal.tui` | ✅ **S-11**. Takes settings **JSON inline**, not only a path. The extension emits exactly `{"tui":"fullscreen"}` or `{"tui":"default"}` from a closed enum — never interpolation (R-620a). Lands in `launch.args` **and** `respawnFlags`, so `respawn` keeps it |
| `--resume <uuid>` | Recovery only | ✅ S-14. Needs no prompt. **Never** `--fork-session` (I-10). The id can stay the same or change (I-9) |
| `--worktree [b]` | Setting, phase 4 | |
| `--exec <cmd>` | — | ✅ **real but undocumented** (0 matches in `claude --help`). PTY-backed shell job, no transcript, **zero token cost** — the free stand-in for tests. See the two hazards below |

**`--exec` hazards** ✅ (S-5, S-6) — it is the one flag that breaks the contract's own rules:

- It takes a **shell string**, not an argv array, and runs it through the platform shell (**Git Bash**
  here — a Windows path passed to it had its backslashes eaten as escapes). Internally the command is
  `argv.slice(i+1).join(' ')`, so **argv boundaries are destroyed inside the CLI** and *no* quoting
  discipline in the extension can make it safe. Only literal, developer-authored strings may ever be
  passed — never user- or file-derived text (R-610).
- **`--name` MUST precede `--exec`.** Anything after `--exec` is absorbed into the command string:
  `--exec "cmd" --name X` produces a job literally named `cmd --name X`. `--exec` also silently
  discards every other flag, warning `--exec ignores --model --effort --permission-mode (only --name
  composes)`.

**Flag validation is uneven** ✅ (S-5): `--permission-mode` validates its argument; **`--effort` does
not** (`--effort ultra` was accepted and ran). Unknown flags do hard-fail (`unknown option '…'`), which
is what distinguishes a real-but-hidden flag from a typo.

**`claude --bg` exits 0 when the job fails to start** ✅ (S-5) — even with an invalid `--model`, because
the failure occurs in the detached child ("exit 1 before init"). **The dispatch exit code is not a success
signal**; success is determined only by the resolved row (§4 binding) and its `state`. Useful corollary:
dispatching with a deliberately invalid `--model` writes a full `state.json` while failing before any API
call, which is how S-5 captured `respawnFlags` at zero token cost.

**The exception is a foreground refusal, and it is a definite failure.** In a folder where Claude Code's
trust prompt has never been accepted — a fresh `git init` subfolder is the common case — `--bg` exits
**1** before any job exists, with one line on stderr ✅ (2.1.345, issue #1):

```
Workspace not trusted. Run `claude` in <folder> once and accept the trust prompt, then retry.
```

This is Claude Code's own per-folder trust, independent of VS Code's workspace trust. The only supported
way to grant it is to run an interactive `claude` in the folder and accept the prompt. So: a zero exit
proves nothing, and a non-zero exit is reported with the CLI's own words (`FOLDER_NOT_TRUSTED`,
`DISPATCH_FAILED`).

How far trust reaches, measured with zero-cost `--exec 'echo hi'` jobs ✅ (2.1.345):

| Folder | Its own trust | Result |
| --- | --- | --- |
| New plain folder under a trusted plain folder | none | **runs** — trust carries down |
| New `git init` folder under a trusted plain folder | none | **refused** |
| Git repository root under a trusted plain folder | none | **refused** |
| Plain subfolder of that repository | none | **refused** |
| Fresh folder in the temp directory | none, no trusted ancestor | **refused** |

So trust carries down into plain subfolders but stops at a git repository whose own root is untrusted.
`--exec` jobs are refused like any other. Both facts shape the integration runner: its per-run
workspaces live under one fixed parent that is trusted once, outside any repository.

Dropped along with the file fields: `--allowed-tools` / `--disallowed-tools` / `--mcp-config` and any
spawn-`env` injection. Per-session equivalents are set inside the session itself (`/permissions`,
`/model`, `/agents`, `/add-dir`), which the CLI persists with the conversation. **`--settings` came back
for exactly one key** (R-125): it is the only way to give a dispatched session a renderer without editing
the user's own `settings.json`, and it stays safe only because its value is a closed mapping from an enum
to a literal, never a passthrough (R-620a). The general rule the dropped flags encode is unchanged — a
structured value is a sink, so it gets an enum, not a string.

Never used, at any setting: `--dangerously-skip-permissions`,
`--allow-dangerously-skip-permissions` (R-621).

**Ignored by `--bg`:** `--session-id`. Verified ✅:

```
warning: --bg manages the session id; ignoring --session-id
         (use --resume <id> to continue an existing session)
```

This is the single most structurally important fact in the contract — it forces write-after-create
binding (R-222) and points at the recovery mechanism.

---

## 4. Identity

| # | Fact | Status |
| --- | --- | --- |
| I-1 | A job's short id is 8 hex characters, e.g. `7c5dcf5d` | ✅ |
| I-2 | The short id equals the first 8 hex chars of the conversation UUID (**11/11** distinct pairs observed, across `--exec`, prompted, unprompted and other agents' jobs; corroborated at the source by `state.json`'s `daemonShort` beside its `sessionId`) | ✅ S-10 — but **still used only as a recovery hint** (R-203), because the relation is undocumented and `sessionId` is on the row anyway |
| I-3 | `claude attach` accepts the short id, or a prefix of ≥6 chars | ✅ |
| I-4 | `claude attach` **rejects** the full UUID and the session name | ✅ |
| I-5 | Interactive (non-background) sessions cannot be attached; their `--json` rows carry no `id` | ✅ |
| I-6 | Transcripts live at `~/.claude/projects/<mangled-cwd>/<conversation-uuid>.jsonl`. Mangling replaces path separators **and dots** with `-`: `C:\Users\Dmitriy.Smirnov\p` → `C--Users-Dmitriy-Smirnov-p` | ✅ **corrected in S-4** — a separators-only rule silently breaks for any dotted path segment (a `first.last` account name, a `.config` dir, a versioned folder). Implement as a character-class replacement, never a separator split |
| I-8 | `claude rm <id>` destroys the **job dir and worktree only** — never the transcript. The `.jsonl` survives and may still *grow* afterwards (`stop` appends a shutdown record) | ✅ S-4 |
| I-9 | `--resume <uuid>` of a session that is **no longer listed** brings it back with the **same short id, UUID and conversation file**, without a prompt, and `respawn` keeps the conversation. While the session is still listed it starts a **copy** with a new id. An unknown UUID is **not** reported: exit 0 and an empty session. So check first that the conversation file exists, and write whatever id the listing shows into the file | ✅ **corrected in S-14** (2.1.358). On 2.1.234 a resume always gave a new id (S-4) |
| I-10 | `--fork-session` is a **no-op under `--bg`** — behaviour identical with and without it | ✅ S-4 (2.1.234) |
| I-11 | There is **no non-interactive way to prompt an existing job**: no `send`/`prompt`/`msg` surface. A prompt can only be supplied inline at dispatch; a promptless job parks at *"idle — send a prompt to start"* and is reachable only via `attach` | ✅ S-4 |
| I-12 | **Two independent name stores.** `state.json`'s `name`/`nameSource` drives `agents --json`; the transcript's `custom-title`/`agent-name` records drive the `/resume` picker. Dispatch-time `--name` writes both; the SDK's `renameSession` writes only the latter | ✅ S-8 |
| I-7 | A session that has never been prompted has **no** transcript file | ✅ |

**Binding procedure** (R-222), because I-1…I-4 mean identity must be discovered, not chosen:

1. Record `dispatchTime` as a **number** (`Date.now()`).
2. Run `claude --bg …`; try to parse `backgrounded · <id> · <name>` — fast path only. Note it **exits 0
   even when the job fails**, so a zero exit proves nothing; a non-zero exit is a foreground refusal
   (folder trust, §3) and ends the procedure here.
3. Poll `claude agents --json --all` (≤ 60 s, backing off 250 ms → 2 s) for a row where
   `kind === 'background'` ∧ `cwd` matches ∧ `name` matches ∧ `startedAt >= dispatchTime` (number vs
   number — see §5's hazards), newest first. Treat `pid` and `status` as absent: on this first poll they
   usually are.
4. Write the row's `id` as the file's first line (R-220). That is the entire persisted binding — `cwd`,
   `startedAt` and the conversation UUID (`sessionId`) all come straight off the row (R-202).
5. No match in 60 s → `RESOLVE_TIMEOUT`, nothing written. A row that resolves to `state: failed` →
   `DISPATCH_FAILED`, also nothing written.

---

## 5. `claude agents --json`

The status authority. Invocation: `claude agents --json --all` (unscoped; `--cwd <p>` scopes it) ✅.

**Cost: 454 / 473 / 464 / 493 ms** across four warm runs (`Measure-Command`) ✅ — the measurement that
produced the whole polling design (R-800…R-805).

### Observed row shape

> **Corrected in S-10.** The shape previously recorded here was wrong in four independent ways — an ISO
> `startedAt`, a `waitingFor` field that does not exist, a missing `sessionId`, and an assumption that the
> key set is fixed. Evidence: 26 snapshots over 9 background jobs, 15 lifecycle polls of one prompted job,
> and 2 later full listings.

```ts
type AgentRow = {
  id: string                 // 8 hex; background rows only
  sessionId: string          // FULL conversation UUID — id === sessionId.slice(0,8) (11/11)
  kind: 'background' | 'interactive'
  name: string               // --name, else a truncation of the prompt / exec command
  cwd: string
  startedAt: number          // epoch MILLISECONDS, not ISO — and it mutates once (see below)
  state: 'working' | 'blocked' | 'done' | 'failed' | 'stopped'
  pid?: number               // absent on template:"exec" jobs, and for ~2 s after dispatch
  status?: 'idle' | 'busy' | 'waiting'   // co-present with pid; 'waiting' since S-17
}
```

Only **two** key sets occur: 7-key (no `pid`/`status`) and 9-key. They correlate perfectly with
`state.json`'s `template` across all 13 job dirs inspected — `template: "exec"` → 7-key,
`template: "bg"` → 9-key — and `--json` does not expose `template`, so **`pid` present** is the only
in-band proxy for "this is a real agent session, not a shell job".

| Field | Status | Handling |
| --- | --- | --- |
| `id` | ✅ background rows only | Absent → not attachable (I-5) |
| `sessionId` | ✅ **present on every background row** — new | The conversation UUID, free. **Deletes R-202's recovery machinery** |
| `kind` | ✅ `background` / `interactive`; `--exec` jobs are `background` | Filter to `background` |
| `state` | ✅ always present on background rows | **Authoritative.** Unknown value → `unknown`, neutral render (R-713) |
| `status` | ✅ optional — `idle \| busy \| waiting` | `waiting`: something has to be submitted (**S-17**, 2.1.358). Older versions never report it (S-10) |
| `pid` | ✅ optional | Liveness hint (R-303, B-7) **and** the exec-vs-agent proxy above |
| `startedAt` | ✅ **number (epoch ms)** | One-shot `>=` discovery filter only — never an identity or diff key |
| `cwd`, `name` | ✅ | Binding match (§4), grouping |
| `waitingFor` | ✅ optional, with `status: waiting` | `input needed` or `permission prompt` (**S-17**, 2.1.358). Did not exist in older versions (S-10) |
| *summary / last message* | ✅ absent | Row detail must come from `state.json.detail` (§8), not from `logs` (S-7) |

**Three hazards, each of which would have produced a silent bug:**

1. **`startedAt` is a number**, so R-222's `startedAt >= dispatchTime` is number-vs-number against
   `Date.now()`. Following the old ISO example would have compared a number to a string → `NaN >= …` →
   always `false`, and newly-dispatched jobs would *never* have matched. The ISO form does exist, as
   `createdAt`/`updatedAt` in `state.json` — a different field with a different value (~1 s earlier).
2. **`startedAt` mutates once** after the row first appears (observed +1289 ms). A `>=` filter survives,
   but caching it, diffing rows on it, or using it as an identity key will see a spurious change.
   Match on `id`/`sessionId`.
3. **The key set is not stable for one job over time** — the same job was 7-key at dispatch+1.1 s and
   9-key at +3.8 s. A parser requiring `pid`/`status` throws on exactly the first poll R-222 performs.

**`state: "blocked"` is overloaded** ⚠️ and cannot by itself mean "needs attention". Three unrelated
situations all report it: an agent awaiting its *first* prompt, an `--exec` job whose shell exited leaving
a prompt on screen, and any job whose `state.json` `tempo` is `blocked`. Across all 7 jobs where both were
captured, `--json`'s value fits `tempo === 'blocked' ? 'blocked' : state.json.state` (correlation, not
source). The practical consequence: **`--json` exposes nothing that separates "awaiting first prompt" from
"blocked for another reason"** — that discriminator (`detail: "(idle — send a prompt to start)"`, `needs`)
exists only in `state.json`. Best in-band approximation:
`state === 'blocked' && status === 'idle' && pid != null`, which separates agent sessions awaiting input
from exited `--exec` jobs but cannot identify the *first* prompt specifically.

**Since then** ✅ (**S-17**, 2.1.358): a background row has `status: 'waiting'` and a `waitingFor` (`input needed`,
`permission prompt`) while a dialog, a permission or a plan waits. A turn that ended with a question about next
steps is `blocked` or `done` without them, and its text is `needsAsk` in `state.json`.

**Scoping:** `--cwd <p>` is a **case-insensitive, segment-aware descendant match** ✅ — a parent or
grandparent path returns all jobs beneath it; `…\Projects\Session` returns 0 against a job in
`…\Projects\SessionAsFiles` (no false prefix hits); separators, trailing slashes and relative paths are
normalised; ancestors of `<p>` are excluded. 📄 **Its help text is wrong**: it claims to show only
*background* sessions, but it filters interactive rows too. `--all` changes only the **row set**, never the
key set — **always pass `--all`** and filter in-process.

Contract rules: parse defensively (**everything except `id`, `kind` and `state` optional** on background
rows; interactive rows carry no `state` at all), never assume field order, never assume the top level is an
array without checking, and treat a non-zero exit or unparseable output as `POLL_FAILED` → backoff + frozen
decorations with a "stale since" tooltip (R-800…R-804, R-502).

---

## 6. Detach and terminal-lifecycle semantics

The requirement the product exists for. All Tier 1.

| # | Fact | Status |
| --- | --- | --- |
| D-1 | `←` on an empty prompt detaches, leaving the job running | 📄 |
| D-2 | `Ctrl+Z` detaches | ✅ **S-3**: and specifically it detaches **through the Windows conpty** — `Terminal.sendText('\x1a', false)` from an extension reached the client and it exited in **593–770 ms**, 4/4 runs, including on a terminal adopted after a window reload. The job's row was unchanged (`state: "working"`, same `pid`/`startedAt`/`sessionId`) |
| D-2a | A `\x1a` detach is **not** distinguishable from an eviction by exit status, but **is** by stderr | ✅ **S-3**: both produce `{code: 0, reason: 3}` — as does a client that merely exited on its own. The separator is D-8's stderr text: **0 bytes** after a Ctrl+Z, `Session opened in another window` after a forced eviction, captured through the same wrapper. An OS-level poller corroborates the shape: Ctrl+Z takes the client count to 0 with no replacement, an eviction holds it at 1 and swaps the pid |
| D-2b | The client's death takes the **whole conpty process tree** with it | ✅ **S-3**: a `.cmd` wrapper's post-`attach` lines never executed after the client exited — so no cleanup may be hung off `claude attach` returning |
| D-3 | `/exit` leaves the attached client; the job continues | 📄 |
| D-4 | `Ctrl+C`×2 and `Ctrl+D`×2 exit the client, not the job | 📄 |
| D-5 | Killing the attach client's pty (closing the tab) does **not** stop the job — it is a supervisor child | ✅ **S-1**: 9 successive client kills (incl. `Stop-Process -Force`), job state invariant throughout |
| D-6 | `/stop` inside the session ends it | 📄 |
| D-7 | `claude attach` waits up to ~60 s for a starting job before timing out | 📄 |
| D-8 | Attach is **mutually exclusive by eviction, not refusal**: a second `claude attach` on the same job succeeds and renders the session, while the *previous* client is detached within ~1–2 s, exiting **code 0** with `Session opened in another window` on stderr. Repeatable and unbounded (a third evicts the second) | ✅ **S-1** (4/4) |
| D-9 | The evicted client also emits a machine-readable APC string on stdout: `ESC _ cc-detach-msg;E<reason> ESC \`, observed reason `KICKED: Session opened in another window` | ✅ **S-1** |
| D-10 | Attach/detach leaves **no trace** anywhere observable: no lock file in `jobs/<id>/`, `state.json` not rewritten (`updatedAt` frozen, `firstTerminalAt` `null`), no `daemon.log` entry, and the client never appears in `agents --json`. The job's own scrollback contains no mention of the handoff | ✅ **S-1** |
| D-11 | `claude logs <id>` and `claude agents --json` are **non-disruptive** to an attached client (survives both, empty stderr) — "Peek logs" is genuinely read-only | ✅ **S-1** |

D-8…D-10 are what make R-161 implementable and R-164 necessary: the CLI enforces one client per job but
exposes **no way to ask whether a job is attached**, so cross-window awareness can only ever be the
extension's own advisory bookkeeping.

`Sessions: Detach` (R-132) sends a graceful `\x1a`, now verified end-to-end (D-2). It stays behind a
setting with hard dispose as the fallback, because D-5 makes hard dispose safe anyway — so this is
courtesy toward the CLI, not a correctness dependency. What D-2a forces on the implementation is that
**success cannot be read off the exit status**; the only sound observable is *"the terminal is gone
within the timeout"* (R-132a).

### 6.1 VS Code terminal facts (same standing as the CLI facts above)

The extension's attachment lives inside a VS Code terminal, so these are dependencies in exactly the
sense this document means — and each one could stop being true on a VS Code update. Pinned to
`1.133.0`; behaviour observed, typings read from the installed `vscode.d.ts`.

| # | Fact | Status |
| --- | --- | --- |
| V-1 | An editor-area terminal (`location: {viewColumn}`) **survives `workbench.action.reloadWindow`** as the *same OS process*, and reappears in `window.terminals` on the new extension host | ✅ **S-2**: `processId` byte-identical across three extension-host transitions, corroborated outside VS Code by the process table still showing that pid running `claude.exe attach <id>`. The adopted handle is writable — a `\x1a` through it worked (D-2) |
| V-2 | …but **only** while `terminal.integrated.enablePersistentSessions` is effectively `true` | ✅ **S-2**: forced `false`, a reload left `window.terminals.length === 0` **and** `tabGroups` empty, both terminals closing with `TerminalExitReason.Shutdown`. Default is `true`; no override in this user's `settings.json` — so the extension has this by default, not by choice, and **must read it** (R-134b) |
| V-3 | `Terminal.creationOptions` is **rewritten** after a reload and cannot identify an attachment | ✅ **S-2**: `shellPath` becomes the default profile `C:\Program Files\PowerShell\7\pwsh.exe`, the key set changes to `["name","shellPath","shellArgs","cwd","env","hideFromUser","titleTemplate"]`, and `location` is gone. Every post-reload and post-reopen snapshot, 5 runs. The original argv *is* persisted inside VS Code — the reopen path re-runs it — just not exposed |
| V-4 | `TabInputTerminal` carries **no data at all**, so `window.tabGroups` is not an identity source | ✅ **S-2**: `Object.keys(input).length === 0` on every terminal tab in every run; the 1.133.0 typings declare only a constructor. A tab yields `label`, which is strictly less than `Terminal.name` |
| V-5 | `Terminal.name` **is** preserved verbatim across both reload and reopen — the only surviving adoption key | ✅ **S-2** (R-134a; makes R-122a load-bearing) |
| V-6 | `Terminal.state.shell` is a usable liveness discriminator but is **eventually consistent** | ✅ **S-2**: `"claude"` for a real attach client vs `"pwsh"` for a stray, but **absent at t+0** after a reopen and present by t+3 s — so it must be driven by `onDidChangeTerminalState`, never sampled once (R-134c) |
| V-7 | A *reopen* is a different mechanism from a *reload*: the client is killed and VS Code **re-executes the original command line** | ✅ **S-2**: graceful `closeWindow` → client exits `Shutdown` → relaunch spawns a brand-new `claude attach <id>` (16468→162500, reproduced 148596→135416), tab and name preserved. A live attachment may therefore exist before the extension's restore logic runs (R-134d) |
| V-8 | Activations can see editor-area terminals the extension never created | ✅ **S-2**: after abnormally terminated windows, up to **two** extra terminals named `pwsh` with default-profile `creationOptions`. They accumulate. Name matching rejects them cleanly; `creationOptions` matching cannot, since V-3 makes a *restored* attachment look identical |
| V-9 | `TerminalExitStatus.reason` is not an intent signal | ✅ **S-2/S-3**: `3` (`User`) observed for a self-exiting process, a Ctrl+Z detach and an eviction alike. Only `1` (`Shutdown`) is unambiguous — the window is closing (R-132a) |
| V-10 | When the pty host has lost a persistent terminal, VS Code puts a **default-profile shell** in its editor tab, in the same group and at the same index. By extension activation it has already renamed itself, so `Terminal.name` no longer matches | ✅ **S-12** (1.151.1): hard-killed window, relaunched; log says `Could not find pty N on pty host` |
| V-11 | `Terminal.shellIntegration` is defined on a *live* restored `claude attach` terminal, and `state.isInteractedWith` is `true` on every restored terminal before any input. Neither says anything about what runs there | ✅ **S-12** (1.151.1) |
| V-12 | A `FileDecorationProvider` is asked about terminal tabs in the editor area, as `vscode-terminal:/<workspace id>/<number>`, and its badge and colour appear in the tab and update live. The number is not in the API, and starts again at 1 after a reload. After a registration the tabs are asked about in the order of `window.tabGroups`; the panel's list, shown from two terminals on, asks too | ✅ **S-16** (1.151.1, 1.90.2), undocumented |
| V-13 | When two providers decorate one file, both badges are shown and the provider registered **last** decides the name colour | ✅ **S-16** (1.151.1), undocumented |

V-3 and V-4 together are the load-bearing negative result: they eliminate both surfaces a naive
implementation would use to recognise its own restored attachment, leaving `Terminal.name` (V-5) as the
sole key. **If a future VS Code preserves `creationOptions` faithfully, nothing breaks** — the name path
keeps working; the risk runs the other way, if terminal *names* ever stop surviving.

---

## 7. Lifecycle commands

| Command | Status | Observed behaviour |
| --- | --- | --- |
| `claude attach <id>` | ✅ | Fullscreen TUI in the current terminal; exit 1 and `No session matching '<id>'` on a bad id (2.1.358, S-14; before: `No job matching`) |
| `claude logs <id>` | ✅ **S-7** | **768–812 ms per row** (median) vs 436 ms for one `agents --json` covering *all* rows, and the 693 ms floor is process startup — so concurrency just becomes 20 simultaneous Node spawns. **No flags at all** (no tail/lines/follow). Output is raw PTY bytes: up to ~295 KB of ANSI TUI repaint, growing ≈24 KB/min with session age even when idle. Viable for an explicit user-invoked "Peek logs", **not** for a polled row detail |
| — "job not found" | ✅ **corrected in S-7** | **Time-dependent retention, not `--exec`-specific.** The *same id* returned exit 0 ~2 min after `done` and exit 1 by ~11 min; a stopped job failed within ~1 min; an `--exec` job left `blocked` was still readable after 12 min. Agent jobs are equally affected. Exact window ⚠️ UNDETERMINED (bounded 2–11 min). Always an explanation, never an error |
| `claude stop <id>` | ✅ | Stops the job; the conversation is kept 📄 |
| `claude rm <id>` | ✅ | Removes the job **and its worktree**, also when it is still running; the conversation stays (S-14). "If it's safe": unpushed commits or a worktree that cannot be deleted need `--discard-unpushed` / `--force-remove-worktree` 📄, which the extension must not pass by itself. Not used yet (`openspec/changes/complete-recovery`) |
| `claude respawn <id>` | ✅ **S-5** | **Identity-preserving and flag-faithful.** Returns the **same short id**; `sessionId`, `daemonShort`, `createdAt`, `linkScanPath`, `name`, `intent` and all recorded flags unchanged; **continues the same transcript** (14→15 lines). `respawnFlags` is a real key holding **normalised** tokens (`--name`, `--effort`, `--permission-mode`, `--model`), not argv order. Empty only for `template: "exec"` jobs — a path the extension never takes. So **Restart = `respawn`**, never `rm` + re-dispatch. Exception: a job created via `--resume` records neither `--resume` nor its prompt, so respawning it silently starts it unresumed |
| `claude agents` | ✅ | The TUI agent view; we link to it, never scrape it |
| `claude doctor` | ✅ | Offered in error flows |

**These surfaces are undocumented** ✅ (S-1). `attach`, `logs`, `stop`, `rm` and the `--exec` flag do
**not** appear in `claude --help` (0 matches for `exec` in all 17 128 chars), yet each answers `--help`
in full and works. Verbatim:

```
Usage: claude stop <id>   Stop a background session. Its conversation is kept; resume it later with `claude attach <id>`.
Usage: claude rm <id>     Delete a background session and its worktree. Unlike `stop`, works on already-exited sessions.
Usage: claude logs <id>   Print the background session's recent terminal output.
```

Two consequences. First, **help-text absence is not evidence of absence in this CLI** — the capability
probe (§9) must test behaviour, never scrape `--help` for these. Second, because they are undocumented
they carry a higher breakage risk than their Tier 1 placement implies: pin the observed version
(**2.1.234**) in any compatibility note, and let every call fail soft.

---

## 8. Filesystem map (Tier 2 — reference only)

Rooted at `$CLAUDE_CONFIG_DIR` or `~/.claude` (R-703).

| Path | Contents | Use |
| --- | --- | --- |
| `jobs/<id>/state.json` | Per-job internal state — **vocabulary differs from the API** ✅ | Watch trigger only |
| `jobs/<id>/tmp/` | Scratch | None |
| `jobs/pins.json` | Pinned jobs | None (M4) |
| `sessions/<pid>.json` | Live session metadata by pid | Watch trigger; tooltip enrichment |
| `daemon/roster.json` | Supervisor roster | Watch trigger |
| `daemon/pipe.key`, `\\.\pipe\cc-daemon-*` | Daemon transport | **Tier 3 — forbidden** |
| `daemon.log`, `daemon.lock`, `daemon.json` | Supervisor logs/lock | `daemon.log` offered in `SUPERVISOR_UNREACHABLE` |
| `projects/<mangled>/<uuid>.jsonl` | Transcripts (turns, tool calls, `usage`, `ai-title`) ✅ | Existence check (R-302); conversation-UUID recovery by id prefix (R-202); read-only viewer in M3 |
| `ide/<port>.lock` | Official extension's IDE bridge ✅ | **Filename is the PORT, not the pid** — corrected in S-6, confirmed in the binary (`basename.replace('.lock','')` → `parseInt`). Both locks here shared `pid: 52300`, the single shared extension host. Discovery is `readdir` + cwd-vs-`workspaceFolders` match + `authToken` over `ws://host:port`, with **no process-ancestry check**. Read-only awareness; never written (R-721) |
| `jobs/<id>/state.json` → `lastTerminalAt`, `updatedAt`; `jobs/<id>/timeline.jsonl` | When the state last changed (2.1.358) ✅ S-18: `lastTerminalAt` for every ending, `updatedAt` for an open question, the timeline (a line per step: `at`, `state`) for turns. An answer and a restart are only seen in the listing | Order and age in the Sessions view (R-311) |
| `jobs/<id>/state.json` → `output.result` / `output.detail` | ⚠️ **Generated summaries, not ground truth** | ✅ S-4: both read `"NONE"` while the transcript proved full context and an `ok` reply. **Never** derive state, success or content from these fields — `agents --json` `state` is the only authority (R-300) |
| `settings.json` | User settings incl. `env`, `apiKeyHelper`, `disableAgentView` ✅ | Read to detect `AGENT_VIEW_DISABLED` |

Cleanliness note: every experimental job created while writing this contract (`020693ec`, `ec5e17ab`,
`3e11066a`, `bac96659`) was removed with `claude rm`; `~/.claude/jobs/` was verified to contain only
`pins.json` afterwards, and the supervisor self-exited (B-3) ✅.

---

## 9. Feature detection

No version-string parsing (R-714). One probe at first need, cached per resolved executable
(path + mtime + size):

| Probe | Requires |
| --- | --- |
| `claude --version` exits 0 | Executable is real and runnable |
| `claude agents --json --all` exits 0 and parses as an array | Status authority — the **only** probe that proves the Tier 1 surface |
| A parsed row has `id` + `state` (when any background job exists) | Row shape as contracted (§5) |
| `settings.json.disableAgentView` / `CLAUDE_CODE_DISABLE_AGENT_VIEW` / managed policy 📄 | Not set → background sessions available |

Failure → `CLI_TOO_OLD` or `AGENT_VIEW_DISABLED`, naming the missing capability. When it is switched off, the CLI
says so: `'claude agents --json' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.`, exit 1 ✅ (S-14). The extension stays
loaded and files remain openable as text (R-500).

**Two probes that CANNOT work, both verified — this is the section's most important content:**

- ❌ **Never scrape `--help` for a command.** `attach`, `logs`, `stop`, `rm` and `--exec` are absent from
  `claude --help` yet all work (§7). The previously recorded probe *"`--help` mentions `--bg`, `attach`,
  `stop`, `rm`, `respawn`, `agents`"* would have failed against a perfectly good CLI. **Help-text absence
  is not evidence of absence in this CLI.**
- ❌ **Never probe by offering a flag and checking for rejection.** Validation differs by surface ✅:
  the **root** command silently accepts unknown flags — `claude --definitelynotaflag --version` exits 0
  and prints the version, and `claude --bg -n x --definitelynotaflag` cheerfully created a job — while
  **subcommands** do reject them (`claude agents --definitelynotaflag` → `error: unknown option`). So at
  the root, neither an error nor its absence proves anything about flag support, and a typo'd flag in the
  extension fails *silently*. Only behavioural tests count. (`--effort` also accepts invalid values, while
  `--permission-mode` validates — S-5.)

---

## 10. Spikes referenced here

Run 2026-08-18 against CLI 2.1.234 on Windows 11. Evidence files under `.spikes/`. S-11 is later —
run 2026-09-14 during M1, when the renderer question arrived.

| Id | Question | Outcome | Landed in |
| --- | --- | --- | --- |
| S-1 | What do two simultaneous `attach` clients on one job do? | ✅ **Resolved** — attach is a silent **takeover**: the incumbent is evicted (9/9), the job is untouched, and nothing records it | R-130, R-161, R-164, R-165 · §6 |
| S-2 | Does VS Code restore extension-created editor-area terminals across reload? | ⚠️ **Partly** — the terminal and its process do come back and are re-acquirable, but `creationOptions` is destroyed and the whole behaviour is conditional on a user setting | R-122a, R-134…R-134d · §6.1 (V-1…V-8) |
| S-3 | Does `\x1a` reach the TUI through conpty? | ✅ **Resolved** — delivered, client detaches in 593–770 ms (4/4), job untouched, eviction confound excluded | R-124, R-130, R-132…R-132b · §6 (D-2…D-2b) |
| S-4 | Does `--bg --resume <uuid> --fork-session` work, and what identity results? | ✅ **Resolved** — resume works with an inline prompt; `--fork-session` is a no-op under `--bg`; identity always changes | R-150 · §3, §4 (I-9…I-11) |
| S-5 | Do all dispatch flags land in `respawnFlags`? | ✅ **Resolved** — and better: `respawn` is identity-preserving, so Restart never needs re-dispatch | §5.7 Restart row · §7 |
| S-6 | Can a background session use the IDE bridge? | ⚠️ **Partly** — two verified negatives (`--exec` never; dispatch-time env never reaches the session); the headline stays UNDETERMINED | R-503, R-702, R-722 · §8 |
| S-7 | Is `claude logs` viable as the row-detail source? | ❌ **Rejected** — ~1.8× a full listing *per row*, no flags, raw ANSI; `state.json.detail` replaces it | R-311 · §7 |
| S-8 | Any programmatic job rename? | ✅ **Resolved** — no CLI rename exists; two independent name stores | R-141 · §4 (I-12) |
| S-9 | How do we invoke the CLI safely across install shapes? | ✅ **Resolved** — resolve to the native executable; every shell hop is exploitable | R-610, R-610, R-610b, R-701 |
| S-10 | What is the real `agents --json` row shape? | ✅ **Resolved** — four recorded facts were wrong; see §5 | R-202, R-203, R-222, R-302…R-305 · §5 |
| S-11 | Can a dispatched session get `tui: fullscreen` **without** touching the user’s settings file? | ✅ **Resolved** — `--bg --settings '{"tui":"fullscreen"}'` is accepted, reaches `launch.args`, and is recorded in `respawnFlags` so Restart preserves it; nothing in the CLI's renderer resolution order suppresses fullscreen for a background worker. ⚠️ The *visual* confirmation is manual — `claude logs` returns a normalised snapshot, so no headless probe can tell the renderers apart | R-125, R-125, R-620a · §3 |
| S-12 | What does a lost attach terminal look like after a restart, and can it be recognised? | ✅ **Resolved** — a renamed default shell, recognisable only by tab position | R-134, R-134c, R-134d · §6.1 (V-10, V-11) |
| S-13 | Can a Docker sandbox host background sessions? | ⚠️ **Partly** — all commands work, but the sandbox stops 30 s after its last client. Conversations survive that; a running turn does not | Spec R-650…R-659 |
| S-14 | Is what S-4 found about resuming still true? | ✅ **Resolved** — no: same id, no prompt needed, and a restart keeps the conversation | R-150 · §3, §4 (I-9), §7 |

Two questions remain open **by observation, not by omission**, and are marked ⚠️ UNDETERMINED at every
point they touch: the `claude logs` retention window (§7) and the predicate gating which completed rows
appear without `--all` (§5 — mitigated by always passing `--all`).

Details and method in [implementation-plan.md](implementation-plan.md#spikes).
