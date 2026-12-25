# Design

## Context

- `core/sessionTree.ts` builds groups with rows, `ui/sessionTree.ts` draws them. The time in a row is the listing's `startedAt`.
- While the view is hidden, only the files' sessions have a state. That of sessions without a file is worked out for the visible view only.

Tried in VS Code 1.151.1 and 1.90.2 with a throwaway extension:

| Sign | Result |
| --- | --- |
| `TreeView.title`, with an emoji | shown, also collapsed |
| `TreeView.description` | shown only when expanded |
| `TreeView.badge` | on the icon of the Explorer, not on the title of the view |
| Place in the Explorer | VS Code's own views have fixed places, those of extensions come after them. In its code, a place the user chose is kept for the profile |

Claude Code has no single time of the last change (S-18): `lastTerminalAt` in `state.json` is right for every ending, `updatedAt` there for a question, and `timeline.jsonl` has the turns, but no questions, stops or restarts.

## Goals / Non-Goals

**Goals:**
- A row that is readable in a narrow Explorer.
- No extra call to Claude Code (R-803).

**Non-Goals:**
- A window of its own in the activity bar. It was planned and dropped: too much for a list this small.
- A button for a new session. Sessions are created in specific folders.
- Counting finished sessions. A marker that is almost always there tells nothing.

## Decisions

**The time of the last change** is chosen by a pure function, `src/core/lastChange.ts`, from the state that is shown. The *run* is the last lines of `timeline.jsonl` with the same state.

| State | Time |
| --- | --- |
| waits for something to be submitted (`status: waiting`) | `updatedAt` |
| ended, failed, stopped | `lastTerminalAt`, else the start of the run, else `updatedAt` |
| at its prompt | the start of the run, or the moment the extension saw the restart, if that is later; else `updatedAt` |
| working | the start of the run, or the moment the extension saw the answer or the restart, if that is later |
| working, and the run has another state | the moment the extension saw the change, else the last line, else the start of the session |

`updatedAt` is never used for a working session, where it moves on all the time and would shuffle the list. Without any of these it is `startedAt`. Only the last 64 KB of the file are read, and only when it has changed.

**Sandboxes**: the listing script already prints fields of `state.json` for each job and adds these times.

**The tree becomes a sorted list.** Groups, their labels and collapsed states go away. Equal times are ordered by name, then by key, so rows do not move between polls. Names are compared as a person expects, `task-2` before `task-10`.

**The order is a setting**, `sessionFiles.tree.sortBy` with `recent` and `name`, and the button changes it for the user. VS Code's own Explorer has its order in a setting as well. One command toggles; while sorted by name, the description beside the title says "A–Z".

**The number is computed after every poll**, also while the view is hidden. For sessions without a file the registry works out the state of `blocked` rows only, the only ones that can need input: one small file each, at most 8 at a time. A pure function counts, one per session also when two files name it.

**The title is `Sessions (🟡 1)`**, or `Sessions (! 1)` with the style `symbols`, taken from the table of badges.

**Shapes for `symbols`**: `warning`, `sync`, `pass` and `error` for the four states, as in the list to pick from, and the chat icon for all others. They come from `core/presentation.ts`.

**"No file" is no longer written in the row.** The tooltip says it, and only such rows have the import button when pointed at.

## Risks / Trade-offs

- [An answer or a restart that no open window saw is not known] → The row shows the time of the change before it. The next change is right again.
- [`timeline.jsonl` is not documented and may change] → It is parsed defensively and the row falls back to the start. The fact goes to `docs/cli-contract.md` with the version.
- [An old question sinks below newer changes] → The title and the marker keep counting it.
- [The Explorer's marker does not say what it counts] → Its tooltip does, and the title has the same number.
- [The numbers of view and status bar can differ] → The status bar counts sessions with a file (R-320). The marker's text says "sessions of this workspace".
- [While the window is in the background there is no poll, R-801, and without a file that names a session none while the view is closed, R-811] → The number catches up at the next poll.
