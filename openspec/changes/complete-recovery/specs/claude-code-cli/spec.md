## MODIFIED Requirements

### Requirement: R-711 Claude Code's files are optional
Files in Claude Code's folder may be used only to decide when to poll, to add details to a state (R-302, R-305) and tooltip, to find a conversation id, and to list conversations with their titles for recovery (R-150). A missing, unreadable or changed file MUST NOT cause an error. The system MUST NOT write there.

#### Scenario: Record is not readable
- **WHEN** a job's record is missing or is not valid JSON
- **THEN** the state is shown without details

#### Scenario: Title is not readable
- **WHEN** the title of a conversation cannot be read
- **THEN** it is listed with its date and id
