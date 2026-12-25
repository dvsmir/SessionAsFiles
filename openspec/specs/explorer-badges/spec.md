# explorer-badges Specification

## Purpose

Shows in the Explorer how sessions are doing, with a coloured dot per state. Only a session that waits for an answer also colours the name of its file, because that is the one state in which nothing goes on without the user. The signs must not be mistaken for those of version control.

## Requirements

### Requirement: R-300 Badges
Each badge SHALL be one or two characters with a tooltip that names the state in words. A session file that never started has no badge.

#### Scenario: Tooltip
- **WHEN** a user points at the badge of a session
- **THEN** the tooltip has the state and the job id, and what the session waits for when that is known

### Requirement: R-300 Signs and colours
The system SHALL use these signs. `sessionFiles.decorations.style` chooses between `dots`, the default, and `symbols`.

| State | Dots | Symbols |
| --- | --- | --- |
| needs input | 🟡 | `!` |
| failed | 🔴 | `✕` |
| done | 🟢 | `✓` |
| working | 🔵 | `●` |
| idle, awaiting first prompt | ⚪ | `○` |
| stopped, sandbox stopped | ⚫ | `–` |
| job not found, unrecognised | `?` | `?` |

#### Scenario: Failed session
- **WHEN** a session fails
- **THEN** its file has a red dot

#### Scenario: Symbols
- **WHEN** the style is `symbols` and a session fails
- **THEN** its file has a `✕`

### Requirement: R-306 Weak for progress, prominent for a request
Only a session that needs input SHALL colour the name of its file. The colour is pink by default, differs from git's colours, and can be changed as `sessionFiles.needsInputForeground`. A session in any other state leaves the name as it is.

#### Scenario: Session starts working
- **WHEN** a session begins to work
- **THEN** a blue dot appears beside the file name and the name keeps its colour

#### Scenario: Session asks something
- **WHEN** a session needs input
- **THEN** the file has a yellow dot and its name is pink

### Requirement: R-306 How much is shown
`sessionFiles.decorations.level` SHALL choose what gets a badge: `progress` (the default) shows questions, endings and work, `attention` shows questions and endings only, `all` shows every state. `sessionFiles.decorations.enabled` turns badges off, those in tabs included.

#### Scenario: Idle session by default
- **WHEN** the level is `progress` and a session is idle
- **THEN** its file has no badge

#### Scenario: Only what needs attention
- **WHEN** the level is `attention` and a session works
- **THEN** its file has no badge

### Requirement: R-301 Folders show the most urgent session inside
A folder SHALL show one badge for the session files in it, chosen in the order needs input, failed, done, working, then the quiet states. A question also colours the name of the folder, like that of the file. At the level `attention` only a question reaches the folder. `sessionFiles.decorations.propagateToFolders` turns this off.

#### Scenario: Finished and working
- **WHEN** a folder has a finished and a working session
- **THEN** the folder has a green dot

#### Scenario: Question among changed files
- **WHEN** a folder has files that git shows as changed, and a session in it needs input
- **THEN** the name of the folder is pink, also when VS Code shows git's dot in place of the badge

#### Scenario: Attention level
- **WHEN** the level is `attention` and a session in a folder finishes
- **THEN** the file has a badge and the folder has none

### Requirement: R-307 News that was read goes quiet
When the user has looked at a session that has ended, the system SHALL remove the badge of the ending from the file, its tab and its folders until the state changes again. Looking means that its terminal is the active one in a focused window, or that the user peeked at its output. It is remembered across reloads.

#### Scenario: Finished session opened
- **WHEN** a user opens a session with a green dot
- **THEN** the dot disappears and stays away after a reload

#### Scenario: Finishes again
- **WHEN** that session works again and finishes
- **THEN** the green dot is back

#### Scenario: Change on screen
- **WHEN** a session finishes while its terminal is in front of the user
- **THEN** no green dot appears

### Requirement: R-307 Facts are not cleared by looking
The badge of a question, the name colour that comes with it, the badge of a working session, and every badge at the level `all` MUST stay when the user looks at the session. They change only with its state.

#### Scenario: Working session opened
- **WHEN** a user opens a working session
- **THEN** its file keeps the dot

#### Scenario: Question seen and not answered
- **WHEN** a user opens a session that needs input and goes to another file without an answer
- **THEN** its yellow dot and the pink name are still there

#### Scenario: Question answered
- **WHEN** the user answers and the session works on
- **THEN** the dot is blue and the name has its usual colour

### Requirement: R-306 Clear beside version control
When git also marks a session file, its name SHALL still have the colour of a question, and git's sign stays visible beside the badge.

#### Scenario: Changed file with a question
- **WHEN** git shows a session file as modified and its session needs input
- **THEN** the name is pink, and both the yellow dot and `M` are shown

#### Scenario: Ignored file with a question
- **WHEN** git ignores session files and a session needs input
- **THEN** its name is pink and not grey

### Requirement: R-308 Session files have an icon
Session files SHALL have a chat icon, whatever their state. An icon theme that has an icon of its own for them, or that has one icon for all files, takes precedence.

#### Scenario: Default icon theme
- **WHEN** a user looks at a session file that never started
- **THEN** it has the chat icon and no badge
