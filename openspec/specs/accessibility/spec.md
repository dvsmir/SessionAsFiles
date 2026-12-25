# accessibility Specification

## Purpose

Makes sure that nobody depends on colour, on a small badge or on one theme to know how a session is doing, and that the texts can be translated.

## Requirements

### Requirement: R-900 Never by colour alone
Every state SHALL have words besides its colour, and `sessionFiles.decorations.style` SHALL offer signs that differ in shape. States that share a sign have different words.

#### Scenario: Colours not visible
- **WHEN** a user cannot tell the colours apart and chooses the style `symbols`
- **THEN** `!`, `✕`, `✓` and `●` tell the important states apart

#### Scenario: Default style
- **WHEN** a user points at a dot
- **THEN** the tooltip names the state in words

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
Apart from the coloured dots, which are characters with a colour of their own, the system MUST use theme colours only. The colour of a question is a theme colour of the extension, with values for light, dark and high-contrast themes.

#### Scenario: High contrast
- **WHEN** a user changes to a high-contrast theme
- **THEN** the name of a file with a question has the value for that theme
