# sessions-view Specification

## Purpose

One list of all background sessions of the workspace, by state, with or without a session file, and the actions on them.

## Requirements

### Requirement: R-310 Sessions grouped by state
The view SHALL group sessions by state in the order needs input, working, idle, done, failed, stopped, not found, files that never started. `sessionFiles.tree.enabled` turns the view off. The view is there once the extension has started, which it does not do for the view alone (R-810).

#### Scenario: Question on top
- **WHEN** one session needs input and five are idle
- **THEN** the one that needs input is the first in the view

### Requirement: R-311 What a row shows
A row SHALL show the name, the age, the working directory relative to the workspace, and a line of detail when there is one. The detail comes from Claude Code's record of the job, never from a call per row. A missing detail is not an error. The state is also given in words, for screen readers.

#### Scenario: No detail
- **WHEN** the record of a job cannot be read
- **THEN** the row shows everything else

### Requirement: R-311 The icon shows the state
Every row SHALL have a chat icon in the colour of its state, matching the dots in the Explorer (R-300): yellow for needs input, blue for working, green for finished, red for failed, and a muted colour for the others. Unlike a dot in the Explorer, the colour stays when the user has looked.

#### Scenario: Session asks something
- **WHEN** a session goes from working to needs input
- **THEN** its icon changes from blue to yellow and the row moves to that group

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
With `sessionFiles.tree.showOtherProjects` on (default off), the view SHALL also list sessions outside the workspace. They are read-only.

#### Scenario: Default
- **WHEN** the setting is off
- **THEN** only sessions of this workspace are listed
