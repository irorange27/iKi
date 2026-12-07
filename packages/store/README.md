# @iki/store

File-based local persistence layer for `~/.iki/`. Stores structured collections as JSON files, user/provider configuration as atomic TOML files, and cross-process concurrency state as atomic lockfiles.

> Append-only JSONL session logs (`~/.iki/sessions/<threadId>.jsonl`) live in [`@iki/session`](../session/README.md), not in `@iki/store`.

## Storage layout (`~/.iki/`)

The default store root comes from `@iki/core/platform` (`getUserDataPath()`, overridable via `IKI_DATA_DIR` / `IKI_HOME` / `IKI_USER_DATA_PATH` / `IKI_DB_PATH` or `initializeDatabase({ dbPath })`):

- `models.toml` — Provider declarations (`providers.ts`, written with `0600` permissions via `smol-toml` + `withFileLockSync` + `atomicWriteFileSync`, validated on every read by `@iki/core/domain/models`).
- `settings.toml` — Application settings (`database.ts`: `getConfig('app_config')` / `setConfig('app_config', ...)` read/write TOML atomically with `withFileLockSync` + `atomicWriteFileSync`).
- `state/<collection>.json` — Plain JSON array collections (`collection.ts`: `chat_threads`, `workspaces`, `agent_runs`, `agent_eval`, `awaiters`, `mcp_servers`, `prompt_apps`, `chat_usage`, `config`). Reads hit disk directly without an in-process cache so external surface edits (CLI, Web, Desktop, IM) are visible immediately.
- `state/locks/<threadId>.lock` — Cross-process per-thread execution leases (`thread_run_locks.ts`).
- `runtime.lock` — Process-level runtime lockfile (`runtime_lock.ts`).

## Responsibilities

- **Atomic file I/O & advisory locks (`file_lock.ts`)**: `atomicWriteFileSync` writes to a same-directory unique temp file and atomically renames over the target. `withFileLockSync` acquires `<target>.lock` using `O_CREAT | O_EXCL` (`wx`), supports same-process re-entrancy, and evicts stale locks whose owner PID is dead or past `staleMs`.
- **Cross-process thread run leases (`thread_run_locks.ts`)**: Guarantees at most one active turn per thread across CLI, Web, Desktop, and IM processes via atomic `wx` lease files, TTL + periodic heartbeat refresh, PID liveness checks, stale reclamation, and `onLeaseLost` abort notification.
- **Collections (`collection.ts`)**: `readRows`, `commitRows`, `upsertRow`, `patchRow`, `removeRow`, `withCollectionLock`, and `storeRoot`.
- **Store bootstrap & settings (`database.ts`)**: Resolves the store root, scaffolds starter `models.toml` / `settings.toml` / `PERSONA.md` and subdirectories (`sessions/`, `skills/`, `state/`, `profiles/`), and provides the `initializeDatabase({ dbPath })` compatibility entry point. There is no SQL database engine, schema, or migration runner.
- **Domain stores**: `providers.ts`, `chat_thread.ts`, `workspaces.ts`, `agent_runs.ts`, `agent_eval.ts`, `awaiters.ts`, `mcp_servers.ts`, `prompt_apps.ts`, `chat_usage.ts`, `runtime_lock.ts`.

## Boundaries

- Depends only on `@iki/core` and `smol-toml`; must never import `@iki/session`, `@iki/llm`, `@iki/harness`, or any outer shell (enforced by `.dependency-cruiser.cjs` rule `store-depends-only-on-core`).
- Never caches mutable collection rows in memory; disk files are the single source of truth across processes.

## Key entry points

| File | Role |
|---|---|
| [src/database.ts](src/database.ts) | Store root resolution, `~/.iki/` scaffolding, and `settings.toml` (`app_config`) read/write |
| [src/providers.ts](src/providers.ts) | `models.toml` atomic TOML persistence (`0600`) and provider CRUD |
| [src/collection.ts](src/collection.ts) | Locked JSON collection read/write primitives and `storeRoot()` |
| [src/file_lock.ts](src/file_lock.ts) | `atomicWriteFileSync`, `withFileLockSync`, and PID liveness helpers |
| [src/thread_run_locks.ts](src/thread_run_locks.ts) | Cross-process per-thread run lease acquisition, heartbeat, and reclamation |
| [src/runtime_lock.ts](src/runtime_lock.ts) | Single-owner process runtime lockfile |

## Common commands

```sh
pnpm run ci:quality
pnpm exec vitest run packages/store/tests
```
