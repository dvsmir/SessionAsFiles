# accessibility Specification

## Purpose

Makes sure that nobody depends on colour, on a small badge or on one theme to know how a session is doing, and that the texts can be translated.

## Requirements

### Requirement: R-900 Never by colour alone
Every state SHALL have a sign and words besides its colour. States that share a sign have different words.

#### Scenario: Colours not visible
- **WHEN** a user cannot tell the colours apart
- **THEN** `!`, `✕`, `✓` and `●` still tell the important states apart

### Requirement: R-901 Text for screen readers
Badges and the status bar SHALL have a tooltip that says in words what they mean.

#### Scenario: Badge
- **WHEN** a screen reader reads a file with a badge
- **THEN** it can read the state in words

### Requirement: R-902 Questions are announced
With default settings a session that needs input MUST be announced with a notification, not only with a badge.

#### Scenario: Question in the background
- **WHEN** a session asks something while the user works in another file
- **THEN** a notification appears, which screen readers announce

### Requirement: R-904 Texts can be translated
Titles, setting descriptions and the texts of notifications, tabs and tooltips SHALL go through VS Code's translation functions, apart from the messages of some errors. The extension ships in English.

#### Scenario: Manifest
- **WHEN** a command or setting is added
- **THEN** its text is in `package.nls.json`

### Requirement: R-905 Colours come from the theme
The system MUST use theme colours only, never fixed values.

#### Scenario: High contrast
- **WHEN** a user changes to a high-contrast theme
- **THEN** the badges use that theme's colours
