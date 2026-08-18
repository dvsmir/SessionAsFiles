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

The idea survives research intact. What changed is **how much of it we build**.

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
| Detach without stopping it | `←`, `Ctrl+Z`, `/exit`, `Ctrl+C`×2 — and killing the client's pty | 📄 |
| Machine-readable status | `claude agents --json` → `state`, `status`, `waitingFor` | ✅ |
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
├─ src/api/
│  ├─ fix-token-refresh.session      ● working
│  └─ audit-rate-limits.session      ! needs input
├─ src/web/
│  └─ perf-first-paint.session       ✓ done
└─ docs/
   └─ rewrite-onboarding.session     ○ idle
```

- **Open it** → an attached, fullscreen Claude Code TUI appears in the editor area.
- **Close the tab** → the agent keeps working. The dot in the Explorer keeps updating.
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
- The short id is the first 8 hex characters of the conversation UUID (4/4 observed: `020693ec` ↔
  `020693ec-717e-…`) — used as a **recovery hint only, never as identity or state** (R-203).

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
| `conversation` (UUID) | The CLI while the job lives; recovered by prefix when it doesn't (R-202) |
| `createdAt` | The job row's `startedAt` ✅ |
| `cliVersion` | Nothing — with one line of content there is no format to migrate |
| `model`, `effort`, `permissionMode`, `agent`, `addDirs`, `tools`, `mcpConfig`, `settings`, `env`, `worktree` | `sessionFiles.defaults` at dispatch, and the session itself afterwards (§4.2) |

- R-200 A session file's only machine-readable content is a **job id on the first line**. No other part
  of the file is parsed, validated, or passed to the CLI in any form.
- R-201 Reading is liberal, writing is strict. Accepted on read: a bare short id, a bare conversation
  UUID, an `id: <value>` prefix, and any surrounding whitespace. The **first line** is always written as
  the canonical bare 8-hex short id — a UUID or `id:` form is normalised to it once resolved — and
  everything below that line is left untouched (R-220). A file the extension creates from scratch is
  exactly the id plus one newline.
- R-202 The conversation UUID **MUST NOT** be stored. It is resolved when needed: from the live job
  while one exists, and for a dangling file by best-effort transcript lookup (R-203), falling back to a
  quick-pick of the transcripts in that folder.
- R-203 The short id being the first 8 hex characters of the conversation UUID (4/4 observed ✅) is a
  **recovery hint only**. It **MUST NOT** determine identity, state or any lifecycle decision, and every
  path that uses it **MUST** have a working fallback for when the prefix matches nothing.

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
- R-222 Binding resolution after dispatch **MUST** use `claude agents --json` as the authority,
  matching `kind==='background'` ∧ `cwd` ∧ `name` ∧ `startedAt ≥ dispatchTime`, newest first. The
  `backgrounded · <id> · <name>` stdout line **MAY** be a fast path but **MUST NOT** be the only
  mechanism.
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
  ├─ attached in another window?       ── yes ─► §5.8: Peek logs / Attach anyway / Cancel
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
  / Choose another.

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
- R-122 The tab name **MUST** be the file's basename (not `bash`, not the job id). The tab icon
  **SHOULD** carry the state colour at creation; live changes are reflected in the Explorer badge,
  tree and status bar, because terminal icons are immutable after creation.
- R-123 Attach failures (`No job matching '<id>'`, supervisor restarting, the CLI's own 60 s wait
  timeout 📄) **MUST** be classified per §5.11, not left as raw terminal output.
- R-124 The extension **MUST NOT** write to an attached terminal's stdin except for explicit user
  commands (detach, send selection). It never drives the TUI speculatively.

### 5.5 Closing, detaching, reloading

The requirement the whole idea rests on, stated exhaustively.

- R-130 Closing the tab **MUST NOT** stop the job. Killing the attach client's pty is safe by
  design — the job is a supervisor child, not a terminal child 📄. No interception is attempted.
- R-131 On the first close in a workspace, show a one-time (remembered) notification: *"fix-auth is
  still running in the background."* with Show Sessions / Don't show again.
- R-132 `Sessions: Detach` **SHOULD** detach gracefully — write `\x1a` (Ctrl+Z), wait up to 2 s for
  the client to exit, then dispose the terminal. Behind `terminal.gracefulDetach` (default on), with
  hard-dispose fallback, since hard dispose is documented-safe anyway. 🔬 S-3.
- R-133 `Sessions: Stop Session` (`claude stop`) is the **only** extension action that stops a job,
  and **MUST** be confirmed when the state is `working`.
- R-134 On window reload or reopen, for every session file that had an open tab, the extension
  **MUST** restore a working attachment — either VS Code's reconnected terminal or a fresh attach
  (cheap and idempotent). Tracked in `workspaceState`. 🔬 S-2.
- R-135 After a reboot, jobs are stopped but their rows remain resumable 📄. Render as `stopped`
  (neutral, not an error); attach **MUST** revive.
- R-136 A job reaped after ~1 h idle 📄 has no `pid` in `--json`. This is **normal** and **MUST NOT**
  be shown as failure — the badge dims and the tooltip says *"process parked — open to resume"*.

### 5.6 File operations

- R-140 **Rename / move** — the id follows the file; the job is unaffected. A moved file is detected by
  comparing the job row's own `cwd` ✅ against the newly resolved cwd — no stored copy is needed. On a
  mismatch, warn (the CLI cannot re-home a job) and offer Keep working where it started or Recreate here.
- R-141 The extension **MUST NOT** try to rename a job to match the file: no CLI surface exists
  (`/rename` is in-session only). When attached, `Sessions: Rename` **MAY** send `/rename <new>`. The
  limitation is documented. 🔬 S-8.
- R-142 **Delete** — deleting the file **MUST NOT** silently stop the job. Per
  `stopOnDelete: ask|stop|keep` (default `ask`): Keep running (default) / Stop / Stop and delete
  (`claude rm`). Deleting an *unbound* file is silent.
- R-143 Deletion **MUST** be detected via `workspace.onDidDeleteFiles` **and** by reconciliation on
  activation, so files deleted outside VS Code leave no phantom rows.

### 5.7 Lifecycle commands

| Command | CLI | Notes |
| --- | --- | --- |
| Attach | `claude attach <id>` | R-120 |
| Peek logs | `claude logs <id>` | Read-only tail in a scratch editor; no attachment needed. Exited `--exec` rows answer *"job not found"* ✅ — surfaced as an explanation, not an error |
| Stop | `claude stop <id>` | R-133; conversation kept 📄 |
| Restart | `claude respawn <id>` | Pick up a new CLI build, or revive a stalled job |
| Delete session | `claude rm <id>` | Destructive: removes the job **and its worktree** 📄. Modal confirm naming file and job; offers to delete the file too |
| Recover | — | R-150 |

- R-150 **Recovery** (bound, job absent from `claude agents --json --all`) offers: **Recreate** (fresh
  job, same file, inert notes preserved, first line rewritten) · **Rebind** (quick-pick of existing jobs
  in this cwd) · **Resume conversation** — `claude --bg --resume <conversation> --fork-session`, which
  the CLI's own warning text points at ✅, giving the file a new job while its history continues. Since
  the conversation UUID is not stored (R-202), it is recovered first by globbing the folder's transcripts
  for the id prefix, and failing that by offering the folder's transcripts as a quick-pick. 🔬 S-4.
- R-151 Recovery **MUST NOT** run automatically; a dangling binding renders as `?` and waits.
- R-152 An empty (never-prompted) session has **no transcript file yet** ✅ — every transcript
  consumer must treat absence as normal.

### 5.8 Concurrency

- R-160 One attachment per job per window (R-130's reveal path). Cross-window, the extension keeps an
  **attach lock** at `<globalStorage>/attach-locks/<job>.json` holding
  `{ pid, windowId, file, heartbeat }`, refreshed every 5 s, stale after 20 s.
- R-161 Opening a file already attached elsewhere offers **Peek logs** (safe) · **Attach anyway**
  (behaviour of two simultaneous clients is unverified — 🔬 S-1, so this carries a warning and is not
  the default) · **Cancel**.
- R-162 Status polling **MUST** be coordinated: at most one poll in flight per window, result shared
  by all consumers (§10).
- R-163 Two files **MUST NOT** bind to the same job. On detection, the newer file is marked
  conflicted and offered Rebind / Recreate.

### 5.9 Status model and the dot

Derived from `claude agents --json`. `state` is authoritative; `status`, `pid` and `waitingFor` refine
it and may be absent — verified: a running `--exec` job reports `state: working` with no `status` and
no `pid` ✅.

| Derived state | Condition | Badge | Colour | Tree icon | Meaning shown |
| --- | --- | --- | --- | --- | --- |
| **Working** | `state=working` | `●` | `charts.blue` | `sync~spin` | Ongoing work — *the origin idea's dot* |
| **Needs input** | `state=blocked` ∧ `status=waiting` | `!` | `charts.yellow` | `warning` | `waitingFor`: permission prompt / input needed / sandbox request / … |
| **Idle at prompt** | `state=blocked` ∧ `status=idle` | `○` | `descriptionForeground` | `circle-outline` | Your turn; nothing urgent |
| **Awaiting first prompt** | as above ∧ no transcript yet | `○` | `descriptionForeground` | `circle-outline` | Fresh session, never prompted |
| **Done** | `state=done` | `✓` | `charts.green` | `pass` | Finished |
| **Failed** | `state=failed` | `✕` | `errorForeground` | `error` | Ended with an error |
| **Stopped** | `state=stopped` | `–` | `disabledForeground` | `debug-stop` | Stopped, or ended by reboot; attach revives |
| **Dangling** | bound, absent from `--json --all` | `?` | `descriptionForeground` | `question` | Job gone → R-150 |
| **Unbound** | no binding | *(none)* | — | `circle-large-outline` | Open to start |

- R-300 Badges **MUST** be ≤ 2 characters (API limit) and **MUST** pair with a colour and a tooltip;
  glyph-only signalling is not accessible (§11).
- R-301 `propagate: true` **MUST** be set so a collapsed folder shows its most urgent descendant
  state, priority **Needs input > Failed > Working > Done > Idle**.
- R-302 A brand-new session **MUST NOT** render as "needs input". Although the CLI groups it under
  `s:blocked`, an alarm badge on every freshly created session is noise — hence the distinct
  *Awaiting first prompt* state.
- R-303 Process liveness (`pid` present/absent) is orthogonal to state and **MUST** render as a
  dimmed variant plus tooltip text, never as its own alarming state (R-136).
- R-304 Derivation **MUST** be a pure function `(json row, transcript exists?) → derived state`,
  unit-tested across the full cross-product of `state × status × waitingFor × pid`, including unknown
  future values → `unknown`, rendered neutrally (R-713).

### 5.10 Cockpit (v1)

**Sessions tree** — a view in the Explorer container, plus a focusable dedicated view.

- R-310 Rows group by derived state, ordered **Needs input · Working · Idle · Done · Failed ·
  Stopped · Unbound files**.
- R-311 A row shows name, relative age, workspace-relative cwd, and a one-line detail when available.
  Detail comes from the optional internal fast path or a `claude logs` tail, is best-effort, and its
  absence is never an error (`--json` carries no summary field ✅).
- R-312 The tree **MUST** also list **orphan jobs** — background sessions whose cwd is inside this
  workspace but which no session file is bound to — with **Import to file…**, writing a `.session`
  bound to that job. This makes terminal-created sessions first-class.
- R-313 Row context menu: Attach · Peek logs · Stop · Restart · Delete session · Reveal file · Edit
  file · Copy job id · Copy conversation id.
- R-314 `tree.showOtherProjects` (default off) reveals sessions outside the workspace, read-only.

**Status bar**

- R-320 One item: `$(sparkle) 3 · 1!` — sessions tracked, and how many need input. Hidden at zero.
  Click focuses the Sessions view; tooltip lists the top 5 by urgency.
- R-321 It **MUST** reflect degraded modes (CLI missing, supervisor unreachable, polling backed off)
  with `$(warning)` and an actionable tooltip.

**Notifications**

- R-330 Notify on transitions **into** `needs input`, `done`, `failed` — never on every poll, never
  for a session whose tab is currently visible and focused.
- R-331 Actions: Attach · Peek · Mute this session. `notifications: needsInput|all|none` (default
  `needsInput`).
- R-332 Coalesce: >2 notifications within 5 s collapse into one summary (*"3 sessions need input"*).
- R-333 Notification state **MUST** survive reload (`workspaceState`), so a reload does not
  re-announce everything.

### 5.11 Errors and degraded modes

Every failure has a code, a message, a primary action, and defined degraded behaviour. Full table in
[docs/architecture.md](docs/architecture.md#error-taxonomy).

| Code | Condition | Degraded behaviour |
| --- | --- | --- |
| `CLI_NOT_FOUND` | No executable resolved | Commands disabled with one actionable notification (Set path / Install docs). Files still open as text |
| `CLI_TOO_OLD` | Capability probe fails | Same, naming the missing capability |
| `AGENT_VIEW_DISABLED` | `disableAgentView` / `CLAUDE_CODE_DISABLE_AGENT_VIEW` / managed policy 📄 | Explain that background sessions are unavailable; offer a plain interactive terminal, documented as **not** detach-safe |
| `SUPERVISOR_UNREACHABLE` | `claude daemon status` exits 1 **and** a job was expected | Show status; offer Retry (any dispatch restarts it) and Open daemon.log |
| `DISPATCH_FAILED` | Non-zero exit from `--bg` | Verbatim output + Retry; no binding written (R-114) |
| `RESOLVE_TIMEOUT` | No matching row within 60 s | As above, plus "run `claude agents` to inspect" |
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
- R-511 `claude daemon status` → `not running` with no expected jobs is **normal** ✅ (the supervisor
  self-exits when idle) and **MUST NOT** produce a warning.

---

## 6. Commands and menus

| Command id | Title (category `Sessions`) | Surfaces |
| --- | --- | --- |
| `sessionFiles.newInFolder` | New Session in Folder… | Explorer folder context, palette |
| `sessionFiles.newSibling` | New Session Next to This File | Explorer file context |
| `sessionFiles.open` | Open Session | Tree row, palette |
| `sessionFiles.detach` | Detach (leave running) | Tab context, palette (when attached) |
| `sessionFiles.peekLogs` | Peek Session Output | Tree row, tab context |
| `sessionFiles.stop` | Stop Session | Tree row, palette |
| `sessionFiles.restart` | Restart Session | Tree row |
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
  "sessionFiles.cwdStrategy": "fileFolder",       // fileFolder | workspaceRoot | gitRoot
  "sessionFiles.allowOutsideWorkspace": false,
  "sessionFiles.openAction": "createAndAttach",   // createAndAttach | peek
  "sessionFiles.defaults": {                      // the only source of dispatch flags (§4.2)
    "model": null, "effort": null, "permissionMode": null, "agent": null, "addDirs": []
  },
  "sessionFiles.decorations.enabled": true,
  "sessionFiles.decorations.showIdle": true,
  "sessionFiles.decorations.propagateToFolders": true,
  "sessionFiles.tree.enabled": true,
  "sessionFiles.tree.showOtherProjects": false,
  "sessionFiles.statusBar.enabled": true,
  "sessionFiles.notifications": "needsInput",     // all | needsInput | none
  "sessionFiles.poll.activeIntervalMs": 4000,     // any session working
  "sessionFiles.poll.idleIntervalMs": 15000,
  "sessionFiles.poll.useInternalFastPath": true,  // watch ~/.claude (§10.2)
  "sessionFiles.terminal.gracefulDetach": true,
  "sessionFiles.stopOnDelete": "ask",             // ask | stop | keep
  "sessionFiles.gitExclude": "ask",               // ask | always | never
  "sessionFiles.logLevel": "info"
}
```

