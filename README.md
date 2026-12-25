# Session Files

**Keep your AI sessions as files in your project.** Open a file to talk to its session. Close the tab, and the agent
keeps working. The Explorer shows which session is busy, which is done, and which one needs you.

Works with Claude Code today. [Other agents are the plan](#claude-code-first).

![VS Code with four sessions as files: release-notes asks which version to release, map-the-errors works, two others have finished](docs/images/session-signs.png)

## Why a file in the tree?

This is an opinionated extension. Many tools for working with agents put the conversation first and the code somewhere
behind it. I still want to see my files, and I want each session next to the things it is about.

So a session is a file in the project tree. The one that reworks the docs sits in `docs`, the one that hunts a bug sits
beside the code with the bug, and the agent starts in that folder. You name it, move it and delete it like any other file,
and the tree you already look at all day tells you what your agents are doing.

## What you get

- **Close a tab, not the session.** It runs in the background and goes on without its tab.
- **See who needs you.** 🔵 works · 🟡 asks you something · 🟢 finished · 🔴 failed, on the file, its folder and its tab.
- **Get told when it matters.** A notification quotes the question, so you know whether it can wait.
- **Pick up where you left off.** After a reload, a restart or a crash of VS Code, your session tabs come back.
- **Keep them out of git.** New session files are excluded in your clone automatically.

## Get started

1. Right-click a folder in the Explorer and choose **New Session in Folder…**
2. Give it a name, such as `fix-login`.
3. Tell the agent what to do, then close the tab.
4. When the file turns 🟡 or 🟢, click it to return to the session.

You need [Claude Code](https://code.claude.com/docs), installed and signed in, and VS Code 1.90 or later. The extension
is developed and tested on Windows 11. macOS and Linux are meant to work but are untested:
[tell me how it goes](https://github.com/dvsmir/SessionAsFiles/issues).

## Claude Code first

The idea is not tied to one AI: a session of any coding agent could be a file in the tree. Claude Code is the first one
supported, because its sessions can run in the background and be opened again, which is what makes closing a tab safe.
It is the only one for now.

Which agent would you like to see next? [Tell me in an issue](https://github.com/dvsmir/SessionAsFiles/issues).

## All sessions in one list

The **Sessions** view in the Explorer lists every session of the workspace, the latest change first, and counts the ones
that wait for you. It also finds background sessions you started in a terminal, and can turn them into files.

![The Sessions view: one session works, two are done, one waits for an answer](docs/images/sessions-view.png)

## Sessions in a Docker sandbox

Choose **New Session in Docker Sandbox…** to run Claude in a [Docker sandbox](https://docs.docker.com/ai/sandboxes/),
where it sees only the folders you share. In a sandbox Claude acts without asking for permission by default, and the
session stops when VS Code closes. [How sandboxes work](docs/guide.md#sessions-in-a-docker-sandbox)

## What is in a session file

One line: the id of the session. Everything below it is yours, for notes or a checklist, and is never changed.

```
7c5dcf5d
Ask about the token refresh before merging.
```

The conversation itself stays with Claude Code. The extension uses the `claude` command you already have, sends no
prompts of its own, and leaves your Claude settings alone.

## Make it yours

Search for `sessionFiles` in the VS Code settings. The most useful ones:

- `sessionFiles.defaults`: the model, effort and permission mode of new sessions
- `sessionFiles.notifications`: only questions, also endings, or nothing
- `sessionFiles.decorations.style`: symbols instead of coloured dots, if the colours are hard to tell apart
- `sessionFiles.executablePath`: where `claude` is, if it is not found by itself

## More

- [Guide](docs/guide.md): every feature and setting in detail
- [Changelog](CHANGELOG.md)
- [Report a problem](https://github.com/dvsmir/SessionAsFiles/issues). **Session: Diagnostics** makes a report you can
  paste, and **Session: Show Log** shows every command the extension ran.
- [Development](docs/development.md): building, testing and publishing

Session Files is a personal open-source project under the MIT license. It is not affiliated with Anthropic.
