---
title: 日常使用
description: 交互模式、脚本与 CI 单次执行、会话恢复及本地文件说明。
---

# 日常使用

完整命令行参数与内置指令可通过运行 `iki --help` 或在终端界面中输入 `/` 实时查看，本文档仅介绍常见使用方式与配置文件路径。

## 交互模式 {#interactive}

在项目目录中执行 `iki` 即可进入终端界面。启动时会自动加载当前仓库的 `AGENTS.md`（若存在）以及 `~/.iki/PERSONA.md` 中的个人指令。

常用内置指令包括：

- `/models` — 搜索并切换当前使用的模型。
- `/resume` — 选择历史会话并继续执行。
- `/compact` — 在会话较长时将早期对话压缩为摘要。
- `/mcp`、`/swarm`、`/jobs` — 管理 MCP 服务、多 Agent 协作与后台任务。

## 脚本与 CI（单次执行） {#headless}

在 Shell 脚本、Git Hook 或 CI 流水线中需要执行单轮任务并直接退出时，可使用 `-p`（`--print`）参数；配合 `--json` 可输出结构化 JSON（包含 `threadId`、`text` 与 `usage`），便于下游解析。

```bash
# 执行单次任务并输出结果
iki -p "Summarize git diff --stat and point out risky changes"

# 指定仓库目录并以 JSON 格式输出
iki --json -C /path/to/repo "List exported hooks in packages/harness"

# 延续最近一次会话
iki -c "Now write unit tests for the edge cases"
```

也可以在命令行中按需覆盖模型或工作目录：

```bash
iki --model claude-sonnet-4-6 -C ./my-app -p "定位构建失败的原因"
```

## 配置文件与数据目录 {#files}

iKi 的本地配置与会话数据均以纯文本存储于 `~/.iki/` 目录下（可通过 `--data-dir` 或 `IKI_DATA_DIR` 覆盖）：

| 路径 | 用途 |
| --- | --- |
| `~/.iki/models.toml` | 模型服务商、API Key（或环境变量引用）及模型列表 |
| `~/.iki/settings.toml` | 工具与运行时配置（`[tools.shell]`、`[tools.ptc]`、`[mcp]`、`[general]`） |
| `~/.iki/PERSONA.md` | 跨项目生效的可选个人说明 |
| `~/.iki/sessions/<threadId>.jsonl` | 会话完整事件日志，用于历史回放与重启恢复 |
