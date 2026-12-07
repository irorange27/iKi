---
title: Multi-Agent Swarm & Background Jobs
description: Run parallel agents in isolated git worktrees and keep long-running shell commands from blocking your session.
---

# Multi-Agent Swarm & Background Jobs

Big tasks often split naturally into independent pieces—reviewing one module while refactoring another, or running a slow test suite while continuing to edit code. iKi supports both parallel agents (**Swarm**) in the CLI and durable background shell jobs.

::: info Current Swarm scope
The Swarm UI and live board/worker viewer (`/swarm`, `Ctrl+W`) are currently **CLI-only** (not yet exposed in Web or Desktop). Workers run as in-process loops—exiting the CLI stops active workers. `share` worktrees start from committed `HEAD` (uncommitted edits in your working tree are not copied into the worktree), and merging/resolving branches is currently left to standard `git` commands.
:::

## Parallel Workers Without File Conflicts {#workspace-modes}

Start a swarm with `/swarm <goal>`. Each worker can run with its own model (for example, a stronger coordinator and faster workers) and pick how its working directory is isolated:

| Mode | How it works | Good for |
| --- | --- | --- |
| `inherit` | Uses the main working directory directly | Read-only research, code review, log inspection |
| `share` | Creates a dedicated `git worktree` sharing `.git` objects | Parallel edits, refactors, and builds without copying the whole repo |
| `branch` | Makes a separate full clone | Destructive git experiments that shouldn't touch the shared repo |

## Watching Progress Live {#watching}

Whenever a swarm or background job is active, a status strip appears above the prompt showing what each worker is doing and how many jobs are running.

- Switch into any worker's live stream—or the shared message board—to see tool calls and reasoning as they happen.
- Open the background job viewer to tail live `stdout`/`stderr`, or kill a stuck process group directly.

The exact shortcuts are shown on the status bar itself, so you don't need to remember them.

## Long-Running Shell Commands {#background-jobs}

Builds, dev servers, and full test suites shouldn't freeze your chat. Commands can be launched in the background explicitly (`background: true`), and any foreground command that runs past `defaultTimeoutMs` automatically moves to the background so the agent (and you) can keep working and check its log later.

Configure the limits in `~/.iki/settings.toml`:

```toml
[tools.shell]
defaultTimeoutMs = 30000
maxTimeoutMs = 600000
promoteOnTimeout = true
maxOutputBytes = 24000
maxOutputLines = 200
```
