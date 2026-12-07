# @iki/harness

Pure Node/TypeScript composition root and agent runtime for iKi. All core conversation, turn preparation, execution, compaction, MCP, Swarm, workspace, and recovery logic lives here — with zero Electron or Vue imports. Outer shells (`@iki/cli`, `@iki/web`, `@iki/im`, `@iki/desktop`) delegate to `@iki/harness`.

Before editing core turn, session, or recovery paths, read this document alongside [HARNESS_REVIEW.md](./HARNESS_REVIEW.md) and root [AGENTS.md](../../AGENTS.md).

## Module layout (`src/`)

| Directory / File | Responsibility |
|---|---|
| `thread_session/` | Single owner of thread lifecycle, turn orchestration (`service.ts`, `session_loop.ts`, `turn_driver.ts`, `turn_finalize.ts`, `turn_persistence.ts`, `turn_supply_selection.ts`), active stream & steering admission (`thread_stream_coordinator.ts`), actor queue (`mailbox.ts`), append-only session event reducer (`session_log.ts`), run lifecycle & startup reconciliation (`run_tracker.ts`, `run_recovery.ts`, `run_rehydrator.ts`, `runs.ts`), compaction (`compaction.ts`), execution plan (`execution_plan.ts`), history truncation (`history_truncation.ts`), durable text gating (`text_commit_gate.ts`), tool execution journal (`tool_execution.ts`), UI chunk reduction (`ui_stream.ts`), usage (`usage.ts`), ATIF export (`atif_export.ts`), eval (`eval.ts`), and search (`thread_content_search.ts`). |
| `turn_prep/` | Turn preparation (`turn_preparer.ts`), static system-prompt context blocks & `<system_reminder>` snapshots (`context.ts`, `context_blocks.ts`, `context_budget.ts`, `context_history.ts`, `context_helpers.ts`, `thread_hints.ts`), persistence facade (`persistence.ts`), and tool capability bounds (`tool_guard.ts`). |
| `agent/` | Turn harness assembly (`harness/assembly.ts`, `harness/tool_resolver.ts`, `harness/harness_types.ts`), tool & text turn drivers (`turn/tool_turn_harness.ts`, `turn/text_turn_harness.ts`, `turn/tool_executor.ts`, `turn/tool_model_call.ts`, `turn/turn_budget.ts`, `turn/retry.ts`), token budget planner (`context_budget.ts`), and deterministic test doubles (`testing/scripted_pi.ts`). |
| `workspaces/` | Thread workspace bindings (`thread_workspace.ts`, `thread_mode.ts`) and isolated Git worktree / clone lifecycle (`git_worktree.ts`, `worktree_ids.ts`). |
| `mcp/` | MCP server lifecycle, deterministic tool naming (`mcp_<server>_<tool>`), Code Mode (`[mcp].exposureMode = "code"`) + on-demand `.d.ts` descriptors + direct mode, delta reminders (`manager.ts`, `mcp_delta.ts`, `catalog.ts`, `config_import.ts`, `tool_results.ts`). |
| `swarm/` | In-process multi-agent coordinator/worker orchestration (`manager.ts`), shared JSONL message board (`board_store.ts`), role prompts (`prompts.ts`), and workspace modes (`inherit`, `share` worktree, `branch` clone). |
| `runtimes/` | Shared host bootstrap (`host_bootstrap.ts`), cross-process filesystem state watcher (`state_watcher.ts`), thread summarization (`thread_summary.ts`), and compaction prompt framing (`compaction_prompt.ts`). |
| `config/` + `config.ts` | Settings loading, normalization, and schema validation (`settings.toml` + `AppSettingsSchema` + `@iki/theme` preset integration). |
| `tools/` | Host wiring for built-in plugins (`@iki/tools/shell`, `@iki/tools/ptc`, `@iki/tools/swarm` in `index.ts`), `SKILL.md` discovery & delta reminders (`skills.ts`, `skills_delta.ts`), and workspace path resolution (`workspace_paths.ts`). |
| `providers.ts` | Environment-variable auto-bootstrapping into `models.toml` across `pi-ai` providers. |
| `awaiters/` | Scheduled / deferred wake-up runner (`awaiter_manager.ts`, `awaiter_runner.ts`, `awaiter_schedule.ts`). |
| `persona.ts`, `rate_limiter.ts`, `chat_platform.ts` | Persona accessors, rate limiting, and host platform hook adapters. |

