## MODIFIED Requirements

### Requirement: R-122 The tab is named after the file
The tab SHALL carry the name of the file. Its icon is the same in every state, because VS Code cannot change a terminal's icon or name after it was created.

#### Scenario: Session finishes while attached
- **WHEN** an attached session changes state
- **THEN** the name and the icon of its tab stay as they were, and the state is shown as R-309 says

## ADDED Requirements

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
