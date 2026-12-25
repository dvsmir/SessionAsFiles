## MODIFIED Requirements

### Requirement: R-136 A parked session is not a failure
Claude Code ends the process of a session that has been idle for long and starts it again when needed. The system MUST NOT show this as a failure. The tooltip says that the process is parked and that opening the file resumes it.

#### Scenario: Idle for hours
- **WHEN** a session is listed without a process id
- **THEN** its state and its badge are unchanged, and the tooltip explains it

#### Scenario: First seconds
- **WHEN** a session is listed as working without a process id
- **THEN** its state is *working*
