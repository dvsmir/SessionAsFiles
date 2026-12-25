# Tasks

## 1. The first closed tab

- [ ] 1.1 Add `onDidLoseView` with its cause to `AttachmentManager`. Verify with integration tests that detach, restart and delete report `own` and closing the tab reports `other`
- [ ] 1.2 Add `src/ui/firstClose.ts` with the conditions as a pure function. Verify with unit tests (R-131): ended session, attached again, second time, "Don't show again", sandboxed session
- [ ] 1.3 Show the notification. Verify with an integration test with stubbed notifications: one for the first closed tab, none for the second, and by hand that none appears when the window closes or reloads

## 2. Tracked session files

- [ ] 2.1 Ask git for tracked session files, with the path from VS Code's git extension. Verify with an integration test on a temporary repository (R-231): committed file, no repository, git extension disabled
- [ ] 2.2 Show the notification once per workspace after opening or creating. Verify with a test that starting the extension runs no process (R-811)

## 3. A name that is taken

- [ ] 3.1 Offer opening the file or another name in `Lifecycle.createFile`, also for sandboxed sessions. Verify with integration tests for both answers and for cancelling, and that the existing file has the same bytes as before (R-115)

## 4. Texts

- [ ] 4.1 Put all messages of `SessionError` through `vscode.l10n.t`. Verify with a unit test that reads the sources (R-904)
- [ ] 4.2 Add the README facts of R-119, R-642, R-723 and R-903, and a paragraph on session files and git. Verify each scenario of the `documentation` spec against the text, and `--ax-screen-reader` against `claude --help`

## 5. Final check

- [ ] 5.1 Add the CHANGELOG entry and update `docs/architecture.md` (§8 on R-131). Verify that the reasons for closing named there match the event
- [ ] 5.2 Run lint, unit and integration tests and verify that all pass
