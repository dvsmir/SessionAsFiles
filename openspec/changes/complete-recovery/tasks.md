# Tasks

## 1. Opening a file whose session is gone

- [ ] 1.1 Check for a missing session in `SessionEditorProvider.run`, with the registry first and one fresh listing after that. Put the decision into a pure function and verify it with unit tests (R-101): listed, not listed, listing failed, sandbox stopped
- [ ] 1.2 Show the loss in the tab with **Recover…**, **Retry** and **Open as text**, and go on by itself after a recovery. Verify with an integration test: start a session, remove it with `claude rm`, open the file, and find no new terminal

## 2. A failed attach

- [ ] 2.1 Recognise an attach that ended by itself with an error code within 10 s. Verify with unit tests (R-123) that detach, takeover, a closed tab and a closing window do not count
- [ ] 2.2 Report `ATTACH_FAILED` with **Recover…** or **Try again** and trigger a poll. Verify with an integration test that attaches to an id that does not exist, and note in `docs/cli-contract.md` what VS Code itself shows

## 3. Continuing a conversation

- [ ] 3.1 Measure `--resume` for a conversation that is open in an interactive `claude`, and the refusal of `claude rm` with unpushed commits in a worktree. Verify that the results are in `.spikes/S-14.md` and `docs/cli-contract.md`
- [ ] 3.2 Add the conversation UUID to `buildDispatchArgs` and `Dispatcher`. Verify with unit tests (R-150) that only a UUID is accepted and that no prompt is ever added
- [ ] 3.3 Find conversations by id and by folder, read titles, and leave out those in use. Verify with unit tests on a temporary configuration folder (R-203, R-711): moved file, no title, unreadable file, nothing found
- [ ] 3.4 Offer continuing in `Lifecycle.recover` for sessions on the host. Verify with an integration test: start with a prompt, remove, continue, and find the same conversation file and the listed id in the session file

## 4. Removing the session

- [ ] 4.1 Offer removal in `Lifecycle.deleteSession` for running and ended sessions, with the text about worktree and conversation. Verify with an integration test that the session is not listed and the file is gone (R-142)
- [ ] 4.2 Keep the file when `claude rm` refuses. Verify with a test that a non-zero exit leaves the file and shows the reason

## 5. Documentation and final check

- [ ] 5.1 Update the README (recovering, deleting), `docs/architecture.md` (recovery, `ATTACH_FAILED`) and the CHANGELOG. Verify that no text still says that recovery only starts new sessions
- [ ] 5.2 Run lint, unit and integration tests and verify that all pass and that no session of the tests is left in `claude agents`
