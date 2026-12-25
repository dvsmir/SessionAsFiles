# Tasks

## 1. Measure

- [ ] 1.1 Spike S-15 with a separate `CLAUDE_CONFIG_DIR`: what the listing and `--bg` print when the supervisor was ended, hangs or cannot start, and how a background session without a sign-in fails. Verify that `.spikes/S-15.md` and `docs/cli-contract.md` have the results and that `claude daemon status` of the user's own supervisor shows the same process as before
- [ ] 1.2 Settle the rule for `SUPERVISOR_UNREACHABLE` in `design.md`, or remove the code and its requirement. Verify with `openspec validate report-environment-problems --strict`

## 2. One environment

- [ ] 2.1 Move `mergeEnv` to `src/core/env.ts` and compare names without case on Windows. Verify with unit tests (R-702): `Path` and `PATH`, removed names, `${env:…}`, other variables
- [ ] 2.2 Pass the environment to every call of `claude` and `sbx` and to `Tier2`, and build it again when settings change. Verify with an integration test that sets a variable in `terminal.integrated.env` and reads it from a stub executable
- [ ] 2.3 Verify with a unit test that no value from the environment gets into the log

## 3. What this Claude Code can do

- [ ] 3.1 Tell a disabled listing from a missing one, with the measured texts as test data. Verify with unit tests (R-714)
- [ ] 3.2 Check before the first start and remember a successful listing. Verify with a stub executable that an old version is named before a session is started, and that no second probe runs

## 4. Failures with a cause

- [ ] 4.1 Add the fix `doctor`. Verify with the unit tests for remedies and with a start that fails with an unknown text (R-114, R-504)
- [ ] 4.2 Recognise the old environment by the rule in the design. Verify with unit tests (R-503): other session in the folder, none, in another folder, parked, sandboxed
- [ ] 4.3 Pass the error code from the poller to the status bar and word it there. Verify with unit tests (R-321) and by hand with a wrong `sessionFiles.executablePath`: the warning appears, and goes away after the setting is corrected, without a reload

## 5. The setting for watching

- [ ] 5.1 Start and stop the watcher with `sessionFiles.poll.useInternalFastPath` and when the configuration folder changes. Verify with a test on a temporary folder (R-802) that a change causes a poll only while the setting is on

## 6. Documentation and final check

- [ ] 6.1 Update the error table in `docs/architecture.md`, the README on environment variables, and the CHANGELOG. Verify that no code in the table is marked as not raised unless that is still so
- [ ] 6.2 Run lint, unit and integration tests and verify that all pass