- R-410 Any setting change **MUST** take effect without a reload (re-read on change; recreate watchers
  and schedulers as needed).
- R-411 Poll intervals **MUST** be clamped to a ≥ 2000 ms floor regardless of user input, because each
  poll costs ~470 ms of CLI process time (§10.1).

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

### 8.2 Command construction

- R-610 Every CLI invocation **MUST** use an argv array with `shell: false`. No user or file string is
  ever interpolated into a command line.
- R-611 The executable **MUST** be an absolute path from §9.2 resolution; relying on `PATH` at spawn
  time is forbidden (PATH is influenceable via workspace settings).
- R-612 `sessionFiles.executablePath` is `scope: "machine"`, so a workspace cannot point the extension
  at an arbitrary binary.
- R-613 The **only** value ever taken from a file is the id, and it **MUST** match `/^[0-9a-f]{6,8}$/`
  (or a full UUID reduced to it) before it can reach an argv array. Anything else is a parse failure
  (R-212), never an argument.

### 8.3 What a file can and cannot influence

- R-620 Dispatch flags come **only** from `sessionFiles.defaults` (R-110), plus two values that are
  properties of the file itself rather than of its content: `--name` from the basename (R-112) and the
  cwd from its folder (R-116). A file's *content* **MUST NOT** be able to set the permission mode, model,
  agent, environment, extra directories, MCP config or settings path.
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
- R-701 If the resolved path is a `.cmd`/`.bat`/`.ps1` shim (npm on Windows), it **MUST** be launched
  correctly (via `cmd.exe /c` with an argv array) rather than exec'd directly — for both terminals and
  background invocations.
