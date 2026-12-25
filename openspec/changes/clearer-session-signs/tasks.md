# Tasks

## 1. Try what S-16 left open

- [x] 1.1 With the test copy of VS Code, try the matching rules with closing, reordering, splitting and moving tabs (also from the panel and to another window) and with **Restart Extension Host**. Verify that `.spikes/S-16.md` has the results and that `design.md` still fits them
- [x] 1.2 Look at the signs in light and high-contrast themes, with two other icon themes, and in VS Code 1.90. Verify with screenshots, and settle the values of `sessionFiles.needsInputForeground`

## 2. Signs in the Explorer

- [x] 2.1 Put both styles and the single colour into `src/core/presentation.ts`, and drop the muting of parked sessions. Verify with unit tests (R-300, R-306, R-900, R-136): signs per state and style, only needs input has a colour, words for every state
- [x] 2.2 Keep questions after they were seen, for files and folders. Verify with unit tests (R-307, R-301) that the background of the status bar still goes away (R-320)
- [x] 2.3 Contribute the setting `sessionFiles.decorations.style` and the colour, with texts in `package.nls.json`, and colour folder names for a question only. Verify with a unit test on the manifest and an integration test that changes the setting without a reload (R-410)
- [x] 2.4 Contribute the language with its icons and include them in the package. Verify that `npx vsce ls --no-dependencies` lists them, and by a screenshot of a file that never started (R-308)
- [x] 2.5 Register the provider again after git. Verify by a screenshot of a test repository with a changed, a new and an ignored session file, and with a test that nothing fails without the git extension (R-306)

## 3. State in the tab

- [x] 3.1 Add `src/core/tabMatch.ts`. Verify with unit tests (R-309): one new tab, several new tabs, reload, terminals in the panel, different counts, contradiction, ambiguous names, moved terminals
- [x] 3.2 Add `src/ui/terminalTabs.ts` to the provider. Verify with an integration test that the provider is asked about the tabs and gives each the badge of its own file, before and after a change of state
- [x] 3.3 Verify by hand with three real sessions that the right tabs change when one asks, one finishes and one is restarted, and again after a reload and a restart of VS Code

## 4. Documentation and final check

- [x] 4.1 Update the README (signs, settings, the paragraph that says that tabs cannot show a state) with a screenshot, `docs/architecture.md` §5, the decisions in `docs/product.md`, and the CHANGELOG. Verify with a search that no text still names the old signs as the default
- [x] 4.2 Update the purpose of the specs `explorer-badges` and `status-bar`, which mention the weak dot and the missing tab state. Verify with `openspec validate --all --strict`
- [x] 4.3 Run lint, unit and integration tests and verify that all pass
