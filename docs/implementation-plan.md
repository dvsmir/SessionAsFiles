# Implementation plan

Sequenced work for [Spec.md](../Spec.md), grounded in [cli-contract.md](cli-contract.md) and
[architecture.md](architecture.md).

---

## Spikes

Run before estimating M1. Each is a throwaway script or a scratch extension; each writes its finding
back into `cli-contract.md` with a ✅ and a date. Two of them (S-1, S-2) can change the UX, so they go
first.

| Id | Question | Method | Decides | Fallback if the answer is bad |
| --- | --- | --- | --- | --- |
| **S-1** | What happens with **two simultaneous `attach` clients** on one job? | Dispatch an `--exec` job; attach from two terminals; observe both, then close one | R-161's default action | Make Peek logs the only cross-window option; hold the lock hard |
| **S-2** | Does VS Code **restore extension-created editor-area terminals** across window reload? | Scratch extension creating a terminal with `location: {viewColumn}`; reload; inspect `window.terminals` + `tabGroups` | R-134's restoration branch | Always dispose on deactivate and re-attach on activation (cheap, idempotent) |
| **S-3** | Does `\x1a` (Ctrl+Z) reach the TUI through **conpty** on Windows? | `sendText('\x1a')` to an attached terminal; check the client exits and the job survives | R-132 graceful detach | Hard dispose only (documented-safe per D-5); drop the setting |
| **S-4** | Does `claude --bg --resume <uuid> --fork-session` work, and what identity results? | Prompt a session, stop it, resume+fork, compare `--json` rows and transcript files | R-150's "Resume conversation" option | Offer Recreate/Rebind only; document the loss |
| **S-5** | Do all dispatch flags land in `respawnFlags` (does `respawn` preserve model/effort/permission-mode)? | Dispatch with distinctive flags; `respawn`; inspect the new row and `state.json` | Restart fidelity | Restart = `rm` + fresh dispatch from the file's own fields |
| **S-6** | Can a **background** session use the IDE bridge (`--ide`, selection context, in-editor diffs)? | Attach inside VS Code with `ide/<pid>.lock` present; try `/ide` and a diff-producing edit | R-722 README claims | Claim nothing; revisit post-v1 |
| **S-7** | Cost and reliability of `claude logs <id>` as the tree's **row detail** source | Time it on 5 jobs; check output on idle, working and reaped jobs | R-311 detail source | Tooltip enrichment from Tier 2, or no detail line at all |
| **S-8** | Any **programmatic job rename**? | Search `--help` and CLI strings; test `/rename` while attached | R-141 | Document the limitation; name is set at dispatch only |
| **S-9** | Windows **npm-shim launch** (`claude.cmd`) as a terminal `shellPath` and as a spawned child | Install via npm in a VM; attach and dispatch through the shim | R-701 | Resolve to the underlying `node` + JS entry point, or require the native binary |

**Exit criteria:** every 🔬 in the spec and contract is either promoted to ✅/📄 or has a fallback
chosen and written into the spec. No shipped behaviour may silently depend on an unresolved spike.

---

## Milestones

### M0 — Spikes (2–3 days)

Deliverable: updated `cli-contract.md`, spec amendments where a fallback was chosen, and a decision
note on S-1/S-2.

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
6. **SessionEditorProvider + AttachmentManager** — placeholder → attach handoff, reveal-if-attached,
   tab naming (R-122).
7. **The R-130 gate** — automated test: open, dispatch a prompt (or an `--exec` job), close the tab,
   poll `--json`, assert still `working`. Run on Windows, macOS, Linux. **Release blocker.**
8. **StatusPoller + DecorationProvider** — adaptive cadence, watch trigger, backoff, frozen-stale
   decorations, diffed decoration events (R-800…R-804).
9. **Lifecycle commands** — stop / restart / delete session / peek logs / new-session-in-folder /
   edit file, each with its confirmation and error mapping.
10. **File operations** — rename/move (R-140), delete with `stopOnDelete` (R-142), activation
    reconciliation (R-143).

**Exit criteria:** R-100…R-163, R-200…R-231, R-300…R-304, R-500…R-511 implemented and tested; §10.3
budgets measured on a 50-file workspace; the R-130 gate green on three platforms.

### M2 — Cockpit (v1.0, Marketplace)

