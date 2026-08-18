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
`~/.claude/ide/<pid>.lock`.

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
| `--resume <id>` | Recovery only | With `--fork-session` (R-150) 🔬 S-4 |
| `--worktree [b]` | Setting, phase 4 | |
| `--exec <cmd>` | — | Not used in v1; PTY-backed shell job, zero token cost — used in **tests** as a free stand-in |

Dropped along with the file fields: `--allowed-tools` / `--disallowed-tools` / `--mcp-config` /
`--settings` and any spawn-`env` injection. Per-session equivalents are set inside the session itself
(`/permissions`, `/model`, `/agents`, `/add-dir`), which the CLI persists with the conversation.

Never used, at any setting: `--dangerously-skip-permissions`,
`--allow-dangerously-skip-permissions` (R-621).

**Ignored by `--bg`:** `--session-id`. Verified ✅:

```
warning: --bg manages the session id; ignoring --session-id
         (use --resume <id> to continue an existing session)
```

This is the single most structurally important fact in the contract — it forces write-after-create
binding (§4.4 of the spec) and points at the recovery mechanism.

---

## 4. Identity

| # | Fact | Status |
| --- | --- | --- |
| I-1 | A job's short id is 8 hex characters, e.g. `7c5dcf5d` | ✅ |
| I-2 | The short id equals the first 8 hex chars of the conversation UUID (4/4 observed, e.g. `020693ec` ↔ `020693ec-717e-…`) | ✅ **used only as a recovery hint, with a fallback** (R-203) |
| I-3 | `claude attach` accepts the short id, or a prefix of ≥6 chars | ✅ |
| I-4 | `claude attach` **rejects** the full UUID and the session name | ✅ |
| I-5 | Interactive (non-background) sessions cannot be attached; their `--json` rows carry no `id` | ✅ |
| I-6 | Transcripts live at `~/.claude/projects/<mangled-cwd>/<conversation-uuid>.jsonl`, mangling `C:\Users\x\p` → `C--Users-x-p` | ✅ |
| I-7 | A session that has never been prompted has **no** transcript file | ✅ |

**Binding procedure** (R-222), because I-1…I-4 mean identity must be discovered, not chosen:

1. Record `dispatchTime` (monotonic + wall clock).
2. Run `claude --bg …`; try to parse `backgrounded · <id> · <name>` — fast path only.
3. Poll `claude agents --json --all` (≤ 60 s, backing off 250 ms → 2 s) for a row where
   `kind === 'background'` ∧ `cwd` matches ∧ `name` matches ∧ `startedAt ≥ dispatchTime`, newest first.
4. Write the row's `id` as the file's first line (R-220). That is the entire persisted binding — `cwd`,
   `startedAt` and the conversation UUID are all re-derivable from the row or the folder (R-202).
5. No match in 60 s → `RESOLVE_TIMEOUT`, nothing written.

---

## 5. `claude agents --json`

The status authority. Invocation: `claude agents --json --all` (unscoped; `--cwd <p>` scopes it) ✅.

**Cost: 454 / 473 / 464 / 493 ms** across four warm runs (`Measure-Command`) ✅ — the measurement that
produced the whole polling design (spec §10).

### Observed row shape

```json
{
  "id": "7c5dcf5d",
  "kind": "background",
  "name": "fix-token-refresh",
  "state": "working",
  "status": "busy",
  "waitingFor": null,
  "cwd": "C:\\Users\\me\\repo\\src\\api",
  "startedAt": "2026-08-18T12:24:11.687Z",
  "pid": 74796
}
```

| Field | Status | Handling |
| --- | --- | --- |
| `id` | ✅ present for `kind: background` only | Absent → row is not attachable (I-5) |
| `kind` | ✅ `background` / `interactive` (`exec` jobs also appear as background) | Filter to `background` |
| `state` | ✅ `working \| blocked \| done \| failed \| stopped` | **Authoritative.** Unknown value → `unknown`, neutral render (R-713) |
| `status` | ✅ optional — `busy \| idle \| waiting` | Refines `blocked` into *needs input* vs *idle at prompt*. Verified absent on a running `--exec` job |
| `waitingFor` | ✅ optional — `permission prompt`, `input needed`, `sandbox request`, `worker request`, `dialog open` | Tooltip text only; never gates behaviour |
| `pid` | ✅ optional | Liveness hint only → dimmed variant (R-303, B-7) |
| `cwd`, `startedAt`, `name` | ✅ | Binding match (§4), grouping, age display |
| *summary / last message* | ✅ **absent** | Row detail (R-311) must come from elsewhere and be optional |

