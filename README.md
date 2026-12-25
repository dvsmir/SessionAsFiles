# Session Files

A `.session` file is a durable handle to a Claude Code background job.

Open the file → an editor-area terminal running `claude attach <id>`.
Close the tab → **the job keeps working**.
Look at the Explorer → 🔵 while it works; 🟡, a pink name and a notification, when it wants
you.

The file itself holds one thing: the job id on line 1. The name comes from the file name, the state
comes from the CLI. Everything after the first line break is yours and is never touched.

```
7c5dcf5d
Notes, a checklist, whatever — the extension preserves this byte for byte.
```

Status: **M1 (v0.2.3, internal).** Developed and verified on Windows 11 with VS Code 1.133 and
`claude` from `~/.local/bin`. No runtime dependencies, no daemon of its own, no native modules.

## Running it locally (F5)

```powershell
npm install
npm run bundle
```

Then press <kbd>F5</kbd> in VS Code and pick:

- **Run Extension** — opens an Extension Development Host on whatever folder you choose.
- **Run Extension (sandbox folder)** — opens it on `.sandbox/`, a git-ignored scratch folder in this
  repo. Use this one first; nothing you do can dirty the working tree.

In the development host:

1. Right-click a folder in the Explorer → **Session: New Session in Folder…**, or run
   **Session: New Session…** from the palette (<kbd>Ctrl+Shift+P</kbd>).
2. Give it a name. That name becomes both the file name and the job's `--name`.
3. The file opens, dispatches `claude --bg --name <name>`, waits for the job to appear in
   `claude agents --json`, writes the id into line 1, and attaches. First dispatch takes a couple of
   seconds — the id does not exist until the job does.
4. Type into the terminal as you would in any Claude session.
5. **Close the tab.** The file keeps a 🔵 beside its name while the job works. When the session asks
   something, it gets a 🟡, its name turns pink, and a notification appears. Both stay until you have
   answered. 🟢 means finished and 🔴 failed; these go away once you have looked at the session. The tab
   of an open session shows the same as its file. The status bar counts all sessions:
   `$(sparkle) 3 · $(sync~spin) 2 · 1!`.

   ![Three sessions: one asks, one works, one has finished](docs/images/session-signs.png)
6. Click the file again to re-attach.

`npm run watch` rebuilds the bundle on change; use **Developer: Reload Window** in the development
host to pick it up.

## Installing it for real (a `.vsix`)

F5 gives you a development host. A `.vsix` is the extension itself, installed into your everyday VS
Code — no dev host, every window, survives restarts.

```powershell
npm run package        # → dist/session-files.vsix
npm run install:local  # code --install-extension dist/session-files.vsix --force
```

Then **Developer: Reload Window**: an installed extension does not hot-swap into a running window. To
remove it, `code --uninstall-extension session-files.session-files`, or use the Extensions view.

Eight files, ~32 KB: `dist/extension.js` (65 KB minified), `package.json`, `package.nls.json`, the
README, the CHANGELOG, the LICENSE. No `node_modules` — there are no runtime dependencies. What keeps
the 400 MB of `.vscode-test/` and the spike transcripts out is `.vscodeignore`, so read the file list
`vsce` prints (or run `npx vsce ls`) whenever you add a directory to the repo.

Two things worth knowing:

- `npm run package` runs `vscode:prepublish`, which rebuilds the bundle **minified and without a
  sourcemap** — and leaves it that way. Run `npm run bundle` before going back to F5 debugging.
- The shipped artifact is tested, not assumed: `npm run compile && npm run bundle -- --production &&
  node out/test/runIntegration.js` runs the whole integration suite against the exact minified bundle
  that goes into the `.vsix` — 8 passing, R-130 gate included.

Publishing to the Marketplace is a different matter and is deliberately not set up: it needs a real
publisher id (`session-files` here is a placeholder, not a registered publisher), a 128×128 PNG icon,
and a `repository` field — `npm run package` passes `--allow-missing-repository` because this repo has
no remote yet. `"private": true` does not block packaging; whether it blocks `vsce publish` is
untested here.

