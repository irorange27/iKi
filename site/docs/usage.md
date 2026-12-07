---
title: Everyday Usage
description: Interactive TUI, local Web workbench, headless scripts, resuming threads, and where local files live.
---

# Everyday Usage

Run `iki --help` for the full CLI options, or type `/` inside the terminal UI to see available commands and key hints. This page covers the main workflows across CLI and Web.

## Interactive Terminal UI {#interactive}

Run `iki` inside any project directory to open the `pi-tui` terminal interface. It reads `AGENTS.md` (if present in your repo) and your personal instructions in `~/.iki/PERSONA.md`.

Common slash commands inside the TUI:

- `/models` — search and switch models on the fly.
- `/resume` — pick an earlier session (created in CLI, Web, Desktop, or IM) and continue where you left off.
- `/sync` — reload the active thread from `~/.iki/` on disk (also synced automatically via file watch).
- `/compact` — summarize older turns into a persistent checkpoint when a long session gets heavy.
- `/mcp`, `/swarm`, `/jobs` — manage MCP servers, CLI `git worktree` workers, and durable background jobs.

## Local Web Workbench (`iki web`) {#web}

Start the browser UI against the same `~/.iki/` session store:

```bash
iki web
# Optional flags: --port 3141 --host 127.0.0.1 --no-open --no-auth --trusted-host <host>
```

- **Shared live state**: Threads, messages, and running turns sync in real time over SSE (`/api/events`) and file watching across CLI, Web, Desktop, and IM, guarded by cross-process run leases so two surfaces do not overwrite an active turn.
- **Local security boundary**: `iki web` listens on `127.0.0.1` by default, refuses wildcard binds (`0.0.0.0` / `::`), rejects cross-site/DNS-rebinding requests (`Host` allowlist, `Origin` check, `Sec-Fetch-Site: cross-site`), and exchanges its startup token for an HMAC-signed `HttpOnly; SameSite=Strict` cookie. It does not provide multi-user RBAC or built-in TLS—use SSH port forwarding, Tailscale, or a TLS reverse proxy if accessing it remotely.
- **Feature scope**: Reuses the Desktop Vue UI (including Base46 themes), except macOS-only features (Whisper voice input, Companion window) and CLI-only Swarm views.

## Scripts & CI (One-Shot Mode) {#headless}

Use `-p` (`--print`) when you want iKi to finish a single task and exit—useful for shell pipelines, git hooks, or CI checks. Add `--json` to get structured output (`threadId`, `text`, `usage`).

```bash
# Run a single prompt and print the answer
iki -p "Summarize git diff --stat and point out risky changes"

# Structured JSON output against a specific repo
iki --json -C /path/to/repo "List exported hooks in packages/harness"

# Continue the most recent thread
iki -c "Now write unit tests for the edge cases"
```

You can also target a specific model, reasoning effort, workspace, or tool/MCP scope per run:

```bash
iki --model claude-sonnet-4-6 --effort medium -C ./my-app -p "Check why build fails"
iki --no-workspace -p "Explain the difference between Landlock and Seatbelt"
```

## Where Files Live {#files}

Everything iKi stores locally is plain text under `~/.iki/` (override with `--data-dir` or `IKI_DATA_DIR`):

| Path | What it holds |
| --- | --- |
| `~/.iki/models.toml` | Configured providers, API keys / env refs, and model lists |
| `~/.iki/settings.toml` | Behavior knobs (`[tools.shell]`, `[tools.ptc]`, `[tools.swarm]`, `[mcp]`, `[im]`, `[general]`) |
| `~/.iki/PERSONA.md` | Optional personal instructions shared across projects |
| `~/.iki/sessions/<threadId>.jsonl` | Append-only event log for each conversation (used for replay, live sync, and crash recovery) |
| `~/.iki/state/` | Thread metadata, workspaces, MCP registry, and cross-process run lock leases |
