# Development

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

   ![Three sessions: one asks, one works, one has finished](images/session-signs.png)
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
remove it, `code --uninstall-extension dvsmir.session-files`, or use the Extensions view.

The package has the bundle, the manifest, the icons, the README, the CHANGELOG and the LICENSE.
No `node_modules` — there are no runtime dependencies. What keeps
the 400 MB of `.vscode-test/` and the spike transcripts out is `.vscodeignore`, so read the file list
`vsce` prints (or run `npx vsce ls`) whenever you add a directory to the repo.

Two things worth knowing:

- `npm run package` runs `vscode:prepublish`, which rebuilds the bundle **minified and without a
  sourcemap** — and leaves it that way. Run `npm run bundle` before going back to F5 debugging.
- The shipped artifact is tested, not assumed: `npm run compile && npm run bundle -- --production &&
  node out/test/runIntegration.js` runs the whole integration suite against the exact minified bundle
  that goes into the `.vsix` — 8 passing, R-130 gate included.

## Publishing to the Marketplace

1. Raise the version in `package.json` and `package-lock.json`, and add a CHANGELOG entry. A published version
   number cannot be used again.
2. Run the integration tests here. GitHub cannot: they need a signed-in Claude Code.
3. Push to `main`, then start the **Publish** workflow: on GitHub under Actions, or with
   `gh workflow run publish.yml`. With `-f publish=false` it only tests and packages.

The workflow (`.github/workflows/publish.yml`) runs lint and the unit tests, packages, and publishes. It uses
[Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension), so there is no
token. The policy is on the [publisher page](https://marketplace.visualstudio.com/manage/publishers/dvsmir) and names
the repository and the workflow file. If the workflow does not work, run `npm run package` and upload
`dist/session-files.vsix` on that page.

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
What the extension does is in [openspec/specs](../openspec/specs/), and why it is the way it is in
[docs/product.md](product.md).
