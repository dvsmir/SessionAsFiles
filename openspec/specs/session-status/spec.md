# session-status Specification

## Purpose

Defines the states a session can be in and how they are derived from what Claude Code reports. The rule behind all of it: a state that is not certain is shown neutrally, because a false alarm on every idle session is worse than a missed one.

## Requirements

### Requirement: R-304 The state comes from the listing
The system SHALL derive the state of a session from its row in `claude agents --json --all` and a few facts of its own. `working`, `done`, `failed` and `stopped` are taken as reported. `blocked` becomes *needs input* (R-305), *awaiting first prompt* (R-302) or, without evidence for either, *idle*. The derivation is a pure function that has a result for every input.

#### Scenario: Blocked without evidence
- **WHEN** a session that was prompted before is `blocked` and nothing says why
- **THEN** its state is *idle*

#### Scenario: Same input, same state
- **WHEN** the same row and facts are given twice
- **THEN** the state is the same

### Requirement: R-304 States without a row
A file that names no session SHALL be *not started*. A file that names a session that is not in the listing is *job not found*.

#### Scenario: Session was removed
- **WHEN** Claude Code no longer lists the session of a file
- **THEN** the file is shown as *job not found*

### Requirement: R-302 A new session raises no alarm
Claude Code reports a session that never got a prompt as `blocked`. The system MUST show it as *awaiting first prompt*, recognised by the missing conversation file, and not as needing input.

#### Scenario: Session just created
- **WHEN** a session was started and nobody has typed in it
- **THEN** its state is *awaiting first prompt*

### Requirement: R-303 A missing process is not a state
The system SHALL treat a missing process id as an extra mark on the state (R-136), never as a state of its own, and MUST NOT say that the process died. The id is also missing in the first seconds of every session.

#### Scenario: First seconds
- **WHEN** a session is listed as working without a process id
- **THEN** its state is *working*

### Requirement: R-305 Needs input only with evidence
The system MUST NOT show *needs input* only because a session is `blocked`. It needs one of: `status` is `waiting` or `waitingFor` has a text in the listing, or, for a session with a process, a `needs` text in Claude Code's record of the job that is not its "send a prompt to start".

#### Scenario: Idle after an answer
- **WHEN** a session is `blocked`, has been prompted, and nothing says what it waits for
- **THEN** its state is *idle*

#### Scenario: Permission question
- **WHEN** the job's record says `needs: Run npm install?`
- **THEN** the state is *needs input*

### Requirement: R-305 First evidence in the listing is logged
Claude Code has not been seen to report `waiting` or `waitingFor` for a background session. When it does, the system SHALL log it at debug level.

#### Scenario: Newer Claude Code
- **WHEN** a background row has `waitingFor`
- **THEN** the state is *needs input* and the log records the values

### Requirement: R-152 A session without a conversation is normal
The system MUST accept that a session that was never prompted has no conversation file.

#### Scenario: No file
- **WHEN** the conversation file of a session does not exist
- **THEN** no error is reported

### Requirement: R-713 Unknown values are neutral
When Claude Code reports a value the system does not know, it SHALL show *unrecognised state*. It MUST NOT fail or show the session as failed.

#### Scenario: New state in a later version
- **WHEN** a session is listed with `state: hibernating`
- **THEN** it is shown as unrecognised and the other sessions are shown as usual

### Requirement: R-163 Two files with the same session
The system SHALL accept two files that name the same session, show the same state on both, and note the files in the log once. It MUST NOT change either file.

#### Scenario: Copied file
- **WHEN** a user copies a session file
- **THEN** both files show the session's state and the log names them
