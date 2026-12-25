# Changelog

All notable changes to this extension are documented here, per
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.3] — 2026-12-25

### Changed

- The README and the description say what the extension is for: AI sessions as files, with Claude Code as the first
  agent supported.
- The README is a short introduction. Every feature and setting in detail is in `docs/guide.md`.

## [0.5.2] — 2026-12-25

### Changed

- First version for the Visual Studio Marketplace. The extension's id is now `dvsmir.session-files`. Uninstall
  `session-files.session-files` if you installed an earlier `.vsix`, or both will run.
- The extension has an icon, and the README is written for users. Building and testing moved to `docs/development.md`.

## [0.5.1] — 2026-12-25

### Changed

- Creating a session file keeps it out of git without a question: `*.session` is added to `.git/info/exclude`, which is
  local to the clone. `sessionFiles.gitExclude` can be set to `ask` or `never`.

### Fixed

- The extension offered to exclude session files that git already ignored, and in a git worktree accepting had no
  effect.

## [0.5.0] — 2026-12-25

### Added

- The title of the Sessions view says how many sessions need input, for example **Sessions (🟡 1)**, also while the
  view is collapsed. The icon of the Explorer has the same number.
- A button in the title switches between the latest change first and alphabetical order (`sessionFiles.tree.sortBy`).
- With `sessionFiles.decorations.style` set to `symbols`, the icons in the view differ in shape, not only in colour.

### Changed

- The Sessions view is one list without groups, the latest change of state first.
- A row shows only the icon, the name, the folder and the time since the last change of state. The time was that since
  the start before. What the session asks or does, and that it has no file, is in the tooltip.

## [0.4.1] — 2026-12-25

### Fixed

- The Sessions view was missing, and the status bar item did nothing, after an update from a version without the view
  with **Restart Extensions** instead of a window reload.

## [0.4.0] — 2026-12-25

### Added

- A **Sessions** view in the Explorer: all sessions of the workspace, grouped by state, each with a chat icon in the
  colour of its state, its age, its folder and what Claude Code says about the work. `sessionFiles.tree.enabled`
  turns it off.
- The view also lists background sessions that have no file, such as those started in a terminal. **Import Session
  to File…** creates a file for one.
- `sessionFiles.tree.showOtherProjects` adds the sessions of other projects, read-only.

### Changed

- The status bar item goes to the Sessions view. With the view turned off it opens the list as before.

## [0.3.1] — 2026-12-25

### Fixed

- A session that finished its task and only asks about next steps counts as finished (🟢). It was shown as
  waiting for an answer, with a notification. A question dialog, a permission and a plan to approve still are.

## [0.3.0] — 2026-12-25

### Added

- The tab of an open session shows its state, with the same sign as its file.
- Session files have a chat icon.
- `sessionFiles.decorations.style`: `symbols` shows `!`, `✕`, `✓` and `●` instead of coloured dots.

### Changed

- The signs in the Explorer are coloured dots, which are not easily taken for git's: 🟡 needs input,
  🔵 works, 🟢 finished, 🔴 failed. Only a session that needs input colours a name, that of its file and of
  the folders around it, in pink (`sessionFiles.needsInputForeground`), also when git marks them.
- The sign of a question stays until the question is answered. Before, it went away after a look.

## [0.2.3] — 2026-12-25

### Removed

- **Show question** in the notification for a waiting session. It opened a separate read-only document;
  **Answer** opens the session, where the question is.

## [0.2.2] — 2026-12-25

### Added