Everything the extension runs is in the output channel: **Session: Show Log**. Every CLI invocation
is logged with its argv, cwd, exit code and duration. If something looks wrong, start there, then run
**Session: Diagnostics** for a report you can paste.

## What works in M1

| | |
| --- | --- |
| Create a session in a folder, or beside a file | `Session: New Session in Folder…` |
| Create a session in a Docker sandbox | `Session: New Session in Docker Sandbox…`, see below |
| Open / re-attach, one client per job | click the file, or `Session: Open Session` |
| Close the tab without stopping the job | just close it — this is the whole point |
| Detach explicitly (graceful, `^Z`) | `Session: Detach` from the terminal tab's context menu |
| Get your session tabs back after a reload, a restart or a crash | automatic. Terminals VS Code kept are adopted; the others are attached again in their old editor group |
| A renderer suited to an editor tab | `sessionFiles.terminal.tui` defaults to `fullscreen`, per session — your own settings file is untouched |
| Signs in the Explorer | session files have a chat icon · 🟡 and a pink name: it asked something · 🔵 works · 🟢 finished · 🔴 failed. Point at a sign to read it in words |
| The same signs on the tabs | the tab of an open session shows what its file shows. VS Code has no official way to do this; when the extension cannot tell which tab is which, the tab has no sign |
| Folder rollup | a collapsed folder shows the most urgent thing inside it: a question beats an ending beats work in progress. A question also turns the folder's name pink |
| Read on view | look at a session — open its terminal, switch to its tab, peek its logs — and its 🟢 or 🔴 clears until the state changes again. 🟡 stays until the question is answered, and 🔵 while the session works |
| Notification when a session asks | a toast that names the session and quotes its question, with Answer · Don't notify for this session; never on a reload, never while you are looking at that terminal; bursts collapse into one summary |
| A list of all sessions | the **Sessions** view in the Explorer, see below |
| Status bar | `$(sparkle) 3 · $(sync~spin) 2 · 1!` — tracked, working, waiting for you. Click to go to the Sessions view |
| Stop / restart / delete | `Session: Stop`, `Session: Restart`, `Session: Delete Session` |
| Restart from the tree or the tab | right-click a `.session` file, or the attached terminal's tab. The process respawns with the same id and conversation and re-reads your Claude settings files. It does **not** get new environment variables — those come from the supervisor, fixed when it started — and the dialog says so. An open viewer is detached and re-attached around it |
| Rename or move the file | the id goes with it; the job stays where it started, and the tooltip says where |
| Delete the file from the Explorer | asks what to do with the job — `sessionFiles.stopOnDelete` decides |
| Peek at the raw job log | `Session: Peek Logs` (one CLI call per use — it is not cheap) |
| Recover a file whose job is gone | `Session: Recover Session` — rebind to a live job, or re-create |
| Keep session files out of git | automatic: creating one adds `*.session` to `.git/info/exclude`, which is never committed, unless git ignores it already. `sessionFiles.gitExclude` can be `ask` or `never` |

Not in M1 (M2 and later): sending a first prompt from the file, worktrees, `--resume`.

## The Sessions view

The Explorer has a **Sessions** view with all sessions of the workspace. The one whose state changed last comes
first; the button in the title switches to alphabetical order. A row has a chat icon in the colour of the state, which
stays after you have looked, the name, the folder, and the time since the last change. Point at it for the rest, such
as the question.

**Sessions (🟡 1)** says how many sessions need input, also while the view is collapsed. The icon of the Explorer has
the same number.

![The Sessions view: one session asks, two work, others are done, failed and stopped](docs/images/sessions-view.png)

- Select a session to open it. Its context menu has the other actions.
- To have it above Outline, drag its title there. VS Code keeps the place for all windows of the profile.
- Sessions without a file are listed too, for example one started with `claude --bg` in a terminal. **Import Session
  to File…** creates a `.session` file for it in the folder where it works.
