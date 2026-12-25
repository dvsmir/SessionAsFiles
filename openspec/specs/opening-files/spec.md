# opening-files Specification

## Purpose

Defines what happens between opening a `.session` file and seeing its session, so that opening a file is all it takes to continue the work and nothing runs that the user cannot see.

## Requirements

### Requirement: R-100 A session file opens as its session
The system SHALL open `*.session` files with its own editor by default, and MUST keep them available as text through **Open With** and `Sessions: Edit Session File`.

#### Scenario: Click in the Explorer
- **WHEN** a user clicks a session file
- **THEN** the session is shown, not the text of the file

#### Scenario: Edit as text
- **WHEN** a user runs **Edit Session File** on it
- **THEN** the file opens in the text editor

### Requirement: R-101 What opening a file leads to
The system SHALL show the terminal that is attached to the file's session in this window if there is one. Otherwise it attaches a new terminal, after starting a session when the file has none. The terminal takes the place of the file's tab.

#### Scenario: Already attached
- **WHEN** a user opens a file whose session is attached in this window
- **THEN** that terminal gets the focus and no second one is created

#### Scenario: File with a session
- **WHEN** a user opens a file whose session is not attached
- **THEN** a terminal attached to the session replaces the tab

#### Scenario: File without a session
- **WHEN** a user opens an empty session file
- **THEN** a session starts, its id is written into the file, and a terminal attaches to it

### Requirement: R-102 The tab says what is happening
While a session is being started or attached, the tab SHALL show the file's name, what is being done, and the exact command line. Closing the tab MUST cancel the attaching.

#### Scenario: Starting a session
- **WHEN** a session is being started
- **THEN** the tab names the folder it starts in and shows the command with its real flags

#### Scenario: Tab closed while starting
- **WHEN** a user closes the tab after the session started but before it is attached
- **THEN** the id is written into the file and no terminal opens

### Requirement: R-103 Opening sends no prompt
Opening a file MUST NOT send text to a session, whatever the settings are.

#### Scenario: New session
- **WHEN** a session starts because a file was opened
- **THEN** it waits for its first prompt

### Requirement: R-104 Opening without starting
When `sessionFiles.openAction` is `peek`, opening a file that has no session SHALL NOT start one. The tab offers **Start session** instead. Files that have a session attach as usual.

#### Scenario: Empty file with peek
- **WHEN** the setting is `peek` and a user opens an empty session file
- **THEN** nothing starts until the user selects **Start session**
