# attached-terminal Specification

## Purpose

Defines the terminal that shows a session in the editor area, and what happens when more than one window wants the same session. Claude Code allows one viewer per session, and a new viewer silently replaces the old one.

## Requirements

### Requirement: R-120 The terminal is only a viewer
The system SHALL show a session in an ordinary VS Code terminal in the editor area that runs `claude attach <id>`. The session itself belongs to Claude Code's supervisor.

#### Scenario: Attached session
- **WHEN** a session is attached
- **THEN** the process in the terminal is the Claude Code executable, with no shell around it

### Requirement: R-121 No shell around the viewer
The terminal MUST be started with an executable and a list of arguments, never with a command string.

#### Scenario: Special characters in a path
- **WHEN** the path of the executable or folder contains spaces or `&`
- **THEN** the session attaches as usual

### Requirement: R-122 The tab is named after the file
The tab SHALL carry the name of the file. Its icon is the same in every state, because VS Code cannot change a terminal's icon or name after it was created.

#### Scenario: Session finishes while attached
- **WHEN** an attached session changes state
- **THEN** the name and the icon of its tab stay as they were, and the state is shown as R-309 says

### Requirement: R-122a Tab names are unique in a window
When a terminal with the same name exists, the system MUST add the name of the parent folder, and a number if that is taken too. The name is how a terminal is recognised after a reload.

#### Scenario: Same file name in two folders
- **WHEN** `api/audit.session` is attached and a user opens `web/audit.session`
- **THEN** the second tab is named `audit (web)`

### Requirement: R-124 Nothing is typed into a session unasked
The system MUST NOT write to an attached terminal, except for the detach key when a detach is part of what the user asked for.

#### Scenario: Watching a session
- **WHEN** a session is attached and the user does nothing
- **THEN** the session receives no input

### Requirement: R-125 Renderer of new sessions
The system SHALL start sessions with the renderer from `sessionFiles.terminal.tui`: `fullscreen` (the default), `default`, or `inherit`, which adds no flag. The choice applies to that session only. The user's own Claude Code settings file MUST NOT be written.

#### Scenario: Default setting
- **WHEN** a session starts with default settings
- **THEN** it uses the fullscreen renderer, and sessions started outside VS Code are not affected

#### Scenario: Existing session
- **WHEN** the setting changes while a session exists
- **THEN** that session keeps its renderer

### Requirement: R-125 The settings explain the trade
The description of each renderer choice SHALL say who handles scrolling, find and selection, because under `fullscreen` that is the session and not VS Code.

#### Scenario: Reading the setting
- **WHEN** a user looks at `sessionFiles.terminal.tui` in the settings
- **THEN** the text of `fullscreen` and of `default` says whose scrollback and find apply

### Requirement: R-160 One terminal per session in a window
The system MUST NOT create a second terminal for a session that is attached, or being attached, in the same window.

#### Scenario: Restore and click at the same time
- **WHEN** a session is being restored after a restart and the user opens its file
- **THEN** one terminal exists afterwards

### Requirement: R-160 Windows leave each other a note
For each attached session the system SHALL keep a note in the extension's storage that names the window, refreshed every 5 seconds. A note counts for nothing when it is older than 20 seconds or its window's process is gone.

#### Scenario: Window was killed
- **WHEN** a window with an attached session is killed and VS Code starts again
- **THEN** its note does not keep the session from being attached

### Requirement: R-161 Taking a session over from another window
When another window is attached to the session, the system MUST ask before attaching. The question says that the other view ends and that the session keeps running.

#### Scenario: User agrees
- **WHEN** the user selects **Attach here**
- **THEN** the session is attached here, the other window's terminal ends, and the session is not affected

#### Scenario: User cancels
- **WHEN** the user cancels
- **THEN** the other window keeps the session

### Requirement: R-164 The note is a hint, not a fact
Claude Code does not report who is attached. The system MUST NOT make anything but the question of R-161 and automatic restoring depend on a note. A missing or unreadable note is not an error.

#### Scenario: Attached in a plain terminal
- **WHEN** a session is attached in a terminal outside VS Code and its file is opened
- **THEN** it attaches without a question

### Requirement: R-165 A terminal that ends is not a crash
Losing a session to another viewer looks the same as detaching. When an attached terminal ends, the system MUST NOT report an error or say that the session stopped.

#### Scenario: Another window took over
- **WHEN** another window attaches to the session
- **THEN** the terminal here closes without an error, and the badge still shows the session's real state

### Requirement: R-309 The tab shows the state
The tab of an attached session SHALL have the same badge and name colour as its file in the Explorer, and change with it. This includes tabs that VS Code restored.

#### Scenario: Question in another tab
- **WHEN** a session in a tab that is not active needs input
- **THEN** its tab has a yellow dot and a pink name

#### Scenario: After a reload
- **WHEN** the window is reloaded with three attached sessions
- **THEN** each tab shows the state of its own session

### Requirement: R-309 No state rather than a wrong one
When the system cannot tell which session a tab belongs to, or VS Code does not support this, the tab MUST NOT show a state. That is not an error. The Explorer and the status bar show the state in any case.

#### Scenario: Tab not recognised
- **WHEN** the terminals in the editor area cannot be matched with certainty
- **THEN** the tabs in question have no badge, and the files have theirs