- R-702 CLI invocations **MUST** use the same environment as the terminals we create, so dispatch and
  attach never disagree about auth. Users whose auth lives in `~/.claude/settings.json`
  (`apiKeyHelper`, `env`) are unaffected; those who set it in a shell profile are documented as
  needing `terminal.integrated.env.*`.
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
`~/.claude/ide/<pid>.lock` to provide the IDE bridge (`--ide`).

- R-720 No command id, view id, keybinding, activation event or `customEditors` pattern may collide.
  Both installed together **MUST** work.
- R-721 The extension **MUST NOT** write or delete IDE lock files, or otherwise impersonate an IDE
  bridge.
- R-722 Whether a background session can use the IDE bridge (selection context, in-editor diffs) is
  **unverified** (🔬 S-6). Until resolved, the README claims nothing about it.
- R-723 Branding: this is unofficial. The display name avoids leading with a trademark ("Session
  Files", described as *"sessions as files for Claude Code"*), the id avoids `claude-code`, no
  Anthropic logo is used, and the README carries a "not affiliated with Anthropic" line.

---

## 10. Performance

### 10.1 Measured cost

`claude agents --json` costs **454–493 ms** per invocation here (4 warm runs) ✅, and CLI processes are
large (300–770 MB RSS observed for interactive sessions). Status polling is therefore a **budgeted
resource, not a free loop** — this single measurement drives §10.2.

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
| Dot latency after a real state change | ≤ 1 s with the fast path; ≤ `activeIntervalMs` without |
| CLI process time attributable to polling | < 5 % of one core at steady state (≈ 470 ms / 15 s) |
| Extension host memory, 50 session files | < 30 MB |
| Scale target | 200 session files, 20 live jobs, no visible UI lag |

- R-810 Activation **MUST** be lazy: `workspaceContains:**/*.session`, `onCustomEditor`,
  `onView:sessionFiles.sessions`, `onCommand:*`. Never `*`.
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

- **README** — what it is, a 30-second demo GIF (open → close → dot → reopen), the unofficial notice,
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
*Exit criteria:* the origin idea works end to end on Windows, macOS and Linux; R-100…R-163, R-300…R-304.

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
shell jobs as `.job` files · remote dev (Remote-SSH / WSL / dev containers).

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
| 🔬 | Unverified assumption; a spike exists (S-#) and no shipped behaviour may silently depend on it |

## Appendix B — requirement index

| Range | Area |
| --- | --- |
| R-100…R-119 | Opening, creating, working directory |
| R-120…R-124 | Attaching |
| R-130…R-136 | Closing, detaching, reload, reboot |
| R-140…R-143 | File rename / move / delete |
| R-150…R-152 | Lifecycle commands and recovery |
| R-160…R-163 | Concurrency and locking |
| R-200…R-231 | File format, write-back, git exclusion (R-204, R-205, R-206, R-232 retired — no fields) |
| R-300…R-304 | Status derivation and decorations |
| R-310…R-333 | Cockpit: tree, status bar, notifications |
| R-400…R-411 | Commands and settings |
| R-500…R-511 | Errors and degraded modes |
| R-600…R-643 | Security and trust |
| R-700…R-723 | Compatibility, resolution, coexistence |
| R-800…R-811 | Performance and polling |
| R-900…R-905 | Accessibility and i18n |
