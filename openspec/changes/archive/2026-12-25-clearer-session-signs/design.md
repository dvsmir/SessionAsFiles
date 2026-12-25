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

**Matching tabs is a pure function** (`src/core/tabMatch.ts`), because the rules matter more than the API. S-16 has the measurements:

1. One new tab and one new number belong together.
2. Otherwise the provider is registered again. VS Code then asks about every tab in the order of `window.tabGroups`, and if both lists have the same length, that is the match.
3. The list in the terminal panel asks too when it has two or more terminals. Once all tabs are known, its numbers are set aside. In a window that was just loaded they come after those of the tabs, so the tabs come first and the rest must be as many as the panel has terminals. This is not true after a restart of only the extension host, which `env.sessionId` tells apart, or after a new editor group.
4. An order that contradicts what is known is not used. A match stays until its terminal closes, also when the terminal moves.

The first version of this design matched the sorted numbers with `window.terminals`. The first task showed that this is wrong after a restart of the extension host. With `workbench.editor.showTabs` other than `multiple`, VS Code asks about some tabs only, and nothing is matched.

**One provider answers for all three**: files, folders and tabs. For a tab it looks up the session and returns the decoration of its file. `src/ui/terminalTabs.ts` collects the numbers and says when one is matched.

**No new setting for tabs.** VS Code has `workbench.editor.decorations.badges` and `.colors` for that, and `sessionFiles.decorations.enabled` turns everything off.

## Risks / Trade-offs

- [VS Code stops asking about terminal tabs, or changes the address] → No dots in tabs, nothing else. The integration test for tabs fails and shows it.
- [A wrong match would point the user to the wrong session] → Every rule prefers no match. They were tried with random moves, reloads and restarts, without a wrong match (S-16).
- [Red and green dots look the same to some people] → Tooltip, the style `symbols`, and the pink name for the one state that needs action.
- [Emoji look different on each system] → They are ordinary characters of Unicode 12 and earlier. macOS and Linux are looked at when someone has them.
- [On a folder with changed files VS Code shows git's dot in place of every badge, so a finished or working session inside is not visible there] → A question colours the name of the folder, which git's dot does not hide. The file, the tab and the status bar show the rest.
- [`🟡, M` is wide] → VS Code joins the badges. Session files are usually excluded from git (R-230) and then have no letter.
