# iKi

An early `0.1.x` local-first TypeScript AI agent harness sharing one `~/.iki/` session store across a terminal CLI/TUI, a local Web workbench, a macOS Desktop app, and a Feishu/Lark IM gateway. Built on `@earendil-works/pi-ai` for model providers and `@earendil-works/pi-tui` for the terminal interface.

English | [简体中文](./README.zh-CN.md) | [Documentation](./site/docs/getting-started.md)

[![npm](https://img.shields.io/npm/v/%40irorange27%2Fiki?color=cb3837&logo=npm)](https://www.npmjs.com/package/@irorange27/iki)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](./LICENSE)

## Quick Start

Requires **Node.js 24+**. `@irorange27/iki` ships with zero runtime dependencies (~3 MB tarball bundling the CLI executable and the local Web workbench client).

```bash
npm install -g @irorange27/iki   # or run directly via: npx @irorange27/iki
iki setup                        # interactive provider setup (saved to ~/.iki/models.toml)
```

Or export an existing API key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`, `IKI_BASE_URL`, etc., across 40+ `pi-ai` providers) and launch any surface:

```bash
iki                                          # interactive terminal TUI
iki -c                                       # resume most recent thread
iki -p "Summarize the last 10 commits" --json # headless one-shot run
iki web                                      # local browser workbench (binds 127.0.0.1)
iki connect feishu && iki gateway            # Feishu/Lark IM bot via QR setup + local gateway
```

Prebuilt macOS Apple Silicon `.dmg` packages are published under [GitHub Releases](https://github.com/irorange27/iKi/releases/latest).

## Engineering Choices

- **One local `~/.iki/` store with cross-surface sync** — Conversations are stored as append-only JSONL logs (`~/.iki/sessions/<threadId>.jsonl`) with torn-tail recovery, cross-process atomic lease locks (`O_CREAT|O_EXCL`), and file-watch sync so CLI, Web, Desktop, and IM share live thread state without overwriting active turns.
- **KV-cache prefix stability & `sessionId` affinity** — The system prompt (`@iki/system-prompt`) and top-level tool schema stay static across turns; per-turn workspace/skill/MCP deltas (`<system_reminder>`) and `<compacted-summary>` checkpoints are appended in `role: 'user'` messages, and provider calls forward `sessionId: threadId`.
- **MCP Code Mode & in-process TypeScript orchestration (`ptc`)** — Defaults to `[mcp].exposureMode = "code"`, injecting a compact server index instead of full JSON Schemas and loading `.d.ts` declarations on demand (`mcp.describe()`). `ptc` runs short TypeScript scripts via Node 24's native type stripping and `node:vm` to batch `Promise.all(...)` tool/MCP calls and filter payloads locally. *`node:vm` is used for orchestration, not as a security sandbox.*
- **Durable background jobs & CLI `git worktree` Swarm** — Long-running commands promote automatically to detached process-group jobs (`job`) that survive CLI restarts (`Ctrl+J`). In the CLI, `/swarm` spawns parallel in-process workers over isolated `git worktree` checkouts (`share`) or clones (`branch`) with a shared append-only board (`Ctrl+W`).
- **Base46 themes & Rex terminal protocol** — `@iki/theme` provides a semantic Base46 palette schema/compiler shared across UI surfaces; `@iki/cli` emits OSC 7501 status and HMAC-signed OSC 7577 resume sequences for compatible terminal hosts.

## Surface Support Matrix

| Capability | CLI / TUI (`iki`) | Web (`iki web`) | macOS Desktop | Feishu / Lark (`iki gateway`) |
| --- | --- | --- | --- | --- |
| Interactive chat, streaming & `/compact` | Yes | Yes | Yes | Yes (streaming Card 2.0) |
| Shared `~/.iki/` sessions & live sync | Yes (`/sync`, file watch) | Yes (SSE + file watch) | Yes (IPC + file watch) | Yes (route ↔ thread mapping) |
| Headless scripting (`-p`, `--json`) | Yes | No | No | No |
| Shell (`bash`/`pwsh`), `job`, `ptc`, MCP | Yes | Yes | Yes | Policy-filtered (Default-Deny) |
| Multi-agent Swarm (`git worktree`) UI | Yes (`/swarm`, `Ctrl+W`) | No | No | No |
| Base46 theme customization | Terminal palette | Yes | Yes | N/A |
| Voice input (Whisper) & Companion window | No | No | macOS only | No |

## Status, Current Limitations & Security Model

- **Early `0.1.x` software**: Interfaces, storage layouts, and product scope are still evolving.
- **Shell-first minimal toolset**: Built-in tools are limited to `bash`/`pwsh`, `job`, `ptc`, and `swarm`. There are no dedicated file-edit, patch/diff preview, grep/glob, or LSP tools yet.
- **No OS-level sandbox and no interactive tool-approval gate yet**: Shell commands and `ptc` scripts run with the current user's OS permissions without Seatbelt/Landlock/container isolation or runtime approval prompts. **Use iKi only in trusted local workspaces.** `ptc` (`node:vm`) is an in-process scripting convenience for tool batching—Node.js explicitly documents `node:vm` as *not* a security boundary, and `ptc` can invoke allowed tools including `bash`/`pwsh`. In `iki gateway`, `allowedTools` / `allowedMcpServerIds` filtering and `owner_only` MCP scoping are enforced, while `sandboxMode` is not OS-enforced yet.
- **Local Web boundary**: `iki web` refuses wildcard binds (`0.0.0.0`/`::`), validates `Host`/`Origin`/`Sec-Fetch-Site`, and uses a token-signed `HttpOnly; SameSite=Strict` cookie, but does not provide multi-user RBAC or built-in TLS.
- **Platform & surface gaps**: Desktop installers target macOS Apple Silicon only; IM gateway currently implements Feishu/Lark only; Swarm UI is CLI-only and workers run in-process (exiting the CLI stops active workers).

## Architecture

iKi is a 15-package unidirectional TypeScript monorepo (`packages/core` .. `packages/harness` for pure Node/TS logic; `packages/cli`, `packages/web`, `packages/im`, `packages/desktop` as thin shells), verified statically via [`.dependency-cruiser.cjs`](./.dependency-cruiser.cjs).

- **Guides**: [Getting Started](./site/docs/getting-started.md) · [Usage](./site/docs/usage.md) · [MCP Integration](./site/docs/mcp.md) · [PTC Runner](./site/docs/code-sandbox.md) · [Swarm & Jobs](./site/docs/swarm-and-jobs.md) · [IM Gateway](./site/docs/im-gateway.md) · [Context & Cache](./site/docs/context-and-cache.md) · [Architecture](./site/docs/architecture.md)
- **Package contracts**: Each package documents its own boundaries in `packages/*/README.md` (start with [`packages/harness/README.md`](./packages/harness/README.md) and [`AGENTS.md`](./AGENTS.md)).

## Development

```bash
git clone https://github.com/irorange27/iKi.git && cd iKi
corepack enable && pnpm install --frozen-lockfile

pnpm cli                              # run terminal TUI from source
pnpm run web:build && pnpm web        # build & run local Web workbench
pnpm app:dev                          # run macOS Electron app
pnpm run ci:quality                   # eslint, tsc, vue-tsc, depcruise, knip
pnpm exec vitest run packages/*/tests # unit & integration tests
pnpm run test:e2e                     # deterministic keyless E2E (cli, web, parity, desktop)
pnpm run test:e2e:gateway:faux        # deterministic keyless IM gateway E2E
pnpm run cli:pack                     # stage & pack @irorange27/iki tarball
pnpm run site:dev                     # preview docs site locally
```

## License

[AGPLv3](./LICENSE)
