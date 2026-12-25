# explorer-badges Specification

## Purpose

Shows in the Explorer how sessions are doing, with a coloured dot per state. Only a session that waits for an answer also colours the name of its file, because that is the one state in which nothing goes on without the user. The signs must not be mistaken for those of version control.

## Requirements

### Requirement: R-300 Badges
Each badge SHALL be one or two characters with a theme colour and a tooltip that names the state in words. A session file that never started has no badge.

#### Scenario: Tooltip
- **WHEN** a user points at the badge of a session
- **THEN** the tooltip has the state and the job id, and what the session waits for when that is known

### Requirement: R-300 Signs and colours
The system SHALL use these signs, and MUST NOT use the first three colours for any other state.

| State | Sign | Colour |
| --- | --- | --- |
| needs input | `!` | yellow |
| failed | `✕` | error red |
| done | `✓` | green |
| working | `●` | ordinary label colour |
| idle, awaiting first prompt | `○` | muted |
| stopped, sandbox stopped | `–` | disabled |
| job not found, unrecognised | `?` | muted |

#### Scenario: Failed session
- **WHEN** a session fails
- **THEN** its file has a red `✕`

### Requirement: R-306 Weak for progress, prominent for a request
A working session SHALL have a dot in the ordinary label colour, so that the file name does not change colour. Only a session that wants the user, because it asks something or has ended by itself, gets a badge that colours the file name.

#### Scenario: Session starts working
- **WHEN** a session begins to work
- **THEN** a dot appears beside the file name and the name keeps its colour

#### Scenario: Session asks something
- **WHEN** a session needs input
- **THEN** the file has a yellow `!` and its name is yellow

### Requirement: R-306 How much is shown
`sessionFiles.decorations.level` SHALL choose what gets a badge: `progress` (the default) shows questions, endings and work, `attention` shows questions and endings only, `all` shows every state. `sessionFiles.decorations.enabled` turns badges off.

#### Scenario: Idle session by default
- **WHEN** the level is `progress` and a session is idle
- **THEN** its file has no badge

#### Scenario: Only what needs attention
- **WHEN** the level is `attention` and a session works
- **THEN** its file has no badge

### Requirement: R-301 Folders show the most urgent session inside
A folder SHALL show one badge for the session files in it, chosen in the order needs input, failed, done, working, then the quiet states. At the level `attention` only a question reaches the folder. `sessionFiles.decorations.propagateToFolders` turns this off.

#### Scenario: Finished and working
- **WHEN** a folder has a finished and a working session
- **THEN** the folder shows `✓`

#### Scenario: Attention level
- **WHEN** the level is `attention` and a session in a folder finishes
- **THEN** the file has a badge and the folder has none

### Requirement: R-307 News that was read goes quiet
When the user has looked at a session, the system SHALL remove the badge of its question or ending from the file and its folders until the state changes again. Looking means that its terminal is the active one in a focused window, or that the user peeked at its output. It is remembered across reloads.

#### Scenario: Finished session opened
- **WHEN** a user opens a session with a `✓`
- **THEN** the badge disappears and stays away after a reload

#### Scenario: Finishes again
- **WHEN** that session works again and finishes
- **THEN** the `✓` is back

#### Scenario: Change on screen
- **WHEN** a session finishes while its terminal is in front of the user
- **THEN** no `✓` appears

### Requirement: R-307 Facts are not cleared by looking
The dot of a working session, and every badge at the level `all`, MUST stay when the user looks at the session.

#### Scenario: Working session opened
- **WHEN** a user opens a working session
- **THEN** its file keeps the dot
