# Design

## Context

`Dispatcher.confirmElevatedMode` (`src/flows/dispatch.ts`) asks about the permission mode and keeps the answer in `globalState`, one key per mode. Every start goes through `dispatchAndBind`: the first start, a new session from Recover, and Recreate here. `addDirs` goes to `buildDispatchArgs` as written in the settings. No shell is involved, so nobody expands `~`.

## Goals / Non-Goals

**Goals:**
- One question before a start that lists everything about the defaults that is not confirmed yet.
- What was confirmed is exactly what is passed.

**Non-Goals:**
- Asking about sessions that already run, or on a restart. They keep the flags they were started with.
- A list to look at or take back confirmations.

## Decisions

**Answers are kept in `workspaceState`**, under one key, `sessionFiles.confirmedDefaults`, as `{ modes: string[], dirs: string[] }`. VS Code already separates it by workspace. A key in `globalState` with the workspace's path in it would do the same by hand and would have to handle renamed folders. Old answers in `globalState` are not taken over, because they do not say which workspace they were for. The user is asked once more, and the three old keys are deleted.

**A pure function decides what to ask.** `src/core/confirmDefaults.ts` gets the mode, the directories, the workspace folders and the stored answers, and returns what is unconfirmed. The flow only shows the dialog and stores the result.

**Directories are resolved before they are compared, and the resolved path is what is passed.** `~` becomes the home folder, a relative path is taken from the session's folder, and `realpath` follows links, so a link inside the workspace that points to `~/.ssh` counts as outside. A directory that does not exist is compared by its resolved text. Passing the text from the settings instead would let the confirmed and the used directory differ.

**In a sandbox only directories that are shared with it count**, because the others are already left out by `planFor`. The check therefore runs on the host paths of the directories that will be passed.

**One modal dialog, not two.** The mode is in the message, the directories are listed below it. The choice is **Start with these settings** or cancel. Cancelling throws `ELEVATED_DEFAULTS`, as today, which leaves the file alone and shows Retry in the tab.

**One dialog at a time.** Several files can start together. Starts wait for the open question and then look at the stored answers again.

`sessionFiles.allowOutsideWorkspace` does not skip the question: it is about where a session works, not about what else it can read.

## Risks / Trade-offs

- [Users who confirmed a mode are asked again in each workspace] → That is the change. The CHANGELOG says so.
- [A directory is replaced by a link after it was confirmed] → The path is resolved at every start, so the new target is unconfirmed and is asked about.
- [Relative directories were resolved by Claude Code before] → It starts in the session's folder, so the result should be the same. The integration test checks the command line.
