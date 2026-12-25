## MODIFIED Requirements

### Requirement: R-904 Texts can be translated
All texts that a user can see SHALL go through VS Code's translation functions, the messages of errors included. The extension ships in English.

#### Scenario: Manifest
- **WHEN** a command or setting is added
- **THEN** its text is in `package.nls.json`

#### Scenario: Error message
- **WHEN** a session cannot be started
- **THEN** the message is a translatable text
