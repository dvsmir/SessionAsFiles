## MODIFIED Requirements

### Requirement: R-811 No cost without sessions
While no file names a session and the sessions view is not visible, the system MUST NOT start Claude Code to read states. While no file names a session it MUST NOT show the status bar item.

#### Scenario: Only empty session files
- **WHEN** a workspace has one session file that never started and the sessions view is hidden or collapsed
- **THEN** no process is started until the user opens it

#### Scenario: View opened
- **WHEN** no file names a session and the user expands the sessions view
- **THEN** the sessions are listed, so that those without a file can be shown
