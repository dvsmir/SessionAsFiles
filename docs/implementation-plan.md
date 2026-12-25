# Implementation plan

How the extension was planned up to version 0.2, grounded in [cli-contract.md](cli-contract.md) and
[architecture.md](architecture.md). It is kept for the reasoning, the test plan and the open questions. New work is
planned in [openspec/changes](../openspec/changes/). "The spec" and its § numbers here mean the former `Spec.md`
(`git show fcc89e3:Spec.md`); the `R-nnn` numbers are still valid in [openspec/specs](../openspec/specs/), see
[product.md](product.md#requirement-numbers).

---

## Spikes

Run before estimating M1. Each is a throwaway script or a scratch extension; each writes its finding
back into `cli-contract.md` with a ✅ and a date. Two of them (S-1, S-2) can change the UX, so they go
first.

**Status: run 2026-08-18 against CLI 2.1.234 on Windows 11 — all ten complete**, plus **S-11** on
2026-09-14 during M1, when the renderer question arrived. Evidence in
`.spikes/S-*.md` with raw artifacts alongside: eight ✅ resolved, two ⚠️ partly (S-2, S-6), one ❌
rejected outright (S-7 — a planned dependency measured and dropped). Findings are consolidated in
[cli-contract.md §10](cli-contract.md#10-spikes-referenced-here) and folded into the spec — see the
[M0 decision note](#m0-decision-note) below.

| Id | Question | Method | Decides | Outcome |
| --- | --- | --- | --- | --- |
| **S-1** | What happens with **two simultaneous `attach` clients** on one job? | Dispatch an `--exec` job **and** a `--bg` agent job; attach, then attach again from a second console; observe the incumbent, the job row and every state file | R-161's default action | ✅ **Takeover, not sharing and not refusal.** The incumbent client is evicted (9/9 attempts), the newcomer gets the session, the job is unaffected. Eviction is exit 0 + a stderr line, never a crash. Nothing anywhere records that an attach exists → the extension's own registry is advisory only. → R-130, R-161, R-164, R-165 |
| **S-2** | Does VS Code **restore extension-created editor-area terminals** across window reload? | Scratch extension creating a terminal with `location: {viewColumn}`; reload; inspect `window.terminals` + `tabGroups`. Self-driving: it issues its own `reloadWindow` and straddles the extension-host restart via an append-only log + a disk-persisted step counter | R-134's restoration branch | ⚠️ **Restoration is real but lossy and conditional.** The same OS process comes back in `window.terminals` and the adopted handle is writable — but `creationOptions` is **rewritten to the default profile**, destroying the `shellArgs` a naive implementation would read the job id from, and `TabInputTerminal` has no properties at all, so `Terminal.name` is the **only** adoption key. All of it is gated on `enablePersistentSessions`, which this user has at its default `true` **by accident, not by choice** — with it off, not even the tab survives. Also settled the *reopen* half: VS Code re-executes the original command line, so a live attachment can exist before our restore logic runs. → R-122a, R-134…R-134d, V-1…V-8 |
| **S-3** | Does `\x1a` (Ctrl+Z) reach the TUI through **conpty** on Windows? | `sendText('\x1a')` to an attached terminal; check the client exits and the job survives — **with a control run**, because eviction and a clean detach look identical from outside (S-1) | R-132 graceful detach | ✅ **Delivered, and the confound excluded.** Client detaches in **593–770 ms** (4/4, including on a terminal restored across a reload) while the job stays `working` with `pid`/`startedAt`/`sessionId` unchanged. Eviction ruled out three ways: captured stderr **empty** vs `Session opened in another window` for a forced eviction; an OS poller showing one client dropping to zero with no replacement; and a benign non-submitting write as negative control leaving the client alive. Upgraded SHOULD→MUST. Bonus: `exitStatus` is **identical** for detach, eviction and self-exit, so nothing may branch on it. → R-124, R-132…R-132b, D-2…D-2b |
| **S-4** | Does `claude --bg --resume <uuid> --fork-session` work, and what identity results? | Prompt a session, stop it, resume (± fork), compare `--json` rows, `state.json` and transcript files | R-150's "Resume conversation" option | ✅ **Resume works; fork does not.** Context genuinely carries and transcripts outlive jobs, so recovery is real. `--fork-session` is a **no-op** under `--bg` and MUST NOT be passed. Identity always changes → the file MUST be re-bound. The prompt MUST be inline; there is no non-interactive send surface. → R-150, I-9…I-11 |
| **S-5** | Do all dispatch flags land in `respawnFlags` (does `respawn` preserve model/effort/permission-mode)? | Dispatch with distinctive flags; `respawn`; inspect the new row and `state.json` | Restart fidelity | ✅ **Better than hoped: `respawn` is identity-preserving.** Same short id, same `sessionId`, same `createdAt`/`name`/`intent`, same transcript continued. Restart is therefore a plain `respawn` with **no file write at all** — the feared `rm` + re-dispatch is off the table. → §5.7 Restart row |
| **S-6** | Can a **background** session use the IDE bridge (`--ide`, selection context, in-editor diffs)? | Read the lock files; probe `--ide` against `--bg` and `--exec`; test whether dispatch-time env reaches the worker | R-722 README claims | ⚠️ **Two verified negatives, headline undetermined.** `--exec` can never have the bridge; dispatch-time env can never reach a worker (it inherits the *daemon's frozen* environment — a fact with reach beyond the bridge). `--ide` itself is accepted. Whether a prompted, attached `--bg` session actually gets a working bridge needs a human run (see below). → R-503, R-702, R-722 |
| **S-7** | Cost and reliability of `claude logs <id>` as the tree's **row detail** source | Time it on 5 jobs × 6 runs each; check output on idle, working, exited, stopped and unknown ids | R-311 detail source | ❌ **Rejected.** 768–812 ms **per row** against 436 ms for one listing covering *all* rows; ~693 ms of that is process startup, so parallelising doesn't help; no `tail`/`lines` flag; raw ANSI TUI repaint (~295 KB, +≈24 KB/min while idle). Replaced by `state.json`'s pre-rendered `detail`. → R-311, §10.1 |
| **S-8** | Any **programmatic job rename**? | Probe 12 spellings; validate the probe against known-hidden commands; grep CLI strings; inspect both name stores | R-141 | ✅ **No rename exists.** And a second finding: there are **two independent name stores** — `state.json`'s `name` (drives `agents --json`) and the transcript's `custom-title` (drives the `/resume` picker). The SDK's `renameSession` writes only the latter, so it is not a candidate. Filename stays authoritative. → R-141, I-12 |
| **S-9** | Windows **npm-shim launch** (`claude.cmd`) as a terminal `shellPath` and as a spawned child | Build all four shim shapes; spawn each with `shell:false`; run a canary matrix for argv injection | R-701 | ✅ **Resolved, and it inverted the rule.** There is no JavaScript entry point to fall back to — resolution goes shim → package `bin.claude` → **native `.exe`**, and that is what both `shellPath` and spawns use. The spec's own prescribed `cmd.exe /c` workaround was proven to **execute injected argv** (`&&` in a single argv element ran). → R-610, R-610a, R-610b, R-701 |
| **S-10** | What is the real `agents --json` row shape? | 26 timed snapshots across 9 jobs in every lifecycle phase, plus two full listings; correlate against `state.json` | R-202, R-222, R-300…R-305 | ✅ **Four recorded facts were wrong.** `startedAt` is epoch **ms**, not ISO (an ISO comparison would have silently never matched), and it **mutates once**. `waitingFor` does not exist on background rows — so the yellow badge needs a different trigger. `sessionId` is on every row — deleting R-202's whole recovery mechanism. The key set is **not** fixed, so a naive parser throws on the first poll after dispatch. → R-202, R-203, R-222, R-302…R-305, §5 |
| **S-11** | Can a dispatched session be given `tui: fullscreen` **without** editing the user’s own `settings.json`? *(run during M1, not M0)* | Dispatch one job with the setting and one control without it; inspect `launch.args`, `state.json` and `roster.json`; read the renderer resolution order out of the CLI binary; attempt a headless visual diff via `claude logs` | R-125 | ✅ **Works, and survives Restart.** The flag reaches `launch.args` **and** `respawnFlags`, so `respawn` keeps the renderer with no second flag (as S-5 found for the other flags). Nothing in the resolution order — screen reader, `CLAUDE_CODE_NO_FLICKER`, post-crash, tmux control mode, Windows-over-SSH, settings — suppresses fullscreen for a background worker. ⚠️ The *visual* half is manual: `claude logs` returns a normalised screen snapshot, so the alt-screen switch never appears in captured output and no headless probe can tell the two renderers apart. Landed in R-125, R-125a, R-620a |

**Exit criteria — met.** Every 🔬 in the spec and contract is either promoted to ✅/📄 or has a fallback
chosen and written into the spec. **Zero 🔬 marks remain in `Spec.md`**; the legend keeps the symbol for
future use. No shipped behaviour silently depends on an unresolved spike — what is still open is listed
immediately below, marked ⚠️ at every point it touches.

### Left open by observation, not omission

These are recorded as ⚠️ UNDETERMINED at every point they touch. None gates M1, and no shipped
behaviour may depend on them:

| Open item | Why it stayed open | Mitigation in force |
| --- | --- | --- |
| The `claude logs` retention window (a job's logs answer *"job not found"* somewhere between 2 and 11 min after exit) | Time-dependent, and the boundary was never bracketed | Peek logs treats it as an explanation, never as "the job is gone" (§5.7) |
| The exact predicate gating which completed rows appear **without** `--all` | Concurrent spike jobs from five agents polluted the sample; one was mutated by its owner mid-observation | Always pass `--all` — measured free (430 vs 436 ms) |
| Whether a prompted, attached `--bg` session gets a working IDE bridge | The auto-connect path is an interactive-TUI effect a detached worker may never mount; it cannot be settled headlessly | R-722: assume no bridge; README claims nothing |
| Takeover behaviour **during an active turn** (S-1 evicted idle clients only) | Would have cost tokens and risked interrupting real work | R-161's takeover copy warns generically; no behaviour depends on the distinction |
| **Detach during in-flight inference** (S-3 detached from an `--exec` `Start-Sleep` job, not a model turn) | Same token gate as the row above; what was verified is the *client's* reaction to `\x1a` and the *job row's* invariance | R-132 claims only that the client exits and the job row is unchanged. Settling it: repeat the run against a job executing a long real prompt and diff `claude logs <id>` across the detach for lost turns or an orphaned permission request |
| Whether a **Ctrl+Z detach emits its own APC marker** the way an eviction does (S-3 left stdout on the conpty, so only stderr was captured) | Not needed for the verdict — stderr plus the client poller already excluded eviction | R-165 keys eviction detection on the stderr text *or* the APC marker; a Ctrl+Z marker, if one exists, would be additive. Settling it: redirect the wrapper's stdout too and accept a blank tab |
| Whether a worker launched with the R-125 renderer flag **visibly** runs the alt-screen renderer (S-11 verified the flag’s delivery and survival, not its appearance) | `claude logs` normalises the screen buffer, so the switch never reaches captured output, and the probing shell had no pty to host a real client | R-125a states the limit outright: the flag is tested, the appearance is an F5 acceptance check. Either renderer is a working session, so the worst case is a cosmetic default. Settling it: open a `.session` in an F5 sandbox and look for the full-height, non-scrolling composer |
| The **mechanism** behind unowned editor-area `pwsh` terminals appearing at activation (S-2 observed them after hard-killed windows but did not instrument the crash path) | Not deliberately provoked; the *existence* was reproducible, the cause was not investigated | R-134d tolerates them by construction: ignore anything whose `Terminal.name` is not ours, and never dispose it |
| `terminal.integrated.persistentSessionReviveProcess` — never inspected or varied (S-2 covered only `enablePersistentSessions`) | Out of the brief; no claim is made about it | R-134c re-attaches whenever adoption fails for *any* reason, so an adverse value degrades to the fallback path rather than to a wrong result |

**Manual verification task (blocks any README claim about the IDE bridge, not M1).** With a real VS Code
window open on a workspace: (1) confirm `~/.claude/ide/<port>.lock` exists and its `workspaceFolders`
contains the workspace; (2) dispatch `claude --bg --ide "<a prompt that edits a file>"`; (3) `claude
attach` it inside that window's terminal; (4) run `/ide` and observe whether it reports a connection;
(5) trigger a diff-producing edit and observe whether it opens in the editor. Record the result in
`.spikes/S-6.md` and only then may R-722's headline move off UNDETERMINED.

**Optional confirmation (blocks nothing, ~2 min).** Every S-2 run used an isolated `--user-data-dir`, and
the effective `enablePersistentSessions` there was identical to the real profile's (`true`, from
`defaultValue`, no override anywhere). To put the real profile on record: open an editor-area terminal
running `powershell -NoProfile -Command "Start-Sleep 600"`, run **Developer: Reload Window**, and check
the tab is still there with the process alive. If it is *gone*, something in the real profile (a policy,
an extension, settings sync) overrides the default — in which case R-134's adoption path never fires
there and R-134c's re-attach becomes the only path. Nothing breaks either way; the note exists so a
surprise gets recognised rather than debugged.

---

## Milestones

### M0 — Spikes (2–3 days)

Deliverable: updated `cli-contract.md`, spec amendments where a fallback was chosen, and a decision
note on S-1/S-2.

**Status: complete.** All ten spikes ran; `cli-contract.md` is updated throughout (§3–§10 all carry spike
results, plus a new §6.1 for the VS Code terminal facts S-2 pinned); the spec amendments are in (R-122a,
R-124, R-130, R-132…R-132b, R-134…R-134d, R-141, R-150, R-161, R-164, R-165, R-202, R-203, R-222,
R-302…R-305, R-311, R-503, R-610, R-610a, R-610b, R-701, R-702, R-722, §1.2, §10.1); `architecture.md`
§7–§9 follow. The decision note is below. Nothing in M0 is outstanding — the open items are the ⚠️ list
above, each with a mitigation in force.

#### M0 decision note

**S-1 — concurrent attach. Decision: a labelled takeover, offered as the second option, with Peek logs
as the default. The attach lock is advisory and cannot be otherwise.**

The measurement changed the question. The spec had assumed the failure mode was *contention* — two
clients fighting over one TTY, or the CLI refusing the second one — and R-161 was written to protect
against that. What actually happens is neither: the second `attach` **silently takes over**, evicting the
first client (9/9 attempts) while leaving the job itself completely unaffected. So there is no corruption
to prevent and no error to handle. What there is instead is a **UX hazard**: a colleague's — or your own
other window's — session disappears from under them with no warning.

Three consequences, all now normative:

1. **Peek logs becomes the default** cross-window action (R-161), because it is genuinely non-disruptive
   (verified: an attached client survived both `claude logs` and `agents --json` untouched). The takeover
   is offered second, and it is **labelled a takeover** — never "Attach anyway", which implies the
   incumbent survives. It is equally wrong to dress it up as dangerous: it is a normal, safe, reversible
   operation, and treating it as risky would train users to ignore the warning.
2. **The lock is advisory, and the spec now says so out loud** (R-164). This is the load-bearing part:
   an attach leaves **no trace anywhere** — no row change, no lock file, no `state.json` rewrite, no
   daemon-log entry. So the extension's `attach-locks/` registry can only ever describe attaches *it*
   made. A terminal user attaching by hand is invisible to it. Any design that treated the registry as
   authoritative — refusing an action because the lock says "busy" — would be wrong on stale locks and
   wrong on external attaches, in both directions. It exists to warn, not to gate.
3. **Eviction must never be reported as a crash** (R-165). It arrives as exit 0 plus a stderr line
   (`Session opened in another window`) or an APC escape, which is exactly what a clean exit looks like
   if you only check the code. Misreporting it would have the extension telling users their session
   broke every time they attached from a second window.

Rejected alternative: hard-locking (refuse to attach while our registry shows a lock). It cannot work —
see (2) — and it would block the user from their own session after a crash left a stale lock.

Not measured, deliberately: takeover **during an active turn**. It costs tokens and risks interrupting
real work, and nothing in the design branches on it. R-161's copy is written to be true either way.

**S-2 — terminal restoration across reload. Decision: adopt by name, gated and liveness-checked, with
re-attach as a permanent co-equal path — not a fallback that might never run.**

The measurement returned a third answer that neither planned branch anticipated. The question had been
binary — *does VS Code restore editor-area terminals, so which branch of R-134 dominates?* — and the
answer is **yes, but lossily**: the terminal and its OS process come back and the handle is fully usable,
while `creationOptions` is rewritten to the default profile, destroying the `shellArgs` that carried the
job id. A restored attachment and an unrelated leftover `pwsh` terminal therefore report **identical**
`creationOptions`, so the field is not merely useless for recovering the id — it actively cannot tell the
two apart. `TabInputTerminal`, the documented alternative the architecture doc had named, turns out to
carry no properties at all. That leaves `Terminal.name` as the sole surviving key.

Four consequences, all now normative:

1. **Adoption keys on `Terminal.name` and nothing else** (R-134a) — and this promotes a cosmetic rule to
   a load-bearing one. R-122 said the tab is named after the file basename; R-122a now requires that name
   to be **unique per open attachment in a window**, because it is the identity. Two session files with
   the same basename in different folders would have collided silently.
2. **The setting must be read, not assumed** (R-134b). `enablePersistentSessions` defaults to `true` and
   this user has no override — so the adoption path is available *by accident, not by choice*. With it
   `false` a reload leaves no terminal and no tab, and an implementation that had only been exercised on
   a default profile would break entirely for anyone who turned it off.
3. **Liveness is eventually consistent** (R-134c). `Terminal.state.shell` — the only way to tell a real
   attach client from a stray shell — was *absent* immediately after activation and present 3 s later. A
   single sample at activation would have rejected a perfectly good terminal and re-attached needlessly,
   which is the failure mode that looks like flakiness rather than a bug.
4. **The window is not ours to assume about** (R-134d). A *reopen* is a different mechanism from a
   *reload*: VS Code re-executes the original command line, so a live `claude attach` may already exist
   before our restore logic runs — creating a second one would evict the first. And abnormally terminated
   windows leave unowned editor-area terminals behind, which must be ignored **and left alone**.

Rejected alternative: **always dispose on deactivate and re-attach on activation**, dropping adoption
entirely. It is simpler and was the original fallback, and it remains correct — but a reload is a routine
action, and re-attaching discards the user's scrollback and redraws the TUI every time. Paying that on
every window reload to avoid one name comparison is the wrong trade. The re-attach path is kept as a
first-class path rather than a rarely-taken branch, which also keeps it from rotting: it is the *only*
path whenever persistence is off, so the terminal-lifecycle tests exercise it in both settings states.

Not measured, deliberately: the mechanism behind the unowned `pwsh` terminals (the crash path was never
instrumented — their existence was reproducible, their cause was not investigated), and
`persistentSessionReviveProcess`, which was outside the brief. Both degrade to R-134c's re-attach rather
than to a wrong result, which is why neither blocks.

**S-3 — graceful detach. Decision: promoted from SHOULD to MUST, and success is redefined as an
observable rather than an exit code.**

`\x1a` reaches the client through conpty and detaches it in 593–770 ms — 4/4, ~2.6× inside the 2 s
budget — with the job's row untouched, so the courtesy is real and cheap enough to require. The spike's
own design is the more durable output: because attach is a takeover (S-1), *"the client exited"* proves
nothing on its own, and the confound had to be excluded by captured stderr, an OS-level client poller and
a benign-write control. That shape is now the required shape of the regression test.

The correction it forced is R-132a. `{code: 0, reason: 3}` is what a graceful detach, an eviction **and**
a plain self-exit all produce, so an implementation that reported success or failure from `exitStatus` —
the obvious thing to write — would have been wrong in one of the three cases no matter which way it
branched. Success is now defined as *"the terminal left `window.terminals` within the timeout"*, and
timing out is explicitly not an error, since the dispose runs either way and hard dispose never harms the
job (D-5, plus S-1's nine client kills).

### M1 — Core (v0.1, internal)

The origin idea, end to end, on all three platforms.

**Order of work** (each step leaves the extension runnable):

1. **Scaffold** — TS + esbuild + eslint + `@vscode/test-electron`; lazy activation; output channel;
   `l10n` from the first string (R-904).
2. **ClaudeCli** — executable resolution (R-700), capability probe (§9 of the contract), argv-only
   spawn (R-610), invocation logging (R-501), `agents --json` parser with defensive field handling.
3. **SessionFileStore** — read the id from line 1 (R-200, R-201), accepted-content rules
   (R-210…R-213), first-line write-back + CAS (R-220, R-221), property tests **before** anything writes
   real files. This is now roughly a day's work and no dependencies, where the front-matter format was
   several days and a parser.
4. **SessionRegistry + `derive()`** — pure state derivation with the full cross-product test (R-304).
5. **Dispatch + binding** — `--bg`, identity resolution (R-222), `RESOLVE_TIMEOUT`/`DISPATCH_FAILED`
   handling, idempotence per file (R-113).
6. **SessionEditorProvider + AttachmentManager** — placeholder → attach handoff, reveal-if-attached, tab
   naming with collision disambiguation (R-122, R-122a — the name is the restoration key, so it cannot be
   retrofitted later), graceful detach (R-132…R-132b), and reload adoption (R-134…R-134d): read the
   persistence setting, match on `Terminal.name`, wait for liveness, else re-attach. Build the re-attach
   path **first** — it is the whole behaviour when persistence is off, and adoption is an optimisation on
   top of it.
7. **The R-130 gate** — automated test: open, dispatch a prompt (or an `--exec` job), close the tab,
   poll `--json`, assert still `working`. Run on Windows, macOS, Linux. **Release blocker.**
8. **StatusPoller + DecorationProvider** — adaptive cadence, watch trigger, backoff, frozen-stale
   decorations, diffed decoration events (R-800…R-804), and the two-volume rule (R-306): a weak dot
   for progress, a coloured badge for a question or an ending, folders rolling up the most urgent.
   *Pulled forward from M2 alongside it:* the status bar item (R-320, R-321 in part) as the stand-in
   for a live tab indicator the API cannot provide (R-122), and notifications on the transition into a
   question (R-330…R-333) — the prominent half of the same design.
9. **Lifecycle commands** — stop / restart / delete session / peek logs / new-session-in-folder /
   edit file, each with its confirmation and error mapping.
10. **File operations** — rename/move (R-140), delete with `stopOnDelete` (R-142), activation
    reconciliation (R-143).

**Exit criteria:** R-100…R-165, R-200…R-231, R-300…R-306, R-500…R-511 implemented and tested; §10.3
budgets measured on a 50-file workspace; the R-130 gate green on three platforms.

**One exception, found during step 6:** R-165 (eviction detection) is *not implementable as written* and
is excluded. Both of its signals — the stderr line and the APC sequence — are in the attach client's
output, which a `vscode.Terminal` does not expose to its creator; `onDidWriteTerminalData` is still
proposed. Only `exitStatus` is visible, and it cannot tell a detach, an eviction and a self-exit apart
(S-3). See `architecture.md` §7 for what is done instead and what would change the answer.

### M2 — Cockpit (v1.0, Marketplace)

11. **Sessions tree** — grouping and ordering (R-310), row detail from `state.json`'s `detail` per S-7
    (R-311 — **not** `claude logs`), **orphan import** (R-312), context menu (R-313),
    `showOtherProjects` (R-314).
12. **Status bar** — shipped in M1 (step 8). Remaining here: the CLI-missing and supervisor-unreachable
    renderings (R-321), and the click focusing the Sessions view once it exists (R-320).
13. **Notifications** — shipped in M1 (step 8): transition detection, coalescing, mute, persistence
    (R-330…R-333). Remaining here: nothing, unless the tree view wants its own "jump to" action.
14. **Recovery flows** — recreate / rebind / resume+fork per S-4 (R-150…R-152), plus dangling
    rendering.
15. **Concurrency** — the advisory attach registry and the cross-window takeover flow per S-1
    (R-160…R-165).
16. **Security and trust** — untrusted-workspace limited mode (R-600), dangerous-field gating
    (R-620…R-624), env redaction in logs (R-641).
17. **Settings surface** — all of §7 with `markdownDescription` and correct scopes; live reaction to
    change (R-410, R-411).
18. **Compatibility** — npm-shim launch per S-9 (R-701), `CLAUDE_CONFIG_DIR` resolver (R-703),
    coexistence checks with `anthropic.claude-code` (R-720…R-723).
19. **Accessibility pass** — glyph+colour+tooltip everywhere, screen-reader labels, high-contrast and
    both themes (R-900…R-905).
20. **Docs and release** — README with the demo GIF, `troubleshooting.md`, CHANGELOG, LICENSE,
    CONTRIBUTING, marketplace assets, publisher setup.

**Exit criteria:** R-310…R-333, R-600…R-643, R-700…R-723, R-800…R-811, R-900…R-905; full CI matrix
green; a one-week self-hosting soak (the extension used to build itself) with no data-loss or
phantom-state bug.

### M3 — Transcript & tasks (v1.1)

Read-only transcript viewer over `~/.claude/projects/<mangled>/<uuid>.jsonl` (turns, tool calls,
sidechains, `usage`; `Open With → Transcript`) · `Sessions: Send Selection` and send-file-reference ·
a row detail line from transcript `ai-title` records · the stale-session diagnostic (open question 1) ·
listing every transcript for a folder, which replaces the retired per-file conversation history (open
question 2).

### M4 — Power features (v1.2+)

`--worktree` sessions · fork-to-new-file · PR badges · per-session cost from transcript `usage` ·
pinning (`jobs/pins.json`) · `--exec` shell jobs as `.job` files (constrained by R-610b: the command
cannot come from the file, so this is a fixed-command feature or it does not ship) · remote dev
(Remote-SSH / WSL / dev containers).

---

## Test plan

### Fake CLI harness (the workhorse)

A scenario replayer standing in for the CLI: `--json` sequences over time, dispatch output, delays,
non-zero exits, malformed JSON, **unknown enum values**, missing optional fields, a mutating `startedAt`,
a key set that grows between polls, and a "job vanishes" event.

**It is injected at the `ClaudeCli` seam, not placed on `PATH`.** The obvious design — a script named
`claude` with a `.cmd` shim on Windows — is now impossible: R-610/R-701 require the resolved target to be
a **native executable**, and `.cmd` + `shell:false` fails with `EINVAL` by design (S-9). A fake that the
production spawn path would refuse to launch cannot test that path anyway. So scenario tests replace the
runner, and the spawn path gets its own dedicated tests:

| Target | Test |
| --- | --- |
| Executable resolution (R-700, R-701) | Against the four **real** shim shapes S-9 built (`.cmd`, `.ps1`, extensionless, native): each must resolve through to the native `.exe`, and a direct `shell:false` spawn of the `.cmd`/`.ps1`/extensionless forms must be asserted to fail (`EINVAL`/`EFTYPE`/`ENOENT`) so the reason for resolving is itself pinned |
| No shell hop (R-610, R-610a) | The canary: an argv element of exactly `&&`, and one of exactly `|`, must produce **no side effect** and **no lost stdout**. S-9 proved the previously-specified `cmd.exe /c` form fails this |
| `--exec` construction (R-610b) | A static check that no `--exec` argument is ever built by concatenation or template interpolation |

Scenarios to cover, each mapped to requirement ids:

| Scenario | Asserts |
| --- | --- |
| Happy create → bind → attach | R-110…R-122, R-222 |
| Dispatch non-zero exit | R-114, `DISPATCH_FAILED`, **no binding written** |
| Row never appears | `RESOLVE_TIMEOUT`, no binding |
| Row appears twice (two matching jobs) | R-222 newest-first tie-break |
| `state` unknown value | R-713 neutral render |
| `status`/`pid` absent — both on a 7-key `--exec`-shaped row **and** on the first poll of an agent row that gains them 2 s later | R-303: dimmed variant, and **never** "the process died"; the parser must not throw on either key set (S-10) |
| `startedAt` is a JSON number, and **changes** between the first and second poll of the same job | R-222: numeric `>=` comparison, matching on `id`, and no cached/diffed/keyed use of `startedAt` (S-10) |
| `blocked`+`idle`+`pid`, never prompted by us | R-302 *Awaiting first prompt*, **no alarm badge** |
| `blocked`+`idle`+`pid`, previously prompted, no `waitingFor` and no Tier 2 `needs` | R-305 default: neutral *Idle at prompt*, **no yellow** — the cry-wolf guard |
| `blocked`, no `pid` (an exited `--exec` job) | R-305: neutral, never an alarm |
| `blocked`+`waiting`+`waitingFor` (never observed in practice — forward compatibility only) | R-305 evidence path: needs-input badge, tooltip text, notification, and the one-shot debug log recording that a background row finally carried it |
| Tier 2 `state.json` missing, unparseable, or `detail`-less | R-311: row still renders, no error, detail line simply absent |
| A session goes `working` | R-306: a **weak** `●` in `foreground` on the file — the label keeps its colour, and no alert colour is ever borrowed by a non-prominent state |
| A folder holding `working` + `done` + `idle` | R-301/R-306: folder shows `✓` (the prominent tier outranks the weak one); add a `needs-input` and it shows `!` |
| `decorations.level: "attention"` | The strict variant: no dot, and folders roll up questions only |
| `decorations.level: "all"` | Every state's glyph returns, folders show the worst descendant |
| `working` → `needs-input` between two polls | R-330: one toast with Answer · Don't notify for this session; the same session going back to `working` and asking again toasts again |
| First poll after activation / after a reload | R-333: **no toast**, whatever state the sessions are in — `dangling` is not a previous state, and the remembered state matches |
| Three sessions ask within one poll | R-332: one summary toast, not three |
| Status bar with 3 tracked, 2 working, 1 asking | R-320: `$(sparkle) 3 · $(sync~spin) 2 · 1!`, warning background; drop the question and the background goes |
| Job disappears from `--all` | `JOB_MISSING`, tooltip *job not found* (the `?` badge only at `level: all`), no automatic recovery (R-151) |
| Poll fails 5× | Backoff, `$(warning)`, decorations frozen with stale tooltip (R-502) |
| Malformed JSON | Same as above, never a crash |
| `daemon status` = not running, no jobs | **No warning** (R-511) |
| File edited during dispatch | CAS retry then `FILE_CONFLICT` (R-221) |
| CRLF / BOM / no trailing newline / inert notes below line 1 | Byte-preserving first-line write-back (R-220, R-213) |
| First line is `id: 7c5dcf5d`, a bare UUID, or `  7c5dcf5d  ` | All accepted; written back canonically (R-201, R-211) |
| First line is prose, or YAML front matter from an earlier draft | `FILE_UNPARSEABLE`, opened as text, never destroyed, never dispatched from (R-212, R-613). No migration path is needed — the front-matter format never shipped |
| `defaults.permissionMode: bypassPermissions` in settings | Confirmed once per workspace; `--dangerously-*` never passed (R-621, R-622) |
| A file containing `model:` / `env:` / `permissionMode:` below line 1 | Completely ignored: no flag, no env, no diagnostic-driven change in dispatch (R-200, R-213) |

### Real-CLI integration

Runs where the CLI is installed. Uses **`--exec` jobs** as stand-ins — real supervisor, real ids, real
states, zero token cost ✅ (proven across all ten spikes) — plus one token-spending scenario gated behind
a CI secret for the prompted path. Every `--exec` string is a fixed literal in the test source, per
R-610b, and `--name` always precedes it.

Two limits of the stand-in, both discovered the hard way and both to be asserted rather than assumed:

- An `--exec` row is **7-key**: no `pid`, no `status`, ever, in any phase, and it never gets a transcript.
  So it cannot exercise R-305's evidence path or R-302's transcript corroboration. Those need either the
  token-spending scenario or the fake.
- An exited `--exec` job reports `state: blocked`, which looks like "needs attention" to a naive
  derivation. The suite asserts it renders neutrally — this is the cheapest regression guard on R-305.

Always includes teardown: every job created by a test is `claude rm`'d, and the suite asserts
`~/.claude/jobs/` returns to its pre-test contents. It **MUST** capture that baseline at suite start
rather than assuming the directory is empty — during the spikes it never was, because concurrent work
was running (S-4's baseline note).

**Sandboxes** (`sandbox.test.ts`, skipped without a working `sbx`): the menu action creates sandbox, file
and session; a job goes on for 50 s after the tab is closed; the sandbox then stops by itself and the file
says so; opening the file attaches to the same session (R-652…R-657).

### Terminal lifecycle (real window, automated)

Reload and detach were assumed to be manual-matrix items. They are not — S-2/S-3 drove both with **no
human clicks**, and `.spikes/vscode-harness/` is the working pattern to lift: the test extension issues
its own `workbench.action.reloadWindow`, and because that restarts the extension host, evidence crosses
the boundary through an append-only log plus a step counter on disk. An isolated `--user-data-dir` keeps
the developer's real profile and windows out of reach.

| Scenario | Asserts |
| --- | --- |
| Reload with `enablePersistentSessions` at its default | The terminal is adopted by `Terminal.name`, the `processId` is unchanged, and **no second attach is spawned** (R-134, R-134a) |
| Reload with `enablePersistentSessions: false` | Adoption is skipped without even looking at `window.terminals`, and exactly one fresh attach is created (R-134b) |
| Adoption when `Terminal.state.shell` is not yet populated | The check waits on `onDidChangeTerminalState` and still adopts — a single sample at t+0 would re-attach needlessly (R-134c) |
| An editor-area terminal named something else present at activation | Neither adopted nor **disposed** (R-134d), unless it sits exactly where a lost session's tab was |
| The window's process tree is killed, then VS Code starts again | Each session is attached once, in its old editor group, and the empty shells are gone (R-134, #8). Harness: `.spikes/restart-harness/` |
| Two session files with the same basename in one window | Tab names are disambiguated, and each adopts its own terminal after a reload (R-122a) |
| Graceful detach | The terminal leaves `window.terminals` inside 2 s and the job row still reads `working` with `pid`/`startedAt`/`sessionId` unchanged (R-132) |
| Detach — negative control | A benign **non-submitting** write through the same code path leaves the client alive. Without this the test proves only "writing to the conpty kills things" (S-3's control) |
| Detach — eviction control | A deliberate second attach evicts the first, and the suite asserts the two are distinguished by **stderr**, not by `exitStatus` — which is `{code: 0, reason: 3}` in both cases and for a self-exit too (R-132a) |
| A client that ignores `\x1a` (simulated by attaching to nothing) | The timeout fires, the terminal is disposed anyway, and **no error is surfaced** (R-132b) |

### Manual matrix (per release)

Machine reboot · two windows on one workspace · moved / renamed / deleted session files (in VS Code and
outside it) · `CLAUDE_CONFIG_DIR` set · installed alongside `anthropic.claude-code` · light / dark /
high-contrast · screen reader · 200-file workspace.

*Window reload has been removed from this list* — it is automated above. Manual-matrix entries cost a
human every release, so anything demonstrably scriptable belongs in the suite instead.

---

## CI

| Job | Runs on | Steps |
| --- | --- | --- |
| `lint` | ubuntu | eslint, prettier check, `tsc --noEmit` |
| `unit` | ubuntu, windows, macos | Pure units + property tests |
| `integration-fake` | ubuntu, windows, macos | `@vscode/test-electron` × {min VS Code `1.90`, stable, insiders} with the fake CLI |
| `integration-real` | ubuntu, windows, macos | Install the CLI, run `--exec`-based suite incl. the **R-130 gate** |
| `terminal-lifecycle` | windows, macos, ubuntu | Reload adoption + graceful detach with both controls, in **both** `enablePersistentSessions` states. Windows is the one that matters most — conpty is where `\x1a` delivery was in doubt — but all three run, since V-1…V-9 were only ever observed on Windows |
| `package` | ubuntu | `vsce package`, size budget check, `.vscodeignore` audit |
| `publish` | ubuntu, on tag | `vsce publish` + GitHub release with the `.vsix` attached |

Nightly: `integration-real` **and `terminal-lifecycle`** against the newest CLI build and VS Code
insiders, so a Tier 1 contract change or a VS Code terminal-restoration change is caught by CI rather
than by users. A failure files an issue automatically with the offending `--json` output — or, for the
lifecycle job, the before/after terminal snapshots.

---

## Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Agent view / background sessions change shape (research preview 📄) | Medium | High | Tier discipline; capability probe; nightly real-CLI CI; unknown enums render neutrally |
| Attach semantics change (id format, prefix matching) | Low | High | Store both ids; resolve via `--json`; never derive |
| ~~Two attach clients misbehave~~ → **a takeover surprises the user** (S-1) | **Certain** (it is the designed behaviour) | Medium | Measured: Peek-logs default, the takeover labelled as one, eviction never reported as a crash (R-161, R-165). The lock is advisory by necessity — an attach leaves no trace to detect (R-164) |
| ~~Terminal restoration is unreliable~~ → **restoration works but is lossy, and its only identity key is a tab name** (S-2) | **Certain** (measured behaviour, not a possibility) | Medium | `Terminal.name` matching (R-134a) with uniqueness enforced (R-122a); the setting read via `inspect()` (R-134b); liveness checked over `onDidChangeTerminalState` (R-134c); re-attach as a co-equal path, exercised in both persistence states. `attach` is idempotent and S-1 confirmed client churn cannot harm the job |
| A future VS Code changes terminal restoration again (V-1…V-9 are pinned to `1.133.0`) | Medium | Medium | The dependency is one field, `Terminal.name`, and the risk is asymmetric: if `creationOptions` fidelity is *restored*, nothing breaks. Only names ceasing to survive would, and the terminal-lifecycle tests fail loudly if so — after which re-attach (R-134c) is already the whole behaviour |
| A polled `--json` field changes shape again (S-10 found four such errors in the recorded contract) | Medium | **High** — silent, and two of the four failed *closed*: an ISO `startedAt` would have made binding never match | Optional-by-default parsing, unknown enums neutral (R-713), the full R-304 cross-product test, and nightly real-CLI CI diffing the observed key sets |
| A future refactor reintroduces a shell hop (S-9 proved the previously-specified form was exploitable) | Medium | **High** | The `&&`/`|` canary test (R-610a) plus a static check on `--exec` construction (R-610b) |
| Poll cost degrades UX on slow machines | Medium | Medium | Watch-triggered polling, adaptive cadence, ≥2 s floor, unfocused pause |
| Malicious `.session` in a cloned repo | Low | **Low** (was High) | The file is an id, not a capability: nothing in it configures a session and no prompt can be dispatched from it. Worst case is a dangling id that waits (R-200, R-613, R-630) |
| Losing exact history when a job is `rm`'d, now that the conversation UUID isn't stored | **Low** (was Medium) | Low | Mostly dissolved by S-10: `sessionId` is on **every** live row, so nothing needs recovering while the job exists. Only a dangling file needs the transcript-prefix lookup, with a quick-pick fallback (R-202, R-203). Transcripts outliving jobs is now ✅ verified, not 📄 — `claude rm` deleted the job dir and the `.jsonl` survived (S-4) |
| Trademark / branding objection | Low | Medium | R-723: unofficial naming, no logos, explicit disclaimer |
| Scope creep into a chat UI | Medium | Medium | §2.3 non-goals are normative; the terminal stays the surface |

---

## Definition of done (v1.0)

1. The origin idea works on Windows, macOS and Linux: create a `.session` file, open it, get a live
   agent, close the tab, watch the dot, reopen and continue.
2. The R-130 gate is green in CI on all three platforms.
3. Every requirement in Appendix B is implemented or explicitly deferred in the CHANGELOG with a
   reason.
4. Every 🔬 in the spec and contract is resolved or has a shipped fallback.
5. No unverified success reporting: bindings written only after `--json` confirmation, status either
   fresh or visibly stale.
6. README, troubleshooting, CHANGELOG, LICENSE, demo GIF, and the "not affiliated with Anthropic" line
   are in place.
