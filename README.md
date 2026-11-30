# iKi

A lightweight AI agent for the terminal and macOS. Bring your own model provider, connect MCP servers without bloating your context window, and split larger work across parallel `git worktree` agents.

English | [简体中文](./README.zh-CN.md) | [Documentation](https://irorange27.github.io/iKi/)

[![npm](https://img.shields.io/npm/v/%40irorange27%2Fiki?color=cb3837&logo=npm)](https://www.npmjs.com/package/@irorange27/iki)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](./LICENSE)

---

## Quick Start

Requires **Node.js 24+**. The CLI ships as a single file with zero runtime dependencies (~1.7 MB tarball).

```bash
npm install -g @irorange27/iki
iki
```

Or run directly without installing globally:

```bash
npx @irorange27/iki
```

On first launch, iKi picks up standard provider keys from your environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`, `IKI_BASE_URL`, and 40+ other `@earendil-works/pi-ai` providers). To configure providers interactively, run:

```bash
iki setup
```

### Everyday Usage

```bash
# Interactive terminal session
iki

# Resume your most recent conversation
iki -c

# One-shot headless run (useful in scripts or automation)
iki -p "Summarize the last 10 commits in this repository"

# Scoped MCP call with structured JSON output
iki --mcp zotero -p "Find papers tagged with agents and return titles as JSON" --json
```

### macOS Desktop App

Prebuilt Apple Silicon `.dmg` packages are available under [GitHub Releases](https://github.com/irorange27/iKi/releases/latest).

---

## Design Focus

Most coding agents start from the same tool loop, then gradually accumulate friction: slow startup, large prompt-cache misses in long threads, bloated contexts as soon as a few MCP servers are attached, and little visibility when tasks run in parallel. iKi stays small and focuses on four practical choices:

- **Lightweight & scriptable**  
  The CLI bundles into one Node 24 executable with no runtime dependencies. Conversations are stored locally as plain append-only JSONL files under `~/.iki/`, and `-p` / `--json` / `--mcp` / `--workspace` make it straightforward to invoke iKi from scripts or wire it into existing tools.

- **MCP without schema bloat**  
  Connecting a typical MCP server sends dozens of full JSON Schemas on every turn. iKi defaults to **Code Mode** (`[mcp].exposureMode = "code"`): attaching a 35-tool server like `zotero-mcp` (~29 KB of raw JSON Schema) injects only a ~360-character index, then loads TypeScript declarations on demand when the model needs them. You can import existing Claude Desktop or Cursor configs with `/mcp import`, or switch back to direct tool schemas anytime via `/mcp mode direct`.

- **Built-in TypeScript sandbox (`ptc`)**  
  An isolated `node:vm` sandbox backed by Node 24's native type stripping lets the model run short TypeScript snippets without external compilers. It works on its own for batching file and shell operations, and pairs with MCP Code Mode to execute parallel `Promise.all(...)` calls and filter large responses locally in a single turn.

- **Cache-friendly sessions, background jobs & parallel worktrees**  
  The system prompt and the three built-in top-level tools (`bash`/`pwsh`, `job`, `ptc`) stay unchanged across turns so provider prompt caches stay warm; workspace, skill, or MCP updates are appended only to the current turn. Long-running commands move to background jobs automatically, and `/swarm` can delegate parallel work across isolated `git worktree` checkouts with live terminal status (`Ctrl+W` / `Ctrl+J`).

---

## Documentation

Full guides live on the [documentation site](https://irorange27.github.io/iKi/):

- [Getting Started](https://irorange27.github.io/iKi/docs/getting-started) — installation, providers, and updates
- [Everyday Usage](https://irorange27.github.io/iKi/docs/usage) — interactive TUI, sessions, and headless CLI
- [MCP Integration](https://irorange27.github.io/iKi/docs/mcp) — connecting servers, `mcp.json` import, Code Mode vs. Direct Mode
- [TypeScript Code Sandbox](https://irorange27.github.io/iKi/docs/code-sandbox) — batching tools and filtering results in Node 24
- [Multi-Agent Swarm & Jobs](https://irorange27.github.io/iKi/docs/swarm-and-jobs) — `git worktree` workers and durable background commands
- [Context & Prompt Cache](https://irorange27.github.io/iKi/docs/context-and-cache) — how sessions stay cache-friendly and compact cleanly
- [Architecture](https://irorange27.github.io/iKi/docs/architecture) — monorepo package boundaries

---

## Development

All core logic lives in pure Node/TypeScript workspace packages (`packages/core` through `packages/harness`); `@iki/cli` and `@iki/desktop` are thin shells.

```bash
git clone https://github.com/irorange27/iKi.git
cd iKi
corepack enable && pnpm install --frozen-lockfile

pnpm cli                              # run terminal TUI from source
pnpm app:dev                          # run macOS Electron app
pnpm run ci:quality                   # eslint, tsc, vue-tsc, dependency-cruiser, knip
pnpm exec vitest run packages/*/tests # unit & integration tests
pnpm run test:e2e:cli:faux            # deterministic keyless CLI E2E
pnpm run cli:pack                     # build standalone @irorange27/iki tarball
pnpm run site:dev                     # preview docs site locally
```

---

## License

[AGPLv3](./LICENSE)
