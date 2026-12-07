# @iki/desktop

Thin Electron + Vue 3 + Tailwind desktop shell for iKi. Its `src/renderer/` SPA is also compiled directly as the browser frontend for `@iki/web` (`pnpm run web:build`).

## Architecture & layout (`src/`)

- **`src/main.ts`** — Single Electron main-process entry point. Initializes platform context (defaults to `~/.iki/` unless `--user-data-dir=` is passed), boots `@iki/harness` via `bootstrapDesktopHost()`, registers IPC handlers, and manages application lifecycle.
- **`src/main/`** — Thin Electron main layer:
  - `ipc/` — `ipcMain.handle` registrations delegating to `@iki/harness` and main-only services (`chat`, `config`, `providers`, `workspaces`, `mcp`, `skills`, `tools`, `tool_model`, `prompt_apps`, `companion`, `speech`, `updater`, `window`, `devtools`, `dev`).
  - `windows/` — Main window, titlebar, menu, theme bootstrap, viewport resync, and macOS companion sprite window.
  - `services/` — Host-only services: `runtime/background_runtime.ts` (wraps `bootstrapHarnessHost` + `createHarnessStateWatcher` + awaiter loop), `chat/`, `companion/`, `speech/` (local `whisper-node` + `ffmpeg-static`), `update/`, `network/` (`electron_fetch`), `awaiters/`, `devtools/`.
- **`src/preload/index.ts`** — `contextBridge` exposing the typed `ElectronApi` surface to the renderer.
- **`src/shared/electron_api.ts`** — Shared IPC / Web RPC contract type (`ElectronApi`), implemented by both Electron preload and `@iki/web` (`src/renderer/services/web_electron_api.ts`).
- **`src/renderer/`** — Vue 3 + Tailwind SPA:
  - `views/`, `components/`, `composables/` — Chat, Settings, Trajectory, and Companion views.
  - `modules/chat/` — In-house `IkiChat` client state machine (`iki_chat.ts`, `chat_instance.ts`, `chat_message_store.ts`, `chat_chunk_apply.ts`, `ipc_chat_transport.ts`) and tool rendering/reference helpers.
  - `modules/run/trajectory_ledger.ts` — Pure presentation projection over persisted run traces.
  - `store/thread_session/` — Pinia store for selected thread and invalidation revisions.
  - `services/` — Host abstraction (`electron_api.ts` selects Electron IPC or `web_electron_api.ts` HTTP RPC + SSE when running under `iki web`).
- **`src/build/runtime_packaging.ts`** — Closure resolver and asar unpack rules for `VITE_EXTERNAL_RUNTIME_DEPS` (`whisper-node`, `ffmpeg-static`, `source-map-js`).

## Boundaries & rules

- **Unidirectional dependencies**: `@iki/desktop` depends only on `@iki/harness` and `@iki/theme`. Business logic belongs in `@iki/harness` or lower packages, never in `src/main/`.
- **Renderer isolation**: Never import `@iki/tools`, `packages/harness/src/tools`, or Zod-heavy tool schema closures from `src/renderer/` (enforced by `.dependency-cruiser.cjs` rules `renderer-backend-whitelist` and `renderer-no-schema-heavy-closure`). Tool payload decoding in the renderer goes through `@iki/llm/message/tool_payload_contracts`.
- **IPC discipline**: Use `ipcMain.handle` for request/response handlers (avoid `ipcMain.on` for work that can throw). Keep preload channels, `src/shared/electron_api.ts`, `src/main/ipc/`, and `@iki/web/src/rpc.ts` aligned.
- **Native / binary externals**: Keep native/binary dependencies out of the Vite main bundle by listing them in `VITE_EXTERNAL_RUNTIME_DEPS` in `src/build/runtime_packaging.ts`.
- **Portals**: Teleported `reka-ui` popovers mount on `<body>` outside component scope; style their panel roots in `src/renderer/assets/styles/globals.css`.
- **No automatic clipboard snooping**: Do not poll or persist system clipboard contents for agent context.

## Packaging (macOS-first)

Official Electron Forge packaging (`forge.config.ts`) targets **macOS only** (`MakerDMG` + `MakerZIP` for `darwin`; no Windows/Linux desktop installers yet):

- `afterCopy` stages resolved `VITE_EXTERNAL_RUNTIME_DEPS` closures (`whisper-node`, `ffmpeg-static`, `source-map-js`) from the pnpm store with `prune: false`, and unpacks native/binary assets outside the asar.
- Because local speech transcription bundles `whisper-node` + `ffmpeg-static`, the staged runtime closure is ~100 MB.
- Before tagging a release, package locally and run the built binary from a terminal to watch stderr:

```sh
pnpm run package
packages/desktop/out/iki-darwin-<arch>/iki.app/Contents/MacOS/iki
```

## Current limitations

- **Shared renderer vs. Desktop-only features**: Companion window, local Whisper speech transcription, and Electron auto-updates are Desktop-only and stubbed gracefully when `src/renderer/` runs inside `@iki/web`.
- **Swarm UI**: Multi-agent Swarm management/views are currently CLI-only (`@iki/cli`), not yet exposed in Desktop/Web Vue views.
- **Tool approval**: Interactive tool approval is currently bypassed/deferred in `@iki/harness` (`src/renderer/modules/chat/tool_approval_controller.ts` is a no-op stub).

## Common commands

```sh
pnpm run app:dev                      # Start Electron in dev mode
pnpm run app:debug                    # Start Electron with CDP on port 9222 (+ `pnpm run cdp`)
pnpm run web:build                    # Build shared renderer SPA into packages/web/dist/client
pnpm run package                      # Package macOS .app locally via Electron Forge
pnpm run ci:quality                   # Full lint, tsc, vue-tsc, depcruise, knip gate
pnpm exec vitest run packages/desktop/tests
pnpm run test:e2e:desktop:faux        # Keyless deterministic Electron E2E
```