- **New Session in Docker Sandbox…** (#5), beside **New Session in Folder…** in the Explorer menu. Claude
  Code runs in a Docker sandbox that sees only the folders shared with it. Use a sandbox that already
  shares the folder, or let the extension create one for the workspace. Opening, detaching, restarting,
  stopping, badges and notifications work as for other sessions.

  **A sandboxed session stops when VS Code closes**, because Docker stops a sandbox that nobody uses.
  Opening the file again continues the conversation. While VS Code is open, closing the tab does not stop
  the work. Needs Docker Sandboxes (`sbx`), found automatically or through
  `sessionFiles.sandboxExecutablePath`.

### Fixed

- The first session created in a git repository did not open until the question about
  `.git/info/exclude` was answered.

## [0.2.1] — 2026-12-25

### Added

- **Restart Session in the context menus**: right-click a `.session` file in the Explorer, or the
  attached terminal's tab. It respawns the process with the same id and conversation so it re-reads
  your Claude settings files. The confirmation dialog states what is not re-read: environment
  variables, which a background session inherits from the supervisor as they were when the supervisor
  started. It also warns when the session is mid-turn. An open viewer is detached first and
  re-attached afterwards, also when the restart fails. If the session is gone after a failed restart,
  the error says so and points to Recover Session.
- **Errors offer their fix as a command you can run.** When an error has a known fix, the editor
  shows a **Fix** section: the exact command, the folder it runs in, and a **Run in terminal** button.
  A notification for the same error has the same button. Three errors have one so far:
  - a folder Claude Code does not trust yet: run `claude` there;
  - a session that started but could not be matched to its file: run `claude agents --cwd <folder>`;
  - a session that failed right after starting: run `claude logs <id>`.

### Changed

- **Notifications say who is asking and what each button does** (#7). A question now reads *Claude Code
  session "MyApp" is waiting for your answer: “…”*, with **Answer**, **Show question** and **Don't notify
  for this session** in place of Attach, Peek and Mute this session. It has an information icon, not a
  warning one. After a failure, **Show output** comes first.
- **Peek Session Output opens at the newest output, as plain text.** Terminal colour and cursor codes are
  removed. For a session that is waiting for you, it ends with the whole question.

### Fixed

- **Session tabs come back after VS Code restarts** (#8). When VS Code could not reconnect them, for
  example after a crash or an update restart, they came back as empty shells and the session was
  forgotten. Now each session that was open is attached again in its old editor group, without taking
  focus, and the empty shell is closed. This also works with
  `terminal.integrated.enablePersistentSessions` off.
- **Restart Session on a terminal's menu restarts that terminal's session** (#3). With another
  `.session` file open in the active editor tab, it asked to restart that file's session instead. Detach
  and Restart also no longer pick a session for you when the terminal you right-clicked has none.
- **A folder Claude Code has not trusted yet gets its own message, and a one-click way out** (#1).
  Before, opening a `.session` file there showed a generic `DISPATCH_FAILED`, and the cause was only
  in the log. Now the editor says *Claude Code does not trust \<folder\> yet*, shows what the CLI
  printed, and offers to run `claude` in that folder. Accept the trust prompt in the terminal that
  opens: the session starts and opens by itself, and the helper terminal closes. You don't need to go
  back and try again. The editor stops waiting after 5 minutes, when you close that terminal, or when
  you select Stop waiting.
- **The command line in the editor is the real one.** It used to show the template `--bg --name
  "<file name>" …`, which looked as if the arguments were never filled in. It now shows the actual
  name and flags, both while starting and on failure. Any start failure now shows the CLI's own
  output in the editor, not only the error code.
- **Start session works when `sessionFiles.openAction` is `peek`.** The button ran the same check
  that had stopped the session, so it never started one.

## [0.2.0] — 2026-09-23

Internal, unpublished. The indicator redesign: weak for progress, loud for a request, quiet again
once you have looked.

### Changed

- **Progress is badged again, weakly.** A working session shows a small `●` beside its name in the
  Explorer, in the ordinary label colour — you can see it is still running without the file name
  changing colour. A question (`!`, yellow) or an ending (`✓` green, `✕` red) stays prominent. The new
  default is `sessionFiles.decorations.level: "progress"`; the previous behaviour — no progress dot at
  all — is still there as `"attention"`, and `"all"` is unchanged (R-306).
- Collapsed folders now roll up the most urgent thing inside them at the default level: a question
  beats an ending beats work in progress. At `"attention"` folders still light up only for a question
  (R-301).
- Changing `sessionFiles.decorations.level` repaints the Explorer immediately instead of waiting for a
  state change.
- **Loud badges clear once you have looked.** Open a session's terminal, switch to its tab, or peek
  its logs, and its `!`, `✓` or `✕` badge goes away — on the file, on its folders, and as the status
  bar's warning background — until the state changes again. Survives a window reload. The `●` for
  running work is a fact rather than news and is never cleared; the status bar's `N!` count still
  includes a question you looked at but did not answer (R-307).

### Added

- **Notifications when a session asks something.** A toast on the transition into *needs input*, with
  Attach · Peek · Mute this session. Never on a poll that changed nothing, never while that session's
  terminal is the active one, never again for the same state after a window reload, and more than two
  within five seconds collapse into one summary. `sessionFiles.notifications` (`needsInput` default,
  `all` adds finished and failed, `none`) (R-330…R-333).
- **Status bar item**: `$(sparkle) 3 · $(sync~spin) 2 · 1!` — tracked, working, waiting for you.
  Hidden when nothing is bound; takes the warning background only while a session needs input; swaps
  the sparkle for a warning when the poll is stale. Click for a quick pick of sessions, most urgent
  first (`Session: Show Sessions…`). `sessionFiles.statusBar.enabled` hides it (R-320, R-321).
  This is the stand-in for a live indicator on the terminal tab, which VS Code's API does not allow:
  a terminal's icon and colour are fixed at creation (R-122).

- `sessionFiles.terminal.tui` (default `fullscreen`): sessions the extension starts use Claude Code's
  alt-screen renderer — no flicker, and scrollback virtualised inside the session instead of spilled
  into a tab you also scroll. It travels per session as `--settings`, so **your own
  `~/.claude/settings.json` is never modified** and `claude` in a plain terminal is unaffected. The
  flag is recorded in the job's `respawnFlags`, so **Session: Restart** keeps the renderer. `default`
  returns the classic renderer, with VS Code's own scrollback, find and selection; `inherit` adds no
  flag and leaves the choice entirely to the CLI. Applies at session creation (R-125, S-11).

## [0.1.0] — internal, unpublished

M1: a `.session` file is a working durable handle to a Claude Code background job.

### Added

- Open a `.session` file → an editor-area terminal running `claude attach <id>`; close the tab and the
  job keeps working. This is the release gate, and it is covered by an automated test.
- Create sessions from the Explorer (`Session: New Session in Folder…`) or beside a file; the file name
  is the session name, and the folder it lives in is the job's working directory.
- Explorer badges that speak only when a session wants you — a question (`!`) or an ending (`✓` / `✕`).
  Progress is deliberately not badged; `sessionFiles.decorations.level: "all"` restores the full set.
- Lifecycle commands: stop, restart, delete, detach, peek logs, recover a session whose job is gone,
  copy the job id, diagnostics, and an output channel that logs every CLI invocation with argv, cwd,
  exit code and duration.
- Rename or move a file and the binding follows it; delete the file and `sessionFiles.stopOnDelete`
  decides what happens to the job.
- Terminals are adopted again after a window reload, when persistent sessions are enabled.
- An offer to keep `*.session` out of git via `.git/info/exclude`.

### Notes

- Developed and verified on Windows 11. No runtime dependencies, no daemon of its own, no native
  modules.
- R-165 (eviction detection) is excluded: both of its signals live in the attach client's output, which
  a `vscode.Terminal` does not expose to its creator. See `docs/architecture.md` §7.
