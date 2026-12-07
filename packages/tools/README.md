# @iki/tools

Built-in tool plugins for iKi, implementing `@iki/agent`'s `BaseTool` / `ToolRegistry` contracts and wired into `@iki/harness` via dependency injection (`packages/harness/src/tools/index.ts`).

> **Scope note**: iKi's built-in toolset is currently shell-first (`bash`/`pwsh`, `job`, `ptc`, `swarm`). There are no dedicated built-in file-edit, patch, grep, glob, or LSP tools yet.

## Layout (`src/`)

```text
src/
├── index.ts          # Re-exports shell, swarm, and ptc plugins
├── shell/            # @iki/tools/shell — OS-split shell + durable background jobs
│   ├── index.ts      # registerShellTools / createShellTools / job helpers
│   ├── schema.ts     # Zod input schemas for bash / pwsh and job
│   ├── jobs.ts       # Detached process groups, .exit.json metadata, tail logs, group cleanup
│   └── tools.ts      # BashExecutionTool / PwshExecutionTool / JobControlTool
├── ptc/              # @iki/tools/ptc — Programmatic Tool Calling (in-process TS orchestration)
│   ├── index.ts      # registerPtcTools / createPtcTools / runner & .d.ts exports
│   ├── schema.ts     # Zod input schema for ptc
│   ├── runner.ts     # Node 24 stripTypeScriptTypes + node:vm script executor
│   ├── ts_types.ts   # JSON Schema → TypeScript .d.ts rendering for MCP Code Mode
│   └── tools.ts      # PtcExecuteTool
└── swarm/            # @iki/tools/swarm — Multi-agent swarm control tool
    ├── index.ts      # registerSwarmTools / createSwarmTools / SwarmRuntimePort
    ├── schema.ts     # Zod input schema for swarm actions & workspace modes
    └── tools.ts      # SwarmControlTool (status, board, models, add, post, model, kill, title)
```

## Plugins & configuration (`~/.iki/settings.toml`)

Tools do not read global config or workspace state directly; `@iki/harness/src/tools/index.ts` injects settings and runtime ports at registration time.

### 1. Shell & durable jobs (`@iki/tools/shell`, `[tools.shell]`)

Exposes `bash` (POSIX) or `pwsh` (Windows) plus `job` (`list`, `status`, `logs`, `wait`, `kill`). Long-running commands promote to detached background process groups (`pgid`) with atomic `.exit.json` + metadata files and bounded byte-offset log reads that survive CLI restarts.

Configured by `ShellToolSettingsSchema` (`@iki/core/domain/settings`):
- `defaultTimeoutMs` (`30000`), `maxTimeoutMs` (`600000`), `promoteOnTimeout` (`true`)
- `maxOutputBytes` (`24000`), `maxOutputLines` (`200`)
- `defaultWaitMs` (`15000`), `maxWaitMs` (`120000`)
- `shellPath` (`""`, optional executable override)

### 2. Programmatic Tool Calling (`@iki/tools/ptc`, `[tools.ptc]`)

Exposes `ptc`, letting the model run short TypeScript scripts to batch multiple tool/MCP calls (`Promise.all`), inspect MCP namespaces on demand (`mcp.describe(server, tool?)` rendered by `ts_types.ts`), and filter/aggregate large outputs before returning a concise result.

Configured by `PtcToolSettingsSchema`:
- `enabled` (`true`), `defaultTimeoutMs` (`30000`), `maxTimeoutMs` (`120000`)
- `maxCodeBytes` (`32000`), `maxToolCalls` (`24`), `maxOutputBytes` (`24000`), `maxLogLines` (`100`)

> **Security boundary note**: `ptc/runner.ts` runs TypeScript using Node 24's `stripTypeScriptTypes` inside `node:vm`. **`node:vm` is in-process orchestration, NOT a security sandbox** — scripts execute inside the host Node process and can call auto-allowed tools (including unsandboxed `bash`). Do not treat `ptc` as isolation for untrusted code.

### 3. Swarm control (`@iki/tools/swarm`, `[tools.swarm]`)

Exposes `swarm` (`status`, `board`, `models`, `add`, `post`, `model`, `kill`, `title`) with worker workspace modes `inherit`, `share` (Git worktree), and `branch` (Git clone). Delegates execution to `@iki/harness/swarm` through the injected `SwarmRuntimePort`.

Configured by `SwarmToolSettingsSchema` (`maxWorkers`, `maxConcurrentActive`, `maxTotalTurns`, `maxMentionsPerPost`, `maxPingPongHops`, `worktreeDirName`, `branchPrefix`, `defaultCoordinatorModel`, `defaultWorkerModel`, etc.).

## Boundaries

- Depends only on `@iki/core`, `@iki/agent`, and `zod`.
- Must never import `@iki/store`, `@iki/session`, `@iki/llm`, `@iki/harness`, `@iki/cli`, `@iki/web`, `@iki/im`, or `@iki/desktop` (enforced by `.dependency-cruiser.cjs` rule `tools-package-is-below-harness`).

## Common commands

```sh
pnpm run ci:quality
pnpm exec vitest run packages/tools/tests
```