## Entry points

- **`@iki/harness/thread_session`**: `createChatService()` is the primary entry for CLI, Web, Desktop, and IM turns; `createThreadMailbox()` serializes per-thread actor turns (`queue` / `steer`) for IM and Swarm workers.
- **`@iki/harness/runtimes/host_bootstrap`**: `bootstrapHarnessHost()` performs idempotent startup wiring — registering standard tools (`bash`/`pwsh`, `job`, `ptc`), optionally wiring `swarm`, bootstrapping env providers, initializing MCP, reclaiming orphaned runs whose cross-process lease is gone, and running run-retention TTL cleanup.
- **`@iki/harness/runtimes/state_watcher`**: `createHarnessStateWatcher()` monitors `~/.iki/state/` (`chat_threads.json`, `workspaces.json`) and `~/.iki/sessions/*.jsonl` via stat signatures (`ino:size:mtimeNs:ctimeNs`) + `fs.watch` + fallback polling so CLI, Web, Desktop, and IM stay in sync across atomic writes.
- **`@iki/harness/tools`**: `registerStandardTools()`, `registerSwarmTool()`, `getBuiltinToolNames()`, and `setPtcMcpBridge()`.
- **`@iki/harness/mcp`**, **`@iki/harness/swarm`**, **`@iki/harness/config`**: package subpath exports declared in [package.json](./package.json).

## Runtime contracts

Key invariants and their single owners (referenced by [HARNESS_REVIEW.md](./HARNESS_REVIEW.md)):

| Responsibility | Single owner | Contract | Regression |
|---|---|---|---|
| System prompt & KV-cache prefix | `@iki/system-prompt/assembler` + `turn_prep/context.ts`, `context_blocks.ts` | Static prefix (`persona` → `planPrompt` → `extraPrompt` → `transcriptSystem`) stays invariant across turns. Dynamic per-turn runtime facts, MCP/skill deltas (`mcp/mcp_delta.ts`, `tools/skills_delta.ts`), and `<compacted-summary>` checkpoints live in `role: 'user'` messages so provider prompt caches stay warm. Every provider call forwards `sessionId: threadId`. | `packages/harness/tests/system_prompt_assembly.test.ts`, `packages/harness/tests/multiturn_cache_prefix.test.ts` |
| Context budget & compaction | `agent/turn/turn_budget.ts` + `agent/context_budget.ts` + `thread_session/compaction.ts` + `runtimes/thread_summary.ts` | History sizing and compaction happen in one place. Preserves system instructions, latest user input, and matched tool call/result pairs; summarizes omitted spans into a `role: 'user'` checkpoint. | `packages/harness/tests/compaction_checkpoint.test.ts` |
| Turn preparation & workspace binding | `turn_prep/turn_preparer.ts` + `workspaces/thread_workspace.ts` | Turn-start `workspaceSelection` is frozen onto the turn so prompt context and tool cwd describe the same workspace (explicit `null` renders no-workspace). Workspace-root `AGENTS.md` takes precedence over `AGENT.md` / legacy `IKI.md`. Explicit `tools` arrays act as an upper capability bound (`turn_prep/tool_guard.ts`). | `packages/harness/tests/workspace_binding.test.ts`, `packages/harness/tests/skills_discovery.test.ts` |
| Turn execution & retries | `agent/harness/assembly.ts` → `agent/turn/tool_turn_harness.ts` / `text_turn_harness.ts` → `@iki/agent-loop` | Drives multi-step tool turns via `runAgentLoop`, normalizes tool results via `@iki/llm/message/model_history`, and retries transient provider failures (`agent/turn/retry.ts`) without re-issuing committed side effects. | `packages/harness/tests/harness_parity.test.ts` |
| Session log & persistence | `@iki/session` + `thread_session/session_log.ts`, `turn_persistence.ts`, `text_commit_gate.ts`, `history_truncation.ts` | Append-only JSONL (`~/.iki/sessions/<threadId>.jsonl`) is the conversation authority. `rebuildThreadViewFromEvents` is pure and is the sole history projection shared across UI, CLI, and resume replay. User-driven truncation appends a `messages_truncated` fact rather than mutating old lines. | `packages/session/tests/session_log_store.test.ts` |
| Concurrency & crash recovery | `thread_session/thread_stream_coordinator.ts` + `@iki/store/thread_run_locks` + `thread_session/run_recovery.ts` | One active turn per thread across processes via atomic `O_CREAT \| O_EXCL` lockfiles (`~/.iki/state/locks/<threadId>.lock`) with TTL + heartbeat and `onLeaseLost` abort. Startup recovery only reclaims stuck runs whose cross-process lease is gone, so opening CLI/Web never interrupts an active turn in another surface. | `packages/store/tests/thread_run_locks.test.ts`, `packages/harness/tests/thread_mailbox.test.ts` |
| MCP Code Mode & PTC bridge | `mcp/manager.ts`, `mcp/mcp_delta.ts` + `tools/index.ts` (`setPtcMcpBridge`) + `@iki/tools/ptc` | In `code` mode (default), connected MCP servers are exposed via a compact index plus on-demand `mcp.describe(server, tool?)` `.d.ts` declarations and `ptc` script batching instead of injecting full JSON Schemas into every turn. | `packages/harness/tests/mcp_ptc_integration.test.ts` |
| Swarm & Git worktrees | `swarm/manager.ts`, `swarm/board_store.ts` + `workspaces/git_worktree.ts` | In-process worker mailboxes coordinate over a shared JSONL board. `share` creates an isolated Git worktree and `branch` creates an isolated clone starting from committed `HEAD` (uncommitted working-tree changes are not copied). | `packages/harness/tests/swarm_manager.test.ts`, `packages/harness/tests/git_worktree.test.ts` |

