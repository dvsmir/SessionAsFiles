# Changelog

All notable changes to this extension are documented here, per
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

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
