## ADDED Requirements

### Requirement: R-114 Claude doctor after a failed start
When starting fails and no other fix is known, the tab SHALL offer to run `claude doctor`.

#### Scenario: Unknown cause
- **WHEN** `claude --bg` fails with an unknown message
- **THEN** the tab offers to run `claude doctor`
