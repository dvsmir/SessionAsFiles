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

## ADDED Requirements

### Requirement: R-165 A lost view is explained
When it can be detected that another viewer took a session over, the system SHALL say that the session was opened in another window and offer to attach again. It MUST NOT present this as an error.

#### Scenario: Taken over
- **WHEN** another window takes the session over
- **THEN** a message says so and offers to attach again
