# Session Files — Specification

**Working title:** Session Files (VS Code extension)
**Status:** Draft 1.0 — ready for implementation
**Date:** 2026-08-18
**Verified against:** Claude Code CLI `2.1.234`, VS Code `1.133.0`, Windows 11 Pro 26200

| Document | Contents |
| --- | --- |
| **Spec.md** (this file) | Product scope, file format, normative behaviour requirements, UI, settings, security |
| [docs/cli-contract.md](docs/cli-contract.md) | Every CLI/filesystem fact we depend on, its verification status, and its fallback |
| [docs/architecture.md](docs/architecture.md) | Components, sequences, state machine, VS Code API usage, failure handling |
| [docs/implementation-plan.md](docs/implementation-plan.md) | Spikes, milestones, test plan, CI matrix, packaging, release |

New work is specified with OpenSpec, in [openspec/](openspec/). A requirement moves there when a change
alters it, and this file then points to it. Everything still written here applies.

Requirements are numbered `R-###` and use RFC 2119 keywords (**MUST**, **SHOULD**, **MAY**).
Appendix B indexes them. Tests reference these ids.

---

## 1. Origin

The idea this specification expands, verbatim from the first commit:

> This is a repository for and IDE extension to improve working with claude.
> It should be a VSCode extension.
>
> Desired behavior:
> In the project tree, I can create a .session file. It stores and ID id of claude session.
> Opening this file in VSCode actuall starts the terminal with respective session and shows it in editor.
>
> CLosing the file does not actually close the session - so I can give agent a task and close the tab.
> If there is ongoing work in the session, it should have dot icon in the tree.

The idea survives research intact. What changed is **how much of it we build** — and one refinement
of the dot: it speaks at two volumes. The ongoing-work dot is there, as the origin asks, but it is
deliberately *weak* — a small glyph in the ordinary label colour, enough to see that a session is still
running and not enough to watch. When a session wants the user — a question, or an ending — the
Explorer becomes *prominent*: a coloured badge, and for a question a notification too (R-306, R-330).
An earlier draft dropped the dot entirely; it came back because knowing that work is still going on is
information, so long as it does not compete with the things that need a hand.
`sessionFiles.decorations.level: "attention"` is that stricter draft for anyone who prefers it, and
`"all"` badges every state.

### 1.1 What research changed

The hard requirement — *closing the tab must not stop the agent* — normally forces an extension to
own a pseudo-terminal in a process that outlives the tab: `node-pty` + a custom daemon + per-platform
native binaries + ABI pinning to VS Code's Electron. That would have been the bulk of the work and
almost all of the risk.

**It is unnecessary.** Claude Code `2.1.x` already ships exactly this machinery:

| Need | Provided by | Verified |
| --- | --- | --- |
| A session that outlives any terminal | `claude --bg` → session hosted by a per-user **supervisor** process | ✅ |
| Attach a live TUI to it from anywhere | `claude attach <id>` | ✅ |
| Detach without stopping it | `←`, `Ctrl+Z`, `/exit`, `Ctrl+C`×2 — and killing the client's pty | ✅ `Ctrl+Z` and the pty kill; 📄 the rest |
| Machine-readable status | `claude agents --json --all` → `state`, plus optional `status`/`pid` and the full `sessionId` | ✅ |
| Lifecycle control | `claude stop` / `rm` / `respawn` / `logs` / `daemon status` | ✅ |

So this extension contains **no pseudo-terminal, no daemon, no native modules, no bundled binaries.**
It is a thin, well-tested adapter: it maps *files* onto *background sessions*, launches ordinary
VS Code terminals running `claude attach`, and renders status. That is the entire product.

### 1.2 What the extension adds that the CLI does not have

Claude Code already has `claude agents` (agent view) — a TUI that lists and dispatches background
sessions. This extension is not a reimplementation of it. It adds one thing the CLI cannot:

> **A session becomes a file** — with a path, a name you chose, a folder that scopes it, a place in
> your project tree, notes you can type into it, and the editor's own navigation (quick-open,
> recently-used, split view, tab pinning) for free.

Agent view answers *"what are my agents doing?"*. Session files answer *"where does this piece of
work live?"* — and they persist that answer across days, reboots and context switches, in the project
it belongs to. The two are complementary and are expected to be used together.

### 1.3 Scope decisions taken

| Decision | Chosen | Rationale |
| --- | --- | --- |
| File contents | **The job id, and nothing else** | Name comes from the file name; everything else is derivable from the CLI or from settings |
| Working directory | **The folder containing the file** | "New session in this folder" reads as "an agent that works here" |
| Opening an unbound file | **Create + attach, send no prompt** | Matches the origin idea exactly; a repo file can never auto-run an agent |
| v1 boundary | **Core + cockpit** | Multi-session visibility is where the payoff is; later phases specified, not shipped |
| Audience | **Cross-platform, published to Marketplace** | Carries a CI matrix, feature detection, error taxonomy, trust model |

---

## 2. Product summary

### 2.1 Problem

Long-running agents and short-lived terminal tabs are a bad fit. A tab is a *view*; agent work is a
*process with a lifetime of hours*. Today, closing the tab either kills the work or you keep a
graveyard of tabs open, all named `bash`, with no way to tell which agent is thinking, which is
blocked on a permission prompt, and which finished 40 minutes ago. Nothing ties a running agent to
the part of the codebase it is working on, and nothing survives a window reload with its identity
intact.

### 2.2 Solution

A `.session` file is a **durable handle to a background Claude Code session**.

```
repo/
├─ src/api/                          !     ← something in here is waiting on you
│  ├─ fix-token-refresh.session      ●     working — a small dot, no colour (R-306)
│  └─ audit-rate-limits.session      !     asked you a question — yellow, and a notification
├─ src/web/
│  └─ perf-first-paint.session       ✓     finished while you were elsewhere — green
└─ docs/
   └─ rewrite-onboarding.session           idle at your prompt — nothing to say
```

The Explorer speaks at two volumes. A running session shows a weak dot, so you can see it is still
going. A session that wants you — a question, or an ending — gets a coloured badge, and a question
gets a notification as well (R-306, R-330). The status bar carries the same two volumes for whichever
tab you happen to be on (R-320).

- **Open it** → an attached, fullscreen Claude Code TUI appears in the editor area.
- **Close the tab** → the agent keeps working, quietly, and tells you when it wants you.
- **Open it tomorrow** → you are back in the same conversation, wherever it got to.
- **The folder it lives in is its working directory** → the tree becomes a map of who works on what.

### 2.3 Non-goals

| Not doing | Why |
| --- | --- |
| A chat UI / webview reimplementation of the TUI | The terminal is the product surface; duplicating it invites permanent divergence |
| Attaching to *interactive* (non-background) sessions | Impossible by design — the CLI exposes no attach path (`kind: interactive` rows carry no `id`) ✅ |
| Managing auth, MCP servers, plugins, or model config beyond dispatch flags | The CLI and its settings files own this |
| Cloud / remote-control / teleport sessions (`--cloud`, `--teleport`, `--remote-control`) | Different lifecycle and identity model; revisit post-v1 |
| Multi-user or shared sessions | The supervisor is per-user by design 📄 |
| Reimplementing agent view (dispatch queues, PR review flows) | Complementary tool; we link to it |
| Editing transcripts, rewinding, checkpoint management | Owned by the CLI (`/rewind`) |

---

## 3. Concepts

Four distinct entities. Conflating any two of them produces bugs, so the spec names them precisely.

| Concept | Identity | Lifetime | Owner |
| --- | --- | --- | --- |
| **Session file** | Its path (`src/api/fix-auth.session`) | Until you delete it | You / this extension |
| **Job** (background session) | 8-hex short id, e.g. `7c5dcf5d` | Until `claude rm`, or the jobs dir is wiped. Survives reboot as a resumable row 📄 | Supervisor |
| **Conversation** (transcript) | Session UUID, e.g. `7c5dcf5d-7d0d-…` | Kept on disk after the job ends 📄 | CLI |
| **Attachment** | A VS Code terminal running `claude attach <id>` | Until the tab closes, the window closes, or you detach | This extension |

Also referenced:

- **Supervisor** — the per-user process hosting all jobs. Auto-starts on the first `--bg`; **self-exits
  when no sessions remain** ✅. `claude daemon status` printing `not running` is therefore a normal
  state, not an error (R-511).
- **Binding** — the recorded mapping *session file → job id*. That is the whole of it: one id on the
  file's first line (§4). The conversation UUID is deliberately **not** part of it (R-202).

### 3.1 The identity constraint that shapes the format

```
claude --bg --session-id <uuid> …
  → warning: --bg manages the session id; ignoring --session-id
             (use --resume <id> to continue an existing session)          ✅ observed
```

A file **cannot** pre-declare its session id: the CLI assigns identity at dispatch. Binding is
therefore necessarily *write-after-create*, and every flow in §5 is built around that. Two
corollaries, both verified:

- `claude attach` accepts the **short id or a prefix of it (≥6 chars)** — *not* the full UUID, *not*
  the session name ✅. So the short id is exactly what a session file must hold, and it cannot be
  derived at attach time.