## Boundaries

- **Pure Node/TS**: zero imports from `electron`, `vue`, `@iki/cli`, `@iki/web`, `@iki/im`, or `@iki/desktop` (enforced by `.dependency-cruiser.cjs` rules `backend-stays-pure`, `no-reverse-dependency`).
- **Workspace dependencies**: `@iki/core`, `@iki/theme`, `@iki/store`, `@iki/session`, `@iki/system-prompt`, `@iki/llm`, `@iki/llm-pi-ai`, `@iki/agent`, `@iki/agent-loop`, `@iki/tools`.
- **Internal layering**: `turn_prep/` cannot import `thread_session/` (`turn-prep-below-session`), `tools/` cannot import `thread_session/` (`tools-below-session`), `agent/` stays below `thread_session/` (`agent-below-session-and-orchestration`), and `thread_session/` does not read global config directly (`session-reads-no-global-config`).

## Current limitations & security model

- **Tool approval is currently bypassed/deferred at runtime**: `PiToolTurnHarness.turn()` (`src/agent/turn/tool_turn_harness.ts`) calls `resolveTools({ ..., requireApproval: false, autoApproveToolRequests: true })` and `defaultPiToolExecutor` (`src/agent/turn/tool_executor.ts`) invokes `tool.handler(args)` without checking `tool.needsApproval`. Treat all enabled tools as executing unconditionally.
- **No OS-level sandboxing**: `bash` / `pwsh` run with the host user's permissions. `ptc` uses Node's `node:vm` for in-process TypeScript tool orchestration, which is **not** a security sandbox and can invoke auto-allowed tools including `bash`.
- **Swarm lifetime & surface scope**: Swarm workers run as in-process mailbox loops (stopping when the host process exits) and are currently managed via CLI TUI/commands only.

## Common commands

```sh
pnpm run ci:quality
pnpm exec vitest run packages/harness/tests
pnpm run arch:context harness/thread_session
```
