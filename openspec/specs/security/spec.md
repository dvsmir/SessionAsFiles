# security Specification

## Purpose

Limits what a file or a workspace can make the extension do. A repository can contain a `.session` file, so its content counts as hostile. The worst it may do is name a session that does not exist.

## Requirements

### Requirement: R-600 Nothing runs in an untrusted workspace
In a workspace that VS Code does not trust, the system MUST NOT run any program, start or attach a session, or show badges. Opening a session file explains why.

#### Scenario: Cloned repository
- **WHEN** a user opens a session file in an untrusted workspace
- **THEN** the tab says that the workspace is not trusted and no process starts

### Requirement: R-601 Trust applies at once
When the user trusts the workspace, the system SHALL start working without a reload.

#### Scenario: Trust granted
- **WHEN** a user trusts the workspace
- **THEN** session files show their state and can be opened

### Requirement: R-610 No shell
The system MUST start programs with an executable and a list of arguments, without a shell. The executable MUST NOT be a shell, a command interpreter or a script file such as `.cmd`, `.bat` or `.ps1`. Inside a Docker sandbox one constant script is run by the sandbox's shell, and no value is ever inserted into it.

#### Scenario: Shell characters in an argument
- **WHEN** an argument is exactly `&&` or `|`
- **THEN** it reaches Claude Code as text and nothing else is executed

### Requirement: R-610b Shell jobs are never built from data
Claude Code runs the text after `--exec` in a shell. The system MUST NOT use `--exec`. Tests may use it with constant text only. `--name` comes before any option that could take over the rest of the command line.

#### Scenario: Order of arguments
- **WHEN** a session starts with every default set
- **THEN** `--name` directly follows `--bg`

### Requirement: R-611 Executables have absolute paths
The system SHALL find the full path of an executable first (R-700) and start that path. It MUST NOT leave the search to the operating system.

#### Scenario: Program of the same name in the workspace
- **WHEN** the workspace contains a file `claude.exe`
- **THEN** it is not executed

### Requirement: R-612 A workspace cannot choose the executable
`sessionFiles.executablePath` and `sessionFiles.sandboxExecutablePath` MUST have the scope `machine`.

#### Scenario: Workspace settings
- **WHEN** a workspace sets one of them
- **THEN** VS Code ignores the value

### Requirement: R-613 Values from a file are checked
The only values that may reach a command line from a file's content are a job id of 6 to 8 hexadecimal characters and a sandbox name. A sandbox name has 2 to 63 letters, digits, hyphens and periods, and each part between periods starts and ends with a letter or digit. The system MUST check both where the arguments are built.

#### Scenario: Flag instead of an id
- **WHEN** the first line of a file is `--dangerously-skip-permissions`
- **THEN** the file names no session and nothing is executed

### Requirement: R-620 Where flags come from
Flags for new sessions SHALL come only from `sessionFiles.defaults` and `sessionFiles.terminal.tui`, plus the name and the directory of the file. The content of a file MUST NOT influence permission mode, model, agent, environment, extra directories or settings.

#### Scenario: Value that looks like a flag
- **WHEN** a value in `sessionFiles.defaults` starts with a hyphen
- **THEN** it is left out

### Requirement: R-620a Settings passed to Claude Code are constant
The value of `--settings` MUST be one of two constant texts that select the renderer. Any other value of `sessionFiles.terminal.tui` adds no `--settings`. The setting has the scope `machine`.

#### Scenario: Hostile value
- **WHEN** the setting holds `{"permissions":{}}`
- **THEN** the command has no `--settings`

### Requirement: R-621 Permission checks are never switched off
The system MUST NOT pass `--dangerously-skip-permissions` or `--allow-dangerously-skip-permissions`, whatever a file or setting says.

#### Scenario: Flag as a setting
- **WHEN** a value in `sessionFiles.defaults` is one of these flags
- **THEN** it does not appear in the command

### Requirement: R-622 Weaker permission checks are confirmed
When `sessionFiles.defaults.permissionMode` is `auto`, `dontAsk` or `bypassPermissions`, the system MUST ask before the first session that uses it. The answer is remembered for that mode. Without a confirmation no session starts.

#### Scenario: Setting synced from another computer
- **WHEN** the mode is `bypassPermissions` and was never confirmed here
- **THEN** the user is asked before a session starts

#### Scenario: Declined
- **WHEN** the user cancels
- **THEN** no session starts and the file is unchanged

### Requirement: R-631 No text of the extension's own
The system MUST NOT send a prompt it composed, or any text that the user did not type. There is no automatic prompt.

#### Scenario: Session at a question
- **WHEN** a session waits for an answer
- **THEN** only the user can give it, in the session

### Requirement: R-640 Nothing leaves the computer
The system MUST NOT send prompts, file contents, paths, ids or output anywhere, and it has no telemetry (R-643).

#### Scenario: Normal use
- **WHEN** sessions are started, opened and closed
- **THEN** the extension makes no network connection of its own

### Requirement: R-641 The log hides secrets
The system SHALL replace the value of anything in the log whose name contains `TOKEN`, `KEY`, `SECRET`, `PASSWORD` or `CREDENTIAL`. Of environment variables it logs only the names.

#### Scenario: Token in output
- **WHEN** a program prints `API_TOKEN=abc123` and the output is logged
- **THEN** the log shows `API_TOKEN=<redacted>`
