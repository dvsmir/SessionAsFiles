# session-creation Specification

## Purpose

Defines how a new session is started for a file, where it runs and how the file learns its id, so that one file leads to exactly one session in the folder the user expects.

## Requirements

### Requirement: R-110 How a session is started
The system SHALL start a session with `claude --bg` in the working directory of the file, with the flags from the settings. No flag comes from the content of the file.

#### Scenario: Default model in the settings
- **WHEN** `sessionFiles.defaults` sets a model and a session starts
- **THEN** the command has `--model` with that value

### Requirement: R-111 A session starts without a prompt
The command that starts a session MUST NOT contain a prompt.

#### Scenario: Command line
- **WHEN** a session starts with default settings
- **THEN** its arguments are `--bg`, `--name` with the name, and the renderer setting, and nothing else

### Requirement: R-112 The session is named after the file
The system SHALL pass the file name without `.session` as `--name`. Characters other than letters, digits, dots, underscores and hyphens become hyphens, a leading hyphen or dot is removed, and the length is limited to 64. The name is only a label. The file name is what the extension shows.

#### Scenario: Name with spaces
- **WHEN** a session starts from `fix the login.session`
- **THEN** Claude Code knows it as `fix-the-login` and VS Code shows `fix the login`

### Requirement: R-113 One file starts one session
While a session is being started for a file, the system MUST NOT start another one for the same file in the same window. A second request waits for the first.

#### Scenario: Double click
- **WHEN** a user opens an empty session file twice in quick succession
- **THEN** one session exists afterwards

### Requirement: R-114 A failed start leaves the file alone
When starting fails, or the new session cannot be identified within 60 seconds, the system MUST NOT write an id. The tab SHALL show the command that ran, what Claude Code said, and **Try again** and **Show log**.

#### Scenario: Claude Code refuses
- **WHEN** `claude --bg` exits with an error
- **THEN** its message is shown in the tab and the file is unchanged

### Requirement: R-115 New session from the Explorer
The system SHALL offer **New Session in Folder…** on folders and **New Session Next to This File** on other files. Both ask for a name, create `<name>.session` and open it. A name that is taken is refused, and the existing file is not touched.

#### Scenario: New session in a folder
- **WHEN** a user runs the command on `src/api` and enters `audit`
- **THEN** `src/api/audit.session` exists and its session opens

#### Scenario: Name is taken
- **WHEN** the entered name belongs to an existing session file
- **THEN** the user is told that it already exists

### Requirement: R-116 The working directory follows the file
The system SHALL run a session in the folder that contains its file. `sessionFiles.cwdStrategy` can choose the workspace folder or the nearest git root instead. A file cannot choose a directory of its own.

#### Scenario: Default
- **WHEN** a session starts from `src/web/perf.session`
- **THEN** it runs in `src/web`

#### Scenario: Git root
- **WHEN** the setting is `gitRoot` and the file is in a subfolder of a repository
- **THEN** the session runs in the root of the repository

### Requirement: R-117 Working directories outside the workspace
The system MUST refuse to start a session in a directory outside every workspace folder, unless `sessionFiles.allowOutsideWorkspace` is on.

#### Scenario: Git root above the workspace
- **WHEN** the working directory would be a git root above the workspace folder and the setting is off
- **THEN** no session starts and the message names the setting

### Requirement: R-118 The command is visible before it runs
The system SHALL show the full command line in the tab before the session starts.

#### Scenario: Flags from the settings
- **WHEN** the settings add flags to new sessions
- **THEN** the command in the tab contains those flags

### Requirement: R-222 The new session is found in the listing
The system SHALL learn the id of a new session from `claude agents --json --all`. It takes the newest background session with the same directory and name that started at or after the moment of the dispatch. A successful exit of `claude --bg` MUST NOT be taken as proof that a session exists. Fields that Claude Code fills in late are optional.

#### Scenario: Older session with the same name
- **WHEN** the listing also has an earlier session with the same name and directory
- **THEN** the file gets the id of the new one

#### Scenario: Process id not reported yet
- **WHEN** the new session is listed without `pid` and `status`
- **THEN** it is still recognised

#### Scenario: Session failed at once
- **WHEN** the new session is listed as failed
- **THEN** the start counts as failed and no id is written
