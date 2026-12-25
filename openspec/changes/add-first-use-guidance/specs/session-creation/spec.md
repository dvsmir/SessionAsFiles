## MODIFIED Requirements

### Requirement: R-115 New session from the Explorer
The system SHALL offer **New Session in Folder…** on folders and **New Session Next to This File** on other files. Both ask for a name, create `<name>.session` and open it. When the name is taken, the user can open the existing file or enter another name, and the existing file is not touched.

#### Scenario: New session in a folder
- **WHEN** a user runs the command on `src/api` and enters `audit`
- **THEN** `src/api/audit.session` exists and its session opens

#### Scenario: Name is taken
- **WHEN** the entered name belongs to an existing session file
- **THEN** the user can open that file or enter another name