- The short id is the first 8 hex characters of the conversation UUID (**11/11** distinct pairs observed
  ✅ S-10, across `--exec`, prompted, unprompted and other agents' jobs; corroborated at the source by
  `state.json`'s `daemonShort` beside its `sessionId`) — used as a **recovery hint only, never as
  identity or state** (R-203).

---

## 4. The `.session` file format

### 4.1 The whole format

**The file holds the job id. Nothing else is parsed.**

```
7c5dcf5d
```

That is a complete, valid session file. Everything an earlier draft carried in YAML front matter is
either derivable or not worth persisting:

| Dropped | Now comes from |
| --- | --- |
| `name` | **The file name** — `fix-token-refresh.session` → `fix-token-refresh` |
| `cwd` | The folder the file sits in (§5.3); `claude agents --json` also reports each job's cwd ✅ |
| `conversation` (UUID) | The job row's `sessionId` ✅ while the job lives; for a dangling file, by transcript prefix (R-202) |
| `createdAt` | The job row's `startedAt` ✅ |
| `cliVersion` | Nothing — with one line of content there is no format to migrate |
| `model`, `effort`, `permissionMode`, `agent`, `addDirs`, `tools`, `mcpConfig`, `settings`, `env`, `worktree` | `sessionFiles.defaults` at dispatch, and the session itself afterwards (§4.2) |

- R-200 A session file's only machine-readable content is a **job id on the first line**. No other part
  of the file is parsed, validated, or passed to the CLI in any form.
- R-201 Reading is liberal, writing is strict. Accepted on read: a bare short id, a bare conversation
  UUID, an `id: <value>` prefix, and any surrounding whitespace. The **first line** is always written as
  the canonical bare 8-hex short id — a UUID or `id:` form is normalised to it once resolved — and
  everything below that line is left untouched (R-220). A file the extension creates from scratch is
  exactly the id plus one newline. For a session in a Docker sandbox the id follows the sandbox's name
  (R-651).
- R-202 The conversation UUID **MUST NOT** be stored — and it needs no recovery machinery, because
  **`claude agents --json` carries `sessionId` (the full conversation UUID) on every background row** ✅
  (S-10). It is read straight from the row.
  *Premise correction:* R-202 previously designed a transcript-globbing fallback to reconstruct the UUID.
  That is **deleted** — it was not merely redundant but could never have worked where it was needed: a
  `--exec` job and a not-yet-prompted agent job have **no transcript at all** (R-152), so globbing would
  have returned nothing in precisely the cases it existed for. For a *dangling* file (no row), the UUID is
  reconstructed arithmetically instead: `id === sessionId.slice(0, 8)` in **11/11** observed pairs,
  corroborated by `daemonShort` in `state.json` — and where a full UUID is genuinely required with no row,
  the honest answer is a transcript quick-pick, not a guess.
- R-203 The short-id ↔ UUID prefix relation (**11/11** observed ✅) **MUST NOT** determine identity, state
  or any lifecycle decision, and any path relying on it **MUST** degrade gracefully. It is now used only
  in one direction — deriving the *lookup prefix* for a dangling file — since the live case reads
  `sessionId` directly (R-202).

### 4.2 Where per-session configuration went

Model, effort, permission mode, agent and extra directories are no longer file fields. They live in two
places, both better than a file the extension would have to validate:

| Layer | Mechanism | Scope |
| --- | --- | --- |
| At dispatch | `sessionFiles.defaults` (§7) | Per user / workspace / folder — VS Code settings scoping already provides this |
| After dispatch | The session's own `/model`, `/permissions`, `/agents`, `/add-dir` | Per session, persisted by the CLI with the conversation |

This is a structural simplification, not just a smaller file. It deletes the field allowlist, the
unknown-key preservation rules, the JSON Schema contribution, the YAML dependency, and — most
importantly — **the entire class of threats where a cloned repository ships a `.session` that picks a
permission mode, an environment, or extra readable directories** (§8). A hostile session file can now
do exactly one thing: name a job id that does not exist on this machine, which renders as *dangling*
and waits.

*(R-204, R-205 and R-206 — unknown-field preservation, field validation, front-matter JSON Schema — are
retired. There are no fields.)*

### 4.3 Accepted content

- R-210 An **empty file** (0 bytes / whitespace only) is a valid *unbound* session file. This is what
  makes the origin flow work: *New File… → `foo.session` → open → live session.*
- R-211 A **bare id** — short id or conversation UUID — is the canonical bound form, so an id pasted
  from `claude --bg` output or from `claude agents` is a working session file with no further ceremony.
- R-212 A file whose first line is neither empty nor an id **MUST NOT** be destroyed or dispatched
  from: open it in the text editor with a diagnostic naming the problem.
- R-213 Lines after the first are **inert**. They **MUST** be preserved byte-for-byte across
  write-back, **MUST NOT** be parsed, and **MUST NOT** be sent to a session by any automatic path.
  Notes are welcome there; the extension simply never reads them.

### 4.4 Write-back rules

- R-220 Write-back **MUST** replace the **first line only** — no YAML parsing, no reformatting, no
  library dependency. Everything from the first newline onward **MUST** be byte-identical afterwards,
  including CRLF, BOM, trailing whitespace and unicode. Property-tested.
- R-221 If the file is open as a `TextDocument`, write via `WorkspaceEdit` so unsaved user edits are
  not clobbered. Otherwise write via `workspace.fs` with compare-and-swap on a content hash; on
  mismatch re-read, re-apply, retry once, then raise `FILE_CONFLICT`.
- R-222 Binding resolution after dispatch **MUST** use `claude agents --json --all` as the authority,
  matching `kind==='background'` ∧ `cwd` ∧ `name` ∧ `startedAt ≥ dispatchTime`, newest first. The
  `backgrounded · <id> · <name>` stdout line **MAY** be a fast path but **MUST NOT** be the only
  mechanism. Three verified constraints (S-10), each of which silently breaks a naïve implementation:
  - `startedAt` is a **JSON number (epoch ms)**, so the comparison is numeric against `Date.now()`. The
    ISO example previously recorded here would have compared number to string — `NaN >= …` → always
    `false` — and no dispatch would *ever* have bound.
  - `startedAt` **mutates once** after the row appears (+1289 ms observed). A `>=` filter tolerates it,
    but it **MUST NOT** be cached, diffed on, or used as an identity key; match on `id`/`sessionId`.
  - The **key set is not stable**: `pid` and `status` are absent ~1 s after dispatch and present by ~4 s,
    so the parser **MUST** treat them as optional or it will throw on this very poll. A zero dispatch exit
    is not a signal either — `--bg` exits 0 even when the job fails (§5.11).
  Success also **MUST NOT** be inferred from `state.json`'s `output.result`/`output.detail`, which are
  generated summaries and were observed to read `"NONE"` for a session that had in fact replied ✅ (S-4).
- R-223 Opening a file that already has a valid binding **MUST NOT** modify it. Opening must never
  dirty the working tree.

### 4.5 Git exclusion

- R-230 On creating the first session file in a workspace, the extension **SHOULD** offer to add
  `*.session` to **`.git/info/exclude`** — local and uncommitted — never to a tracked `.gitignore`.
  Controlled by `sessionFiles.gitExclude: ask|always|never`.
- R-231 If a `.session` file is detected as *tracked* by git, warn once per workspace: a job id is
  machine-local and meaningless to teammates.

*(R-232 — committed session templates — is retired. With no fields there is nothing to template.)*

---

## 5. Behaviour

### 5.1 Opening a session file

- R-100 `*.session` **MUST** be claimed by a custom editor (`priority: "default"`) so VS Code never
  renders raw text by default, and **MUST** stay openable as text via `Open With → Text Editor` and
  the `Sessions: Edit Session File` command.
- R-101 On open, the extension resolves the file to a live attachment:

```
open file
  │
  ├─ already attached in this window?  ── yes ─► reveal that terminal, dispose the new tab (R-130)
  │
  ├─ attached in another window?       ── yes ─► §5.8: Peek logs / Take over here / Cancel
  │
  ├─ bound + job exists?               ── yes ─► claude attach <job>                    (R-120)
  │
  ├─ bound + job missing?              ── yes ─► §5.7 recovery (user-initiated)
  │
  └─ unbound ──────────────────────────────────► create (R-110) ─► write binding ─► attach
```

- R-102 While resolving, the tab **MUST** show a placeholder with the file name, the exact resolved
  command, and a cancel affordance.
- R-103 Opening **MUST NOT** submit any prompt, under any setting (R-630).

### 5.2 Creating a session

- R-110 Creation runs `claude --bg` with `cwd` = the resolved working directory (§5.3) plus flags from
  `sessionFiles.defaults`. **No flag is ever derived from file content** (R-200).
- R-111 `claude --bg` with **no prompt** is the creation path — verified to yield
  `backgrounded · 3e11066a · <name> (idle — send a prompt to start)` ✅. No prompt is ever synthesised.
- R-112 `--name` **MUST** be set from the **file basename**, sanitised to `[A-Za-z0-9._-]{1,64}`. It is
  a display name only: `attach` rejects names ✅, so it is never used for identity after resolution.
  Renaming the file therefore leaves the CLI's own label stale (R-141); the file name remains the single
  authoritative name everywhere this extension renders one.
- R-113 Creation **MUST** be idempotent per file: concurrent opens resolve to one dispatch, via an
  in-process promise cache plus the on-disk lock (§5.8).
- R-114 If dispatch fails, or resolution yields no job within 60 s, the extension **MUST** surface
  stdout+stderr verbatim with Retry / Show Output / Run `claude doctor`, and **MUST NOT** write a
  binding.
- R-115 `Sessions: New Session in Folder…` (Explorer folder context menu + palette) prompts for a
  name, creates `<folder>/<name>.session`, then performs R-101. An existing name offers Open existing
  / Choose another. `New Session in Docker Sandbox…` is the second action beside it (R-652).

### 5.3 Working directory

- R-116 Default `cwdStrategy: fileFolder` — the folder containing the file. `workspaceRoot` and
  `gitRoot` are the alternatives. There is **no per-file override**: the cwd is a property of *where the
  file is*, which is the whole point of putting sessions in the tree.
- R-117 The resolved cwd **MUST** exist, be a directory, and be inside a workspace folder unless
  `sessionFiles.allowOutsideWorkspace` is set.
- R-118 The consequence **MUST** be visible: tooltip and tree show the cwd, and the placeholder
  prints the exact command line before it runs.
- R-119 One per-cwd consequence **MUST** be documented in-product: the CLI files transcripts per
  working directory, so sessions in different folders do not appear in each other's `claude --resume`
  pickers.

### 5.4 Attaching

- R-120 An attachment is a plain VS Code terminal in the editor area:
  `window.createTerminal({ location: { viewColumn }, shellPath: <resolved cli>, shellArgs: ['attach', job], cwd, name, iconPath, color, env })`.
- R-121 The CLI **MUST** be invoked as an argv array with no shell interposed — no string
  concatenation, at any call site (§8.2).
- R-122 The tab name **MUST** be the file's basename (not `bash`, not the job id). **The tab cannot
  carry live state**: a terminal's icon, colour and name are fixed at creation and the API offers no
  way to change them afterwards (`Terminal` exposes only readers; `Pseudoterminal.onDidChangeName` is
  for extension-hosted terminals, which an attach client is not). A creation-time colour snapshot was
  considered and rejected — a tab that stays blue after its session finished is misinformation, not a
  weak indicator. Live state therefore lives in the Explorer badge (R-306), the **status bar** (R-320,
  the always-visible stand-in for a tab indicator) and notifications (R-330). *Open (unverified):*
  Claude Code's own `preferredNotifChannel: terminal_bell` plus VS Code's `terminal.integrated.enableVisualBell`
  may put a bell overlay on the tab when the worker rings it — whether the attach client relays BEL is
  untested and the setting is the user's, not this extension's.
- R-122a **The tab name is load-bearing, not cosmetic** (S-2): it is the *only* attachment identity that
  survives a window reload, and R-134a makes it the sole adoption key. It therefore **MUST** be unique
  among the open attachments of a window. Two session files with the same basename in different folders
  collide, so on collision the extension **MUST** disambiguate — append the parent folder name, then a
  counter — and **MUST** store the disambiguated string as the `terminalName` in `workspaceState`
  (R-134), since the stored name, not the basename, is what adoption matches on.
- R-123 Attach failures (`No job matching '<id>'`, supervisor restarting, the CLI's own 60 s wait
  timeout 📄) **MUST** be classified per §5.11, not left as raw terminal output.
- R-124 The extension **MUST NOT** write to an attached terminal's stdin except for explicit user
  commands (detach, send selection). It never drives the TUI speculatively. The `\x1a` of R-132 **is**
  such a command — an explicit `Sessions: Detach` — and is the only control character the extension ever
  writes; naming it here removes the apparent contradiction.
- R-125 The **renderer** an attachment shows is chosen at dispatch, not inherited from the user's own
  configuration: `sessionFiles.terminal.tui` (default `fullscreen`) travels as
  `--settings '{"tui":"fullscreen"}'`. An editor-area terminal is the case the classic main-screen
  renderer handles worst — it repaints on resize and spills scrollback into a tab the user also scrolls —
  so the alt-screen renderer is the better default *here* without being the right default for the user's
  login shell. Three consequences the setting exists to make explicit:
  - The user's `~/.claude/settings.json` **MUST NOT** be written, by this or any other setting. Sessions
    started outside the extension are unaffected — that is the entire reason this is a dispatch flag and
    not a settings edit. `inherit` adds no flag at all, returning the decision to the CLI: its own
    settings, `CLAUDE_CODE_NO_FLICKER`, and its automatic opt-outs (screen reader, tmux control mode,
    Windows over SSH, post-crash). *Observed:* nothing in that resolution order suppresses the
    alt-screen renderer for a background worker ✅ (S-11).
  - It applies **at creation**. The renderer belongs to the worker's pty and `claude attach` only relays
    its bytes (R-120), so an existing session changes renderer through `Sessions: Restart` and no other
    way. *Verified (S-11):* `--settings` lands in the worker's `launch.args` **and** in the job's
    `respawnFlags`, so `respawn` carries it with no extra work — as S-5 found for every other dispatch
    flag ✅.
  - Under `fullscreen`, scrolling, find and selection belong to the session, not to VS Code. That is a
    real trade, and the setting's `enumDescriptions` **MUST** say so: a user who wants VS Code's find
    over the transcript needs `default`.
- R-125a The `--settings` value **MUST** come from a closed mapping of R-125's enum to one of two literal
  strings (§8.3), and the *visual* result is an acceptance test, not an automated one: `claude logs`
  returns a normalised screen snapshot, so no headless probe can distinguish the two renderers
  ⚠️ UNDETERMINED. What ships is verified delivery of the flag; the appearance is confirmed by looking.

### 5.5 Closing, detaching, reloading

The requirement the whole idea rests on, stated exhaustively.

- R-130 Closing the tab **MUST NOT** stop the job. Killing the attach client's pty is safe by
  design — the job is a supervisor child, not a terminal child ✅. No interception is attempted.
  *Verified (S-1, CLI 2.1.234):* one job survived **nine** successive client terminations — hard
  `Stop-Process -Force` kills and CLI-initiated evictions alike — with `pid`, `status` and `state`
  identical at every poll, and stayed listed and idle after every client was gone. It ended only on an
  explicit `claude stop <id>`. Client lifetime and agent lifetime are fully decoupled. *Caveat:*
  verified against an idle job, not one mid-inference. *Corroborated independently (S-3):* a whole
  VS Code window was repeatedly hard-killed with `Stop-Process -Force`, attach client included, and the
  job stayed `working` — and the process table shows the structural reason D-5 holds: the job's
  `--bg-pty-host` is a child of `claude daemon run`, while the attach client is a child of VS Code. Two
  independent process trees.
- R-131 On the first close in a workspace, show a one-time (remembered) notification: *"fix-auth is
  still running in the background."* with Show Sessions / Don't show again.
- R-132 `Sessions: Detach` **MUST** detach gracefully: write `\x1a` (Ctrl+Z) via
  `terminal.sendText('\x1a', false)` — `addNewLine` **MUST** be `false` — then wait up to 2 s for the
  terminal to leave `window.terminals`, then dispose it unconditionally. Behind
  `terminal.gracefulDetach` (default on), with hard dispose as the fallback and as the whole behaviour
  when the setting is off; hard dispose is independently safe (R-130).
  *Verified (S-3, CLI 2.1.234, VS Code 1.133.0):* `\x1a` **is** delivered through the Windows conpty
  and the `claude attach` client exits in **593–770 ms** across 4/4 runs — including on a terminal
  adopted after a window reload (R-134) — while the job's row keeps `state: "working"` with `pid`,
  `startedAt` and `sessionId` unchanged. The exit is a real detach, not a takeover: with stderr
  captured, a Ctrl+Z exit wrote **nothing**, whereas a forced eviction through the same wrapper wrote
  `Session opened in another window`, and an OS-level poller saw a single client drop to zero with no
  replacement. The 2 s budget carries ~2.6× headroom over the slowest observed detach.
- R-132a **Intent MUST NOT be inferred from `exitStatus`.** The extension **MUST NOT** use
  `TerminalExitStatus` to decide whether its detach succeeded, and **MUST NOT** treat any exit status as
  an error. *Verified (S-3):* `{code: 0, reason: 3}` (`TerminalExitReason.User`) was observed
  identically for a graceful Ctrl+Z detach, for an eviction by another window, and for a client that
  exited on its own. The success condition is only *"the terminal left `window.terminals` within the
  timeout"*. `reason: 1` (`Shutdown`) is the one unambiguous value and means the window itself is
  closing — the extension **MUST** then suppress the R-131 notification and skip reconciliation
  (R-134d). Involuntary detachment is recognised by S-1's stderr text and APC marker, never by the exit
  code.
- R-132b **The 2 s wait MUST be a timeout, not a race.** Implement as `window.onDidCloseTerminal` plus a
  timer, with the dispose running in **both** branches, so a client that ignores `\x1a` (an older CLI, a
  wedged TUI) still yields a closed tab. Timing out **MUST NOT** be surfaced as an error: the outcome is
  identical to hard dispose, which never harms the job. *Caveat (S-3):* a client's death takes the whole
  conpty process tree with it — a wrapper script's post-`attach` lines never ran — so no cleanup may be
  hung off the client exiting.
- R-133 `Sessions: Stop Session` (`claude stop`) is the **only** extension action that stops a job,
  and **MUST** be confirmed when the state is `working`.
- R-134 On window reload or reopen, for every session file recorded as having an open tab, the extension
  **MUST** end up with **exactly one** working attachment — either VS Code's reconnected terminal or a
  fresh attach (cheap and idempotent). Recorded in `workspaceState` as
  `{ file, jobId, terminalName, position }`, where `position` is the tab's group, its index and the
  group's tab count. The fresh attach happens in the background, in the old group, without taking
  focus. A record is dropped instead when its file no longer points at the job, the supervisor no
  longer lists the job, or another window is attached to it. A terminal that closes with
  `TerminalExitReason.Shutdown` **MUST** keep its record: the window is closing, not the tab (#8).
  *Verified (S-2, VS Code 1.133.0):* an editor-area terminal created per R-120 **does** survive
  `reloadWindow` — the same OS process (`processId` byte-identical across three extension-host
  transitions, corroborated outside VS Code against the process table), reachable through
  `window.terminals` on the new host, and still writable (a `sendText` to the adopted handle reached the
  real process in 593 ms). But restoration is **conditional** and **lossy**, so the algorithm is fixed by
  R-134a–R-134d.
- R-134a **Adoption MUST key on `Terminal.name`, never on `creationOptions`.** *Verified (S-2):* after a
  reload the same `Terminal` reports `creationOptions.shellPath = "C:\Program Files\PowerShell\7\pwsh.exe"`
  — the *default profile*, not the process actually running — with a different key set
  (`["name","shellPath","shellArgs","cwd","env","hideFromUser","titleTemplate"]` instead of the
  `["location","shellPath","shellArgs","name"]` that was passed), and `location` gone entirely. So
  `shellArgs` can no longer yield the job id, and **any design that recovers the id from
  `creationOptions` after a reload is broken**. `window.tabGroups` is **not** an alternative source:
  `TabInputTerminal` exposes no properties at all (`Object.keys(input).length === 0` in every observed
  tab; the 1.133.0 typings declare only a constructor), so a tab can be matched only by `label`, which is
  what `Terminal.name` already gives. R-122's tab-name rule is therefore **load-bearing for
  restoration**, not cosmetic — hence R-122a's uniqueness and disambiguation requirement, which this
  requirement depends on.
- R-134b **Adoption MUST be gated on the persistence setting.** On activation the extension **MUST** read
  `terminal.integrated.enablePersistentSessions` via `inspect()` and skip adoption entirely when it is
  effectively `false`, going straight to a fresh attach. *Verified (S-2):* with the setting `false` a
  reload leaves `window.terminals.length === 0` **and** `tabGroups` empty, both terminals having closed
  with `TerminalExitReason.Shutdown` — nothing survives, not even the tab. The default is `true`, so the
  adoption path is available **by default, not by choice**, and **MUST NOT** be assumed.
- R-134c **An adopted terminal is a candidate, not a success.** The extension **MUST** confirm the
  attachment is live before adopting, and **MUST** create a fresh `claude attach` if confirmation fails.
  `Terminal.state.shell` is an acceptable check (observed `"claude"` for a real attach client, `"pwsh"`
  for an unrelated one) but **MUST** be treated as **eventually consistent**: it was absent at t+0 after
  a reopen and present by t+3 s, so the check **MUST** be driven by `window.onDidChangeTerminalState`
  with a timeout, never sampled once. Falling back is cheap and safe — `claude attach` is an idempotent
  client (S-1), and at worst it evicts a stale client of the same job. Only a *known plain shell*
  (`pwsh`, `bash`, …) fails the check: an unknown value or none at all is not evidence, and the terminal
  is kept. `Terminal.shellIntegration` **MUST NOT** be used: after a reload or reopen it is present on
  live `claude attach` terminals too ✅ (S-12).
- R-134d **Reconcile; do not assume the window is empty.** At activation the window may hold editor-area
  terminals the extension did not create in this session, from two distinct causes. *Verified (S-2):*
  reload and reopen are **different mechanisms** — a graceful `closeWindow` kills the attach client
  (`Shutdown`) and the relaunch **re-executes the original command line**, yielding a brand-new
  `claude attach <id>` process with tab and name preserved (16468→162500, reproduced 148596→135416), so a
  live attachment may exist *before* the restore logic runs and the extension **MUST NOT** create a
  second one for the same job. Separately, after abnormally terminated windows, activations saw up to
  **two** extra editor-area terminals named `pwsh` with default-profile `creationOptions` that the
  extension never created; these **MUST** be ignored (the name test suffices) and **MUST NOT** be
  disposed, since the extension does not own them. *Exception (S-12, #8):* when VS Code cannot reconnect
  an attach terminal it puts a default-profile shell in **our** tab, and that shell has renamed itself
  before the extension runs. It is recognised by place: a terminal tab at a lost record's exact group
  and index, in a group with the recorded number of tabs, whose label belongs to no attachment. That tab
  is closed once its session is attached again. If any part of the test fails it is left alone.
- R-135 After a reboot, jobs are stopped but their rows remain resumable 📄. Render as `stopped`
  (neutral, not an error); attach **MUST** revive.
- R-136 A job reaped after ~1 h idle 📄 has no `pid` in `--json`. This is **normal** and **MUST NOT**
  be shown as failure — the rendering dims (the badge too, where one is shown at all) and the tooltip
  says *"process parked — open to resume"*.

### 5.6 File operations

- R-140 **Rename / move** — the id follows the file; the job is unaffected. A moved file is detected by
  comparing the job row's own `cwd` ✅ against the newly resolved cwd — no stored copy is needed. On a
  mismatch, warn (the CLI cannot re-home a job) and offer Keep working where it started or Recreate here.
- R-141 The extension **MUST NOT** try to rename a job to match the file. **No CLI surface exists** ✅
  (S-8): absent from `--help`, no `--name` on `claude agents`, and 12 candidate spellings all fell
  through to generic help — a probe validated as decisive, since the *hidden* commands (`stop`, `rm`,
  `respawn`, `attach`, `logs`) each do print their own usage. The **filename is authoritative**; the
  CLI's label is set once at dispatch and then frozen, and that staleness is documented, not worked
  around. When attached, `Sessions: Rename` **MAY** send `/rename <new>` (in-session only, and it retitles
  the *current* session).
  *Not a viable substitute (S-8):* there are **two independent name stores** — the transcript's
  `custom-title`/`agent-name` records, which drive the `/resume` picker, and `state.json`'s
  `name`/`nameSource`, which drives `claude agents --json`. Dispatch-time `--name` writes both. The
  Agent-SDK export `renameSession` (found in the binary alongside `listSessions`, `forkSession`,
  `deleteSession`, `tagSession`) takes an arbitrary session UUID without attaching, but appends only a
  `custom-title` record — i.e. it would **not** move the label the extension actually displays. Recorded
  as a candidate for a future milestone, **unverified, and not to be built on**.
- R-142 **Delete** — deleting the file **MUST NOT** silently stop the job. Per
  `stopOnDelete: ask|stop|keep` (default `ask`): Keep running (default) / Stop / Stop and delete
  (`claude rm`). Deleting an *unbound* file is silent.
- R-143 Deletion **MUST** be detected via `workspace.onDidDeleteFiles` **and** by reconciliation on
  activation, so files deleted outside VS Code leave no phantom rows.

### 5.7 Lifecycle commands

| Command | CLI | Notes |
| --- | --- | --- |
| Attach | `claude attach <id>` | R-120 |
| Peek logs | `claude logs <id>` | Read-only, verified non-disruptive to an attached client ✅ (S-1). No flags: it returns the whole PTY buffer as raw ANSI (~295 KB seen, growing ≈24 KB/min even while idle), so the extension tails and strips it itself. Costs ~770 ms per invocation — an explicit user action only, **never** the polling path (R-311). A job whose logs have aged out answers *"job not found"* ⚠️ **time-dependent, window UNDETERMINED** (2–11 min, S-7) — surfaced as an explanation, not an error, and **MUST NOT** be read as "the job is gone" when the row still exists |
| Stop | `claude stop <id>` | R-133; conversation kept 📄 |
| Restart | `claude respawn <id>` | ✅ **Identity-preserving** (S-5): returns the **same short id**, keeps `sessionId`, `createdAt`, `name`, `intent` and every recorded flag, and *continues the same transcript*. So Restart is a plain `respawn` — **never** `rm` + re-dispatch, which would break the binding (S-4). No file write is needed. **Surfaces:** Explorer context of a `.session` file, the attached tab's context menu, palette (tree row in M2). **Always confirmed** (modal), and the dialog states what is and is not re-read: the worker process starts afresh and reads the settings files again; its **environment is the supervisor's, frozen at supervisor start** (R-503, R-702), so a changed env var is *not* picked up — that needs the supervisor to go idle and self-exit (R-511). The dialog also warns when the session is working or at a question, since the current turn is interrupted. **An attached viewer is detached first and re-attached afterwards:** what `respawn` does to a live attach client is ⚠️ **UNDETERMINED** (no spike drove one), and detach → respawn → attach uses only verified mechanics (S-3, S-5) |
| Delete session | `claude rm <id>` | Destructive: removes the job **and its worktree** 📄. Modal confirm naming file and job; offers to delete the file too |
| Recover | — | R-150 |

- R-150 **Recovery** (bound, job absent from `claude agents --json --all`) offers: **Recreate** (fresh
  job, same file, inert notes preserved, first line rewritten) · **Rebind** (quick-pick of existing jobs
  in this cwd) · **Resume conversation** — `claude --bg --resume <conversation> "<prompt>"` ✅ (S-4),
  giving the file a new job while its history continues. The conversation UUID is not stored (R-202) and
  here it cannot be read from the row either — a dangling file is *defined* by its row being gone, which
  is the one case where `sessionId` is unavailable. So it is recovered by globbing the folder's
  transcripts for the stored short id as a filename prefix (R-203), and failing that by offering the
  folder's transcripts as a quick-pick. This is the **only** sanctioned use of the globbing fallback.
  Verified mechanics, all of which constrain the implementation (S-4):
  - Transcripts **outlive jobs** ✅ — `claude rm` deleted `jobs/<id>/` and dropped the row, but the
    `.jsonl` survived (and even grew, via `stop`'s shutdown record). Recovery is therefore real.
  - Prior context genuinely carries: copied turns, `messageCount` 11–12 rather than 1, and
    `cache_read_input_tokens: 29877`.
  - **`--fork-session` MUST NOT be passed.** Under `--bg` it is a **no-op** — behaviour was identical
    with and without it. Resume is already non-destructive: it writes a **new** transcript that copies
    prior records under a new `sessionId` (original message uuids and timestamps preserved) and never
    appends to the original, so it is safely repeatable.
  - **Identity always changes**: a new short id *and* a new session UUID. The extension **MUST re-bind**
    the file's first line to the new id (R-220) as part of the recovery action — resume is not a
    "restore", and this is the one recovery path that rewrites the file.
  - The prompt **MUST** be passed **inline at dispatch**. There is **no non-interactive way to prompt an
    idle job** ✅ — no `send`/`prompt`/`msg` surface exists; a promptless `--bg --resume` parks at
    *"idle — send a prompt to start"*, reachable only by attaching. This corroborates R-630.
  - A resumed job's `respawnFlags` records **neither** `--resume` nor the prompt, so respawning one
    silently starts it unresumed. Restart **MUST** be offered on resumed jobs with that caveat, or the
    row must prefer Recreate.
- R-151 Recovery **MUST NOT** run automatically; a dangling binding renders as `?` and waits.
- R-152 An empty (never-prompted) session has **no transcript file yet** ✅ — every transcript
  consumer must treat absence as normal.

### 5.8 Concurrency

- R-160 One attachment per job per window (R-130's reveal path). Cross-window, the extension keeps an
  **attach lock** at `<globalStorage>/attach-locks/<job>.json` holding
  `{ pid, windowId, file, heartbeat }`, refreshed every 5 s, stale after 20 s. This registry is
  **advisory only** (R-164): it is the extension's own bookkeeping, never a source of truth, and a stale
  entry may cause at most a spurious prompt.
- R-161 Opening a file already attached elsewhere **MUST NOT** attach silently. It offers:
  1. **Peek logs (read-only)** — the **default**. Runs `claude logs <id>`, verified non-disruptive: an
     attached client survived both `claude logs` and `claude agents --json` untouched, empty stderr ✅.
  2. **Take over here** — runs `claude attach <id>`. Safe for the *agent*, not for the *other window*.
  3. **Cancel.**

  Option 2 **MUST** be labelled as a takeover (*"Take over here — the other window will be detached"*),
  never *"Attach anyway"*, and the UI **MUST NOT** imply two windows can view one session at once.
  Choosing it **MUST NOT** be presented as risky: no data is lost, the agent is unaffected, and the
  evicted window can re-attach at will — takeover is symmetric and unbounded.
  *Verified (S-1):* `claude attach` enforces single-client attach by **eviction**, not refusal. A second
  attach succeeds fully and renders the live session; the first client exits **cleanly (code 0)** within
  ~1–2 s printing `Session opened in another window` on stderr. Observed 4/4, including a third client
  evicting the second.
- R-164 Attach state is **not discoverable from the CLI** ✅ (S-1): an attach client does not appear in
  `claude agents --json`, no lock file is written under `~/.claude/jobs/<id>/`, `state.json` is not
  rewritten on attach or detach (`updatedAt` frozen, `firstTerminalAt` still `null`), and `daemon.log`
  records no attach/detach events. R-160's registry is therefore the *only* cross-window mechanism
  available, which is precisely why it **MUST** be treated as advisory (a Tier 2 nicety, not a
  correctness dependency).
- R-165 The extension **MUST** detect involuntary detachment rather than reporting a crash. When its
  attach child exits with code 0 **and** stderr contains `Session opened in another window`, or its
  stdout carries the APC sequence `ESC _ cc-detach-msg;E<reason> ESC \` (observed reason prefix
  `KICKED:`) ✅, it **MUST** surface an informational *"This session was opened in another window"*
  state offering re-attach — never an error, and never *"the agent stopped"*, because the agent is
  still running.
- R-162 Status polling **MUST** be coordinated: at most one poll in flight per window, result shared
  by all consumers (§10).
- R-163 Two files **MUST NOT** bind to the same job. On detection, the newer file is marked
  conflicted and offered Rebind / Recreate.

### 5.9 Status model, and when the Explorer shows it

Derived from `claude agents --json --all`. `state` is authoritative and always present; `status` and
`pid` refine it, are **optional**, and appear together — verified: an `--exec` job reports `state:
working` with neither, and an agent job is missing both for its first ~2 s ✅ (S-10). `waitingFor`
**MUST** be treated as absent (see R-305).

The **Attention** column decides how loudly the Explorer speaks (R-306): `question` and `finished`
are prominent, `progress` is weak, `none` is silent by default. The glyph is merely *what* it would
say. `Glyph` and `Colour` describe the state everywhere it is rendered — tree rows, tooltips, the
status bar — and are complete regardless of whether a badge is shown.

| Derived state | Condition | Glyph | Attention | Colour | Tree icon | Meaning shown |
| --- | --- | --- | --- | --- | --- | --- |
| **Working** | `state=working` | `●` | **progress** | `foreground` | `sync~spin` | Ongoing work — *the origin idea's dot*, weak on purpose: the label keeps its ordinary colour |
| **Needs input** | `state=blocked` ∧ `pid` ∧ **positive evidence** (R-305) | `!` | **question** | `charts.yellow` | `warning` | What it is waiting for, when known |
| **Idle at prompt** | `state=blocked` ∧ no such evidence — **with or without `pid`**; without one it is an `--exec` shell job left at a prompt (orphan rows only in v1) | `○` | *none* | `descriptionForeground` | `circle-outline` | Your turn; nothing urgent. Never an alarm |
| **Awaiting first prompt** | as above ∧ never prompted by us (R-302) | `○` | *none* | `descriptionForeground` | `circle-outline` | Fresh session, never prompted |
| **Done** | `state=done` | `✓` | **finished** | `charts.green` | `pass` | Finished |
| **Failed** | `state=failed` | `✕` | **finished** | `errorForeground` | `error` | Ended with an error |
| **Stopped** | `state=stopped` | `–` | *none* | `disabledForeground` | `debug-stop` | Stopped, or ended by reboot; attach revives |
| **Dangling** | bound, absent from `--json --all` | `?` | *none* | `descriptionForeground` | `question` | Job gone → R-150 |
| **Unbound** | no binding | *(none)* | *none* | — | `circle-large-outline` | Open to start |

- R-300 Badges **MUST** be ≤ 2 characters (API limit) and **MUST** pair with a colour and a tooltip;
  glyph-only signalling is not accessible (§11).
- R-301 Folder aggregation is computed by the extension, not delegated to `FileDecoration.propagate`:
  the aggregate **MUST** be the most urgent *badged* descendant, priority **Needs input > Failed >
  Done > Working > Idle** — the prominent tier always outranks the weak one, so a folder holding a
  finished session and a running one shows `✓`, not `●` — and `propagate: false` **MUST** be set on
  every decoration so VS Code does not bubble an arbitrary child up as well. At `level: attention`
  only a **question** rolls up (R-306).
  *Original wording (`propagate: true`) was wrong in two ways*: it cannot express "most urgent", and
  combined with computed folder decorations it double-decorates the ancestors.
- R-306 **Two volumes: weak for progress, prominent for a request.** Each state carries an
  `attention` classification — `question`, `finished`, `progress` or `none`:
  - **Prominent** — the session wants the user: it asked something (*Needs input*) or it ended
    (*Done*, *Failed*). The badge is coloured (`charts.yellow`, `charts.green`, `errorForeground`) so
    the file name itself changes colour, and a question is also announced (R-330). These are the only
    states that may use those colours.
  - **Weak** — the session is *Working*. The badge is the origin idea's dot, but in `foreground`, the
    ordinary label colour: the file name does not change, only a small glyph appears beside it. This
    says "still going" to someone who looks, and nothing to someone who does not. The dot appears once
    when work starts and disappears when it ends; it does not tick, so it is not motion.
  - **Silent** — idle, awaiting first prompt, stopped, dangling, unknown. Nothing is happening that
    the tree needs to say; the tooltip and the tree row (§5.10) still carry it.
  - `sessionFiles.decorations.level` picks how much of this is shown: **`progress`** (default) — the
    prominent tier plus the weak dot; **`attention`** — the prominent tier only, for anyone who finds
    even a still dot a distraction; **`all`** — a badge for every state, the ambient view. The levels
    nest: each shows everything the quieter one does.
  - **Folders** mirror files at `progress` and `all`, worst state first (R-301), so a collapsed folder
    shows whether something inside is running, finished or asking. At `attention` a folder badges
    only for a question — a collapsed folder is then a to-do list, and a session that finishes inside
    one is not announced there.
  - The classification, the predicates and the folder rollup are pure and unit-tested (R-304's
    sibling). The two regressions the tests exist for: a working session that gains colour and starts
    to look like an alert, and one that loses its dot and vanishes from the tree.
- R-307 **A prominent badge is news, and news that has been read stops being news.** Once the user
  has *looked at* a session — its terminal became the active one in a focused window (opening it,
  switching to its tab, or the window regaining focus on it), or they peeked at its logs — a question
  or an ending is **seen**: at `progress` and `attention` the file and its folders stop badging it,
  and the status bar drops the warning background (R-320). It comes back only when the derived state
  changes again — a restarted session that finishes a second time is news a second time. Rules:
  - `seen` is an extension-side fact on the registry entry, like `everPrompted`; it resets on every
    state change and **MUST** survive a reload (`workspaceState` remembers the state the file was in
    when it was looked at, and restores the flag when the first poll reports the same state).
  - A state change that happens while the terminal is on screen is seen the moment it happens — the
    same predicate that suppresses its toast (R-330) — so nothing is ever badged at a user who is
    already looking at it.
  - **The working dot is a fact, not news, and is never cleared by looking.** Nor is anything at
    `level: all`, which shows state rather than news. Idle and stopped have nothing to clear.
  - A question the user looked at but did not answer stays a fact: the tooltip still says *needs
    input*, the tree row (§5.10) still lists it, and the status bar still counts it in `N!` — only the
    badge and the background go quiet. Accepted trade-off: a blocked session the user walked away from
    is no longer shouted about in the tree; the count is the reminder.
- R-302 A brand-new session **MUST NOT** render as "needs input". Although the CLI groups it under
  `state: blocked`, an alarm badge on every freshly created session is noise — hence the distinct
  *Awaiting first prompt* state.
  *Detection rule corrected (S-10):* `blocked` is **overloaded across three unrelated situations** —
  an agent awaiting its first prompt, an `--exec` job whose shell exited leaving a prompt on screen, and
  any job whose `state.json` `tempo` is `blocked` — and **`--json` exposes no field that separates them**
  (`waitingFor` does not exist). The best in-band approximation is
  `state === 'blocked' && status === 'idle' && pid != null`, which distinguishes a real agent session
  awaiting input from an exited shell job but **cannot** identify the *first* prompt specifically. The
  extension therefore derives *Awaiting first prompt* from **its own knowledge** — this file has been
  bound but the extension has never dispatched a prompt for it, and R-152's transcript absence
  corroborates. It **MUST NOT** depend on `state.json`'s human-readable `needs`/`detail` strings to
  *reach* this state (they are Tier 2 and may be missing, stale or reworded). R-305 uses `needs` in the
  opposite direction only — as evidence that may **promote** a neutral state to a warning — which is safe
  because losing it degrades to the neutral rendering rather than to a wrong one.
- R-303 Process liveness (`pid` present/absent) is orthogonal to state and **MUST** render as a
  dimmed variant plus tooltip text, never as its own alarming state (R-136). *Caveat (S-10):* `pid` is
  also absent for the first ~2 s of every agent job and permanently for every `--exec` job, so absence
  **MUST NOT** be reported as "the process died".
- R-304 Derivation **MUST** be a pure function `(json row, extension-side facts) → derived state`,
  unit-tested across the full cross-product of `state × status × pid-presence × waitingFor-presence`,
  including unknown future values → `unknown`, rendered neutrally (R-713). The `waitingFor`-absent
  column is the **only** one observed in practice and therefore the one the product's behaviour is
  judged on; the present column exists for forward compatibility. "Extension-side facts" are
  *have we ever dispatched a prompt for this file* and *does a transcript exist* — never a re-read of
  the row.
- R-305 **The yellow `!` requires positive evidence and MUST NOT be inferred from `blocked` alone.**
  `state: blocked` is overloaded across at least three unrelated situations (R-302) and background rows
  carry **no** `waitingFor` and never `status: waiting` — 26 snapshots + 15 polls + two full listings,
  0 occurrences ✅ (S-10). That vocabulary is real but was only ever observed on **interactive** rows
  (`status: "waiting"`, `waitingFor: "permission prompt"`), which are a different shape entirely
  (`pid`+`sessionId`, no `id`, no `state`). Whether a *background* agent blocked on a permission prompt
  emits it is **⚠️ UNDETERMINED** — no spike drove a background job into that state. Therefore:
  - The default rendering for `state: blocked` with a live `pid` is the **neutral** *Idle at prompt*.
    Crying wolf on every idle session is worse than a missed badge.
  - Yellow fires only on positive evidence, in priority order: `status === 'waiting'` or a non-empty
    `waitingFor` on the row (Tier 1, forward-compatible, currently never seen); otherwise
    `~/.claude/jobs/<id>/state.json`'s `needs` string (Tier 2, advisory, tooltip-grade — and never
    when it reads `send a prompt to start`, which is R-302's case).
  - The extension **MUST** log once, at debug level, the first time a background row ever carries
    `status: waiting` or `waitingFor`, so the undetermined case can be closed from real usage rather
    than re-spiked.

### 5.10 Cockpit (v1)

**Sessions tree** — a view in the Explorer container, plus a focusable dedicated view.

- R-310 Rows group by derived state, ordered **Needs input · Working · Idle · Done · Failed ·
  Stopped · Unbound files**.
- R-311 A row shows name, relative age, workspace-relative cwd, and a one-line detail when available.
  Detail is best-effort and its absence is never an error (`--json` carries no summary field ✅).
  *Source decided (S-7):* **not `claude logs`.** Measured at **768–812 ms per row** against 436 ms for a
  single `agents --json` covering *every* row, with a 693 ms process-startup floor — so 20 rows costs
  ~15.6 s serially, and parallelising it just means 20 concurrent Node spawns. It has no `tail`/`lines`
  flags and returns raw PTY bytes (up to ~295 KB of ANSI TUI repaint, growing ≈24 KB/min with session age
  even while idle). Detail therefore comes from **`~/.claude/jobs/<id>/state.json`'s pre-rendered
  `detail`** — a Tier 2, best-effort read, cheap because the poll already knows the id — falling back to
  the derived state when the file is missing or unparseable. `claude logs` remains the source for the
  explicit, user-invoked **Peek logs** command only.
- R-312 The tree **MUST** also list **orphan jobs** — background sessions whose cwd is inside this
  workspace but which no session file is bound to — with **Import to file…**, writing a `.session`
  bound to that job. This makes terminal-created sessions first-class.
- R-313 Row context menu: Attach · Peek logs · Stop · Restart · Delete session · Reveal file · Edit
  file · Copy job id · Copy conversation id.
- R-314 `tree.showOtherProjects` (default off) reveals sessions outside the workspace, read-only.

**Status bar** *(shipped in M1 as the stand-in for a live tab indicator, R-122)*

- R-320 One item: `$(sparkle) 3 · $(sync~spin) 2 · 1!` — sessions tracked, how many are working, how
  many need input; a segment is omitted when its count is zero. Hidden at zero tracked. The spinner is
  the **weak** cue; the `!` segment counts every open question as a fact, and
  `statusBarItem.warningBackground` — applied only while a question is open that the user has **not
  looked at** (R-307) — is the **prominent** one. Progress never takes the background (R-306). Click runs
  `sessionFiles.showSessions`, a quick pick of every session most urgent first, which opens the chosen
  one; when the Sessions view exists (M2) the click focuses it instead. Tooltip lists the top 5 by
  urgency with state and detail. `sessionFiles.statusBar.enabled` hides it.
- R-321 It **MUST** reflect degraded modes (CLI missing, supervisor unreachable, polling backed off)
  with `$(warning)` and an actionable tooltip. *Shipped:* a stale poll swaps `$(sparkle)` for
  `$(warning)` and the tooltip says since when (R-502); CLI-missing and supervisor states land with M2.

**Notifications** *(shipped in M1 — the prominent half of the indicator design)*

- R-330 Notify on transitions **into** `needs input`, `done`, `failed` — never on every poll, never
  for a session whose terminal is the active one in a focused window (the question is already on
  screen, and is marked seen the moment it happens, R-307). A transition needs an **informed**
  previous state: `unbound`, `dangling` and `unknown` say
  nothing about the job, so the first poll after activation — which moves every bound file from
  "no row yet" to its real state — announces nothing, and neither does the first sighting of a file.
- R-331 The message says who is waiting and for what, and each action names what happens (#7).
  `notifications: needsInput|all|none` (default `needsInput`: a question is announced, an ending is
  left to the Explorer badge).

  | Kind | Message | Actions, primary first | Icon |
  | --- | --- | --- | --- |
  | question | *Claude Code session "fix-auth" is waiting for your answer: “Run npm install?”* | Answer · Don't notify for this session | information |
  | done | *Claude Code session "fix-auth" finished.* | Open · Show output · Don't notify for this session | information |
  | failed | *Claude Code session "fix-auth" failed.* | Show output · Open · Don't notify for this session | error |

  The quoted text is the Tier 2 `needs` text, on one line, cut to 120 characters with `…`; without it
  the message ends at *your answer.* Answer and Open run `sessionFiles.open`. A question
  offers no way to read it elsewhere: answering shows it in the session itself. Show output runs
  `sessionFiles.peekLogs`, which opens at the newest output. Don't notify is per file and lifts by itself when the file is bound to a
  different job or deleted; its confirmation says so.
- R-332 Coalesce: >2 notifications within 5 s collapse into one summary (*"3 Claude Code sessions
  are waiting for your answer"*) whose action opens the sessions pick.
- R-333 Notification state **MUST** survive reload (`workspaceState`), so a reload does not
  re-announce everything: the last informed state per file is what is remembered, and it is pruned
  when files disappear.

### 5.11 Errors and degraded modes

Every failure has a code, a message, a primary action, and defined degraded behaviour. Full table in
[docs/architecture.md](docs/architecture.md#error-taxonomy).

| Code | Condition | Degraded behaviour |
| --- | --- | --- |
| `CLI_NOT_FOUND` | No executable resolved | Commands disabled with one actionable notification (Set path / Install docs). Files still open as text |
| `CLI_TOO_OLD` | Capability probe fails | Same, naming the missing capability |
| `AGENT_VIEW_DISABLED` | `disableAgentView` / `CLAUDE_CODE_DISABLE_AGENT_VIEW` / managed policy 📄 | Explain that background sessions are unavailable; offer a plain interactive terminal, documented as **not** detach-safe |
| `SUPERVISOR_UNREACHABLE` | `claude daemon status` exits 1 **and** a job was expected | Show status; offer Retry (any dispatch restarts it) and Open daemon.log |
| `DISPATCH_FAILED` | Mostly **not** a non-zero exit — `claude --bg` **exits 0** ✅ (S-5) even for a bad `--model`, because the failure happens inside the detached child ("exit 1 before init"). Detected instead by the resolved row reaching `state: failed`, or by no row appearing at all. A non-zero exit is a foreground refusal and also lands here, unless it is `FOLDER_NOT_TRUSTED` | Verbatim output and the command line that actually ran, in the placeholder + Retry; for a `failed` row, offer to run `claude logs <id>` (R-504); no binding written (R-114) |
| `FOLDER_NOT_TRUSTED` | `claude --bg` exits **1** with `Workspace not trusted …` ✅ (issue #1): Claude Code's own per-folder trust, not VS Code's | Name the folder; offer to run `claude` there, whose trust prompt grants it, then start the session by itself once trusted (R-504, R-602) |
| `RESOLVE_TIMEOUT` | No matching row within 60 s | As above, plus offer to run `claude agents --cwd <folder>` (R-504) |
| `JOB_MISSING` | Binding dangles | R-150 recovery, user-initiated only |
| `ATTACH_FAILED` | `No job matching …` | Reconcile immediately, then offer recovery |
| `POLL_FAILED` | Repeated status failures | Backoff 2→60 s, status-bar warning, decorations frozen with a "stale since HH:MM" tooltip — **never** silently wrong |
| `FILE_CONFLICT` | Write-back CAS mismatch | Retry once, then conflict notification (R-221) |
| `UNTRUSTED_WORKSPACE` | Restricted mode | Commands disabled with a Trust affordance (§8.1) |

- R-500 Errors **MUST NOT** be raw stderr dumped into a notification: message + primary action +
  "Show Output" for detail.
- R-501 An output channel **MUST** log every CLI invocation (argv, cwd, exit code, duration, redacted
  env) — the single most valuable support artefact.
- R-502 The extension **MUST NOT** report success it has not verified: a failed attach, an unwritten
  binding, or a stale status all render as such.
- R-503 **The stale-supervisor-environment failure MUST be named, not left to guesswork.** A background
  worker inherits the supervisor daemon's environment as frozen at daemon start, not the dispatching
  process's ✅ (S-6). So a user who fixes auth (or any env var) and then sees new *terminal* sessions work
  while *background* ones keep failing is looking at a live supervisor holding the old environment. When a
  dispatch fails or a job lands in `failed` while an attached session in the same cwd works, the error
  **MUST** say so and offer the remedy: let the supervisor go idle so it self-exits (R-511), or restart
  it, then re-dispatch. The output channel (R-501) records the env the extension passed and the fact that
  it may not be the one in force. The Restart dialog (§5.7) says the same thing *before* the user acts,
  because "restart it so it picks up my new environment" is the natural expectation and the wrong one.
- R-504 **An error that knows its fix MUST offer to run it, not only describe it.** The placeholder shows
  the fix as the exact command line and the folder it runs in, with a *Run in terminal* button. A
  notification offers the same fix as a button. Fixes form a closed set whose argv is built by the
  extension, never taken from CLI output or file content (R-620). They run in a terminal on the
  resolved native executable (R-610). A fix that arrives as a command argument is re-validated, and its
  folder is held to the same rule as a dispatch's (R-105):

  | Error | Fix |
  | --- | --- |
  | `FOLDER_NOT_TRUSTED` | `claude` in the folder: its trust prompt (R-602) |
  | `RESOLVE_TIMEOUT` | `claude agents --cwd <folder>`: the agent view, where the unidentified job is |
  | `DISPATCH_FAILED`, job `failed` right after start | `claude logs <id>`: the job's own output says why |

  When the fix unblocks the very action that failed (only trust does), the placeholder **MUST NOT** ask
  the user to come back and retry. It re-attempts the dispatch every 2 s while it waits, for at most
  5 minutes. As soon as one succeeds it hands over to the session as usual and closes the helper
  terminal. It stops early if the helper terminal closes, the tab closes, or the user selects *Stop
  waiting*; it then shows the error again with the fix still on offer. A tab runs one attempt at a time,
  because two that both succeed would both attach to the same job and the second would evict the first.
  So *Stop waiting* lets an attempt already under way finish before the error and its buttons return,
  and an attempt that succeeds after its tab has closed leaves the file bound and attaches nothing.
  Where nothing re-attempts the action (a notification's button), the terminal tells the user to try
  again once the prompt is accepted.
- R-511 `claude daemon status` → `not running` with no expected jobs is **normal** ✅ (the supervisor
  self-exits when idle) and **MUST NOT** produce a warning.

---

## 6. Commands and menus

| Command id | Title (category `Sessions`) | Surfaces |
| --- | --- | --- |
| `sessionFiles.newInFolder` | New Session in Folder… | Explorer folder context, palette |
| `sessionFiles.newSibling` | New Session Next to This File | Explorer file context |
| `sessionFiles.newInSandbox` | New Session in Docker Sandbox… | Explorer folder and file context, palette (R-652) |
| `sessionFiles.open` | Open Session | Tree row, palette |
| `sessionFiles.detach` | Detach (leave running) | Tab context, palette (when attached) |
| `sessionFiles.peekLogs` | Peek Session Output | Tree row, tab context |
| `sessionFiles.stop` | Stop Session | Tree row, palette |
| `sessionFiles.restart` | Restart Session | Explorer file context, palette; tree row (M2) |
| `sessionFiles.restartAttached` | Restart Session | Tab context only: the right-clicked terminal decides the target, never the active editor tab |
| `sessionFiles.deleteSession` | Delete Session… | Tree row |
| `sessionFiles.recover` | Recover Session… | Tree row (dangling only) |
| `sessionFiles.importOrphan` | Import Session to File… | Tree row (orphan only) |
| `sessionFiles.editFile` | Edit Session File | Tab context, palette |
| `sessionFiles.revealFile` | Reveal Session File | Tree row |
| `sessionFiles.copyJobId` / `.copyConversationId` | Copy Job / Conversation Id | Tree row — the conversation id is resolved on demand (R-202), not read from the file |
| `sessionFiles.focusSessions` | Show Sessions | Status bar, palette |
| `sessionFiles.daemonStatus` | Show Supervisor Status | Palette |
| `sessionFiles.doctor` | Run Claude Doctor | Palette |
| `sessionFiles.openTranscript` | Open Transcript | Phase 3 |
| `sessionFiles.sendSelection` | Send Selection to Session | Phase 3, editor context |

- R-400 Every command **MUST** be palette-accessible with a `when` clause, and **MUST** degrade
  gracefully when invoked without context (palette invocation → quick pick of sessions).
- R-401 **No default keybindings** in v1: the terminal consumes most chords and
  `anthropic.claude-code` may be installed alongside. Suggested bindings go in the README.

---

## 7. Settings

All under `sessionFiles.*`, each with a `markdownDescription`, explicit default and `scope`
(`machine` for paths, `resource` for behaviour).

```jsonc
{
  "sessionFiles.executablePath": "",              // "" = auto-detect (§9.2)
  "sessionFiles.sandboxExecutablePath": "",      // "" = auto-detect `sbx` (R-658)
  "sessionFiles.cwdStrategy": "fileFolder",       // fileFolder | workspaceRoot | gitRoot
  "sessionFiles.allowOutsideWorkspace": false,
  "sessionFiles.openAction": "createAndAttach",   // createAndAttach | peek
  "sessionFiles.defaults": {                      // dispatch flags (§4.2) — with terminal.tui, the only source
    "model": null, "effort": null, "permissionMode": null, "agent": null, "addDirs": []
  },
  "sessionFiles.decorations.enabled": true,
  "sessionFiles.decorations.level": "progress",   // progress | attention | all (R-306)
  "sessionFiles.decorations.propagateToFolders": true,
  "sessionFiles.tree.enabled": true,
  "sessionFiles.tree.showOtherProjects": false,
  "sessionFiles.statusBar.enabled": true,
  "sessionFiles.notifications": "needsInput",     // all | needsInput | none
  "sessionFiles.poll.activeIntervalMs": 4000,     // any session working
  "sessionFiles.poll.idleIntervalMs": 15000,
  "sessionFiles.poll.useInternalFastPath": true,  // watch ~/.claude (§10.2)
  "sessionFiles.terminal.gracefulDetach": true,
  "sessionFiles.terminal.tui": "fullscreen",      // fullscreen | default | inherit (R-125)
  "sessionFiles.stopOnDelete": "ask",             // ask | stop | keep
  "sessionFiles.gitExclude": "ask",               // ask | always | never
  "sessionFiles.logLevel": "info"
}
```

- R-410 Any setting change **MUST** take effect without a reload (re-read on change; recreate watchers
  and schedulers as needed).
- R-411 Poll intervals **MUST** be clamped to a ≥ 2000 ms floor regardless of user input, because each
  poll costs ~430 ms of CLI process time, ~693 ms of which is fixed process startup (§10.1).

---

## 8. Security and trust

A `.session` file is **an id, not a capability**. It selects nothing, configures nothing, and cannot
carry a prompt. A cloned repository can still ship one — the threat model continues to assume file
content is attacker-controlled — but the worst such a file can do is name a job id that does not exist
on this machine, which renders as *dangling* and waits for the user (R-151). Most of what this section
had to cover for the earlier field-bearing format is simply gone (§4.2); what remains is about the
*extension's* own inputs, not the file's.

### 8.1 Workspace trust

- R-600 `capabilities.untrustedWorkspaces.supported = "limited"`. In an untrusted workspace the
  extension **MUST NOT** create or attach to any session and **MUST NOT** execute the CLI at all.
  Decorations and tree are disabled; one notification explains why.
- R-601 Trust changes **MUST** be handled live (`onDidGrantWorkspaceTrust`).
- R-602 **Claude Code's folder trust is a separate gate.** A trusted VS Code workspace can contain
  folders where Claude Code's trust prompt was never accepted, and `--bg` refuses them with exit 1 ✅
  (`FOLDER_NOT_TRUSTED`, §5.11). The extension **MUST** name the folder and offer to open an
  interactive `claude` there — the CLI's own remedy — and **MUST NOT** grant the trust itself by
  writing Claude Code's configuration. The terminal it opens runs the resolved native executable with no
  arguments (R-610, R-620); the folder is the dispatch cwd, never a path parsed from CLI output.
  Whether the prompt was accepted is learnt only by re-attempting the dispatch (R-504), never by
  reading Claude Code's trust store: a refusal is a ~1 s exit that creates nothing.

### 8.2 Command construction

- R-610 **No shell interpreter anywhere in the chain.** Every CLI invocation **MUST** use an argv array
  with `shell: false` **and** the spawned executable **MUST** be a native binary, never a shell or
  script host. Specifically forbidden: `shell: true`, `cmd.exe /c …`, `powershell`/`pwsh -File …`,
  `sh -c …`, and any `.cmd`/`.bat`/`.ps1` target (see R-701).
  *Why the stronger form (S-9, verified):* `spawn('cmd.exe', ['/c', shim, …argv], {shell:false})`
  satisfies the old wording's letter and is still **injection-vulnerable**. Node only quotes argv
  elements containing whitespace, so a standalone `&&` element passes through unquoted and `cmd.exe`
  parses it as an operator — a filesystem canary proved real code execution, and a `|` element hijacked
  stdout so the CLI's own output never appeared. The same payload against the native `.exe` was inert.
  Node 26 additionally emits `DEP0190` deprecating args with `shell: true`.
- R-610a A regression test **MUST** assert that an argv element of exactly `&&` (and one of exactly `|`)
  produces no side effect and no lost stdout. This is the cheapest guard against a future refactor
  reintroducing a shell hop.
- R-610b **`--exec` is a shell-string sink and is exempt from nothing.** It takes a *command string*, not
  an argv array, and the CLI runs it through a platform shell — verified as Git Bash on Windows, which
  consumed the backslashes of a Windows path before execution ✅ (S-6). Written without `=`, the CLI
  computes the command as `argv.slice(i + 1).join(' ')`, so **argv boundaries are destroyed inside the
  CLI**, after the extension's array has left its hands; no quoting discipline the extension applies can
  survive that. `--exec` therefore **MUST NOT** be constructed from any user-controlled,
  workspace-derived, or file-derived text — only from a fixed, literal, developer-authored string with no
  interpolation, which in v1 means test fixtures and nothing shipped. A dynamic command **MUST** be
  spawned by the extension itself under R-610/R-701. (`--name` must also precede `--exec`, since
  everything after it is swallowed.)
- R-611 The executable **MUST** be an absolute path from §9.2 resolution; relying on `PATH` at spawn
  time is forbidden (PATH is influenceable via workspace settings).
- R-612 `sessionFiles.executablePath` is `scope: "machine"`, so a workspace cannot point the extension
  at an arbitrary binary.
- R-613 The **only** value ever taken from a file is the id, and it **MUST** match `/^[0-9a-f]{6,8}$/`
  (or a full UUID reduced to it) before it can reach an argv array. Anything else is a parse failure
  (R-212), never an argument. The one addition is the sandbox name of R-651, which **MUST** match the
  names `sbx` accepts: letters, digits, hyphens and periods, starting and ending with a letter or digit.

### 8.3 What a file can and cannot influence

- R-620 Dispatch flags come **only** from `sessionFiles.defaults` (R-110) and
  `sessionFiles.terminal.tui` (R-125), plus two values that are properties of the file itself rather than
  of its content: `--name` from the basename (R-112) and the cwd from its folder (R-116). A file's
  *content* **MUST NOT** be able to set the permission mode, model, agent, environment, extra
  directories, MCP config or settings path.
- R-620a `--settings` is the only flag whose value is *structured*, and it **MUST** be emitted from a
  closed mapping of R-125's enum to one of two literal strings — never interpolation, never a passthrough
  of settings JSON, never a path. A setting that carried arbitrary settings JSON would hand a workspace
  `permissions`, `apiKeyHelper` and `env` in a single value, which is the hole R-620 exists to close.
  `sessionFiles.terminal.tui` is therefore `scope: "machine"` for R-612's reason rather than §7's — a
  rendering choice scoped like a path, because it keeps a workspace out of the `--settings` sink
  altogether. A regression test **MUST** assert that a hostile value for the setting yields no
  `--settings` argument at all.
- R-621 `--dangerously-skip-permissions` / `--allow-dangerously-skip-permissions` **MUST NOT** be
  derivable from any file, field or setting. The extension never passes them.
- R-622 A `permissionMode` of `auto`, `dontAsk` or `bypassPermissions` in `sessionFiles.defaults`
  **MUST** be confirmed once per workspace before the first dispatch that uses it. A setting is a weaker
  signal of intent than a click, and settings sync across machines.
- R-623 `addDirs` entries resolving outside the workspace **MUST** be confirmed.
- R-624 The pre-dispatch placeholder **MUST** print the exact argv (R-118), so whatever the defaults
  are, they are visible before anything runs.

### 8.4 Prompt dispatch

- R-630 **No automatic prompt dispatch exists.** Opening a file never submits text (R-103), and the
  inert part of a file is never read (R-213).
- R-631 The extension **MUST NOT** send prompts it composed itself. Text reaches a session only by an
  explicit user action — typing into the attached terminal, or `Sessions: Send Selection` (phase 3).

### 8.5 Data handling

- R-640 No prompt text, file content, path, session id or CLI output leaves the machine.
- R-641 Logs redact environment values and anything matching `/(TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL)/i`.
- R-642 The README **MUST** state where conversations live (`~/.claude/projects/…`) and that the
  extension neither copies nor manages them.
- R-643 Telemetry: **none in v1.** If added later: opt-in, respects `telemetry.telemetryLevel`, and
  carries only command counts and error codes — never paths or prompts.

### 8.6 Sessions in a Docker sandbox

Added for #5; measurements in `.spikes/S-13.md`. `sbx` stops a sandbox 30 s after its last client
disconnects, whatever runs in it. **Accepted limit: a sandboxed session does not outlive VS Code.** R-130
holds for it only while VS Code is open.

- R-650 A session runs on the host or in a Docker sandbox. Every command works on both, and nothing about
  sessions on the host changes.
- R-651 The first line of a sandboxed session's file is `<sandbox>/<job id>`, or `<sandbox>/` before the
  session has started. That string is the session's identity everywhere: rows, attachments, locks.
- R-652 `New Session in Docker Sandbox…` offers the `claude` sandboxes that share the folder, and a new
  one that shares the workspace folder. Without a suitable one it creates one without asking. Nothing is
  created until the file has a name. Opening a file **MUST NOT** create a sandbox.
- R-653 The user **MUST** be told, when naming the session, that it stops when VS Code closes.
- R-654 The working directory is the same as on the host (R-116), by its path in the sandbox. A folder
  that is not shared is an error. A new job is found by comparing the listing before and after, because
  the sandbox has a clock of its own (R-222).
- R-655 While a session in a sandbox is working or attached, the window **MUST** keep the sandbox running
  with one idle `sbx exec` client, whose input is a pipe from the extension host, so it ends with VS Code.
  Otherwise the sandbox is left to stop. While one is held, polling goes on in an unfocused window at the
  idle interval.
- R-656 A session whose turn ended with its sandbox shows as *sandbox stopped*, not as failed or missing,
  and announces nothing. A question or an ending that came before stays visible. Opening the file starts
  the sandbox and continues the conversation.
- R-657 Reading status **MUST NOT** start a stopped sandbox, nor keep a quiet one running.
- R-658 `sbx` is found by `sessionFiles.sandboxExecutablePath` (`scope: "machine"`, as in R-612), then
  `PATH`, then its known install locations.
- R-659 The extension never deletes a sandbox.

---

## 9. Compatibility

### 9.1 Support matrix

| Axis | v1 |
| --- | --- |
| OS | Windows 10/11, macOS 13+, Linux (glibc, x64/arm64) |
| VS Code | `engines.vscode ^1.90.0`; CI against minimum, stable, insiders |
| Claude Code CLI | Capability-probed, not version-parsed (§9.3). Floor: a build providing `agents --json` + `attach` + `stop` + `rm` + `respawn` — present throughout 2.1.x ✅ |
| Install shapes | Native binary (`~/.local/bin/claude(.exe)` ✅ here), npm global, Homebrew, `~/.claude/local` |
| Remote | Not v1. Design keeps it reachable: `extensionKind: ["workspace"]`, no local-path assumptions, `CLAUDE_CONFIG_DIR` honoured |
| Coexistence | Works alongside `anthropic.claude-code` (§9.4) |

### 9.2 Executable resolution

- R-700 Resolution order: `sessionFiles.executablePath` → `PATH` lookup (extension-host env merged with
  `terminal.integrated.env.<platform>`) → known locations (`~/.local/bin`, `~/.claude/local`, npm
  global prefix, Homebrew prefix). First hit passing the capability probe wins; cached by mtime+size.
- R-701 If the resolved path is a `.cmd`/`.bat`/`.ps1`/extensionless shim (npm on Windows), the
  extension **MUST resolve through it to the native executable** and spawn that — never launch the shim
  itself, and never wrap it in `cmd.exe /c` (R-610). Resolution walks the shim → the package's own
  `bin.claude` entry → the native `.exe`; verified against all four shim shapes ✅ (S-9). The resolved
  target **MUST** be a native executable, and that path is what is used for both terminals
  (`shellPath`) and background invocations, so the two can never disagree.
  *Premise correction (S-9):* R-701 previously assumed a JavaScript entry point could be resolved to and
  run under `node`. **There is none.** At 2.1.234 `@anthropic-ai/claude-code` is a wrapper whose
  `bin.claude` *is* a 324 MB native `claude.exe` (real binary in the optional dep
  `@anthropic-ai/claude-code-win32-x64`); all three shims exec it. Its SHA-256 is **identical** to the
  native install's, so install shape implies no version skew. Measured on node 26.5.0: `.cmd` +
  `shell:false` → `EINVAL`, `.ps1` → `EFTYPE`, extensionless → `ENOENT` — the shim genuinely cannot be
  spawned directly, which is why resolution (not a shell hop) is the answer.
- R-702 CLI invocations **MUST** use the same environment as the terminals we create, so dispatch and
  attach never disagree about auth. Users whose auth lives in `~/.claude/settings.json`
  (`apiKeyHelper`, `env`) are unaffected; those who set it in a shell profile are documented as
  needing `terminal.integrated.env.*`.
  *Scope limit (S-6, verified):* this makes the two **client** invocations agree, and nothing more —
  **the environment does not reach the background session itself.** A `--bg` worker inherits the
  supervisor daemon's environment, frozen when the daemon first started, not the dispatching process's.
  So env vars **MUST NOT** be used to configure a session (R-722), and a user who fixes their auth by
  changing `terminal.integrated.env.*` may still need to restart the supervisor for background work —
  which the extension **MUST** say rather than leaving them to guess (R-503).
- R-703 `CLAUDE_CONFIG_DIR` **MUST** be honoured everywhere: it relocates the whole state tree
  (`jobs/`, `sessions/`, `projects/`, daemon) and makes the supervisor a separate instance 📄. All
  path derivation goes through one resolver; no hard-coded `~/.claude`.

### 9.3 Forward compatibility

Agent view is a **research preview** — "the interface and keyboard shortcuts may change" 📄. The
dependency posture is explicit and enforced in [docs/cli-contract.md](docs/cli-contract.md):

- R-710 **Tier 1 (may depend on):** documented commands and `agents --json` field semantics.
- R-711 **Tier 2 (optional fast path, must degrade silently):** files under `~/.claude`
  (`jobs/<id>/state.json`, `sessions/<pid>.json`, `daemon/roster.json`). Used **only** to decide
  *when* to poll and to enrich tooltips — never to determine state. Verified reason: the internal
  vocabulary differs from the API's (`state.json.state="working"` while `--json` reports
  `state="blocked"` for the same session ✅).
- R-712 **Tier 3 (forbidden):** the daemon socket / named pipe (`\\.\pipe\cc-daemon-*`), `pipe.key`,
  the peer protocol, TUI screen scraping, and any dependence on the TUI keyboard contract beyond the
  documented detach keys.
- R-713 Unknown enum values **MUST** map to a neutral `unknown` rendering — never crash, never be
  reported as failure.
- R-714 One startup capability probe records what this CLI build supports; features gate on the probe,
  not on parsed version numbers.

### 9.4 Coexistence with the official extension

`anthropic.claude-code` is commonly installed (it is on this machine ✅) and writes
`~/.claude/ide/<port>.lock` to provide the IDE bridge (`--ide`) — the filename is the **WebSocket port**,
not a pid ✅ (S-6); the `pid` inside is the shared extension-host process, one across all windows.

- R-720 No command id, view id, keybinding, activation event or `customEditors` pattern may collide.
  Both installed together **MUST** work.
- R-721 The extension **MUST NOT** write or delete IDE lock files, or otherwise impersonate an IDE
  bridge.
- R-722 **The extension MUST NOT assume a background session has the IDE bridge**, and the README
  **MUST NOT** promise it. Any feature needing selection context or in-editor diffs is gated to
  foreground terminal sessions. Three facts are established (S-6):
  - ❌ An `--exec` job can never have it — the CLI discards every flag but `--name`, saying
    `warning: --exec ignores --ide`.
  - ❌ Environment variables the extension sets when invoking `claude --bg` do **not** reach the session:
    background workers inherit the **supervisor daemon's frozen environment**, so
    `CLAUDE_CODE_AUTO_CONNECT_IDE` / `CLAUDE_CODE_SSE_PORT` cannot force attachment at dispatch time.
    (This is a broader fact than the bridge and constrains R-400's defaults too: **no `env` passed at
    dispatch is observable inside a background session.**)
  - ✅ `--ide` *is* accepted by `claude --bg` without warning, so the flag is not the obstacle.
  - ⚠️ **UNDETERMINED:** whether a prompted background session, once attached, actually gets a working
    bridge. The auto-connect path is an interactive-TUI effect that a detached worker may never mount.
    Closing it needs a manual, human-in-the-loop run (see the implementation plan); no shipped behaviour
    may depend on the answer in the meantime.
- R-723 Branding: this is unofficial. The display name avoids leading with a trademark ("Session
  Files", described as *"sessions as files for Claude Code"*), the id avoids `claude-code`, no
  Anthropic logo is used, and the README carries a "not affiliated with Anthropic" line.

---

## 10. Performance

### 10.1 Measured cost

| Invocation | Median | Range | n |
| --- | --- | --- | --- |
| `claude agents --json` | **436 ms** | 422–483 | 6 |
| `claude agents --json --all` | **430 ms** | 408–447 | 6 |
| `claude logs <id>` (any live state) | **768–812 ms** | 693–924 | 24 |
| `claude logs <unknown id>` | 492 ms | 447–605 | 6 |

Measured warm on this machine ✅ (S-7; an earlier 4-run sample read 454–493 ms for the baseline). Three
things follow, and they drive §10.2 entirely:

- **`--all` is free** — 430 ms against 436 ms — so R-803's mandate to always pass it costs nothing and
  buys a deterministic row set (S-10).
- **~693 ms of every `claude` invocation is process startup**, not I/O. Per-row commands cannot be made
  cheap by parallelising them; concurrency just converts serial seconds into simultaneous Node processes.
  One call that returns every row is the only affordable shape.
- **Failure is not cheaper than success** (a stopped job's `logs` still costs 798 ms), so no per-row call
  can serve as a quick liveness probe.

CLI processes are also large (300–770 MB RSS observed for interactive sessions). Status polling is
therefore a **budgeted resource, not a free loop**.

### 10.2 Polling design

- R-800 At most **one** status poll in flight per window; all consumers share the result.
- R-801 Cadence adapts: `activeIntervalMs` (4 s) when any tracked session is `working` or an attached
  tab is visible; `idleIntervalMs` (15 s) otherwise; **paused** when the window is unfocused and
  nothing is working, resumed immediately on focus.
- R-802 The primary *trigger* is a filesystem watch of the state tree (Tier 2): changes under
  `~/.claude/jobs` and `~/.claude/sessions` debounce 150 ms and force an immediate poll. This buys
  sub-second dot updates without a fast poll loop. If watching fails (permissions, remote FS), fall
  back to timers alone and log once.
- R-803 One unscoped `claude agents --json --all` per poll, filtered client-side by cwd prefix —
  cheaper than one invocation per workspace folder, and it yields orphan jobs (R-312) and
  cross-project rows (R-314) for free.
- R-804 Decorations, tree and status bar update from one immutable snapshot per poll, diffed so only
  changed URIs fire `onDidChangeFileDecorations`.

### 10.3 Budgets

| Metric | Budget |
| --- | --- |
| Activation (no session files present) | < 50 ms; nothing spawned until a session file is seen or a view opens |
| Open → attached prompt (warm supervisor) | ≤ 1.5 s median, ≤ 4 s cold |
| Status latency after a real state change | ≤ 1 s with the fast path; ≤ `activeIntervalMs` without — measured on the derived state, not on whether it is badged (R-306) |
| CLI process time attributable to polling | < 5 % of one core at steady state (≈ 430 ms / 15 s) |
| Extension host memory, 50 session files | < 30 MB |
| Scale target | 200 session files, 20 live jobs, no visible UI lag |

- R-810 Activation **MUST** be lazy: `workspaceContains:**/*.session`, `onCustomEditor`,
  `onView:sessionFiles.sessions`, `onCommand:*`. Never `*`.
  *Manifest note:* only `workspaceContains` is **declared**. Since VS Code 1.74 the events for
  contributed commands, custom editors and views are **generated from the contribution points**, and
  declaring them anyway is flagged as removable by the manifest linter. The requirement is met by
  contributing them, not by listing them.
- R-811 A workspace with no `.session` files **MUST** cost nothing: no CLI spawn, no watcher, no
  status-bar item.

---

## 11. Accessibility and i18n

- R-900 State **MUST NOT** be conveyed by colour alone: every state has a distinct glyph, tooltip text
  and tree-row label suffix.
- R-901 Placeholder, tree rows, badges and notifications **MUST** carry screen-reader text
  (`FileDecoration.tooltip`, `TreeItem.accessibilityInformation`).
- R-902 Announce important transitions via notifications (announced by default) — never only as a
  visual badge change.
- R-903 The CLI's `--ax-screen-reader` mode is documented in the README, with the note that attached
  background sessions still render fullscreen 📄.
- R-904 All user-facing strings **MUST** go through `vscode.l10n` with `package.nls.json` from day
  one. Shipping English-only is fine; retrofitting is not.
- R-905 High-contrast plus light and dark themes **MUST** be checked; colours come from theme tokens
  (`charts.*`, `errorForeground`, `descriptionForeground`), never hard-coded hex.

---

## 12. Documentation deliverables

- **README** — what it is, a 30-second demo GIF (open → close → `!` → reopen), the unofficial notice,
  requirements, the `.session` format, the trust model, coexistence notes.
- **docs/troubleshooting.md** — the §5.11 table in user language, `claude doctor`,
  `claude daemon status`, where logs live, how to file a bug with the output channel.
- **CHANGELOG** (Keep a Changelog), **LICENSE** (MIT), **CONTRIBUTING** with the spike list.
- In-product: palette descriptions and setting `markdownDescription`s. The file format needs no
  documentation surface beyond one sentence — it is an id.

---

## 13. Roadmap

**M0 — Spikes (2–3 days).** Resolve S-1…S-9 ([plan](docs/implementation-plan.md#spikes)). Nothing
below is estimated until these land; two of them can change the UX.

**M1 — Core (v0.1, internal).** Custom editor → terminal attach · create-on-open · binding write-back
· cwd resolution · close-safe detach · Explorer decorations · stop/restart/delete · new-session-in-folder
· executable resolution + capability probe · output channel · error taxonomy.
*Exit criteria:* the origin idea works end to end on Windows, macOS and Linux; R-100…R-165, R-300…R-305.

**M2 — Cockpit (v1.0, Marketplace).** Sessions tree with grouping and orphan import · status bar ·
notifications · recovery flows · settings surface · trust model · full test suite + CI matrix · docs +
demo GIF.
*Exit criteria:* R-310…R-333, R-500…R-511, R-600…R-643, R-700…R-723, plus §10.3 budgets.

**M3 — Transcript & context (v1.1).** Read-only transcript viewer over the session `.jsonl` (turns, tool
calls, sidechains, cost/usage; `Open With → Transcript`) · `Sessions: Send Selection` and send-file-
reference · a row detail line drawn from the transcript's `ai-title` records ✅ · the stale-session
diagnostic from open question 1.

**M4 — Power features (v1.2+).** Worktree-backed sessions (`--worktree`) · fork-to-new-file
(`--fork-session`) · PR badges on rows · per-session cost from transcript `usage` · pinning · `--exec`
shell jobs as `.job` files (subject to R-610b — the command string cannot come from the file, so this is
a fixed-command feature or it is not shipped) · remote dev (Remote-SSH / WSL / dev containers).

Explicitly deferred, with reasons: cloud sessions (different identity model), remote control (different
lifecycle), a webview terminal (divergence risk), teams/sharing (the supervisor is per-user).

---

## 14. Clarificaion questions

Product-level; engineering spikes live in the implementation plan.

1. **Does the tree stay clean?** Session files accumulate. Do we need an archive convention
   (`.sessions/archive/`), a "close out session" command that deletes the job and keeps the notes, or a
   stale-file diagnostic after N days? -> No, we do not need an archive. Just deletign a file. Sessions can be handled seaprately if needed, in future versions
2. **One file, many conversations?** No history, let those session stay orphaned. We'll see if is a problem later
3. **Strictly one line, or inert notes allowed?** keep R-213
4. **Name the thing.** "Session Files" is a working title; constraints in R-723.

---

## Appendix A — verification legend

| Mark | Meaning |
| --- | --- |
| ✅ | Verified by direct observation on CLI `2.1.234` / VS Code `1.133.0` / Windows 11. Evidence in [docs/cli-contract.md](docs/cli-contract.md) |
| 📄 | Documented at `code.claude.com/docs`, not directly observed here |
| 🔬 | Unverified assumption; a spike exists (S-#) and no shipped behaviour may silently depend on it. **No occurrences remain** — all ten M0 spikes (S-1…S-10) have run, as has S-11 during M1, so every requirement is now ✅, 📄 or ⚠️. Retained because the mark is the right one for anything added later |
| ⚠️ | **Investigated and left undetermined** — a spike ran and could not settle it. Stronger than 🔬: the requirement is written so the answer does not matter, and the spec says which way it degrades. Full list in [implementation-plan.md](docs/implementation-plan.md#left-open-by-observation-not-omission) |

## Appendix B — requirement index

| Range | Area |
| --- | --- |
| R-100…R-119 | Opening, creating, working directory |
| R-120…R-125a | Attaching, renderer |
| R-130…R-136 | Closing, detaching, reload, reboot |
| R-140…R-143 | File rename / move / delete |
| R-150…R-152 | Lifecycle commands and recovery |
| R-160…R-165 | Concurrency, attach takeover and locking |
| R-200…R-231 | File format, write-back, git exclusion (R-204, R-205, R-206, R-232 retired — no fields) |
| R-300…R-307 | Status derivation, decorations, and what counts as seen |
| R-310…R-333 | Cockpit: tree, status bar, notifications |
| R-400…R-411 | Commands and settings |
| R-500…R-511 | Errors and degraded modes |
| R-600…R-643 | Security and trust |
| R-700…R-723 | Compatibility, resolution, coexistence |
| R-800…R-811 | Performance and polling |
| R-900…R-905 | Accessibility and i18n |
