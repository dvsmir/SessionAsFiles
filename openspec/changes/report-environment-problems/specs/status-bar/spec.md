## ADDED Requirements

### Requirement: R-321 Other trouble in the status bar
While Claude Code is missing or its supervisor cannot be reached although sessions are expected, the item SHALL show a warning sign and a tooltip that says what to do.

#### Scenario: Claude Code was removed
- **WHEN** Claude Code is uninstalled while files have sessions
- **THEN** the item shows the warning and the tooltip names the setting for the path
