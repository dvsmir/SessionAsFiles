# Spec Delta

## MODIFIED Requirements

### Requirement: R-230 Keeping session files out of git
When a user creates a session file in a git repository and git does not ignore it yet, the system SHALL add `*.session` to the repository's local exclude file, `info/exclude`, without a question. In a worktree that is the file of the main repository. It MUST NOT change `.gitignore`. `sessionFiles.gitExclude` can be `always` (the default), `ask`, which offers it once per workspace, or `never`. The new session does not wait for it.

#### Scenario: First session file
- **WHEN** a user creates a session file in a repository
- **THEN** git does not show it as new, no tracked file changes, and nothing was asked

#### Scenario: Already ignored
- **WHEN** `.gitignore` or the user's global list already covers the file
- **THEN** nothing is written

#### Scenario: Worktree
- **WHEN** a user creates a session file in a git worktree
- **THEN** git does not show it as new there

#### Scenario: User accepts
- **WHEN** the setting is `ask` and a user accepts the offer
- **THEN** git ignores session files in this clone, and no tracked file changes

#### Scenario: Notification ignored
- **WHEN** the setting is `ask` and the user does not answer
- **THEN** the new session opens all the same
