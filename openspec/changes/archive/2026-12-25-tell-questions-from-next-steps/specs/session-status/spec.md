## MODIFIED Requirements

### Requirement: R-305 Needs input only with evidence
The system MUST NOT show *needs input* only because a session is `blocked`. It needs one of: `status` is `waiting` or `waitingFor` has a text in the listing, or, for a session with a process, a `needs` text in Claude Code's record of the job that is neither its "send a prompt to start" nor a question about next steps.

#### Scenario: Idle after an answer
- **WHEN** a session is `blocked`, has been prompted, and nothing says what it waits for
- **THEN** its state is *idle*

#### Scenario: Permission question
- **WHEN** the job's record says `needs: Run npm install?`
- **THEN** the state is *needs input*

### Requirement: R-305 First evidence in the listing is logged
The first time a session of the window is listed with `waiting` or `waitingFor`, the system SHALL log the values at debug level.

#### Scenario: Newer Claude Code
- **WHEN** a background row has `waitingFor`
- **THEN** the state is *needs input* and the log records the values

## ADDED Requirements

### Requirement: R-305 A question about next steps is an ending
A `blocked` session that has ended its turn, and only asks what to do next, SHALL be *done*. Claude Code's record has that question as `needsAsk`. When the listing also says `waiting` or has a `waitingFor`, the session *needs input*.

#### Scenario: Asks what to do next
- **WHEN** a session has finished its task and its last message asks "Do you want me to commit this?"
- **THEN** its state is *done*, and at the default level no notification appears

#### Scenario: Has to be submitted
- **WHEN** a session shows a question dialog, asks for a permission, or has a plan to approve
- **THEN** its state is *needs input*

#### Scenario: Its process is parked
- **WHEN** Claude Code ends the idle process of a session that asked about next steps
- **THEN** its state is still *done*
