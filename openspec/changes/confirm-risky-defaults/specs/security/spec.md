## MODIFIED Requirements

### Requirement: R-622 Weaker permission checks are confirmed
When `sessionFiles.defaults.permissionMode` is `auto`, `dontAsk` or `bypassPermissions`, the system MUST ask before the first session in each workspace that uses it. The answer is remembered for that mode and workspace. Without a confirmation no session starts.

#### Scenario: Setting synced from another computer
- **WHEN** the mode is `bypassPermissions` and was never confirmed here
- **THEN** the user is asked before a session starts

#### Scenario: Confirmed in another workspace
- **WHEN** the mode was confirmed in one workspace and a session starts in another
- **THEN** the user is asked again

#### Scenario: Declined
- **WHEN** the user cancels
- **THEN** no session starts and the file is unchanged

## ADDED Requirements

### Requirement: R-623 Extra directories are confirmed
When `sessionFiles.defaults.addDirs` names a directory outside the workspace, the system MUST ask before the first session in the workspace that gets access to it.

#### Scenario: Directory outside the workspace
- **WHEN** a workspace's settings add `~/.ssh` and a session starts
- **THEN** the user sees the directory and has to confirm