- The view appears once the extension has started: at once in a workspace with a `.session` file, otherwise after
  the first command, such as **Session: New Session in Folder…**.
- A session in a Docker sandbox is listed only when a session file uses that sandbox.

## Sessions in a Docker sandbox

Right-click a folder or a file and choose **New Session in Docker Sandbox…** instead of **New Session in
Folder…**. Claude Code then runs in a [Docker sandbox](https://docs.docker.com/ai/sandboxes/) and sees only
the folders shared with it. You pick a sandbox that already shares the folder, or a new one is created for
the workspace folder. It needs `sbx` installed and signed in.

**The session stops when VS Code closes.** Docker stops a sandbox 30 seconds after its last user is gone.
Closing a tab is fine: the extension keeps the sandbox running while a session in it is working. After a
stop, open the file again: the sandbox starts and the conversation continues, but a turn that was
interrupted has to be asked for again.

- The file's first line is `<sandbox>/<job id>`.
- Docker's sandbox image lets Claude act without asking for permission, unless you set
  `sessionFiles.defaults.permissionMode`.
- Changes to the shared folder are changes to your files.
- The extension never deletes a sandbox. `sbx ls` and `sbx rm <name>` do, and deleting one deletes the
  conversations in it.

## Settings worth knowing

| Setting | Default | |
| --- | --- | --- |
| `sessionFiles.executablePath` | *(auto)* | Set this if `claude` is not on `PATH`. An explicit path is never second-guessed. |
| `sessionFiles.sandboxExecutablePath` | *(auto)* | The same for `sbx`, the Docker Sandboxes command line. |
| `sessionFiles.cwdStrategy` | `fileFolder` | Where the job runs: the file's folder, the workspace root, or the enclosing git root. |
| `sessionFiles.openAction` | `createAndAttach` | `peek` shows the command and waits for you to confirm instead of dispatching. |
| `sessionFiles.defaults` | all null | `model`, `effort`, `permissionMode`, `agent`, `addDirs` for new sessions. |
| `sessionFiles.terminal.tui` | `fullscreen` | Which renderer a session the extension starts uses. Passed per session, so your own Claude settings file is never modified and `claude` in a plain terminal behaves exactly as before. `default` is the classic renderer, which gives VS Code's own scrollback, find and selection back; `inherit` adds no flag at all. Applies at creation — an existing session picks it up on **Session: Restart**. |
| `sessionFiles.stopOnDelete` | `ask` | What happens to a running session when its file is deleted. `keep` never asks. |
| `sessionFiles.decorations.level` | `progress` | `progress` shows questions, endings and work; `attention` leaves out work; `all` shows every state, also ⚪ idle and ⚫ stopped. |
| `sessionFiles.decorations.style` | `dots` | `symbols` shows `!`, `✕`, `✓` and `●` instead of coloured dots, for people who cannot tell the dots apart. The pink is the theme colour `sessionFiles.needsInputForeground`, which `workbench.colorCustomizations` can change. |
| `sessionFiles.notifications` | `needsInput` | Toast when a session asks something. `all` adds finished and failed; `none` leaves it to the badges. |
| `sessionFiles.tree.enabled` | `true` | The Sessions view. Without it, a click on the status bar item opens a list to pick from. |
| `sessionFiles.tree.sortBy` | `recent` | `recent`: the latest change of state first. `name`: alphabetical. |
| `sessionFiles.tree.showOtherProjects` | `false` | Also list the background sessions of other projects, read-only. |
| `sessionFiles.statusBar.enabled` | `true` | The `$(sparkle) 3 · $(sync~spin) 2 · 1!` item. Hidden when no session file is bound. |
| `sessionFiles.poll.activeIntervalMs` | `4000` | One `claude agents --json --all` per tick, never one per session. Clamped to ≥ 2000 ms. |
| `sessionFiles.logLevel` | `info` | `debug` adds captured stdout/stderr for every invocation. |

Polling stops entirely when the window loses focus (except while it keeps a Docker sandbox running), and never starts if no `.session` file in the
workspace is bound to a job and the Sessions view is closed.

## Tests

```powershell
npm run test:unit          # node:test, no extension host, ~150 ms
npm run test:integration   # downloads VS Code, runs in a real extension host
npm run lint
```

The unit tests cover the parts where a mistake is silent: the file format's byte preservation, the
`agents --json` parser (three hazards, each of which alone stops every dispatch from ever binding),
the state derivation cross-product, how loudly a badge may speak (only a question may colour a name, and a working
session must not lose its dot), which terminal tab belongs to which session, when a state
change earns a notification (never on a reload, never on the first poll, bursts collapse), the status
bar text, and every argv construction site.

The integration suite contains the **release gate**: dispatch a real job, attach, close the tab, and
prove the job is *still doing work* afterwards. If that test fails, the product does not work,
whatever else passes. The same suite covers the two destructive paths — renaming a bound file, and
deleting one under each `stopOnDelete` policy — because "the job quietly died" is not something a unit
test can notice. All of it uses `--exec` shell jobs, which cost no tokens, and needs Git Bash on
Windows (the CLI runs `--exec` strings through it).

**One-time setup: Claude Code must trust the test folder.** The CLI refuses `--bg` in a folder whose
trust prompt was never accepted. Each run gets a fresh folder under `%TEMP%\session-files-it`
(`$TMPDIR/session-files-it` elsewhere), and trust carries down into it, so that parent needs trusting
once. The runner checks this before it downloads VS Code. If the parent isn't trusted, the runner stops
and prints the folder's full path with the commands to run:

```powershell
cd "C:\Users\<you>\AppData\Local\Temp\session-files-it"   # the path the runner prints
claude                                                  # accept the trust prompt, then /exit
```

Use the path exactly as printed. `%TEMP%` can be an 8.3 short path (`C:\Users\FIRSTN~1\…`), while the
runner always uses the full one. To use another parent, set `SESSION_FILES_IT_ROOT` to a folder Claude
Code already trusts that is not inside a git repository with an untrusted root.

The `sandbox` suite creates a Docker sandbox and removes it. It is skipped where `sbx` does not work, and
takes about two minutes, mostly waiting. To run it beside the others, start two runs, one with
`SESSION_FILES_IT_ONLY=sandbox` and one with `SESSION_FILES_IT_EXCEPT=sandbox`.

The suite also checks the CLI's side of [issue #1](https://github.com/dvsmir/SessionAsFiles/issues/1).
A fresh `git init` folder must be refused with a message the extension recognises, so a reworded
refusal fails a test, not a user.

## Changing it

Changes are planned with [OpenSpec](https://github.com/Fission-AI/OpenSpec). In Claude Code, run
`/openspec-propose "your idea"`, review the proposal in `openspec/changes/`, then `/openspec-apply-change`,
and `/openspec-archive-change` when it is done. `openspec/config.yaml` holds the project's rules.
What the extension does is in [openspec/specs](openspec/specs/), and why it is the way it is in
[docs/product.md](docs/product.md).

## How it talks to Claude Code

Only through documented commands plus `claude agents --json` — no daemon socket, no screen scraping,
nothing written into `~/.claude`. Files under `~/.claude` are read for three narrow purposes only
(trigger a poll, enrich a tooltip, check whether a transcript exists), and never to decide what state
a session is in.

Nothing is ever run through a shell. `claude.cmd` / `claude.ps1` shims are read and followed to the
real `claude.exe`, or to the Node script they wrap, which is then spawned as `node.exe <script> …` —
argv only, `shell: false`, always. The only value taken from a file that can reach an argument is a
6–8 character hex id.

`docs/cli-contract.md` records what was measured about the CLI and what is still unknown;
`docs/architecture.md` records how the extension is built. The `R-nnn` numbers in the source are in the
headings of `openspec/specs/`.
