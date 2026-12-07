# @iki/web

Pure Node/TypeScript local/LAN Web host (`iki web`) providing HTTP RPC, SSE live updates, and static hosting for the shared `@iki/desktop` Vue 3 SPA over the same `~/.iki/` local store.

## Responsibilities

- **Security guard (`src/security.ts`)**: Defaults to `127.0.0.1` and refuses wildcard binds (`0.0.0.0`, `::`). Before checking auth credentials, validates `Host` allowlist, `Origin` match, and `Sec-Fetch-Site: cross-site` (DNS rebinding / CSRF protection). Exchanges a startup token for an HMAC-signed `HttpOnly; SameSite=Strict` session cookie using constant-time comparison.
- **SSE live event hub (`src/events.ts`, `src/server.ts`)**: Single `GET /api/events` stream emitting `ready` (`{ clientId }`) immediately upon connection, forwarding `chat:ui-chunk`, `chat:run-status`, `awaiters:push`, `config:updated`, `providers:updated`, plus cross-process `~/.iki/` filesystem updates (`threads:updated`, `workspaces:updated`, `thread:messages-updated`) wired through `@iki/harness/runtimes/state_watcher`.
- **RPC dispatch & browser helpers (`src/rpc.ts`, `src/directory_browser.ts`, `src/network_probe.ts`)**: `POST /api/rpc` implements the shared `ElectronApi` contract (`packages/desktop/src/shared/electron_api.ts`), adds `workspaces:browse` / `workspaces:add-by-path` for browser directory selection, and provides HTTP proxy/connectivity probing.
- **Static SPA hosting (`src/server.ts`)**: Serves the compiled frontend bundle from `packages/web/dist/client` (built from `packages/desktop/src/renderer` via `pnpm run web:build`, or bundled into `web-client/` by `pnpm run cli:pack`).

## Boundaries

- Parallel outer shell (same layer as `@iki/im`): depends only on `@iki/core`, `@iki/store`, `@iki/llm`, `@iki/llm-pi-ai`, and `@iki/harness` (enforced by `.dependency-cruiser.cjs` rules `web-is-an-outer-shell`, `web-stays-pure`).
- Zero Electron or Vue runtime dependencies; lower packages and `@iki/desktop` must never import `@iki/web`.

## Current limitations

- Single-owner localhost/LAN workbench: no multi-user accounts/RBAC and no built-in TLS termination or tunneling.
- Desktop-only capabilities (floating Companion window, local Whisper speech transcription, Electron auto-updater, native OS folder reveal) are stubbed gracefully in browser mode.
- Swarm management UI is currently CLI-only.

## Key entry points

| File | Role |
|---|---|
| [src/index.ts](src/index.ts) | Public exports (`startWebServer`, `isLoopbackHost`, `isWildcardHost`) |
| [src/server.ts](src/server.ts) | HTTP server, auth/cookie endpoints, SSE mount, static SPA serving, state watcher |
| [src/security.ts](src/security.ts) | Wildcard bind rejection, Host/Origin/Fetch-Metadata guard, HMAC session cookie |
| [src/events.ts](src/events.ts) | SSE hub and `ChatStreamTarget` bridge |
| [src/rpc.ts](src/rpc.ts) | `POST /api/rpc` dispatcher implementing `ElectronApi` |
| [src/directory_browser.ts](src/directory_browser.ts) | Local directory listing for browser workspace picker |
| [src/network_probe.ts](src/network_probe.ts) | Network / proxy diagnostics |

## Common commands

```sh
pnpm run web:build
pnpm run ci:quality
pnpm exec vitest run packages/web/tests
pnpm run test:e2e:web:faux
pnpm run test:e2e:parity:faux
```
