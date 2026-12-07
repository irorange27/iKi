---
title: 程序化工具调用（PTC）
description: 在 Node 24 进程内运行简短 TypeScript 代码，单轮并发编排内置工具与 MCP 服务并本地过滤大结果。
---

# 程序化工具调用（PTC）

`ptc`（Programmatic Tool Calling）是 iKi 的内置工具，允许模型在 Node 24 进程内执行简短的 TypeScript 或 JavaScript 代码片段。

与负责外部系统接入的 [MCP](/zh/docs/mcp) 不同，`ptc` 是一个用于工具编排的脚本运行器：它既可以调用允许的内置工具（如 `tools.bash`/`tools.pwsh`），也可以在代码模式下以 TypeScript API 调用任意已连接的 MCP 服务（`mcp.<server>.<tool>`）。

::: warning 非安全沙箱说明
`ptc` 运行在 `node:vm` 上下文中，Node.js 官方明确指出 `node:vm` **不是安全边界**；此外 `ptc` 可调用允许的内置工具（含以当前用户权限执行的 `tools.bash`/`tools.pwsh`）。请仅将 `ptc` 视为工具并发编排与本地过滤的便捷层，**不要**用于隔离不可信代码，并仅在受信任的本地工作区中使用 iKi。
:::

## 适用场景 {#why}

当任务需要循环处理、并发请求或对大体积返回结果进行筛选时，逐轮串行调用工具既增加往返延迟，又会让原始中间结果占满对话历史。

通过 `ptc`，模型可以在一轮内完成多步编排与数据聚合。例如，结合已接入的 Zotero MCP 执行文献检索、并行提取批注并导出 BibTeX：

```typescript
// 1. 检索与主题相关的文献
const hits = await mcp.zotero.zotero_search_items({
  query: 'KV-Cache',
  limit: 5,
});

const keys: string[] = hits.data?.items?.map((item: { key: string }) => item.key) ?? [];

// 2. 并行获取各篇论文的 PDF 批注，同时导出 BibTeX 引用
const [annotations, bib] = await Promise.all([
  Promise.all(keys.map(key => mcp.zotero.zotero_get_annotations({ item_key: key, format: 'json' }))),
  mcp.zotero.zotero_export_bibliography({ item_keys: keys, export_format: 'bibtex' }),
]);

// 3. 本地裁剪后，仅将必要结果返回模型上下文
return {
  matched: keys.length,
  highlights: annotations.flatMap(res => res.data ?? []).slice(0, 20),
  bibtex: bib.text,
};
```

## 内置全局对象 {#globals}

脚本执行时可直接访问以下全局对象：

| 全局对象 | 用途 |
| --- | --- |
| `mcp.servers()` | 查看已连接的 MCP 服务及其工具数量 |
| `mcp.describe(server, tool?)` | 按需获取指定服务或单个工具的 TypeScript 声明 |
| `mcp.<server>.<tool>(args)` | 调用 MCP 工具，返回归一化结果 `{ content, text, data?, isError? }` |
| `tools.list()` / `tools.<name>(args)` | 调用内置工具（例如 `await tools.bash({ command: 'git status -s' })`） |
| `workspace`、`console`、`sleep(ms)` | 当前工作区路径、日志采集与异步延时 |

## 运行时上限约束 {#guardrails}

以下约束用于防止脚本失控或意外递归，但**不提供**操作系统级安全隔离：

- **精简的 `node:vm` 上下文**：借助 Node 24 原生 TypeScript 类型擦除执行代码，不直接注入 `process`、`fs`、`require`、`eval` 与 `new Function`（启用时仍可调用 `tools.bash`/`tools.pwsh`）。
- **禁止递归调用**：`ptc` 内不可再次调用 `ptc`。
- **资源上限约束**：脚本字节数、执行超时时间、单次最大工具调用次数、日志行数及序列化输出字节数均受上限控制。

## 配置项 {#settings}

可在 `~/.iki/settings.toml` 中调整沙箱参数：

```toml
[tools.ptc]
enabled = true
defaultTimeoutMs = 30000
maxTimeoutMs = 120000
maxToolCalls = 32
maxOutputBytes = 32768
```
