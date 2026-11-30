---
title: 多 Agent 协作与后台任务
description: 通过 git worktree 隔离并行工作区，并支持长耗时命令自动转入后台执行。
---

# 多 Agent 协作与后台任务

面对可拆分的复杂任务（例如并行审查代码与重构模块，或在后台运行全量测试的同时继续修改代码），iKi 在终端内提供多 Agent 协作（Swarm）与后台任务支持。

## 工作区隔离模式 {#workspace-modes}

使用 `/swarm <目标>` 即可启动协作任务。协调者与各 Worker 可分别配置不同模型（例如协调者使用高推理能力模型，Worker 使用高响应速度模型），每个 Worker 可按任务性质选择工作目录隔离方式：

| 模式 | 实现方式 | 适用场景 |
| --- | --- | --- |
| `inherit` | 直接使用主工作目录 | 只读调研、代码审查、日志分析 |
| `share` | 创建独立的 `git worktree` 并共享 `.git` 对象库 | 并行修改代码、重构与构建，避免文件冲突且无需完整复制仓库 |
| `branch` | 克隆独立的完整仓库副本 | 破坏性实验或需要完全隔离 Git 历史的操作 |

## 实时进度与日志查看 {#watching}

存在活跃的 Swarm 或后台任务时，终端输入框上方会显示实时状态栏，展示各 Worker 当前状态及运行中的后台任务数量。

- 可随时切入任意 Worker 的实时输出流或共享消息板，查看工具调用与协作记录。
- 可打开后台任务面板实时追踪 `stdout` / `stderr` 日志，必要时直接终止对应进程组。

相关操作快捷键会直接显示在界面状态栏中，无需提前记忆。

## 长耗时命令自动转后台 {#background-jobs}

构建、开发服务器及全量测试等耗时命令不会阻塞当前对话。除显式指定 `background: true` 外，前台命令执行时间超过 `defaultTimeoutMs` 后会自动转入后台持续运行，用户与 Agent 可继续后续工作并按需查看输出日志。

相关限制可在 `~/.iki/settings.toml` 中配置：

```toml
[tools.shell]
defaultTimeoutMs = 30000
maxTimeoutMs = 600000
promoteOnTimeout = true
maxOutputBytes = 24000
maxOutputLines = 400
```
