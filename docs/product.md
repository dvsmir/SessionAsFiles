# Session Files: the product

Why the extension exists, what it is not, and the reasons behind its main decisions. What it has to do is
specified in [openspec/specs](../openspec/specs/).

## Origin

The idea, verbatim from the first commit:

> This is a repository for and IDE extension to improve working with claude.
> It should be a VSCode extension.
>
> Desired behavior:
> In the project tree, I can create a .session file. It stores and ID id of claude session.
> Opening this file in VSCode actuall starts the terminal with respective session and shows it in editor.
>
> CLosing the file does not actually close the session - so I can give agent a task and close the tab.
> If there is ongoing work in the session, it should have dot icon in the tree.

## Problem and solution

Long-running agents and short-lived terminal tabs are a bad fit. A tab is a view, and agent work is a process
that can last for hours. Closing the tab used to kill the work, and keeping it open led to a row of tabs all
named `bash`, with no way to tell which agent is working, which waits for an answer and which finished long ago.

A `.session` file is a durable handle to a Claude Code background session. It has a path, a name the user chose,
a folder that sets its working directory, and room for notes. `claude agents` answers "what are my agents
doing?". Session files answer "where does this piece of work live?", and keep the answer across days and
restarts. The two are meant to be used together.

## Concepts

| Concept | Identity | Lifetime | Owner |
| --- | --- | --- | --- |
| Session file | its path | until it is deleted | the user |
| Job (background session) | short id, 8 hexadecimal characters | until `claude rm`. After a reboot it can be resumed | Claude Code's supervisor |
| Conversation | UUID that starts with the short id | stays on disk after the job ends | Claude Code |
| Attachment | a terminal that runs `claude attach <id>` | until the tab or window closes, or a detach | this extension |

The supervisor is one process per user that hosts all jobs. It starts with the first one and ends when there are
none. The *binding* is the id on the first line of the file, and nothing else.

## Not planned

| Not planned | Reason |
| --- | --- |
| A chat interface in place of the terminal | It would have to follow every change of Claude Code's own interface |
| Attaching to sessions that were not started in the background | Claude Code has no way to do it |
| Managing sign-in, MCP servers, plugins or models beyond the flags for new sessions | Claude Code's own settings do this |
| Cloud and remote-control sessions | They have a different identity and lifecycle |
| Sessions shared between people | The supervisor belongs to one user |
| Queues and pull request reviews as in `claude agents` | That tool exists |
| Editing or rewinding conversations | Claude Code does this |

## Decisions

- **No daemon, pseudo-terminal or native module.** Claude Code's `--bg`, `attach` and supervisor already keep a
  session alive without a terminal. The extension only connects files to them.
- **The file holds the id and nothing else.** An earlier draft had YAML fields. The name comes from the file name,
  the directory from the folder, the rest from the settings or the session. Without fields, a cloned repository
  cannot choose a permission mode, and there is no format to migrate. This retired R-204, R-205, R-206 and R-232.
- **The id is written after the session starts.** `--bg` ignores `--session-id`, so a file cannot choose its id.
- **The session runs in the folder of its file.** The tree then shows who works on what.
- **Opening sends no prompt.** A file from a repository can never make an agent do something.
- **Coloured dots, and a coloured name only for a question.** The first signs (`●`, yellow, green and red names)
  were easy to take for git's. Pink is not used by git or by warnings.
- **State on the terminal tab, by an undocumented way.** VS Code asks extensions for decorations of terminal tabs.
  If that stops, tabs look as before. A tab that cannot be matched with certainty shows nothing.
- **Docker sandboxes end with VS Code.** `sbx` stops a sandbox 30 seconds after its last client. This was accepted
  in [#5](https://github.com/dvsmir/SessionAsFiles/issues/5), so there are two commands to start a session.
- **No archive for old session files.** Deleting the file is enough. A file has one session and no history of
  earlier ones.

## Targets

| What | Target |
| --- | --- |
| Activation | under 50 ms |
| From opening a file to an attached session | 1.5 s typical, 4 s when the supervisor has to start |
| Delay of a shown state | 1 s, or one poll interval when the jobs folder cannot be watched |
| Processor time for polling | under 5 % of one core |
| Memory with 50 session files | under 30 MB |
| Size without visible delay | 200 session files, 20 running sessions |

These have not been measured as a whole. The cost of single calls is in
[cli-contract.md](cli-contract.md).

Meant to work on Windows 10 and 11, macOS 13 and later, and Linux, with VS Code 1.90 or later and any Claude Code
that has background sessions. Only Windows 11 is tested. Remote development is not supported yet.

## Roadmap

Specified and not built, in [openspec/changes](../openspec/changes/):

- `complete-recovery`: recovery on opening, resuming a conversation, removing a session
- `coordinate-windows`: several windows with the same workspace
- `confirm-risky-defaults`: stricter confirmation of weaker permission checks
- `report-environment-problems`: sign-in, version and supervisor problems named as such
- `add-first-use-guidance`: explanations at the first use, and missing facts in the README

The aim is sessions of any coding agent as files, with Claude Code as the first one supported. Support for another
agent has no specification yet. It needs sessions that run without a terminal, can be attached to again, and report
their state.

Ideas without a specification: showing a conversation read-only, sending the selected text or a file reference to
a session, renaming a session from VS Code while it is attached, worktree sessions, forking a session into a new
file, pull request and cost details, remote development.

## Requirement numbers

Requirements have a number, `R-nnn`, in their heading. Code, tests and documents refer to it, and
`grep -rn "R-130" openspec` finds it. The numbers come from `Spec.md`, which was the specification until version
0.2.3. Its last text, with the measurements behind each requirement, is `git show fcc89e3:Spec.md`. Older entries
in the changelog, the spikes and the milestone notes refer to it.

Six numbers were merged into others: R-125a into R-125, R-162 into R-800, R-610a into R-610, R-624 into R-118,
R-630 into R-631, and R-643 into R-640.
