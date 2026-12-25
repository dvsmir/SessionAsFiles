# file-operations Specification

## Purpose

Defines what happens to a session when its file is renamed, moved or deleted. The file and the session have separate lifetimes, and a file operation must never end work by surprise.

## Requirements

### Requirement: R-140 Renaming and moving a file
The session SHALL stay with the file when the file or a folder above it is renamed or moved in VS Code. An open terminal stays attached to it. The session itself is not affected and keeps its working directory.

#### Scenario: Rename while attached
- **WHEN** a user renames the file of an attached session
- **THEN** the terminal stays open, the session goes on, and opening the new file shows that terminal

#### Scenario: Folder renamed
- **WHEN** a user renames a folder that contains session files
- **THEN** each file keeps its session

### Requirement: R-140 A file that no longer sits where its session works
Claude Code cannot move a session to another directory. When the directory a session works in differs from the one its file stands for, the system SHALL say so, once until VS Code is restarted, and offer **Keep it there** and **Recreate here**. The tooltip names the real directory.

#### Scenario: Keep
- **WHEN** a user moves a file to another folder and selects **Keep it there**
- **THEN** the session goes on in the old directory

#### Scenario: Recreate
- **WHEN** the user selects **Recreate here**
- **THEN** a new session starts in the new directory, the file gets its id, and the old session keeps running

### Requirement: R-141 Claude Code's own name for a session stays as it was
Claude Code has no command to rename a session. The system MUST NOT try to rename one when its file is renamed. The file name is the name shown in VS Code.

#### Scenario: Rename
- **WHEN** a user renames `a.session` to `b.session`
- **THEN** VS Code shows `b`, and `claude agents` still shows `a`

### Requirement: R-142 Deleting a file does not stop its session unasked
When a session file is deleted in VS Code and its session has not ended, the system SHALL follow `sessionFiles.stopOnDelete`: `ask` (the default) offers to keep or stop it, `stop` stops it, `keep` leaves it running. A folder that is deleted counts for each session file in it.

#### Scenario: Default
- **WHEN** a user deletes the file of a running session
- **THEN** the user is asked, and without an answer the session keeps running

#### Scenario: Setting is stop
- **WHEN** the setting is `stop` and the file is deleted
- **THEN** the session is stopped

#### Scenario: Session has ended or never started
- **WHEN** the file belongs to no session, or to one that has ended
- **THEN** nothing is asked

### Requirement: R-142 No question without knowing
When it cannot be read whether the session still runs, the system MUST NOT ask about it and MUST leave it alone. With the setting `stop` it is stopped all the same.

#### Scenario: Listing fails
- **WHEN** a file is deleted, the setting is `ask` and `claude agents` fails
- **THEN** no question appears and the session is not stopped

### Requirement: R-143 Changes made outside VS Code
The system SHALL notice session files that are created, changed or deleted outside VS Code, both while it runs and when it starts. A file deleted this way MUST NOT stop its session.

#### Scenario: git clean
- **WHEN** `git clean` removes a session file
- **THEN** it disappears from the counts and badges, and its session keeps running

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
