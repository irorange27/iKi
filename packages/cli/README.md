# @iki/cli

Interactive terminal TUI (`@earendil-works/pi-tui`) and headless CLI shell for iKi. Shares the same `~/.iki/` store with `@iki/web`, `@iki/desktop`, and `@iki/im`, delegating all session, provider, MCP, Swarm, and compaction logic to `@iki/harness`.

## Responsibilities & subcommands

- **Entry & argument dispatch (`src/main.ts`)**:
  - Interactive TUI (`iki`, `-i` / `--interactive`) and single-turn headless execution (`-p` / `--print`, `--json`, plus piped stdin via `piped.ts`).
  - Subcommands:
    - `iki setup` / `iki init` (`onboarding.ts`, `setup_tui.ts`) — interactive provider wizard across 40+ `pi-ai` providers; when `models.toml` is empty, also auto-detects common provider API-key env vars (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, `IKI_BASE_URL`, etc.).
    - `iki web [--host <addr>] [--port <n>] [--trusted-host <h>] [--token <t>] [--no-auth] [--no-open]` (`web_cli.ts`) — starts the local/LAN browser workbench via `@iki/web`.
    - `iki connect <platform> [--lark] [--no-start]` & `iki gateway` (`gateway_cli.ts`) — configures and runs the IM gateway via `@iki/im` (defaults to workspace `~/.iki/home`).
    - `iki update [--check]` (`updater.ts`) — npm registry version check and self-update.
  - Core flags: `--data-dir`, `--thread`, `-c` / `--continue`, `--provider`, `--provider-id`, `--model`, `--effort` / `--reasoning-effort` (`default|none|minimal|low|medium|high|xhigh`), `--personality`, `-C` / `--workspace`, `--no-workspace` (chat-only mode without default workspace binding), `--tools`, `--mcp`, `--skills`, `--skill-mode` (`manual|auto`), `-v` / `--version`.
- **Interactive TUI & live monitors (`interactive.ts`, `turn_view.ts`, `tool_render.ts`, `live_monitor.ts`, `live_views.ts`)**:
  - Streams chronological text, thinking blocks (`Ctrl+T` fold), and tool cards (`bash`/`pwsh`, `job`, `ptc`, `mcp_*`, `swarm`).
  - Bottom live activity bar and fullscreen monitors for Swarm workers / shared message board (`Ctrl+W`) and durable background shell jobs (`Ctrl+J` logs, `Ctrl+K` kill).
- **Cross-surface live sync (`live_sync.ts`)**:
  - Watches `~/.iki/sessions/*.jsonl` and `~/.iki/state/` via `@iki/harness/runtimes/state_watcher`, refreshing the active thread and metadata automatically when another surface (`iki web`, Desktop, or `iki gateway`) writes to the same thread. Also triggerable on demand via `/sync` (or `/reload`).
- **Rex terminal protocol (`rex_protocol.ts`)**:
  - **OSC 7501** program status reporting (`idle`, `working`, `blocked`, `done`, `error`, `clear`), respecting `IKI_PROGRAM_STATUS=0|1`.
  - **OSC 7577** HMAC-signed session resume (`OSC7577_TOKEN` is captured and stripped from `process.env` at startup so child processes cannot forge resume commands; cleared on exit; opt-out via `IKI_PROGRAM_RESUME=0`).
- **Slash commands & pickers (`commands.ts`, `mcp_commands.ts`, `swarm_commands.ts`, `tui_pickers.ts`, `selectors.ts`)**:
  - `/mcp` (`status`/`tools`/`dts`/`mode`/`add`/`add-http`/`import`), `/swarm`, `/jobs`, `/models`, `/skills`, `/resume`, `/compact`, `/context`, `/sync`, `/reload`, `/history`, `/system`, `/persona`, `/tools`, etc.
- **Bundling & npm pack**:
  - `pnpm run cli:build` (`scripts/build_cli.mjs`) bundles the Node 24 CLI entry into `packages/cli/dist/iki.mjs`.
  - `pnpm run cli:pack` (`scripts/pack_cli.mjs`) packs `bin/iki.mjs` alongside the prebuilt `web-client/` SPA so `iki web` works out of the box from the npm package.

## Boundaries

- Thin outer shell depending on `@iki/core`, `@iki/store`, `@iki/system-prompt`, `@iki/tools`, `@iki/harness`, `@iki/im`, `@iki/web`, and `@earendil-works/pi-tui`.
- All provider calls, prompt assembly, MCP/PTC/Swarm runtimes, compaction, and persistence belong in `@iki/harness` and lower packages.

## Key entry points

| File | Role |
|---|---|
| [src/main.ts](src/main.ts) | CLI entry point, flag/subcommand parsing, interactive / print / json dispatch |
| [src/interactive.ts](src/interactive.ts) | `pi-tui` fullscreen REPL loop, keybindings, and streaming render |
| [src/web_cli.ts](src/web_cli.ts) | `iki web` host launcher and static SPA directory resolution |
| [src/gateway_cli.ts](src/gateway_cli.ts) | `iki connect` and `iki gateway` IM runner wiring |
| [src/live_sync.ts](src/live_sync.ts) | Cross-process `~/.iki/` session/thread sync (`/sync`, `/reload`) |
| [src/rex_protocol.ts](src/rex_protocol.ts) | Rex terminal OSC 7501 status and HMAC-signed OSC 7577 resume |
| [src/onboarding.ts](src/onboarding.ts) & [src/setup_tui.ts](src/setup_tui.ts) | Env-var detection and interactive `iki setup` provider wizard |
| [src/commands.ts](src/commands.ts), [src/mcp_commands.ts](src/mcp_commands.ts), [src/swarm_commands.ts](src/swarm_commands.ts) | Slash commands, autocomplete, `/mcp`, and `/swarm` handlers |
| [src/live_monitor.ts](src/live_monitor.ts) & [src/live_views.ts](src/live_views.ts) | Live Swarm/Jobs status bar and fullscreen board/worker/log views |
| [src/turn_view.ts](src/turn_view.ts) & [src/tool_render.ts](src/tool_render.ts) | Chronological turn layout and tool card rendering |
| [src/piped.ts](src/piped.ts) & [src/updater.ts](src/updater.ts) | Piped stdin helpers and npm self-update |

## Common commands

```sh
pnpm cli
pnpm cli setup
pnpm run cli:build && node packages/cli/dist/iki.mjs --help
pnpm run web:build && pnpm run cli:pack
pnpm exec vitest run packages/cli/tests
pnpm run test:e2e:cli:faux
```
