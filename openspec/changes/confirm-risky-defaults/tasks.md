# Tasks

## 1. Decide what needs a confirmation

- [ ] 1.1 Add `src/core/confirmDefaults.ts` with the comparison of mode and resolved directories against the workspace folders and the stored answers. Verify with unit tests (R-622, R-623): elevated and normal modes, inside, outside, nested and similarly named folders, different case on Windows, already confirmed
- [ ] 1.2 Resolve `addDirs` in the flow (`~`, relative to the session's folder, `realpath`, missing directory) and pass the resolved paths to `buildDispatchArgs`. Verify with unit tests on a temporary folder with a link that leaves the workspace

## 2. Ask

- [ ] 2.1 Replace `confirmElevatedMode` by one modal dialog for mode and directories, with the answers in `workspaceState`, and delete the old `globalState` keys. Verify with an integration test with a stubbed dialog: asked once, not again, asked again for another directory
- [ ] 2.2 Let concurrent starts share the open question. Verify with a test that starts two files at once and counts the dialogs
- [ ] 2.3 Verify with an integration test that cancelling starts no session, leaves the file unchanged and shows the error with Retry
- [ ] 2.4 Verify by a test of the planned command line that a sandboxed session asks only about directories that are shared with its sandbox

## 3. Documentation and final check

- [ ] 3.1 Update the descriptions of `sessionFiles.defaults` in `package.nls.json`, the rows on `ELEVATED_DEFAULTS` in `docs/architecture.md`, and the CHANGELOG. Verify that they say "once per workspace" and name the directories
- [ ] 3.2 Run lint, unit and integration tests and verify that all pass
