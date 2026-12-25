# sessions-view Specification

## Purpose

One list of all background sessions of the workspace, the latest change first, with or without a session file, and the actions on them.

## Requirements

### Requirement: R-311 What a row shows
A row SHALL show the icon, the name, the folder and the time since the last change (R-311), and nothing else. The folder is the one of the session file, or the one the session works in when it has no file, relative to the workspace and left out for the workspace folder itself. A row never causes a call to Claude Code, and a missing detail in its tooltip is not an error.

#### Scenario: No detail
- **WHEN** the record of a job cannot be read
- **THEN** the row shows everything else

#### Scenario: File was moved
- **WHEN** a session file lies in another folder than the one its session works in
- **THEN** the row shows the folder of the file, and the tooltip names the other one

### Requirement: R-311 The icon shows the state
Every row SHALL have a chat icon in the colour of its state, matching the dots in the Explorer (R-300): yellow for needs input, blue for working, green for finished, red for failed, and a muted colour for the others. With `sessionFiles.decorations.style` set to `symbols`, these four states also have icons of different shapes. Unlike a dot in the Explorer, the colour stays when the user has looked.

#### Scenario: Session asks something
- **WHEN** a session goes from working to needs input
- **THEN** its icon changes from blue to yellow

#### Scenario: Symbols
- **WHEN** the style is `symbols`
- **THEN** the icons of a session that needs input, one that works, one that finished and one that failed differ without their colour

### Requirement: R-312 Sessions without a file
The view SHALL list background sessions that work inside the workspace and have no session file, and offer **Import Session to File…**, which creates a file bound to the session.

#### Scenario: Session started in a terminal
- **WHEN** a user started a session with `claude --bg` in the workspace and imports it
- **THEN** a session file with its id exists, and opening it attaches to the session

### Requirement: R-313 Actions on a row
A row SHALL offer to attach, peek at the output, stop, restart, delete, recover, reveal the file, edit the file, and copy the job and conversation ids, each only where it applies.

#### Scenario: Session without a file
- **WHEN** a user opens the menu of a session without a file
- **THEN** the actions on a file are not offered

### Requirement: R-314 Sessions of other projects
With `sessionFiles.tree.showOtherProjects` on (default off), the view SHALL also list sessions outside the workspace, in the same order as the others and with their whole folder. They are read-only.

#### Scenario: Default
- **WHEN** the setting is off
- **THEN** only sessions of this workspace are listed

### Requirement: R-310 One sorted list
The view SHALL list all sessions without groups. By default the session whose state changed last is first. With `sessionFiles.tree.sortBy` set to `name` the order is alphabetical. A button in the title of the view switches between the two, and the choice is kept. Files that never started have no change and come last in the default order. `sessionFiles.tree.enabled` turns the view off. The view is there once the extension has started, which it does not do for the view alone (R-810).

#### Scenario: Session asks
- **WHEN** a session that was third in the list starts to need input
- **THEN** it is the first in the list

#### Scenario: Session goes on working
- **WHEN** two sessions keep working and neither changes its state
- **THEN** their order does not change

#### Scenario: Sorted by name
- **WHEN** the user presses the button, and later opens another window
- **THEN** the sessions are in alphabetical order in both

### Requirement: R-311 What the tooltip adds
The tooltip of a row and its text for screen readers SHALL add the state in words, whether there is a session file, and what the session asks or does. The last comes from Claude Code's record of the job.

#### Scenario: Question
- **WHEN** a user points at a session that needs input
- **THEN** the tooltip says so in words and quotes the question, when it is known

#### Scenario: Started in a terminal
- **WHEN** a user points at a session without a file
- **THEN** the tooltip says that it has no session file

### Requirement: R-311 Time since the last change
The time in a row SHALL be the time since the state of the session last changed, also when that was before VS Code started. When Claude Code has not recorded that change and no open window saw it, the last change that is known counts, or else the start of the session.

#### Scenario: Finished overnight
- **WHEN** a session finished eight hours ago and VS Code is started now
- **THEN** its row shows 8 h

#### Scenario: Not recorded
- **WHEN** Claude Code's record has no such time
- **THEN** the row shows the time since the session started

### Requirement: R-315 Number of sessions that need input
The title of the view SHALL say how many sessions of the workspace need input, with or without a session file, also while the view is collapsed. The icon of the Explorer SHALL have a marker with the same number, which says in words what it counts. Both stay when the user has looked at the session, and are absent when no session needs input. Working and finished sessions, and those of other projects, MUST NOT be counted.

#### Scenario: Session asks while the view is collapsed
- **WHEN** the view is collapsed and one session starts to need input
- **THEN** the title and the icon of the Explorer show 1

#### Scenario: Question seen and not answered
- **WHEN** the user opens that session and goes on without an answer
- **THEN** both still show 1

#### Scenario: Question answered
- **WHEN** the user answers it and no other session needs input
- **THEN** the title is only the name of the view and the marker is gone
