---
title: 代码结构与开发
description: 仓库的分包结构、依赖边界规则及常用开发、测试与打包命令。
---

# 代码结构与开发

iKi 采用清晰分层的 TypeScript Monorepo 结构。

## 包结构与依赖方向 {#layout}

全部核心业务逻辑位于纯 Node/TypeScript 包中（`packages/core` 至 `packages/harness`）。`packages/cli`、`packages/web`、`packages/im` 与 `packages/desktop` 均为薄壳入口，共计 15 个包，共用同一套 `@iki/harness` 运行时。

包间依赖严格自上而下（入口层 → `harness` → 运行时与存储层 → 基础层），禁止循环依赖与反向依赖，并在每次静态检查中通过 `.dependency-cruiser.cjs` 自动校验。

点击下方任意包，可查看其职责范围及允许依赖的内部包：

<ArchitectureMap locale="zh" />

::: tip 修改核心模块前查看边界说明
运行 `pnpm run arch:context <module-id>`（例如 `pnpm run arch:context harness/mcp`），可从 `scripts/module_registry.json` 输出目标模块的职责边界与导出契约。
:::

## 常用开发命令 {#commands}

```bash
# 运行全量静态检查（eslint、tsc、vue-tsc、depcruise、knip）
pnpm run ci:quality

# 运行单元测试与集成测试
pnpm exec vitest run packages/*/tests

# 运行无 API Key 依赖的确定性端到端测试
pnpm run test:e2e:cli:faux
pnpm run test:e2e:gateway:faux
pnpm run test:e2e

# 构建零运行时依赖的独立 npm CLI 包（@irorange27/iki）
pnpm run cli:pack

# 本地预览或构建本文档站点
pnpm run site:dev
pnpm run site:build
```