Contract rules: parse defensively (every field but `state` optional), never assume field order, never
assume the top level is an array without checking, and treat a non-zero exit or unparseable output as
`POLL_FAILED` → backoff + frozen decorations with a "stale since" tooltip (R-800…R-804, R-502).

---

## 6. Detach semantics

The requirement the product exists for. All Tier 1.

| # | Fact | Status |
| --- | --- | --- |
| D-1 | `←` on an empty prompt detaches, leaving the job running | 📄 |
| D-2 | `Ctrl+Z` detaches | 📄 |
| D-3 | `/exit` leaves the attached client; the job continues | 📄 |
| D-4 | `Ctrl+C`×2 and `Ctrl+D`×2 exit the client, not the job | 📄 |
| D-5 | Killing the attach client's pty (closing the tab) does **not** stop the job — it is a supervisor child | 📄 (B-4) |
| D-6 | `/stop` inside the session ends it | 📄 |
| D-7 | `claude attach` waits up to ~60 s for a starting job before timing out | 📄 |

`Sessions: Detach` (R-132) prefers a graceful `\x1a`, but since D-5 makes hard dispose safe anyway,
graceful detach is a nicety behind a setting, not a correctness dependency. 🔬 S-3 covers whether
`\x1a` survives conpty on Windows.

---

## 7. Lifecycle commands

| Command | Status | Observed behaviour |
| --- | --- | --- |
| `claude attach <id>` | ✅ | Fullscreen TUI in the current terminal; `No job matching '<id>'` on a bad id |
| `claude logs <id>` | ✅ | Recent output; **exited `--exec` jobs answer "job not found"** — surfaced as an explanation, not an error |
| `claude stop <id>` | ✅ | Stops the job; the conversation is kept 📄 |
| `claude rm <id>` | ✅ | Removes the job **and its worktree** 📄 — destructive, modal confirm (spec §5.7) |
| `claude respawn <id>` | ✅ | Restarts using recorded `respawnFlags` 🔬 S-5 (whether all dispatch flags are recorded) |
| `claude agents` | ✅ | The TUI agent view; we link to it, never scrape it |
| `claude doctor` | ✅ | Offered in error flows |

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
| `ide/<pid>.lock` | Official extension's IDE bridge ✅ | Read-only awareness; never written (R-721) |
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
| `--help` mentions `--bg`, `attach`, `stop`, `rm`, `respawn`, `agents` | Tier 1 command set |
| `claude agents --json --all` exits 0 and parses | Status authority |
| `settings.json.disableAgentView` / `CLAUDE_CODE_DISABLE_AGENT_VIEW` / managed policy 📄 | Not set → background sessions available |

Failure → `CLI_TOO_OLD` or `AGENT_VIEW_DISABLED`, naming the missing capability. The extension stays
loaded and files remain openable as text (R-500).

---

## 10. Open spikes referenced here

| Id | Question | Blocks |
| --- | --- | --- |
| S-1 | What do two simultaneous `attach` clients on one job do? | R-161 default |
| S-2 | Does VS Code restore extension-created editor-area terminals across reload? | R-134 |
| S-3 | Does `\x1a` reach the TUI through conpty? | R-132 |
| S-4 | Does `--bg --resume <uuid> --fork-session` work, and what identity results? | R-150 |
| S-5 | Do all dispatch flags land in `respawnFlags`? | Restart fidelity |
| S-6 | Can a background session use the IDE bridge? | R-722 claims |
| S-8 | Any programmatic job rename? | R-141 |

Details and method in [implementation-plan.md](implementation-plan.md#spikes).
