## ADDED Requirements

### Requirement: R-113 One start per file across windows
While one window starts a session for a file, another window MUST NOT start one for the same file. It waits and then attaches as R-161 says.

#### Scenario: Two windows
- **WHEN** the same empty session file is opened in two windows at the same time
- **THEN** one session exists afterwards
