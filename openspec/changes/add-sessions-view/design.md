# Design

## Context

- `SessionRegistry` has the files with their state, and `orphanRows()` for sessions without a file. That function leaves out `done`, which is also the state of a session that waits at its prompt.
- `StatusPoller` does nothing while no file names a session.
- All commands take a `.session` file as their target (`resolveTarget`).
- `Tier2.jobState` reads Claude Code's record of a job. Today that happens only for sessions that need input.

## Goals / Non-Goals

**Goals:**
- One listing per poll feeds everything. A row never causes a call (R-803).
- State, colour and order come from `src/core/presentation.ts`, so the view and the badges cannot disagree.

**Non-Goals:**
- Attaching to a session without a file. Attachments are bound to files, and importing is one click.
- Listing sandboxes that no session file uses. Reading one would start it.
- Drag and drop, renaming, a badge with a number on the view.

## Decisions

**A view in the Explorer**, `sessionFiles.sessions`, not a container of its own in the activity bar: sessions are files, and the files are there. Its `when` is `sessionFiles.viewEnabled`, which the extension sets from the setting when it has started. The setting itself is not in the condition: after an update with **Restart Extensions**, VS Code 1.151 kept `config.sessionFiles.tree.enabled` false, and the view was missing. Without a condition VS Code would start the extension in every window that shows the Explorer, against R-810. The price: in a workspace that never had a session file, the view appears only after the first command of the extension.

**A pure model, a thin provider.** `src/core/sessionTree.ts` turns entries and rows into groups and nodes. `src/ui/sessionTree.ts` turns nodes into `TreeItem`s. Order, grouping and the actions that apply are then unit tests.

- Groups follow R-310. *Awaiting first prompt* belongs to idle, *sandbox stopped* to stopped. A session without a file is in the group of its state, marked "no file". Empty groups are not shown.
- In a group the newest comes first, then the name. `startedAt` changes once shortly after a start (R-222), which moves a row at most once.
- `TreeItem.id` is the file's URI, or `job:<id>`, so selection and expansion survive a refresh.
- The row's description is age, folder and detail. `accessibilityInformation` has name, state and age in words.

**The icon is `comment-discussion` for every row**, as on the tab, with a theme colour per state (`charts.yellow`, `charts.blue`, `charts.green`, `charts.red`, `descriptionForeground`). Tree icons can change their colour at any time, unlike file icons. The groups and the description give the state in words, so the colour is never the only sign (R-900).

**The detail is read when a listing arrives**, for the listed rows only, while the view is visible, and with at most 8 files at a time. The record's text is a summary made by Claude Code, so it is shown as detail and never decides a state. Sandboxed rows already carry theirs.

**The view asks for polls only while it is visible.** The poller then runs at the idle interval also without a file that names a session. This is the change to R-811. When the view is hidden, everything is as before.

**`contextValue` is a list of words** such as `file session host attached`, and each menu entry matches the words it needs. A context value per combination would grow with every action.

**Commands accept a node.** `resolveTarget` takes a node with a file as if the file had been passed. Peek, stop and the two copy commands also accept a node without a file. In `Lifecycle` these three need only id, label and state, so their parameter becomes that smaller type. Every command checks the id again, because any caller can pass an argument (R-613).

**Importing** asks for a name, with the session's name as the suggestion, and creates the file in the session's folder, already bound. If the listing no longer has the session at that moment, nothing is created. When the folder is gone, the file goes to the workspace folder. The rest is the normal way of creating a file, the question about git included, except that the file is not opened: opening attaches, and the session may be in use in a terminal.

**Sessions of other projects** come from the same listing, in a last, collapsed group with the folder as description. Peek and copying are the only actions.

**`sessionFiles.showSessions` goes to the view** when it is enabled and to the pick otherwise. The status bar item and the notifications use that command, so they need no change. `orphanRows()` loses its filter by state.

## Risks / Trade-offs

- [Many old sessions fill the view] → *Done* and *Stopped* start collapsed. Removing sessions comes with `complete-recovery`.
- [A folder reached by a link or a short Windows path counts as another project] → Compare after `realpath`, remembered per path.
- [Two views of the same state] → Both are drawn from the same registry event.
