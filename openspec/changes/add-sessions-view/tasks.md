# Tasks

## 1. The model

- [ ] 1.1 Add `src/core/sessionTree.ts` with groups, order, texts and the words for `contextValue`. Verify with unit tests (R-310, R-311): every state has a group, order in a group, no detail, session without a file, sandboxed session
- [ ] 1.2 Return all sessions without a file from `SessionRegistry.orphanRows()`, and those of other projects separately, compared by real path. Verify with unit tests of the pure part (R-312, R-314)

## 2. The view

- [ ] 2.1 Contribute the view and the settings `sessionFiles.tree.enabled` and `sessionFiles.tree.showOtherProjects`, with texts in `package.nls.json`, and set `sessionFiles.active` on start. Verify with an integration test that the view exists, and that the extension stays inactive in a workspace without session files (R-810)
- [ ] 2.2 Add the provider with icons, descriptions, stable ids and accessible labels, updated from the registry's event. Verify with an integration test that reads the provider's rows for a fixture workspace, and a unit test that each state has the colour of its dot
- [ ] 2.3 Read details for listed rows while the view is visible. Verify with a test that counts processes: one listing per poll however many rows there are (R-803)
- [ ] 2.4 Poll while the view is visible, also without a file that names a session. Verify with tests of the poller for visible and hidden (R-811)

## 3. Actions

- [ ] 3.1 Let the commands accept nodes, and peek, stop and copy also nodes without a file. Verify with integration tests that a node acts on its own session while another one is active, and that an invalid id is refused (R-313, R-613)
- [ ] 3.2 Add the menus with conditions on `contextValue`. Verify with a unit test that checks the manifest's conditions against the words of each kind of row
- [ ] 3.3 Add **Import Session to File…**. Verify with an integration test: `claude --bg` in the workspace, import, open, and find the same id attached (R-312)
- [ ] 3.4 Send `sessionFiles.showSessions` to the view when it is enabled. Verify with integration tests for both values of the setting (R-320)

## 4. Documentation and final check

- [ ] 4.1 Describe the view, its settings and importing in the README with a screenshot, update `docs/architecture.md`, `docs/product.md` (roadmap) and the CHANGELOG. Verify that the comment on `orphanRows` no longer calls it proposed
- [ ] 4.2 Look at the view in a light, a dark and a high contrast theme and with a screen reader's text (Developer: Inspect Accessibility). Verify that each state is told without its colour
- [ ] 4.3 Run lint, unit and integration tests and verify that all pass
