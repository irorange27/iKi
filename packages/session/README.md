# @iki/session

基于只追加 JSONL 文件的底层会话事件存储；为每个会话维护按 revision 递增的 `~/.iki/sessions/<threadId>.jsonl` 事件流。

## 职责

- **存储引擎（`src/session_log_store.ts`）**：`createJsonlSessionLogStore` 提供单文件 JSONL 的读取、按行批量原子追加（支持乐观 `expectedRevision` 校验）、读写时的截断尾部（torn-tail）检测与修复、`forkThread`、消息检索与会话删除。
- **门面 API（`src/session_events.ts`）**：对上层暴露 `getSessionEvents`、`appendSessionEvents`、`appendSessionFacts`、`insertSessionEventsAtHead`、`getSessionEventRevision`、`forkSessionEvents`、`deleteSessionEvents` 与 `findMessageEvent`。

## 边界

- 只依赖 `@iki/store`（复用 `storeRoot()` 与底层目录约定；由 `.dependency-cruiser.cjs` 的 `session-depends-on-core-and-store` 门禁检查）。
- 不解释业务事件语义（事件归约、历史重建与截断语义由 `@iki/harness/thread_session/session_log` 负责）。

## 主要入口

| 文件 | 作用 |
|---|---|
| [src/session_events.ts](src/session_events.ts) | 全局默认 `storeRoot()` 下的会话事件读写门面 |
| [src/session_log_store.ts](src/session_log_store.ts) | 文件型 append-only JSONL 会话日志存储引擎 |

## 常用命令

```sh
pnpm run ci:quality
pnpm exec vitest run packages/session/tests
```
