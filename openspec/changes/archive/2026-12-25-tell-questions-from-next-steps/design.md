# Design

## Context

`derive` treats any `needs` text as a question. S-17 shows that Claude Code separates the two cases: what has to be submitted is `waiting` in the listing, and a question at the end of a turn is `needsAsk` in the record of the job.

## Goals / Non-Goals

**Goals:** no alarm for finished work; no missed alarm for a real question, also with an older Claude Code.

**Non-Goals:** judging the text of a question.

## Decisions

**`needsAsk` makes it an ending, not the absence of `waiting`.** An older Claude Code did not list `waiting` for background sessions (S-10). With it, a `needs` text without `needsAsk` still counts as a question.

**The listing comes first.** `waiting` or `waitingFor` is a question whatever the record says, so a stale record cannot hide one.

**It is *done*, not a new state.** For the user it is the same as any finished turn: read it and go on. Claude Code itself lists some of these turns as `done`.

**It is checked before the missing process**, so that parking does not change the state (R-136).

## Risks / Trade-offs

- [`needsAsk` is an internal field and may go away] → The session counts as needing input again, as before this change.
- [A session that cannot go on without an answer, but asks in its text] → Shown as finished. `sessionFiles.notifications: all` notifies of these too.
