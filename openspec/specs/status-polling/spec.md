# status-polling Specification

## Purpose

Keeps the shown states fresh at a known cost. Each call to Claude Code takes about 430 ms, nearly all of it to start the process, so polling is a budget and not a free loop.

## Requirements

### Requirement: R-800 One poll at a time
The system MUST NOT run two polls at once in a window. Badges, status bar and notifications all use the result of the same poll.

#### Scenario: Trigger during a poll
- **WHEN** something asks for a poll while one is running
- **THEN** no second one starts beside it

### Requirement: R-801 How often
While the window has the focus, the system SHALL poll every `activeIntervalMs` (4 seconds) when a session is attached, works or needs input, and every `idleIntervalMs` (15 seconds) otherwise. Without the focus the timer stops, unless a Docker sandbox is kept running. Then it goes on at the idle interval. It polls at once when the focus returns.

#### Scenario: Window in the background
- **WHEN** the window loses the focus and only sessions on the host exist
- **THEN** there are no timed polls until it has the focus again

### Requirement: R-802 Changes are noticed early
The system SHALL watch Claude Code's `jobs` folder and poll 150 ms after a change, also in a window without the focus. The change itself says nothing about a state. When the folder cannot be watched, the timer alone is used and no error is shown.

#### Scenario: Session finishes
- **WHEN** a session on the host finishes
- **THEN** its badge changes within about a second

### Requirement: R-803 One call for all sessions
A poll SHALL read all sessions on the host with a single `claude agents --json --all`. The system MUST NOT call Claude Code once per session. Each Docker sandbox that is in use has a listing of its own.

#### Scenario: Twenty sessions
- **WHEN** twenty session files exist on the host
- **THEN** a poll starts one Claude Code process

### Requirement: R-804 Only what changed is redrawn
After a poll the system SHALL update only the files, and the folders above them, whose state or details changed.

#### Scenario: Nothing changed
- **WHEN** a poll returns the same states as the one before
- **THEN** no badge is redrawn

### Requirement: R-805 Failing polls slow down
After a failed poll the system SHALL wait 2 seconds, then twice as long after each further failure, up to 60 seconds. The first success returns to the normal interval.

#### Scenario: Claude Code is being updated
- **WHEN** polls fail for a while and then work again
- **THEN** the states are current again without any action

### Requirement: R-810 The extension starts only when needed
The system SHALL start only when the workspace contains a session file, or when one is opened or one of its commands is used. It MUST NOT start with every window.

#### Scenario: Workspace without session files
- **WHEN** a workspace without session files opens
- **THEN** the extension does not start

### Requirement: R-811 No cost without sessions
While no file names a session and the sessions view is not visible, the system MUST NOT start Claude Code to read states. While no file names a session it MUST NOT show the status bar item.

#### Scenario: Only empty session files
- **WHEN** a workspace has one session file that never started and the sessions view is hidden or collapsed
- **THEN** no process is started until the user opens it

#### Scenario: View opened
- **WHEN** no file names a session and the user expands the sessions view
- **THEN** the sessions are listed, so that those without a file can be shown
