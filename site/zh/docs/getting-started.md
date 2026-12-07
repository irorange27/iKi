---
title: 快速开始
description: 安装 iKi、配置模型服务商，并启动 CLI、Web、IM 或 macOS 桌面端。
---

# 快速开始

iKi 是一个处于早期 `0.1.x` 阶段、本地优先的 TypeScript AI Agent Harness，基于 `@earendil-works/pi-ai` 与 `@earendil-works/pi-tui`。

运行需要 **Node.js 24+**（`ptc` 依赖 Node 24 原生 TypeScript 类型擦除及原生 `fetch`/`WebSocket`）。发布包 `@irorange27/iki` 无第三方运行时依赖（约 3 MB 压缩包），内含 CLI（`bin/iki.mjs`）与本地 Web 工作台静态资源（`web-client/`）。

::: warning 运行边界与当前限制
Shell 命令（`bash`/`pwsh`）与 `ptc` 脚本目前直接以当前系统用户权限执行——**尚无操作系统级沙箱，也尚无交互式工具审批弹窗**。请仅在受信任的本地工作区中使用 iKi。
:::

## 安装 {#install}

::: code-group

```bash [npm / npx]
# 全局安装
npm install -g @irorange27/iki
iki

# 或直接运行，无需全局安装
npx @irorange27/iki
```

```bash [从源码运行]
git clone https://github.com/irorange27/iKi.git
cd iKi
corepack enable && pnpm install --frozen-lockfile
pnpm cli                              # 启动终端 TUI
pnpm run web:build && pnpm web        # 构建并启动本地 Web 工作台
pnpm app:dev                          # 启动 macOS Electron 桌面端
pnpm run cli:pack                     # 构建独立的 @irorange27/iki 发布包
```

:::

## 配置模型 {#setup}

iKi 底层基于 `@earendil-works/pi-ai`，支持 40 余家模型服务商及 1,600 多个内置模型（涵盖 Anthropic、OpenAI、Gemini、Vertex、Bedrock、Azure、Mistral、DeepSeek、Moonshot、OpenRouter 等），同时支持自定义 OpenAI 或 Anthropic 兼容网关。

可通过以下两种方式完成配置：

1. **自动读取环境变量**：当 `~/.iki/models.toml` 中尚未启用任何服务商时，iKi 启动时会自动检测常见环境变量（如 `ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENROUTER_API_KEY`、`IKI_BASE_URL` 等），且不会覆盖已有配置。
2. **通过交互向导配置**：未设置环境变量，或需要新增与管理多个服务商时，可执行：

```bash
iki setup
```

在配置向导中，可按序号选择常用服务商、直接输入任意 `pi-ai` 服务商 ID（如 `groq`、`mistral`、`amazon-bedrock`），或输入 `all` 浏览完整列表。配置结果将保存至 `~/.iki/models.toml`。

## 版本更新 {#updates}

```bash
iki --version        # 查看当前版本
iki update --check   # 检查 npm 上是否存在新版本
iki update           # 使用当前包管理器升级至最新版本
```

交互模式下，iKi 每 12 小时会在后台静默检查一次更新（缓存保存于 `~/.iki/state/cli_update_check.json`），不影响启动速度。如需关闭，可设置环境变量 `IKI_NO_UPDATE_CHECK=1`，或在 `~/.iki/settings.toml` 中配置 `[general].autoUpdate = false`。
