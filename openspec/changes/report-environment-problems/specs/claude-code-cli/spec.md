## ADDED Requirements

### Requirement: R-702 One environment for commands and terminals
The system SHALL run Claude Code's commands with the same environment as the terminals it opens, including `terminal.integrated.env`, so that starting and attaching agree about the sign-in.

#### Scenario: Token set for terminals
- **WHEN** the user sets a sign-in variable in `terminal.integrated.env`
- **THEN** the commands of the extension have it too

### Requirement: R-714 What this Claude Code can do
Before its first use, the system SHALL check that Claude Code has the commands it needs, by trying them and not by comparing version numbers. When one is missing, the error `CLI_TOO_OLD` names it.

#### Scenario: Old version
- **WHEN** the installed Claude Code has no background sessions
- **THEN** the user is told what is missing before a session is started
