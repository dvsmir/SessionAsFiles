## MODIFIED Requirements

### Requirement: R-163 Two files with the same session
When two files name the same session, the system SHALL mark the newer one as conflicting and offer to bind it to another session or start a new one for it. It MUST NOT change either file by itself.

#### Scenario: Copied file
- **WHEN** a user copies a session file
- **THEN** the copy is marked, and the user can start a session of its own for it
