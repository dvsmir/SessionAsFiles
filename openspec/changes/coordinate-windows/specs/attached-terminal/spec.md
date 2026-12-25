## MODIFIED Requirements

### Requirement: R-161 Taking a session over from another window
When another window is attached to the session, the system MUST ask before attaching. It offers to peek at the output, which is the default and disturbs nobody, or to take the session over. The question says that the other view ends and that the session keeps running.

#### Scenario: Peek
- **WHEN** the user accepts the default
- **THEN** the output is shown as text and the other window keeps the session

#### Scenario: User agrees
- **WHEN** the user selects **Take over here**
- **THEN** the session is attached here, the other window's terminal ends, and the session is not affected

#### Scenario: User cancels
- **WHEN** the user cancels
- **THEN** the other window keeps the session

### Requirement: R-164 The note is a hint, not a fact
Claude Code does not report who is attached. The system MUST NOT make anything but the question of R-161, automatic restoring and the message of R-165 depend on a note. A missing or unreadable note is not an error.

#### Scenario: Attached in a plain terminal
- **WHEN** a session is attached in a terminal outside VS Code and its file is opened
- **THEN** it attaches without a question

## ADDED Requirements

### Requirement: R-165 A lost view is explained
When an attached terminal ends and the note of another window says that it has the session now, the system SHALL say that the session was opened in another window and offer to attach again. It MUST NOT present this as an error.

#### Scenario: Taken over
- **WHEN** another window takes the session over
- **THEN** a message says so and offers to attach again

#### Scenario: Taken over by another program
- **WHEN** the session is attached in a terminal outside VS Code
- **THEN** the terminal here closes without a message
