# status-bar Specification

## Purpose

Shows the state of all sessions in one place that is always visible. Unlike the signs in the Explorer and on the tabs, it does not depend on what is open.

## Requirements

### Requirement: R-320 Counts in the status bar
The status bar SHALL show how many sessions the workspace's files have, how many are working, and how many need input, as in `✨ 3 · ⟳ 2 · 1!`. A count of zero is left out. Without any session, or with `sessionFiles.statusBar.enabled` off, the item is hidden.

#### Scenario: One working, one asking
- **WHEN** three files have sessions, one of them works and one needs input
- **THEN** the item shows 3, 1 working and `1!`

#### Scenario: No sessions
- **WHEN** no file has a session
- **THEN** the item is not shown

### Requirement: R-320 Background for unread questions
The item SHALL have the warning background while a session needs input and the user has not looked at it (R-307). Working sessions MUST NOT give it a background. A question the user has seen is still counted.

#### Scenario: Question seen
- **WHEN** the user opens the only session that needs input and does not answer
- **THEN** `1!` stays and the background goes away

### Requirement: R-320 Picking a session
Selecting the item SHALL focus the sessions view, or, when the view is turned off, list all session files with the most urgent first and open the one the user picks. The tooltip names the five most urgent sessions with their state.

#### Scenario: Select
- **WHEN** a user selects the item
- **THEN** the sessions view has the focus

#### Scenario: Pick
- **WHEN** `sessionFiles.tree.enabled` is off and a user selects the item and picks a session
- **THEN** that session opens

### Requirement: R-321 Outdated numbers are marked
While the state of the sessions cannot be read, the item SHALL show a warning sign, and the tooltip says since when the numbers are outdated.

#### Scenario: Claude Code stops answering
- **WHEN** reading the state fails
- **THEN** the item shows `$(warning)` with the last known counts
