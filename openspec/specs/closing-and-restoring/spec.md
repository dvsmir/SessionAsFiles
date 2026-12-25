# closing-and-restoring Specification

## Purpose

Keeps the promise the extension exists for: closing a tab never stops the work, and sessions that were open come back after a reload, a restart or a crash.

## Requirements

### Requirement: R-130 Closing a tab does not stop the session
Closing the tab of a session, by any means, MUST leave the session running. This is the release gate: a version that breaks it is not released. For sessions in a Docker sandbox it holds while VS Code is open.

#### Scenario: Tab closed during work
- **WHEN** a user closes the tab of a working session
- **THEN** the session goes on working

#### Scenario: VS Code quits
- **WHEN** VS Code closes or is killed while a session on the host works
- **THEN** the session goes on working

### Requirement: R-132 Detaching on purpose
`Sessions: Detach` SHALL ask the viewer to leave by sending it Ctrl+Z, wait up to 2 seconds, and close the terminal if it is still there. With `sessionFiles.terminal.gracefulDetach` off it closes the terminal at once.

#### Scenario: Detach
- **WHEN** a user detaches a working session
- **THEN** the tab closes within about 2 seconds and the session goes on working

### Requirement: R-132a The exit status says nothing about intent
Detaching, losing the session to another window and an ended viewer give the same exit status. The system MUST NOT use it to judge a detach or to report an error. The only status it uses is the one that says that the window is closing.

#### Scenario: Viewer ends
- **WHEN** a terminal closes with any other exit status
- **THEN** the status is logged and nothing is concluded from it

### Requirement: R-132b A slow detach is not an error
When the viewer does not leave in time, the system SHALL close the terminal and MUST NOT report a failure, since the result for the session is the same.

#### Scenario: Viewer ignores the key
- **WHEN** the viewer is still there after 2 seconds
- **THEN** the terminal is closed and the user sees no error

### Requirement: R-134 Open sessions come back
After a reload, a restart or a crash, every session that had a tab SHALL have exactly one attached terminal again. Terminals that VS Code kept are taken over. The others are attached again in the background, in their old editor group, without taking the focus.

#### Scenario: Restart of VS Code
- **WHEN** VS Code is closed with two sessions open and started again
- **THEN** both are attached, each in one tab

#### Scenario: Window killed
- **WHEN** a window with an open session is killed and started again
- **THEN** the session is attached again

### Requirement: R-134 Sessions that are not restored
The system MUST NOT restore a session when its file is gone or names another session, when Claude Code no longer lists it, or when another window is attached to it.

#### Scenario: Open in another window
- **WHEN** a window starts and one of its sessions is attached in another window
- **THEN** the other window keeps it and no question is asked

### Requirement: R-134a Kept terminals are recognised by name
VS Code changes everything about a kept terminal except its name. The system MUST recognise its terminals after a reload by name only.

#### Scenario: Reload
- **WHEN** a window reloads with a session attached and VS Code keeps the terminal
- **THEN** the terminal is recognised, and **Detach** works on it

### Requirement: R-134b Without terminal persistence nothing is taken over
When VS Code's `terminal.integrated.enablePersistentSessions` is off, the system SHALL skip looking for kept terminals and attach every session again.

#### Scenario: Persistence off
- **WHEN** the setting is off and a window with a session reloads
- **THEN** the session is attached in a new terminal

### Requirement: R-134c A kept terminal is checked
VS Code can put an ordinary shell where a session was. When a taken-over terminal turns out to run a known shell, the system SHALL attach the session again and close it. A terminal that reports nothing, or something unknown, MUST be kept.

#### Scenario: Shell in place of the session
- **WHEN** a kept terminal reports that it runs `pwsh`
- **THEN** a new terminal attaches to the session and the shell is closed

### Requirement: R-134d Other terminals are left alone
The system MUST NOT take over or close a terminal that is not its own. The one exception is an empty shell that VS Code left exactly where a lost session's tab was: same group, same position, same number of tabs, and a name that belongs to no session. If any of this does not fit, it stays.

#### Scenario: The user's own terminal
- **WHEN** a window starts with a terminal in the editor area that the user opened
- **THEN** it is still there after the sessions are restored

### Requirement: R-135 After a reboot
Sessions that ended with a reboot SHALL be shown as stopped, not as failed. Opening the file continues the conversation.

#### Scenario: Open after a reboot
- **WHEN** a user opens a session file after restarting the computer
- **THEN** the session is attached with its earlier conversation

### Requirement: R-136 A parked session is not a failure
Claude Code ends the process of a session that has been idle for long and starts it again when needed. The system MUST NOT show this as a failure. The tooltip says that the process is parked and that opening the file resumes it.

#### Scenario: Idle for hours
- **WHEN** a session is listed without a process id
- **THEN** its state and its badge are unchanged, and the tooltip explains it

#### Scenario: First seconds
- **WHEN** a session is listed as working without a process id
- **THEN** its state is *working*
