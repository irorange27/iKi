# @iki/web

纯 Node/TS 的本地与远程 Web Host（HTTP RPC + SSE 事件流 + 静态 SPA 托管），为浏览器提供与 `@iki/desktop` 一致的 iKi 图形工作台（`iki web`）。

## 职责

- **安全边界（`security.ts`）**：默认仅监听 `127.0.0.1` 并拒绝 `0.0.0.0` / `::` 通配绑定；在验凭据前对所有路由执行 `Host` 白名单、`Origin` 同源与 `Sec-Fetch-Site: cross-site` 校验（防 DNS Rebinding / CSRF）；通过启动一次性 Token 换取签名的 `HttpOnly; SameSite=Strict` 会话 Cookie。
- **实时事件流（`events.ts`）**：单一 `GET /api/events` SSE 通道，建立连接即推送 `ready`（携带 `clientId`），承载 `chat:ui-chunk`、`chat:run-status`、`awaiters:push`、`config:updated`、`providers:updated`。
- **RPC 分发与目录浏览（`rpc.ts`、`directory_browser.ts`）**：`POST /api/rpc` 一一对应桌面端 `ElectronApi` 契约，并额外提供 `workspaces:browse` / `workspaces:add-by-path` 支持浏览器内目录选择弹窗。
- **静态前端托管（`server.ts`）**：直接托管复用桌面端 Vue 3 + Tailwind 渲染层构建的 SPA 产物（`packages/web/dist/client`）。

## 边界

- 并行外层壳（与 `@iki/im` 同级）：仅依赖 `@iki/core`、`@iki/store`、`@iki/llm`、`@iki/llm-pi-ai` 与 `@iki/harness`；不含任何 Electron/Vue 运行时依赖；下层包与桌面端不得反向依赖 `@iki/web`。
