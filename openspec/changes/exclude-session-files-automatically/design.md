## Context

`flows/gitExclude.ts` finds the git folder by itself and only looks for its own line in `info/exclude`. It does not know `.gitignore` or the user's global list. In a worktree, `.git` is a file that names a folder of its own, but git reads `info/exclude` of the main repository.

## Goals / Non-Goals

**Goals:**
- A new session file never shows up as new in git.
- No tracked file changes (R-230).

**Non-Goals:**
- Files that are committed already. Ignoring has no effect on them.
- Session files that nobody created here, for example in a fresh clone.

## Decisions

**`always` is the default**, and `ask` and `never` stay. "Never ask again" was stored as `never` and keeps its meaning. A log line says what was written.

**Git says whether the file is ignored**: `git check-ignore -q`, with the full path of `git` found first (R-611). If git is not found or fails, only the exclude file itself is checked, as before. `.gitignore` as the place was considered and dropped: it is a change to commit, also in repositories of others.

**The exclude file** is that of the folder named in `commondir`, if the git folder has such a file, which is how git marks a worktree.

## Risks / Trade-offs

- [Something is written without a question] → One line in a file that is local to the clone. `never` turns it off.
- [A rule that un-ignores session files in `.gitignore` wins over the exclude file] → That is the user's own decision.
