# docker-sandbox Specification

## Purpose

Lets a session run in a Docker sandbox, where Claude Code sees only the folders shared with it. Docker stops a sandbox 30 seconds after its last client is gone, whatever runs in it. The accepted limit is therefore that a sandboxed session does not outlive VS Code.

## Requirements

### Requirement: R-650 Two places to run
A session SHALL run on the host or in a Docker sandbox, and every command works on both. Sandboxes MUST NOT change anything about sessions on the host.

#### Scenario: sbx is not installed
- **WHEN** Docker Sandboxes is not installed
- **THEN** sessions on the host work as before

### Requirement: R-651 How a file names a sandboxed session
The first line SHALL be `<sandbox>/<job id>`, or `<sandbox>/` before the session has started. This whole text identifies the session everywhere, so equal job ids in two sandboxes are different sessions.

#### Scenario: New sandboxed session
- **WHEN** a session starts for a file that holds `sessions-app/`
- **THEN** the first line becomes `sessions-app/` followed by the job id

### Requirement: R-652 Creating a sandboxed session
**New Session in Docker Sandbox…** SHALL offer the `claude` sandboxes that share the folder, and a new one that shares the whole workspace folder. When none shares it, a new one is used without asking. Nothing is created before the user has entered a file name.

#### Scenario: Suitable sandbox exists
- **WHEN** a sandbox shares the folder
- **THEN** the user chooses between it and a new one

#### Scenario: Cancelled at the name
- **WHEN** the user cancels when asked for a name
- **THEN** no sandbox and no file is created

### Requirement: R-652 Opening does not create a sandbox
Opening a file MUST NOT create a sandbox. When the one it names is gone, the user is told, and Recover Session offers another.

#### Scenario: Sandbox was deleted
- **WHEN** a user opens a file whose sandbox no longer exists
- **THEN** the message says that its sessions are gone too

### Requirement: R-653 The limit is said in advance
The system MUST tell the user, when they name the session, that it stops when VS Code closes.

#### Scenario: Naming the session
- **WHEN** the user is asked for the name of a sandboxed session
- **THEN** the text says that it stops when VS Code closes and how to continue it

### Requirement: R-654 Working directory in a sandbox
The session SHALL work in the same directory as on the host (R-116), under its path in the sandbox. A directory that is not shared is an error. An extra directory that is not shared is left out and logged.

#### Scenario: Folder not shared
- **WHEN** a file is moved to a folder that its sandbox does not share, and a new session starts for it
- **THEN** the error names the folder and the sandbox

### Requirement: R-654 Finding the new session
A sandbox has its own clock. The system SHALL recognise the new session by comparing the list before and after the start, not by time.

#### Scenario: Clock in the sandbox is behind
- **WHEN** the sandbox's clock is minutes behind the host's
- **THEN** the new session is still found

### Requirement: R-655 The sandbox runs while it is needed
While a session in a sandbox works or is attached, the system MUST keep the sandbox running with one idle client. That client ends with VS Code. When no session needs it, the sandbox is left to stop.

#### Scenario: Tab closed during work
- **WHEN** a user closes the tab of a working sandboxed session
- **THEN** the session goes on working

#### Scenario: Work is done
- **WHEN** the last session in the sandbox finishes and none is attached
- **THEN** the idle client ends

### Requirement: R-656 A stopped sandbox is not a failure
A session whose turn ended because its sandbox stopped SHALL be shown as *sandbox stopped*, without a notification. A question or an ending from before stays visible. Opening the file starts the sandbox and continues the conversation.

#### Scenario: VS Code was closed during work
- **WHEN** VS Code is started again after a sandboxed session was interrupted
- **THEN** the file shows *sandbox stopped*, not *failed*

### Requirement: R-657 Looking does not wake a sandbox
Reading the state MUST NOT start a stopped sandbox or keep an unused one running.

#### Scenario: Idle workspace
- **WHEN** VS Code is open and no sandboxed session works or is attached
- **THEN** Docker stops the sandbox and it stays stopped

### Requirement: R-658 Finding sbx
The system SHALL use `sessionFiles.sandboxExecutablePath`, then `PATH`, then the folders where the installers put `sbx`. A path from the setting that does not exist is an error, not a reason to search.

#### Scenario: Not on PATH
- **WHEN** `sbx` is installed on Windows in its default folder and is not on `PATH`
- **THEN** it is found

### Requirement: R-659 Sandboxes are never deleted
The system MUST NOT delete a sandbox.

#### Scenario: Last file deleted
- **WHEN** the last session file of a sandbox is deleted
- **THEN** the sandbox still exists