11. **Sessions tree** — grouping and ordering (R-310), row detail per S-7 (R-311), **orphan import**
    (R-312), context menu (R-313), `showOtherProjects` (R-314).
12. **Status bar** (R-320) and its degraded-mode rendering (R-321).
13. **Notifications** — transition detection, coalescing, mute, persistence (R-330…R-333).
14. **Recovery flows** — recreate / rebind / resume+fork per S-4 (R-150…R-152), plus dangling
    rendering.
15. **Concurrency** — attach locks, cross-window prompts per S-1 (R-160…R-163).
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
pinning (`jobs/pins.json`) · `--exec` shell jobs as `.job` files · remote dev (Remote-SSH / WSL / dev
containers).

---

## Test plan

### Fake CLI harness (the workhorse)

A script on `PATH` named `claude` (with a `.cmd` shim on Windows) that reads a scenario file and
replays it: `--json` sequences over time, dispatch output, delays, non-zero exits, malformed JSON,
**unknown enum values**, missing optional fields, and a "job vanishes" event.

Scenarios to cover, each mapped to requirement ids:

| Scenario | Asserts |
| --- | --- |
| Happy create → bind → attach | R-110…R-122, R-222 |
| Dispatch non-zero exit | R-114, `DISPATCH_FAILED`, **no binding written** |
| Row never appears | `RESOLVE_TIMEOUT`, no binding |
| Row appears twice (two matching jobs) | R-222 newest-first tie-break |
| `state` unknown value | R-713 neutral render |
| `status`/`pid` absent | R-303, R-136 dimmed variant |
| `blocked`+`idle`, no transcript | R-302 *Awaiting first prompt*, **no alarm badge** |
| `blocked`+`waiting`+`waitingFor` | Needs-input badge, tooltip text, notification |
| Job disappears from `--all` | `JOB_MISSING`, `?`, no automatic recovery (R-151) |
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
states, zero token cost — plus one token-spending scenario gated behind a CI secret for the prompted
path.

Always includes teardown: every job created by a test is `claude rm`'d, and the suite asserts
`~/.claude/jobs/` returns to its pre-test contents.

### Manual matrix (per release)

Window reload · machine reboot · two windows on one workspace · moved / renamed / deleted session
files (in VS Code and outside it) · `CLAUDE_CONFIG_DIR` set · installed alongside
`anthropic.claude-code` · light / dark / high-contrast · screen reader · 200-file workspace.

---

## CI

| Job | Runs on | Steps |
| --- | --- | --- |
| `lint` | ubuntu | eslint, prettier check, `tsc --noEmit` |
| `unit` | ubuntu, windows, macos | Pure units + property tests |
| `integration-fake` | ubuntu, windows, macos | `@vscode/test-electron` × {min VS Code `1.90`, stable, insiders} with the fake CLI |
| `integration-real` | ubuntu, windows, macos | Install the CLI, run `--exec`-based suite incl. the **R-130 gate** |
| `package` | ubuntu | `vsce package`, size budget check, `.vscodeignore` audit |
| `publish` | ubuntu, on tag | `vsce publish` + GitHub release with the `.vsix` attached |

Nightly: `integration-real` against the newest CLI build, so a Tier 1 contract change is caught by CI
rather than by users. A failure files an issue automatically with the offending `--json` output.

---

## Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Agent view / background sessions change shape (research preview 📄) | Medium | High | Tier discipline; capability probe; nightly real-CLI CI; unknown enums render neutrally |
| Attach semantics change (id format, prefix matching) | Low | High | Store both ids; resolve via `--json`; never derive |
| Two attach clients misbehave (S-1) | Unknown | Medium | Lock + Peek-first default until measured |
| Terminal restoration is unreliable (S-2) | Medium | Low | Re-attach on activation; `attach` is idempotent |
| Poll cost degrades UX on slow machines | Medium | Medium | Watch-triggered polling, adaptive cadence, ≥2 s floor, unfocused pause |
| Malicious `.session` in a cloned repo | Low | **Low** (was High) | The file is an id, not a capability: nothing in it configures a session and no prompt can be dispatched from it. Worst case is a dangling id that waits (R-200, R-613, R-630) |
| Losing exact history when a job is `rm`'d, now that the conversation UUID isn't stored | Medium | Low | Prefix lookup in the folder's transcripts, falling back to a transcript quick-pick (R-202); transcripts persist after the job ends 📄 |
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
