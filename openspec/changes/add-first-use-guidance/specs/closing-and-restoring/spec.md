## ADDED Requirements

### Requirement: R-131 The first closed tab is explained
When a user closes the tab of a running session for the first time in a workspace, the system SHALL say that the session goes on in the background, with **Show Sessions** and **Don't show again**. It MUST NOT appear when the window is closing.

#### Scenario: First closed tab
- **WHEN** a user closes the tab of `fix-auth` for the first time
- **THEN** a notification says that `fix-auth` is still running in the background

#### Scenario: Session in a sandbox
- **WHEN** the first closed tab belongs to a session in a Docker sandbox
- **THEN** the notification says that it goes on while VS Code is open

#### Scenario: Later
- **WHEN** the user closes another tab in the same workspace
- **THEN** nothing appears
