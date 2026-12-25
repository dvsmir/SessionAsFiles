# commands-and-settings Specification

## Purpose

Defines the commands and settings as a whole. What a single command or setting does is specified in the capability it belongs to.

## Requirements

### Requirement: R-400 Commands work without a selection
Every command that acts on a session SHALL also work from the Command Palette. It takes the session of the active tab or terminal, or lets the user pick one. Commands that only make sense in a menu are hidden from the palette, and commands that run Claude Code are hidden in an untrusted workspace.

#### Scenario: Stop from the palette
- **WHEN** no session is active, two exist, and a user runs **Stop Session** from the palette
- **THEN** the user picks one of them

#### Scenario: No session files
- **WHEN** a user runs such a command in a workspace without session files
- **THEN** a message says that there are none

### Requirement: R-400 A menu acts on what was clicked
A command from the menu of a terminal tab MUST act on that terminal's session. When that terminal has none, it says so and does nothing.

#### Scenario: Another file is active
- **WHEN** a user detaches from the menu of one session's tab while another session file is active
- **THEN** the clicked session is detached

### Requirement: R-401 No keyboard shortcuts by default
The system MUST NOT define keyboard shortcuts, because the session in the terminal needs most of them.

#### Scenario: Fresh installation
- **WHEN** the extension is installed
- **THEN** no key does anything new

### Requirement: R-404 Diagnostics
`Sessions: Run Claude Doctor` SHALL open a report with the versions, the Claude Code and `sbx` executables that were found, the settings that matter, the sessions and their states, the last successful poll, and the output of `claude doctor`. `Sessions: Show Supervisor Status` shows what `claude daemon status` says.

#### Scenario: Claude Code is missing
- **WHEN** a user runs the report and Claude Code is not installed
- **THEN** the report opens and says that it is not usable and why

### Requirement: R-410 Settings apply without a reload
A changed setting SHALL take effect without reloading the window. Flags for new sessions apply to sessions started afterwards.

#### Scenario: Badge level
- **WHEN** a user changes `sessionFiles.decorations.level`
- **THEN** the badges change at once

### Requirement: R-411 Lowest poll interval
The system MUST NOT poll at an interval shorter than 2000 ms, whatever the settings say.

#### Scenario: Interval of 100
- **WHEN** `sessionFiles.poll.activeIntervalMs` is 100
- **THEN** the interval used is 2000 ms

### Requirement: R-412 Every setting is described and scoped
Each setting SHALL be under `sessionFiles`, with a description, a default and a scope. Settings that name an executable or are passed to Claude Code as `--settings` MUST have the scope `machine`, so that a workspace cannot set them.

#### Scenario: Executable set by a workspace
- **WHEN** a repository's `.vscode/settings.json` sets `sessionFiles.executablePath`
- **THEN** the value is ignored
