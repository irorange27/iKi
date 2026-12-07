# @iki/core

Leaf domain contracts, shared types, platform path wiring, logging, and pure utilities for the iKi monorepo.

## Responsibilities

- **Domain schemas (`src/domain/`)**: Zod schemas are the single source of truth (`z.infer` supplies the TypeScript types):
  - `settings.ts` — `AppSettingsSchema` (`general`, `ui`, `network`, `security`, `keybindings`, `chat`, `context`, `agent`, `im`, `speech`, `toolModel`, `toolExecution`, `tools.shell`, `tools.swarm`, `tools.ptc`, `mcp`) and `parseAppSettings`.
  - `models.ts` — `models.toml` provider/model schema, `loadModelsConfig`, and `toProvider`.
  - `session.ts`, `tools.ts`, `events.ts`, `runtime.ts` — Session, tool, event, and runtime domain primitives.
- **Platform paths & context (`src/platform.ts`, `src/platform_wiring.ts`)**: Resolves `getUserDataPath()` / `getIkiHome()` (`setPlatformInfo` → `IKI_DATA_DIR` → `IKI_HOME` → `IKI_USER_DATA_PATH` → `~/.iki`), plus host-injected `locale`, `theme`, `displayScale`, and `hostFetch`. Never imports Electron directly.
- **Shared types (`src/types/`)**: Cross-layer contracts for `session_events`, `chat`, `chat_usage`, `im`, `mcp`, `provider`, `config`, `settings`, `agent_run`, `atif`, `awaiters`, `context_composition`, `skill`, `speech`, `companion`, `devtools`, `logging`, `tool_retry`, `update`.
- **Utilities & logging (`src/utils/`, `src/logger.ts`, `src/logging/`, `src/i18n/`)**: Structured logger (`logger.ts`, `logging/console_formatter.ts`), locale normalization (`i18n/locale.ts`), IDs, path boundary validation (`path_boundary.ts`), error/retry/JSON/text/clone/token-usage helpers, provider capability mapping (`provider_models.ts`), async runtime context (`runtime_context.ts`), and `action_risk.ts` (note: legacy risk classifier currently unused while runtime tool approval is deferred in `@iki/harness`).

## Boundaries

- **Strict leaf package**: zero `@iki/*` workspace dependencies (enforced by `.dependency-cruiser.cjs` rule `core-is-a-leaf`).
- No Electron, Vue, filesystem persistence, or LLM vendor SDK dependencies.
- Subpath exports are exposed via `./* -> ./src/*.ts` (no root barrel). Changes under `src/domain/` or `src/types/` impact downstream packages (`@iki/store`, `@iki/llm`, `@iki/harness`, `@iki/im`, `@iki/web`, `@iki/cli`, `@iki/desktop`).

## Key entry points

| File | Role |
|---|---|
| [src/domain/settings.ts](src/domain/settings.ts) | `AppSettingsSchema`, `[tools.*]`, `[im]`, `[mcp]`, `[context]`, `[agent]` contracts |
| [src/domain/models.ts](src/domain/models.ts) | `models.toml` Zod contract, `loadModelsConfig`, `toProvider` |
| [src/platform.ts](src/platform.ts) | Data directory (`~/.iki`), locale, theme, and host-fetch injection |
| [src/types/session_events.ts](src/types/session_events.ts) | Canonical session event vocabulary and version |
| [src/types/im.ts](src/types/im.ts) | IM gateway `UnifiedMessage`, `SessionRoute`, `PlatformAdapter`, and policy contracts |
| [src/logger.ts](src/logger.ts) | Structured event logger |
| [src/utils/provider_models.ts](src/utils/provider_models.ts) | Model capability and pricing resolution |

## Common commands

```sh
pnpm run ci:quality
pnpm run arch:context core
pnpm exec vitest run packages/core/tests
```
