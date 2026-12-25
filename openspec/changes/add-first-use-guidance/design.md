# Design

## Context

- `AttachmentManager.handleClosed` sees every terminal that ends. Only a closing window is certain (`TerminalExitReason.Shutdown`); closing the tab, detaching and being taken over look alike (V-9).
- `Lifecycle.createFile` throws `FILE_CONFLICT` when the name is taken.
- `flows/gitExclude.ts` finds the git folder but never runs git.
- About twenty messages in `SessionError` are plain English strings.

## Goals / Non-Goals

**Goals:**
- Each hint appears once, and never when it would be wrong.

**Non-Goals:**
- A walkthrough or a welcome page.
- Translations. This makes them possible; the extension still ships in English.

## Decisions

**The manager reports a closed view, a small component decides.** `AttachmentManager` gets the event `onDidLoseView` with session and cause: `own` for detach, restart and delete, `shutdown`, or `other`. `src/ui/firstClose.ts` waits one second after `other` and then looks: the session must still be listed and not ended, and it must not be attached again. When the window is closing, the extension host is gone before the second is over. If `coordinate-windows` is built, its message about a lost view comes first, and this one is left out.

"Once per workspace" is in `workspaceState` and is set when the notification is shown, not when it is answered. **Don't show again** is in `globalState` and is valid everywhere. **Show Sessions** runs `sessionFiles.showSessions`. For a sandboxed session the text says that it goes on while VS Code is open, because it stops with VS Code (R-655).

**Git answers which files are tracked**, not the extension. The path to git comes from VS Code's built-in git extension (`getAPI(1).git.path`), so it is absolute (R-611) and the same git that the user sees. The call is `git ls-files -z -- *.session` in the repository, through `runProcess`, with `core.fsmonitor` off so that it starts no other program. Reading `.git/index` directly would avoid the process, but means maintaining a parser for four index versions. Without the git extension nothing is checked.

It runs after a session was opened or created, once per workspace, and does not delay it. Not at the start, because starting must not run a program (R-811). The notification names up to three files and has one button, which opens the README's paragraph on git. The extension does not change what git tracks.

**A taken name is a small dialog, then the same input box again.** **Open "audit"** opens the existing file, **Enter another name** shows the input box with the name in it. Checking while the user types would only allow refusing, not opening. `FILE_CONFLICT` stays for a file that appears between the check and the creation.

**Messages are translated where they are created**, with `vscode.l10n.t` and placeholders, so that the error carries the finished text. `src/core` stays free of `vscode`. A unit test reads the sources and fails when a `SessionError` gets a plain string, apart from messages that only programmers see, which are listed in the test.

**README facts go where the question comes up**, not into a list at the end: conversations and directories in the part on files, the screen reader in a part on accessibility, the affiliation next to the licence. `--ax-screen-reader` is in `claude --help` of 2.1.358.

## Risks / Trade-offs

- [A viewer that was detached with Ctrl+Z also gets the hint] → It is just as true there.
- [The test for messages looks at source text and can be fooled] → It uses the TypeScript parser, which is already a development dependency.
- [Git takes long in a very large repository] → `ls-files` reads the index only. The call has a limit of 10 s, and nothing is said when it is exceeded.
