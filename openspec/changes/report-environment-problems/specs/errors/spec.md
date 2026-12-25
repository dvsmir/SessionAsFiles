## ADDED Requirements

### Requirement: R-503 An old environment is named as the cause
When new sessions in a folder fail while an attached session there works, the error SHALL say that the supervisor may have an old environment, and how to restart it.

#### Scenario: Sign-in was repaired
- **WHEN** a user repaired the sign-in and new background sessions still fail
- **THEN** the error explains that the supervisor started before that and has to end first
