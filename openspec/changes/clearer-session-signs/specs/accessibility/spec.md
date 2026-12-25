## MODIFIED Requirements

### Requirement: R-900 Never by colour alone
Every state SHALL have words besides its colour, and `sessionFiles.decorations.style` SHALL offer signs that differ in shape. States that share a sign have different words.

#### Scenario: Colours not visible
- **WHEN** a user cannot tell the colours apart and chooses the style `symbols`
- **THEN** `!`, `✕`, `✓` and `●` tell the important states apart

#### Scenario: Default style
- **WHEN** a user points at a dot
- **THEN** the tooltip names the state in words

### Requirement: R-905 Colours come from the theme
Apart from the coloured dots, which are characters with a colour of their own, the system MUST use theme colours only. The colour of a question is a theme colour of the extension, with values for light, dark and high-contrast themes.

#### Scenario: High contrast
- **WHEN** a user changes to a high-contrast theme
- **THEN** the name of a file with a question has the value for that theme
