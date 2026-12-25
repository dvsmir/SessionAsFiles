# Tasks

## 1. One start per file

- [ ] 1.1 Add the start lock with exclusive creation, token check and removal of a lock left behind. Verify with unit tests on a temporary folder (R-113): two takers, holder gone, too old, two cleaners at once
- [ ] 1.2 Use it in `Dispatcher` after the confirmations, read the file again under the lock, and wait for the other window. Verify with a test with two dispatchers on one file and a fake start: one start, both end with the same id
- [ ] 1.3 Show the waiting in the tab and stop it when the tab closes. Verify with an integration test in which a lock of another live process is held and then released

## 2. The notes

- [ ] 2.1 Leave a note alone when another live window owns it, on renewing and on deleting. Verify with unit tests (R-164)
- [ ] 2.2 Offer **Peek at output** as the default of the takeover question. Verify with an integration test with a note of another live process: each of the three answers does what R-161 says
- [ ] 2.3 Explain a lost view with **Attach here again**. Verify with an integration test that replaces the note and ends the terminal: a message appears, and none after a detach, a closed tab or a restart (R-165)

## 3. Two files with the same session

- [ ] 3.1 Compute conflicts in `src/core/` and keep them on the registry's entries. Verify with unit tests (R-163): two and three files, short ids, sandboxed ids, one file removed
- [ ] 3.2 Show badge and tooltip. Verify with unit tests of the order against questions and endings at each level
- [ ] 3.3 Offer a session of its own or another session, with a fitting title in Recover. Verify with an integration test that copies a file and accepts: two files with two ids, the first one unchanged

## 4. Documentation and final check

- [ ] 4.1 Update `docs/architecture.md` (§3 creation, §7 lost views, the start lock), the README and the CHANGELOG. Verify that the note about "two windows can" in §3 is gone
- [ ] 4.2 Try it by hand with two windows on one folder: open one empty file in both at once, and take a session over in each direction. Verify that one session exists and each lost view is explained
- [ ] 4.3 Run lint, unit and integration tests and verify that all pass
