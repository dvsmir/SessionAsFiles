# notifications Specification

## Purpose

Tells the user when a session wants them, once, in words that say who asks and what. It must never repeat old news or interrupt someone who is already looking at the session.

## Requirements

### Requirement: R-330 Only a change is announced
The system SHALL notify when a session starts to need input and, depending on R-331, when it is done or failed. It MUST NOT notify when the state was not known before, when nothing changed, or for any other state.

#### Scenario: Question
- **WHEN** a working session asks something
- **THEN** one notification appears

#### Scenario: VS Code starts
- **WHEN** VS Code starts and a session has been waiting for hours
- **THEN** the badge shows it and no notification appears

### Requirement: R-330 Not while the user is looking
The system MUST NOT notify about a session whose terminal is the active one in a focused window.

#### Scenario: Question on screen
- **WHEN** the session in front of the user asks something
- **THEN** no notification appears

### Requirement: R-331 Which changes are announced
`sessionFiles.notifications` SHALL be `needsInput` (the default, questions only), `all` (also done and failed) or `none`.

#### Scenario: Finished with the default
- **WHEN** the setting is `needsInput` and a session finishes
- **THEN** the Explorer shows it and no notification appears

### Requirement: R-331 What a notification says
A notification SHALL name the session and quote its question on one line, cut to 120 characters. Its buttons are, the main one first:

| Kind | Buttons |
| --- | --- |
| question | Answer, Don't notify for this session |
| done | Open, Show output, Don't notify for this session |
| failed | Show output, Open, Don't notify for this session |

#### Scenario: Question
- **WHEN** session `fix-auth` asks "Run npm install?"
- **THEN** the message is `Claude Code session "fix-auth" is waiting for your answer: “Run npm install?”`

#### Scenario: Answer
- **WHEN** the user selects **Answer**
- **THEN** the session opens, and no other document does

### Requirement: R-331 Muting a session
**Don't notify for this session** SHALL silence that file until it is bound to a different session or deleted, and say so.

#### Scenario: New session in the same file
- **WHEN** a muted file gets a new session that asks something
- **THEN** a notification appears

### Requirement: R-332 Many at once become one
When there would be more than two notifications within 5 seconds, the system SHALL show one that counts them and offers the list of sessions.

#### Scenario: Three questions
- **WHEN** three sessions ask something at the same time
- **THEN** one notification says that 3 Claude Code sessions are waiting for your answer

### Requirement: R-333 A reload announces nothing again
The system SHALL remember the last known state of each file across reloads and forget files that are gone.

#### Scenario: Reload with a waiting session
- **WHEN** a window reloads after a question was announced
- **THEN** it is not announced again
