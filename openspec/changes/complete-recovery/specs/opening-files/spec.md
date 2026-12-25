## ADDED Requirements

### Requirement: R-101 Opening a file whose session is gone
When Claude Code does not list the session of a file, opening the file SHALL offer recovery (R-150) instead of attaching. When the listing cannot be read, it attaches as usual.

#### Scenario: Session was removed
- **WHEN** a user opens a file whose session was removed
- **THEN** the tab says that the session was not found and offers to recover it

### Requirement: R-123 A failed attach is explained
When a session cannot be attached, the system SHALL show the code `ATTACH_FAILED` and the reason, and read the listing again. It MUST NOT leave the user with a terminal that closes at once.

#### Scenario: Removed at the same moment
- **WHEN** a session disappears between the check and the attach
- **THEN** the user is told that it was not found and is offered recovery
