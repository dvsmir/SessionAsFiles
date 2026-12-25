# session-file Specification

## Purpose

Defines what a `.session` file contains and how it is read and written, so that a file can name a session without being able to configure one, and so that the user's own notes in it are never damaged.

## Requirements

### Requirement: R-200 The first line is the only content that is read
The system SHALL read nothing from a session file except its first line, which names a session. No other part of the file is parsed, validated or passed to Claude Code in any form.

#### Scenario: Notes below the id
- **WHEN** a file holds `7c5dcf5d` on the first line and any text below it
- **THEN** the file is bound to session `7c5dcf5d` and the text has no effect

#### Scenario: Text that looks like configuration
- **WHEN** a line below the first says `permissionMode: bypassPermissions`
- **THEN** nothing about the session changes

### Requirement: R-201 Accepted forms of the first line
The system SHALL accept a short job id (6 to 8 hexadecimal characters), a full conversation UUID, either of them after `id:`, and any of these with spaces around it. A UUID stands for the short id made of its first 8 characters.

#### Scenario: UUID
- **WHEN** the first line is `7c5dcf5d-7d0d-4a52-9c1e-000000000000`
- **THEN** the file is bound to session `7c5dcf5d`

#### Scenario: Prefix and spaces
- **WHEN** the first line is `  id: 7C5DCF5D  `
- **THEN** the file is bound to session `7c5dcf5d`

### Requirement: R-201 Written form of the first line
The system SHALL write only the canonical form: 8 lowercase hexadecimal characters, after `<sandbox>/` for a session in a Docker sandbox. It MUST refuse to write anything else.

#### Scenario: New binding
- **WHEN** a session starts for a new, empty file
- **THEN** the file holds exactly the id and one line break

### Requirement: R-203 The short id is never expanded by guessing
The short id equals the first 8 characters of the conversation UUID. The system MUST NOT use this relation to decide which session a file belongs to, what state it is in, or what happens to it. It is used only to shorten a UUID that the user put in a file.

#### Scenario: Conversation id needed
- **WHEN** the full conversation UUID of a session is needed
- **THEN** it is read from what Claude Code reports, not built from the short id

### Requirement: R-210 An empty file is a session that has not started
The system SHALL treat a file that is empty, or whose first line is blank, as a valid session file without a session.

#### Scenario: New File in the Explorer
- **WHEN** a user creates an empty `foo.session` with VS Code's own New File and opens it
- **THEN** a session starts and its id is written into the file

### Requirement: R-211 A pasted id is a working session file
The system SHALL accept a file whose id was typed or pasted by hand exactly as one it wrote itself.

#### Scenario: Id copied from a terminal
- **WHEN** a user puts the id printed by `claude --bg` into a new session file and opens it
- **THEN** the file attaches to that session

### Requirement: R-212 A file that does not name a session
When the first line is neither blank nor a valid name of a session, the system MUST NOT change the file or start a session from it. It SHALL say what is wrong with the line and offer to open the file as text.

#### Scenario: Ordinary text
- **WHEN** a user opens a session file whose first line is `hello world`
- **THEN** the tab says that the file does not start with a job id and why, and offers **Open as text**

### Requirement: R-213 Everything below the first line belongs to the user
The system MUST keep all content after the first line as it is, and MUST NOT send it to a session.

#### Scenario: Checklist in a session file
- **WHEN** a user keeps a checklist below the id and opens the file
- **THEN** the checklist is unchanged and the session has not received it

### Requirement: R-220 Writing replaces the first line only
When the system writes to a file, everything from the first line break onward MUST stay byte for byte the same, including line endings, trailing spaces and characters outside ASCII. A byte order mark at the start is kept too.

#### Scenario: Windows line endings and a byte order mark
- **WHEN** an id is written into a file that has a byte order mark, CRLF line endings and notes
- **THEN** only the text of the first line differs afterwards

### Requirement: R-221 Writing does not overwrite someone else's edit
When the file is open in an editor, the system SHALL write through that editor and save, so that unsaved changes survive. Otherwise it MUST check that the file did not change while it was read, and that the id it wrote is there afterwards. On a mismatch it tries once more, then reports `FILE_CONFLICT`.

#### Scenario: Unsaved notes
- **WHEN** the file is open with unsaved notes and a new id is written
- **THEN** the notes are still there

#### Scenario: Another program keeps writing the file
- **WHEN** the file changes during both attempts
- **THEN** the user is told that the id was not written

### Requirement: R-223 Opening never changes a file that has a session
Opening a file that already names a session MUST NOT modify it, whichever accepted form the name has.

#### Scenario: Clean working tree
- **WHEN** a user opens a committed session file that holds a UUID
- **THEN** git reports no change
