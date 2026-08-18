# Session trajectories — M0 spikes

Raw agent trajectories from the session that produced the spec, the CLI contract and the M0 spike
results, captured 2026-08-18 for trajectory study. **Copies, not the live files** — the originals stay
where Claude Code writes them and are listed under [Provenance](#provenance).

Nothing here is an input to the build. `.spikes/S-*.md` are the spike *deliverables*; this directory is
the *process* behind them.

---

## What is here

| Path | Contents |
| --- | --- |
| `main-session.jsonl` | The orchestrating session — spec authoring, spike briefs, consolidation into the four docs |
| `subagents/agent-<id>.jsonl` | One full trajectory per spike agent, `isSidechain: true` throughout |
| `subagents/agent-<id>.meta.json` | `{agentType, description, toolUseId, spawnDepth}` — the join key back to the parent's `tool_use` |
| `tool-results/<id>.txt` | Tool results too large to inline, referenced from `main-session.jsonl` (see [Reading notes](#reading-notes)) |

8.6 MB total, 17 files. **Complete** — all five agents had finished when this was taken, so no trajectory
is truncated.

## The five agents

Ran concurrently. The letter is the label used in the session's own narration; the id is what the files
are named by. Times are **UTC**, matching the timestamps quoted in the `.spikes/S-*.md` evidence.

| Agent | Id | Spikes | Records | Tool calls | Most-used tools | Output tokens | Wall clock (UTC) | Size |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | `a557b8b041a80a2b4` | S-10 (row shape), S-7 (`logs` cost) | 221 | 67 | PowerShell ×50, Edit ×10 | 84,386 | 14:32:57 → 14:56:11 | 793 KB |
| B | `ad5e6880b962f545c` | S-1 (two attach clients) | 161 | 46 | PowerShell ×35, Edit ×4 | 44,701 | 14:33:20 → 14:51:43 | 511 KB |
| C | `a3c5eddca0dac60a1` | S-4 (resume), S-5 (respawn), S-8 (rename) | 225 | 71 | PowerShell ×50, Read ×9 | 71,419 | 14:33:50 → 14:53:57 | 688 KB |
| D | `a6694a9f02bbb32f2` | S-9 (npm shim), S-6 (IDE bridge) | 198 | 62 | PowerShell ×33, Edit ×11 | 69,003 | 14:34:18 → 14:53:28 | 652 KB |
| E | `a4535a2999f4a6d51` | S-2 (terminal restore), S-3 (`\x1a` via conpty) | 452 | 160 | Bash ×65, PowerShell ×58 | 137,471 | 14:34:50 → 15:21:42 | 1,539 KB |
| — | `main-session.jsonl` | orchestration + all four documents | 1,698 | 331 | Edit ×148, Read ×62 | 1,007,603 | 12:01:17 → 15:37:28 | 4,127 KB |

**E is the outlier worth starting with.** It ran ~47 min against the others' ~20, used 2.4× the tool
calls of the next-busiest agent, and is the only one that had to build a *harness* rather than run
commands: a scratch VS Code extension that reloads its own window, which means its evidence has to
survive an extension-host restart. It is also the only agent that reached for `Bash` over `PowerShell`
as its first tool. Two spikes, ⚠️ and ✅ — and the ⚠️ came from finding a **third** answer where the
brief had posited a binary one.

## Reading notes

Three structural facts that will otherwise cost you an hour:

1. **Subagent turns are *not* in `main-session.jsonl`.** Zero records there carry `isSidechain: true`;
   every sidechain lives in its own `subagents/agent-<id>.jsonl`. To reconstruct the full tree, join each
   subagent file to the parent record whose `tool_use.id` equals the `toolUseId` in that agent's
   `.meta.json`.
2. **Large tool results are offloaded.** A record in the main file may point at
   `tool-results/<id>.txt` rather than carry the bytes. Five such files are here (51–162 KB); without
   them the corresponding turns look truncated.
3. **The main file is more than a conversation.** Of 1,698 records only 574 are `assistant` and 362
   `user`; the rest are `attachment` (306), `ai-title` (100), `last-prompt` (100), `mode` (100),
   `permission-mode` (100), `queue-operation` (24), `file-history-snapshot` (13), `system` (13),
   `file-history-delta` (6). Filter on `type` before counting anything.

Fields worth filtering on: `type`, `isSidechain`, `agentId`, `parentUuid` / `uuid` (turn threading),
`logicalParentUuid` (survives compaction), `timestamp`, `message.usage.*` (per-turn token cost),
`toolUseResult`, `isCompactSummary` (the main session was compacted — the boundary is visible here),
`isApiErrorMessage`, `toolDenialKind`, `userFeedback`.

## Trajectory features worth looking at

Not a summary of the findings — those are in `.spikes/S-*.md`. These are the places where the *process*
is instructive:

- **A wrong call and its recovery, in the main session.** `--exec` was declared nonexistent on the
  strength of zero `--help` matches, four running agents were told to abandon it, and the claim was then
  falsified by grepping the binary — after which retractions went out to all four. The reasoning error
  (absence from help text treated as proof of absence) is visible in full, as is what it cost. It became
  a standing rule in the contract's §9.
- **Two agents contradicting each other.** A and C reported opposite behaviour for unknown CLI flags.
  Both were right about different surfaces — the root command silently accepts, subcommands reject —
  which only surfaced by re-testing rather than picking a side.
- **B's own correction pass.** S-1's first write-up was revised after the `--exec` retraction; the
  before and after are both in the trajectory.
- **Cost discipline.** ~136 output tokens of *real* agent spend across all ten spikes, because `--exec`
  jobs are free stand-ins. Four unintended dispatches happened anyway — caused by the CLI not validating
  flags, which then became a finding of its own.
- **D's canary matrix**, which disproved a pattern the spec itself had prescribed (`cmd.exe /c` with an
  argv array) and forced R-610/R-701 to be rewritten.

## Provenance

Copied verbatim from:

```
~/.claude/projects/C--Users-Dmitriy-Smirnov-Projects-SessionAsFiles/
├── 6cf61cb7-f309-4d9f-8ed9-8960379f9511.jsonl          → main-session.jsonl
└── 6cf61cb7-f309-4d9f-8ed9-8960379f9511/
    ├── subagents/                                       → subagents/
    └── tool-results/                                    → tool-results/
```

Session id `6cf61cb7-f309-4d9f-8ed9-8960379f9511`, CLI 2.1.234, Windows 11 26200. The mirror under
`%TEMP%\claude\...\tasks\` holds the same subagent trajectories plus background-command output; the
`~/.claude` copy above is the canonical one.

## Refreshing

```powershell
$src = "$HOME\.claude\projects\C--Users-Dmitriy-Smirnov-Projects-SessionAsFiles"
$s   = "6cf61cb7-f309-4d9f-8ed9-8960379f9511"
$dst = "$HOME\Projects\SessionAsFiles\.spikes\trajectories"
Copy-Item "$src\$s.jsonl" "$dst\main-session.jsonl" -Force
Copy-Item "$src\$s\subagents\*"    "$dst\subagents\"    -Force
Copy-Item "$src\$s\tool-results\*" "$dst\tool-results\" -Force
```

The transcripts themselves are **git-ignored** — 8.6 MB holding every prompt and every tool result
verbatim. `.gitignore` excludes `.spikes/trajectories/*` and re-includes this one file; note the `/*`,
since git does not descend into an excluded *directory*, so a negation inside one never matches. Drop
those two lines if you want the transcripts in history.
