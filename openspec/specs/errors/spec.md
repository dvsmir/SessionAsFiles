# errors Specification

## Purpose

Defines how failures are reported: in words the user can act on, with the fix ready to run when it is known, and never as success or failure that was not verified.

## Requirements

### Requirement: R-500 A message and an action
An error notification SHALL be a sentence with at least one action. It MUST NOT contain raw output of a program. The detail goes to the log, which the notification offers to show.

#### Scenario: Command fails
- **WHEN** `claude stop` fails with several lines of output
- **THEN** the notification says that the session could not be stopped, and the output is in the log

### Requirement: R-505 Every known failure has a code
The system SHALL give each known failure a code that appears in the log and in the tab that could not open. `docs/architecture.md` lists the codes and how each failure is detected.

#### Scenario: Different causes
- **WHEN** a session does not start because Claude Code is missing, refuses the folder, or reports a failed session
- **THEN** the codes are `CLI_NOT_FOUND`, `FOLDER_NOT_TRUSTED` and `DISPATCH_FAILED`

#### Scenario: Claude Code is not installed
- **WHEN** a user opens a session file and Claude Code is not found
- **THEN** the tab says which setting to use and shows `CLI_NOT_FOUND`

### Requirement: R-501 Every call is logged
The system SHALL log each program it runs and waits for, with its arguments, directory, exit code and duration, in the output channel **Session Files**. The captured output is added at the level `debug`, and error output of a failed call always.

#### Scenario: Looking for a cause
- **WHEN** a session does not start
- **THEN** the log shows the exact command and what it returned

### Requirement: R-502 Nothing is reported that was not verified
The system MUST NOT report a success or a failure it did not verify. While the state of the sessions cannot be read, the last known one stays and is marked as outdated.

#### Scenario: Listing fails
- **WHEN** reading the sessions fails repeatedly
- **THEN** the badges stay, and their tooltips say since when the status is stale

### Requirement: R-503 Where a session's environment comes from
A background session gets the environment its supervisor had when it started, not the one of VS Code. The system SHALL say this where a user would expect otherwise, which is the restart dialog (R-153).

#### Scenario: Restart after changing a variable
- **WHEN** a user restarts a session to pick up a changed environment variable
- **THEN** the dialog says that environment variables are not read again

### Requirement: R-504 A known fix can be run
When an error has a known fix, the system SHALL show the exact command and its folder with **Run in terminal**, and offer it as a button in a notification.

| Error | Fix |
| --- | --- |
| `FOLDER_NOT_TRUSTED` | `claude` in the folder, which asks for trust |
| `RESOLVE_TIMEOUT` | `claude agents --cwd <folder>` |
| `DISPATCH_FAILED`, when the new session failed at once | `claude logs <id>` |

Fixes run on this computer, so a session in a Docker sandbox gets none.

#### Scenario: Session failed at once
- **WHEN** a new session is listed as failed
- **THEN** the tab offers to run `claude logs` for it

### Requirement: R-504 Fixes are a closed set
The arguments of a fix MUST be built by the extension, never taken from a program's output or a file. A fix that arrives as a command argument is checked again, and its folder has to be one where a session may start (R-117).

#### Scenario: Folder outside the workspace
- **WHEN** another extension asks to run a fix in a folder outside the workspace
- **THEN** it is refused

### Requirement: R-504 Waiting for the fix
After the user runs the trust fix from the tab, the system SHALL try to start the session every 2 seconds for at most 5 minutes, open it when that succeeds, and close the helper terminal. It stops when the user selects **Stop waiting**, or closes the tab or the terminal. Unless the tab was closed, the error is then shown again.

#### Scenario: Trust accepted
- **WHEN** the user accepts Claude Code's trust prompt
- **THEN** the session opens without another click

#### Scenario: Terminal closed
- **WHEN** the user closes the helper terminal without accepting
- **THEN** the tab shows the error and the fix again

### Requirement: R-504 One attempt at a time
A tab MUST NOT run two attempts at once. **Stop waiting** lets an attempt that is under way finish first. An attempt that succeeds after its tab was closed writes the id into the file and opens nothing.

#### Scenario: Stopping during an attempt
- **WHEN** the user selects **Stop waiting** while an attempt runs and it succeeds
- **THEN** the session opens once

### Requirement: R-511 No supervisor is normal
Claude Code's supervisor ends when it has no sessions. The system MUST NOT report that as a problem.

#### Scenario: No session anywhere
- **WHEN** no session exists and the supervisor is not running
- **THEN** no warning is shown

### Requirement: R-602 Claude Code's own folder trust
Claude Code refuses background sessions in a folder it was never told to trust, even when VS Code trusts the workspace. The system SHALL name the folder and offer to run `claude` there. It MUST NOT grant the trust itself or read Claude Code's list of trusted folders.

#### Scenario: Untrusted folder
- **WHEN** a user opens an empty session file in a folder Claude Code does not trust
- **THEN** the tab names the folder and offers to run `claude` in it
