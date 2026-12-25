# session-lifecycle Specification

## Purpose

Defines the actions on a session that exists: looking at its output, stopping, restarting, deleting and recovering it. Each one says what it will do, because some of them interrupt or lose work.

## Requirements

### Requirement: R-133 Stopping a session
`Sessions: Stop Session` SHALL ask for confirmation and then stop the session. The file and the conversation stay. A running session MUST NOT be stopped by the system in any other way than this command, deleting its file (R-142) or restarting it (R-153).

#### Scenario: Stop
- **WHEN** a user confirms stopping a session
- **THEN** the session is stopped, and opening the file later continues the conversation

### Requirement: R-142 Deleting a session file with the command
`Sessions: Delete Session…` SHALL move the file to the trash. For a session that has not ended it follows `sessionFiles.stopOnDelete`, and with `ask` it offers **Stop and delete** and **Delete file only**. Otherwise it asks for confirmation. The session stays in Claude Code's list.

#### Scenario: Delete the file only
- **WHEN** a user selects **Delete file only** for a working session
- **THEN** the file is in the trash and the session goes on working

#### Scenario: Cancel
- **WHEN** the user cancels
- **THEN** neither the file nor the session changes

### Requirement: R-150 Recovering a file whose session is gone
`Sessions: Recover Session…` SHALL offer to bind the file to a listed session with the same directory and name, to start a new session for the file, or to open the file as text. Notes in the file are kept.

#### Scenario: New session
- **WHEN** a user chooses to start a new session
- **THEN** the first line holds the new id and the rest of the file is unchanged

#### Scenario: Matching session exists
- **WHEN** Claude Code lists a session with the file's name and directory
- **THEN** the user can bind the file to it

### Requirement: R-151 Recovery needs the user
The system MUST NOT replace the id in a file by itself. A file whose session is not listed is shown as *job not found* and waits.

#### Scenario: Session removed outside VS Code
- **WHEN** a session is removed with `claude rm`
- **THEN** its file keeps the old id until the user recovers it

### Requirement: R-153 Restarting keeps the session
`Sessions: Restart Session` SHALL restart the session's process with the same id and conversation, so the file does not change. It is offered on session files, on the tab of an attached session, and in the Command Palette. On a tab it acts on the session of that tab.

#### Scenario: Restart from a tab that is not active
- **WHEN** a user restarts from the menu of one session's tab while another file is active
- **THEN** the session of that tab restarts

### Requirement: R-153 The restart dialog says what changes
Restarting MUST be confirmed. The dialog SHALL say that Claude Code's settings files are read again, that environment variables are not, and, when the session is working or waiting for an answer, that the current turn is interrupted.

#### Scenario: Working session
- **WHEN** a user restarts a working session
- **THEN** the dialog warns that the current turn is interrupted

### Requirement: R-153 The viewer during a restart
An attached terminal SHALL be detached before the restart and attached again after it. When the restart fails it is attached again too, unless Claude Code no longer lists the session. Then the error points to Recover Session. A listing that cannot be read is not proof that the session is gone.

#### Scenario: Restart fails
- **WHEN** the restart fails and the session is still listed
- **THEN** the terminal comes back and the user is told that the restart failed

### Requirement: R-202 Copying ids
The system SHALL offer to copy the job id and the conversation id of a session. The conversation id MUST NOT be stored in the file. It is read from the listing, or from Claude Code's record of the job when the session is not listed.

#### Scenario: Copy the conversation id
- **WHEN** a user copies the conversation id of a listed session
- **THEN** the clipboard holds its full UUID

### Requirement: R-402 Peeking at the output
`Sessions: Peek Session Output` SHALL open the session's recent output as text beside the current editor, at its end. For a waiting session the question is repeated there in full. Peeking does not disturb an attached terminal. It runs only when the user asks, because each use costs most of a second.

#### Scenario: Session at a question
- **WHEN** a user peeks at a session that waits for an answer
- **THEN** the text ends with the whole question

#### Scenario: Nothing to show
- **WHEN** Claude Code has no output for the session
- **THEN** the document says so and no error is shown
