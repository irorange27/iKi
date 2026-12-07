# iKi

一个处于早期 `0.1.x` 阶段、本地优先的 TypeScript AI Agent Harness，通过共享同一套 `~/.iki/` 本地存储，连接终端 CLI/TUI、本地 Web 工作台、macOS 桌面端与飞书/Lark 即时通信网关。模型适配层基于 `@earendil-works/pi-ai`，终端界面基于 `@earendil-works/pi-tui`。

[English](./README.md) | 简体中文 | [文档](./site/docs/getting-started.md)

[![npm](https://img.shields.io/npm/v/%40irorange27%2Fiki?color=cb3837&logo=npm)](https://www.npmjs.com/package/@irorange27/iki)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](./LICENSE)

## 快速开始

需要 **Node.js 24+**。`@irorange27/iki` 无第三方运行时依赖（约 3 MB 压缩包，内含 CLI 可执行文件与本地 Web 工作台静态资源）。

```bash
npm install -g @irorange27/iki   # 或免安装直接运行：npx @irorange27/iki
iki setup                        # 交互式配置模型服务商（写入 ~/.iki/models.toml）
```

也可以直接导出环境变量中的 API Key（如 `ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENROUTER_API_KEY`、`IKI_BASE_URL` 等，覆盖 `pi-ai` 支持的 40+ 家服务商），然后按需启动任意端：

```bash
iki                                          # 启动交互式终端 TUI
iki -c                                       # 恢复最近一次会话
iki -p "总结最近 10 条提交" --json            # 无头单轮执行并输出 JSON
iki web                                      # 启动本地浏览器工作台（默认仅监听 127.0.0.1）
iki connect feishu && iki gateway            # 扫码接入飞书/Lark 机器人并启动本地网关
```

macOS Apple Silicon 预构建 `.dmg` 安装包发布在 [GitHub Releases](https://github.com/irorange27/iKi/releases/latest)。

## 工程取舍

- **单一 `~/.iki/` 本地存储与跨端实时同步** — 会话以追加写 JSONL 日志保存（`~/.iki/sessions/<threadId>.jsonl`），具备残尾修复、跨进程原子租约锁（`O_CREAT|O_EXCL`）与文件变更监听，CLI、Web、Desktop 与 IM 共享实时会话状态且互不踩踏进行中的轮次。
- **KV-Cache 前缀稳定性与 `sessionId` 亲和** — 系统提示词（`@iki/system-prompt`）与顶层工具列表在会话期间保持静态；运行态环境、Skill、MCP 变更（`<system_reminder>`）及 `<compacted-summary>` 摘要均追加在 `role: 'user'` 消息中，且每次请求透传 `sessionId: threadId`。
- **MCP 代码模式与进程内 TypeScript 工具编排（`ptc`）** — 默认开启 `[mcp].exposureMode = "code"`，仅注入精简索引而不重复发送整套 JSON Schema，按需读取 `.d.ts` 声明（`mcp.describe()`）。`ptc` 利用 Node 24 原生类型擦除与 `node:vm` 在单轮内并发编排 `Promise.all(...)` 工具/MCP 调用并本地过滤大结果。*`node:vm` 仅用于工具编排，不是安全沙箱。*
- **持久化后台命令与 CLI `git worktree` Swarm** — 超时命令会自动转为独立进程组后台任务（`job`），CLI 重启后仍可查看或终止（`Ctrl+J`）。终端中 `/swarm` 可在独立 `git worktree`（`share`）或完整克隆（`branch`）上拉起并行进程内 Worker，并共享追加写留言板（`Ctrl+W`）。
- **Base46 主题引擎与 Rex 终端协议** — `@iki/theme` 提供跨界面复用的语义化 Base46 调色板与编译器；`@iki/cli` 支持输出 OSC 7501 状态与 HMAC 签名的 OSC 7577 恢复序列。

## 多端能力矩阵

| 能力 | CLI / TUI (`iki`) | Web (`iki web`) | macOS 桌面端 | 飞书 / Lark (`iki gateway`) |
| --- | --- | --- | --- | --- |
| 交互对话、流式输出与 `/compact` | 支持 | 支持 | 支持 | 支持（流式卡片 Card 2.0） |
| 共享 `~/.iki/` 会话与实时同步 | 支持（`/sync` + 文件监听） | 支持（SSE + 文件监听） | 支持（IPC + 文件监听） | 支持（会话路由 ↔ 线程映射） |
| 无头脚本调用（`-p`、`--json`） | 支持 | 不支持 | 不支持 | 不支持 |
| Shell（`bash`/`pwsh`）、`job`、`ptc`、MCP | 支持 | 支持 | 支持 | 受策略过滤（Default-Deny） |
| 多 Agent Swarm（`git worktree`）界面 | 支持（`/swarm`、`Ctrl+W`） | 不支持 | 不支持 | 不支持 |
| Base46 主题自定义 | 终端配色 | 支持 | 支持 | 不适用 |
| 语音输入（Whisper）与桌面伴侣窗口 | 不支持 | 不支持 | 仅 macOS | 不支持 |

## 当前状态、局限性与安全边界

- **早期 `0.1.x` 演进中**：产品方向、配置结构与接口仍在迭代，不承诺长期兼容。
- **Shell 优先的极简内置工具集**：内置工具目前仅有 `bash`/`pwsh`、`job`、`ptc` 与 `swarm`，尚无专用的文件编辑、Diff 补丁预览、grep/glob 或 LSP 工具。
- **尚无操作系统级沙箱，也尚无交互式工具审批拦截**：Shell 命令与 `ptc` 脚本直接以当前系统用户权限执行，没有 Seatbelt/Landlock/容器隔离，也不会在执行前弹窗确认。**请仅在受信任的本地工作区中使用。** `ptc` 基于 `node:vm`，Node.js 官方明确指出 `node:vm` **不是**安全边界，且 `ptc` 可调用允许的内置工具（包含 `bash`/`pwsh`）。在 `iki gateway` 中，工具/MCP 白名单（`allowedTools`、`allowedMcpServerIds`）与 `owner_only` 作用域已在运行时生效，但 `sandboxMode` 尚未对接 OS 沙箱强制执行。
- **本地 Web 安全边界**：`iki web` 拒绝通配监听（`0.0.0.0`/`::`），强制校验 `Host`/`Origin`/`Sec-Fetch-Site`，并使用 Token 签名的 `HttpOnly; SameSite=Strict` Cookie，但不提供多用户权限控制或内置 TLS。
- **平台与端能力限制**：桌面端仅打包 macOS Apple Silicon 版本；IM 网关目前仅内置飞书/Lark 适配器；Swarm 界面仅限 CLI 且 Worker 运行在进程内（退出 CLI 即终止活跃 Worker）。

## 架构概览

iKi 是由 15 个包组成的单向分层 TypeScript Monorepo（`packages/core` 至 `packages/harness` 为纯 Node/TS 核心逻辑，`packages/cli`、`packages/web`、`packages/im`、`packages/desktop` 为薄外层壳），依赖方向由 [`.dependency-cruiser.cjs`](./.dependency-cruiser.cjs) 静态强制检查。

- **使用文档**：[Getting Started](./site/docs/getting-started.md) · [Usage](./site/docs/usage.md) · [MCP Integration](./site/docs/mcp.md) · [PTC Runner](./site/docs/code-sandbox.md) · [Swarm & Jobs](./site/docs/swarm-and-jobs.md) · [IM Gateway](./site/docs/im-gateway.md) · [Context & Cache](./site/docs/context-and-cache.md) · [Architecture](./site/docs/architecture.md)
- **包级契约**：各子包边界详见 `packages/*/README.md`（建议从 [`packages/harness/README.md`](./packages/harness/README.md) 与 [`AGENTS.md`](./AGENTS.md) 读起）。

## 本地开发

```bash
git clone https://github.com/irorange27/iKi.git && cd iKi
corepack enable && pnpm install --frozen-lockfile

pnpm cli                              # 从源码启动终端 TUI
pnpm run web:build && pnpm web        # 构建并启动本地 Web 工作台
pnpm app:dev                          # 启动 macOS Electron 桌面端
pnpm run ci:quality                   # eslint / tsc / vue-tsc / depcruise / knip
pnpm exec vitest run packages/*/tests # 单元测试与集成测试
pnpm run test:e2e                     # 无密钥确定性 E2E（cli / web / parity / desktop）
pnpm run test:e2e:gateway:faux        # 无密钥确定性 IM 网关 E2E
pnpm run cli:pack                     # 构建独立 @irorange27/iki 发布包
pnpm run site:dev                     # 本地预览文档站
```

## 开源协议

[AGPLv3](./LICENSE)
