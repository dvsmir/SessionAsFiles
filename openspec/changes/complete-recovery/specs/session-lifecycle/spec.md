## ADDED Requirements

### Requirement: R-150 Continuing the old conversation
For a session on the host, recovery SHALL offer to continue the old conversation when Claude Code still has it. It is found by the short id at the start of its file name (R-203). Otherwise the user can pick one of the folder's conversations that no listed session uses. The session opens without a prompt being sent, and the file holds the id that Claude Code lists.

#### Scenario: Conversation still exists
- **WHEN** a session was removed and the user chooses to continue its conversation
- **THEN** the session opens with the earlier conversation, and the file holds its id

#### Scenario: Conversation is gone
- **WHEN** Claude Code has no conversation for the id in the file
- **THEN** recovery does not offer to continue it, and no empty session is started in its place

## MODIFIED Requirements

### Requirement: R-142 Deleting a session file with the command
`Sessions: Delete Session…` SHALL move the file to the trash. For a session that has not ended it follows `sessionFiles.stopOnDelete`, and with `ask` it offers **Stop and delete** and **Delete file only**. Otherwise it asks for confirmation. Whenever it asks about a listed session, it also offers to remove the session from Claude Code's list, and says that this removes the session's worktree and keeps the conversation. The system MUST NOT force a removal that Claude Code refuses.

#### Scenario: Delete the file only
- **WHEN** a user selects **Delete file only** for a working session
- **THEN** the file is in the trash and the session goes on working

#### Scenario: Cancel
- **WHEN** the user cancels
- **THEN** neither the file nor the session changes

#### Scenario: Remove
- **WHEN** a user chooses to remove the session too
- **THEN** Claude Code no longer lists it and the file is in the trash

#### Scenario: Claude Code refuses
- **WHEN** `claude rm` refuses, for example because of unpushed commits
- **THEN** the file stays and the user sees the reason
