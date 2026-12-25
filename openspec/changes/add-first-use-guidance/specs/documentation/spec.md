## ADDED Requirements

### Requirement: R-642 Where conversations are
The README SHALL say that conversations are kept by Claude Code in `~/.claude/projects`, and that the extension neither copies nor manages them.

#### Scenario: Reading the README
- **WHEN** a user wants to know where a conversation is stored
- **THEN** the README has the answer

### Requirement: R-119 Conversations belong to a directory
The README SHALL say that Claude Code keeps conversations per working directory, so `claude --resume` in one folder does not list the sessions of another.

#### Scenario: Conversation not listed
- **WHEN** a user misses a session in `claude --resume`
- **THEN** the README explains why

### Requirement: R-903 Screen reader mode
The README SHALL describe Claude Code's `--ax-screen-reader` mode and say that attached background sessions are still drawn full screen.

#### Scenario: Screen reader user
- **WHEN** a screen reader user reads the README
- **THEN** it says which mode exists and what its limit is

### Requirement: R-723 Not affiliated
The README SHALL say that the extension is not affiliated with Anthropic.

#### Scenario: Reading the README
- **WHEN** a user reads the README
- **THEN** it has that sentence
