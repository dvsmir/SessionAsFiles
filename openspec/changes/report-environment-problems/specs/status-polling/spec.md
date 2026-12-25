## MODIFIED Requirements

### Requirement: R-802 Changes are noticed early
Unless `sessionFiles.poll.useInternalFastPath` is off, the system SHALL watch Claude Code's `jobs` folder and poll 150 ms after a change, also in a window without the focus. The change itself says nothing about a state. When the folder cannot be watched, the timer alone is used and no error is shown.

#### Scenario: Session finishes
- **WHEN** a session on the host finishes
- **THEN** its badge changes within about a second

#### Scenario: Turned off
- **WHEN** the setting is off
- **THEN** the folder is not watched and only the timer causes polls
