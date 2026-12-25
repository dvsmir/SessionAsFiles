## ADDED Requirements

### Requirement: R-231 Tracked session files
When a user opens or creates a session file and git tracks session files in that repository, the system SHALL say once per workspace that their ids mean nothing on another computer. Without git nothing is said.

#### Scenario: Committed file
- **WHEN** a repository contains a committed session file and a user opens a session in it
- **THEN** one notification says so
