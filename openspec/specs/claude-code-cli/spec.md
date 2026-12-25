# claude-code-cli Specification

## Purpose

Defines how the extension finds Claude Code and which parts of it may be relied on. The background session commands are a research preview and may change, so everything beyond them has to fail quietly. The verified facts are in `docs/cli-contract.md`.

## Requirements

### Requirement: R-700 Finding Claude Code
The system SHALL use `sessionFiles.executablePath`, then `PATH` including the changes VS Code's terminal settings make to it, then the known install folders. A path from the setting that does not exist is an error, not a reason to search. The result is kept until the file or a setting changes.

#### Scenario: Only in the terminal's PATH
- **WHEN** `claude` is in a folder that only `terminal.integrated.env` adds to `PATH`
- **THEN** it is found

#### Scenario: Wrong path in the setting
- **WHEN** the setting names a file that does not exist
- **THEN** the user is told, and no other `claude` is used

### Requirement: R-701 Wrapper scripts are followed
npm installs `.cmd`, `.ps1` and plain script wrappers on Windows. The system MUST NOT run a wrapper there. It SHALL follow it to the program it starts, which is a native executable or a Node script that VS Code's own Node runs. When that fails, the error says to set the path.

#### Scenario: npm installation
- **WHEN** the first `claude` on `PATH` is a `.cmd` file that starts a Node script
- **THEN** the script is run directly, without `cmd.exe`

### Requirement: R-703 Other configuration folder
The system SHALL look for Claude Code's files in the folder named by `CLAUDE_CONFIG_DIR`, and in `~/.claude` when it is not set.

#### Scenario: Variable is set
- **WHEN** VS Code runs with `CLAUDE_CONFIG_DIR` set
- **THEN** job records and conversations are looked up there

### Requirement: R-710 What may be relied on
The system SHALL take the identity and the state of sessions from Claude Code's commands and the fields of `claude agents --json`, and from nothing else. For a session in a stopped sandbox, the last listing counts.

#### Scenario: Record and listing disagree
- **WHEN** a job's record says `working` and the listing says `blocked`
- **THEN** the listing decides

### Requirement: R-711 Claude Code's files are optional
Files in Claude Code's folder may be used only to decide when to poll, to add details to a state (R-302, R-305) and tooltip, and to find a conversation id. A missing, unreadable or changed file MUST NOT cause an error. The system MUST NOT write there.

#### Scenario: Record is not readable
- **WHEN** a job's record is missing or is not valid JSON
- **THEN** the state is shown without details

### Requirement: R-712 What must not be used
The system MUST NOT use the supervisor's socket or pipe, its key or protocol, or the text on a session's screen to learn the state of a session. From the keyboard interface it uses only the documented detach key.

#### Scenario: Changed screen layout
- **WHEN** a new version of Claude Code draws its screen differently
- **THEN** states and badges work as before

### Requirement: R-720 Works beside the official extension
The system MUST NOT use an identifier, view, key or file pattern of the extension `anthropic.claude-code`.

#### Scenario: Both installed
- **WHEN** both extensions are installed
- **THEN** both work

### Requirement: R-721 Not an IDE bridge
The system MUST NOT write or delete the lock files that connect Claude Code to an editor, or pretend to be such an editor.

#### Scenario: Lock files
- **WHEN** the extension runs
- **THEN** the files in Claude Code's `ide` folder are unchanged

### Requirement: R-722 No promise of editor features
It is not known whether a background session can use the connection to the editor. The system MUST NOT depend on it, and the README MUST NOT promise it.

#### Scenario: Session without the connection
- **WHEN** a session has no connection to the editor
- **THEN** every feature of this extension works

### Requirement: R-723 An unofficial extension
The name of the extension MUST NOT start with a trademark and its id MUST NOT contain `claude-code`. It uses no Anthropic logo. Its description says that it is not affiliated with Anthropic.

#### Scenario: Extensions view
- **WHEN** a user reads its description
- **THEN** it says that the extension is not affiliated with Anthropic
