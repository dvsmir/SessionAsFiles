# Design

## Context

- Opening goes through `SessionEditorProvider.run`, which calls `AttachmentManager.open` for every file with an id. Once the terminal exists, the tab is closed, so a failure after that has no surface of its own.
- `Lifecycle.recover` offers binding, a new session, and opening as text.
- Facts are in `docs/cli-contract.md` I-9 and §7, measured in S-14: a removed session resumes with its old id and without a prompt, an unknown conversation is accepted silently, and `claude attach` with an unknown id exits 1.

## Goals / Non-Goals

**Goals:**
- No additional wait when an ordinary session is opened.
- Continuing works whether Claude Code keeps the id or gives a new one.

**Non-Goals:**
- Continuing conversations of sandboxed sessions. Their files are inside the sandbox, and resuming there is not measured.
- Browsing all conversations. Claude Code has `--resume` for that.
- Removing a session after its file was deleted in the Explorer. The question there stays about stopping.

## Decisions

**The registry answers first, a fresh listing only confirms a loss.** When the last poll has a row for the id, the file attaches at once. Only without a row does `run` call `ClaudeCli.listingFor([id])`, about 0.4 s. A fresh listing on every open would cost that each time, to find something rare. When the listing fails, it attaches as today (R-502). For a sandbox that does not run, an absent row proves nothing, so it attaches as well.

**The tab shows the loss, and Recover is a button there.** The tab says that the session was not found, with **Recover…**, **Retry** and **Open as text**. The button runs `sessionFiles.recover` and, when the file has a listed session afterwards, starts a normal attempt. The provider does not get `Lifecycle` as a dependency, since `Lifecycle` already uses the provider.

**A failed attach is recognised by its exit code and time.** A terminal that ends by itself with a code other than 0 within 10 s of its creation has failed. Detaching, being taken over and closing the tab all give 0 or no code (V-9), so they stay silent. By then the tab is gone, so the result is a notification with `ATTACH_FAILED`, a fresh poll, and **Recover…** when the session is not listed or **Try again** when it is. Reading the terminal's text is not possible with the stable API and would break R-712.

**Continuing is one more start with `--resume`.** `buildDispatchArgs` gets an optional conversation UUID, checked with `isUuid`. `Dispatcher.redispatch` passes it on, so trust, directories, confirmations and finding the row work as for every start. No prompt is sent. `bind` writes the id that the listing shows, and does nothing when it is the old one.

**Only conversations that exist are offered**, because Claude Code accepts any UUID and would open an empty session. The search looks for `<id>*.jsonl` in the folder's conversation directory, then in the others, since the file may have been moved. If there is none, the pick lists the folder's conversations, newest first, without those of listed sessions: resuming one of these makes a copy.

**Titles are read from the first 64 KB** of a conversation file (`custom-title`, `ai-title`), only for this list. Without a title the row shows date and UUID.

**Removing is a third choice in the existing dialog**: detach, `claude rm`, and only after exit code 0 the file goes to the trash. On a refusal the file stays, and the reason is shown in Claude Code's words in the log and as a short sentence in the error. The flags that force a removal are never passed. The user can run the command that Claude Code prints. With `stopOnDelete` set to `stop` or `keep`, a running session is deleted without a question as today, so removal is not offered there.

## Risks / Trade-offs

- [Older versions of Claude Code give a new id and may lose the conversation on restart (S-4)] → The new id is written like any other. No text promises what a restart does with it.
- [VS Code shows its own message when a terminal ends with an error code] → Two messages at worst. The integration test looks at what is on screen, and the text is chosen to fit.
- [A conversation is in use in an interactive `claude`] → Claude Code decides what happens. Not measured; task 3.1 tries it.
- [The wording of refusals changes] → Only the exit code is used for decisions.
