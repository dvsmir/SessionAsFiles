# Design

## Context

- `src/core/presentation.ts` has one table with badge, colour, icon, words and priority per state. `effectiveAttention` drops questions and endings that were seen. `presentDerived` mutes the colour of parked sessions.
- `SessionDecorationProvider` (`src/ui/decorations.ts`) answers for files and folders. It is registered once at the start.
- `AttachmentManager` creates and adopts the terminals, and knows which session each belongs to.
- What VS Code does with decorations is measured in S-16. The main points: a provider is asked about tabs with `vscode-terminal:/<workspace>/<number>`, the number is not in the API, and of two providers the one registered later decides the name colour.

## Goals / Non-Goals

**Goals:**
- One decision per session: file, tab, and later the sessions view cannot disagree.
- Everything that relies on undocumented behaviour is in one place and fails silently.

**Non-Goals:**
- Changing the status bar. Its background still goes away once a question was seen; the count stays.
- A setting for each colour. The dots are characters. Who wants other signs has `symbols`.
- Signs in the terminal panel's list or in the windows' title.

## Decisions

**Emoji as badges.** A badge is text of one or two characters, coloured like the name. A coloured dot beside a name in its normal colour is only possible with characters that bring their colour. A chat icon as a badge would need a proposed API. The colour of the *icon* cannot follow the state in the Explorer; that is what the sessions view is for.

**The table gets both styles** (`dot`, `symbol`), and the colour becomes the exception: only needs input has one. The symbols keep the shapes of today but not their colours, so that a name colour always means a question. The state *done* no longer paints a name green, which is git's colour for new files.

**Questions are facts.** `effectiveAttention` treats a seen question like an unseen one. `seen` itself does not change, because the status bar background and the restored marks still use it. Folders follow the same function.

**Parked sessions are no longer muted.** A dot cannot be muted, and a parked session with an open question still waits. `presentDerived` goes away, and the tooltip stays.

**Pink is a colour of the extension**, `sessionFiles.needsInputForeground`: dark `#FF79C6`, light `#BE185D`, with stronger values for high contrast. VS Code's pink chart colour does not exist in every version. Orange and yellow were tried and are too close to git's *modified* and to warnings.

**The file icon comes from a language** `session-file` for `.session`, with a light and a dark SVG. A file icon theme of our own would replace the user's. Side effect: a session file opened as text shows that language in the status bar. It gets no grammar.

**Registering again after git.** VS Code puts the provider registered last first. When the built-in git extension is active, the provider is registered again after git has initialised and after each repository it opens, 500 ms later and at most once per burst. The new registration comes before the old one is disposed, so nothing flickers. Without the git extension, or if its API changes, nothing is done, and the worst case is git's name colour beside our dot.

**Matching tabs is a pure function with events as input** (`src/core/tabMatch.ts`), because the rules matter more than the API:

1. *Created here:* the next new number after our `createTerminal` belongs to that terminal, provided that no other terminal was opened in between. `AttachmentManager` therefore creates terminals one after the other.
2. *At the start:* the sorted numbers belong to the editor terminals in the order of `window.terminals`, if both lists have the same length. Otherwise none is matched.
3. A match stays until its terminal closes. Numbers that appear later without rule 1 are ignored.

Matching the whole list again on every event was rejected: after a reload a panel terminal can have a later number and an earlier place in the list (S-16), so moving it into the editor area would shift all dots by one. An editor terminal is one whose name is the label of a terminal tab.

**One provider answers for all three**: files, folders and tabs. For a tab it looks up the session and returns the decoration of its file. `src/ui/tabDecorations.ts` collects the numbers and fires changes for them.

**No new setting for tabs.** VS Code has `workbench.editor.decorations.badges` and `.colors` for that, and `sessionFiles.decorations.enabled` turns everything off.

## Risks / Trade-offs

- [VS Code stops asking about terminal tabs, or changes the address] → No dots in tabs, nothing else. The integration test for tabs fails and shows it.
- [A wrong match would point the user to the wrong session] → Rules 1 and 2 prefer no match. The first task tries closing, moving and restarting before anything is built on them.
- [Red and green dots look the same to some people] → Tooltip, the style `symbols`, and the pink name for the one state that needs action.
- [Emoji look different on each system] → They are ordinary characters of Unicode 12 and earlier. macOS and Linux are looked at when someone has them.
- [`🟡, M` is wide] → VS Code joins the badges. Session files are usually excluded from git (R-230) and then have no letter.
