# Tasks

## 1. The time of the last change

- [x] 1.1 Spike S-18: watch `timeline.jsonl` while a session works, asks, is answered, finishes, is stopped, crashes and is restarted, on the host and in a sandbox. Record it with the measurements of the design in `.spikes/S-18.md` and `docs/cli-contract.md`. Verify that the rules of the design hold, or change the design first
- [x] 1.2 Add the pure function that finds the last change in the end of that file. Verify with unit tests: one run, several, a cut first line, unreadable lines, an empty file (R-311)
- [x] 1.3 Read it in `Tier2` for listed rows, and in the listing script for sandboxes. Verify with a unit test of the script's output and with a test that an unchanged file is not read again

## 2. The list

- [x] 2.1 Replace the groups in `src/core/sessionTree.ts` with the two orders. Verify with unit tests: latest change first, never started last, equal times, names with numbers, other projects (R-310, R-314)
- [x] 2.2 Reduce the row to icon, name, folder and time, and move the rest to the tooltip and the text for screen readers. Verify with unit tests: file in the workspace folder, moved file, no file, no detail (R-311)
- [x] 2.3 Add the shapes for `symbols`. Verify with a unit test that the four states differ (R-311, R-900)
- [x] 2.4 Add the setting `sessionFiles.tree.sortBy` and the button. Verify with an integration test that the button changes the order and the setting (R-310)

## 3. The number

- [x] 3.1 Count the sessions that need input. Verify with unit tests: every state, two files for one session, no file, another project (R-315)
- [x] 3.2 Show the number in the title and as the marker, also while the view is collapsed. Verify with an integration test: asks, seen, answered, finished, and still one listing per poll (R-315, R-803)

## 4. Documentation and final check

- [x] 4.1 Update the README with a new screenshot and how to drag the view above *Outline*, `docs/architecture.md` and the CHANGELOG. Verify by dragging it in one window and opening another
- [x] 4.2 Look at the view in a light, a dark and a high contrast theme, at the usual and at the smallest width, with both styles, and in VS Code 1.90. Verify the text for screen readers
- [x] 4.3 Update from 0.4.1 in an open window with **Restart Extensions**. Verify that the view, the button and the order are right
- [x] 4.4 Run lint, unit and integration tests and verify that all pass
