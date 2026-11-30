# iKi

一款轻量的终端与 macOS AI Agent。支持接入任意主流模型服务商，用极少上下文挂载本地或远程 MCP 工具，并在任务变大时拆分到多个 `git worktree` 并行处理。

[English](./README.md) | 简体中文 | [文档站](https://irorange27.github.io/iKi/zh/)

[![npm](https://img.shields.io/npm/v/%40irorange27%2Fiki?color=cb3837&logo=npm)](https://www.npmjs.com/package/@irorange27/iki)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](./LICENSE)

---

## 快速开始

需要 **Node.js 24+**。CLI 打包为单个可执行文件，无额外运行时依赖（压缩包约 1.7 MB）。

```bash
npm install -g @irorange27/iki
iki
```

也可以免安装直接运行：

```bash
npx @irorange27/iki
```

首次启动时，iKi 会自动读取环境中的常见 API Key（`ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENROUTER_API_KEY`、`IKI_BASE_URL` 等，覆盖 `@earendil-works/pi-ai` 支持的 40+ 家服务商）。如需交互式配置，可运行：

```bash
iki setup
```

### 常见用法

```bash
# 启动交互式终端界面
iki

# 恢复最近一次对话
iki -c

# 无头单轮执行（适合脚本或自动化流程调用）
iki -p "总结这个仓库最近的 10 条提交"

# 指定 MCP 服务并输出结构化 JSON
iki --mcp zotero -p "查找带有 agents 标签的文献并返回标题列表" --json
```

### macOS 桌面端

Apple Silicon 版本的 `.dmg` 安装包可在 [GitHub Releases](https://github.com/irorange27/iKi/releases/latest) 下载。

---

## 设计重点

多数 AI Agent 的基础工具循环大同小异，但在实际长期使用中常遇到几个具体问题：长对话中频繁失效的提示词缓存、接入多个 MCP 后迅速膨胀的上下文、以及并行执行时难以掌握进度。iKi 保持轻量体积，重点处理了四件事：

- **轻量且便于接入现有流程**  
  CLI 是单文件 Node 24 可执行程序，零运行时依赖；会话以纯文本 JSONL 保存在本地 `~/.iki/`。配合 `-p`、`--json`、`--mcp`、`--workspace` 等参数，可以直接嵌入脚本或串联到其他本地应用与工作流中。

- **低开销的 MCP 接入**  
  直接挂载一个工具较多的 MCP 服务，每轮请求都会携带大量原始 JSON Schema。iKi 默认采用**代码模式**（`[mcp].exposureMode = "code"`）：以包含 35 个工具的 `zotero-mcp` 为例，原始 Schema 约 29 KB，代码模式下初始仅注入约 360 字符的工具索引，模型需要时再按需读取对应的 TypeScript 类型声明。支持通过 `/mcp import` 导入 Claude Desktop 或 Cursor 的 `mcp.json`，也可以随时通过 `/mcp mode direct` 切回直连模式。

- **独立的 TypeScript 代码沙箱（`ptc`）**  
  内置基于 Node 24 原生类型擦除与 `node:vm` 的隔离沙箱，不依赖外部编译器。它可以单独用于批量执行本地脚本与数据处理，也与 MCP 代码模式自然配合——模型可以在单轮内用 `Promise.all(...)` 并发调用多个工具，并在本地过滤数据后再返回结果。

- **稳定的提示词缓存、后台任务与并行 Worktree**  
  系统提示词与三个内置顶层工具（`bash`/`pwsh`、`job`、`ptc`）在会话期间保持不变，工作区、Skill 或 MCP 变动仅追加在当前轮次，避免破坏历史前缀缓存。耗时命令会自动转入后台任务；面对复杂任务时，可通过 `/swarm` 在多个隔离的 `git worktree` 中并行协作，并通过终端状态栏与监控视图（`Ctrl+W` / `Ctrl+J`）实时查看进展。

---

## 完整文档

详细使用说明与架构介绍见 [文档站](https://irorange27.github.io/iKi/zh/)：

- [快速开始](https://irorange27.github.io/iKi/zh/docs/getting-started) — 安装、模型服务商配置与版本更新
- [日常使用](https://irorange27.github.io/iKi/zh/docs/usage) — 交互终端、会话恢复与无头模式
- [MCP 接入](https://irorange27.github.io/iKi/zh/docs/mcp) — 服务注册、`mcp.json` 导入、代码模式与直连模式
- [TypeScript 代码沙箱](https://irorange27.github.io/iKi/zh/docs/code-sandbox) — 单轮编排与本地数据过滤
- [多 Agent 协作与后台任务](https://irorange27.github.io/iKi/zh/docs/swarm-and-jobs) — `git worktree` 并行协作与后台命令管理
- [上下文与提示词缓存](https://irorange27.github.io/iKi/zh/docs/context-and-cache) — 缓存保持机制与会话压缩
- [架构说明](https://irorange27.github.io/iKi/zh/docs/architecture) — Monorepo 模块划分与边界

---

## 本地开发

核心逻辑全部位于纯 Node/TypeScript workspace 包（`packages/core` 至 `packages/harness`），`@iki/cli` 与 `@iki/desktop` 为薄交互壳。

```bash
git clone https://github.com/irorange27/iKi.git
cd iKi
corepack enable && pnpm install --frozen-lockfile

pnpm cli                              # 从源码启动终端 TUI
pnpm app:dev                          # 启动 macOS Electron 桌面端
pnpm run ci:quality                   # eslint / tsc / vue-tsc / dependency-cruiser / knip
pnpm exec vitest run packages/*/tests # 单元测试与集成测试
pnpm run test:e2e:cli:faux            # 无密钥确定性 CLI E2E 测试
pnpm run cli:pack                     # 构建独立 @irorange27/iki 发布包
pnpm run site:dev                     # 本地预览文档站
```

---

## 开源协议

[AGPLv3](./LICENSE)
