## ADDED Requirements

### Requirement: R-150 Resuming the conversation
Recovery SHALL offer to continue the old conversation in a new session. The user enters the first prompt, because Claude Code can resume in the background only with one. The conversation is found by the short id at the start of its file name (R-203), and otherwise picked from the conversations of the folder. The file gets the id of the new session.

#### Scenario: Conversation still exists
- **WHEN** a session was removed and the user chooses to resume and enters a prompt
- **THEN** a new session continues with the earlier conversation, and the file holds its id

### Requirement: R-150 Restarting a resumed session
Restarting a session that was resumed starts it without the earlier conversation. The restart dialog MUST say so.

#### Scenario: Restart
- **WHEN** a user restarts a resumed session
- **THEN** the dialog warns that the earlier conversation is not loaded again

### Requirement: R-142 Removing the session itself
Deleting SHALL also offer to remove the session from Claude Code. The user MUST be told, before confirming, that this removes the worktree of the session too.

#### Scenario: Remove
- **WHEN** a user confirms removing the session
- **THEN** Claude Code no longer lists it and the file is deleted
