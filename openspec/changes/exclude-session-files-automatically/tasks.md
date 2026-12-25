# Tasks

- [x] 1.1 Find the right exclude file and ask git whether the file is ignored. Verify with unit tests against real git: new repository, `.gitignore`, worktree, no repository, no git, file without a last newline, second session file (R-230)
- [x] 1.2 Make `always` the default. Verify with an integration test that importing a session into a repository changes the exclude file, asks nothing and leaves the working tree clean
- [x] 1.3 Update README, the description of the setting, CHANGELOG and this repository's `.gitignore`. Verify that git still ignores `Dev.session` here
- [x] 1.4 Run lint, unit and integration tests and verify that all pass
