## MODIFIED Requirements

### Requirement: R-320 Picking a session
Selecting the item SHALL focus the sessions view, or, when the view is turned off, list all session files with the most urgent first and open the one the user picks. The tooltip names the five most urgent sessions with their state.

#### Scenario: Select
- **WHEN** a user selects the item
- **THEN** the sessions view has the focus

#### Scenario: Pick
- **WHEN** `sessionFiles.tree.enabled` is off and a user selects the item and picks a session
- **THEN** that session opens
