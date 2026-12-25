# Design

## Context

- `AttachLocks` keeps one note per attached session in `globalStorage/attach-locks`, renewed every 5 s, with the process id of the window. All windows of one VS Code profile share that folder.
- `Dispatcher.inFlight` guards a start inside one window only.
- `AttachmentManager.create` asks before it takes a session over. The window that loses the session deletes the note when its terminal closes, although the note may already belong to the other window.
- `SessionRegistry.warnAboutDuplicates` writes duplicates to the log.

## Goals / Non-Goals

**Goals:**
- One session per file, however many windows open it.
- Nobody is left with a view that disappeared without a word, when the other side is a window with this extension.

**Non-Goals:**
- Windows of another VS Code installation, profile or computer. They do not share the folder.
- Noticing a session that is attached in a plain terminal.

## Decisions

**A start is guarded by a file that only one window can create.** `globalStorage/start-locks/<hash of the file's URI>.json` is created with Node's `wx` flag, which fails when it exists. VS Code's own file API has no such call. The file holds the process id, a random token and the time. It is separate from the attach notes, because those are hints (R-164) and this one decides something.

The order in `dispatchAndBind` is: ask what has to be confirmed, take the lock, read the session file again, and start only when it still has no id. Taking the lock before the questions would block the other window while a dialog is open. A recovery replaces an id on purpose, so there the check is that the id is still the old one.

**The other window waits and looks at the file** every 500 ms. An id in the file ends the wait, and the file is attached as usual, with the question of R-161 when the first window has it. When the lock disappears without an id, the start failed there, and this window tries itself. The tab says that another window is starting the session. Closing the tab ends the wait.

**A lock left behind** is one whose process is gone, or one older than 5 minutes: a start takes at most about 2 minutes. It is removed, and after creating the new lock the window reads it back and goes on only when its own token is in there, so two windows that clean up at once do not both start.

**The takeover question gets peek as its default.** `AttachmentManager.create` offers **Peek at output**, **Take over here** and cancel. Peek runs the existing command `sessionFiles.peekLogs` and ends the attempt like a cancellation. The manager does not need `Lifecycle` for it.

**The window that has the session owns the note.** Renewing and deleting first read the note. When it belongs to another live window, it is left alone. That is needed for the next point, and it fixes the deletion described above.

**A lost view is recognised by the note.** When a terminal ends that this window did not end itself, and the window is not closing, the note is read at once and again after 6 s, one renewal later. When another window has it by then, an information message says so, with **Attach here again**. That leads to the question of R-161, so it cannot become a silent back and forth.

**Conflicts are computed, not remembered.** A pure function groups the entries by session, with short ids matched by `idMatches`, and marks all but the oldest file. Age is the creation time from `stat`, then the path. The registry calls it whenever a file is read or forgotten, so the mark goes away with its cause. The badge is `=` with a tooltip that names the other file, shown at the levels `progress` and `all` unless a question or an unread ending wants the badge.

**The offer is one notification per pair of files and window**: **New Session for "x"** and **Choose Session…**. The first is a `redispatch`, the second is Recover. Recover also gets a title that fits a conflict, because "was not found" would be wrong there.

## Risks / Trade-offs

- [A process id is reused after a restart] → The age limit frees the lock after 5 minutes.
- [Some file systems copy the creation time, or do not have one] → The path decides. A wrong choice only marks the other of the two files, and nothing is changed.
- [The other window renews its note late] → No message appears, as today. It is never a wrong one, because the note must belong to another live window.
