---
title: MCP 接入
description: 接入 Zotero MCP 等外部 MCP Server、导入已有 mcp.json，以及在代码模式与直连模式之间切换。
---

# MCP 接入

iKi 支持通过本地 `stdio` 与远程 HTTP/SSE 方式接入 MCP（Model Context Protocol）服务，使 Agent 能够直接操作 Zotero 文献库、GitHub、数据库或内部接口等外部系统。

## 实战示例：接入 Zotero MCP {#zotero-example}

真实场景中的 MCP Server 通常包含大量工具。例如通过 `uv tool install zotero-mcp` 安装的 `zotero-mcp`（提供 `zotero-cli`、`zotero-mcp`、`zotero-mcp-server`），共暴露 **35 个工具**，覆盖文献检索、PDF 目录读取、批注提取、笔记管理、分类整理与 BibTeX 导出等功能。

### 1. 注册服务

安装完成后，在 iKi 中执行以下命令即可注册本地 Zotero MCP 服务：

```bash
/mcp add zotero zotero-mcp serve
```

如果本地已有适用于 Claude Code 或 Cursor 的 `mcp.json`（支持 `.mcp.json`、`.iki/mcp.json` 或 `~/.iki/mcp.json`），可直接导入：

```bash
/mcp import
```

如需接入远程 HTTP/SSE 服务，可执行 `/mcp add-http <name> <url>`。

### 2. 面对 35 个工具时，代码模式的优势

实测 `zotero-mcp` 全部 35 个工具的原始 JSON Schema 合计达 **29,125 字符（约 7,300 tokens）**。如果按传统方式将这些工具直接注册为顶层工具，每轮请求都会携带完整的 Schema 数组；且一旦服务断开或重连，顶层工具列表变化还会导致提示词缓存失效。

iKi 默认采用 **代码模式（Code Mode）**（`exposureMode = "code"`）：

- 发往模型的顶层工具保持固定（`bash`/`pwsh`、`job`、`ptc`）。
- 连接 `zotero` 时，仅在会话中补充一段约 360 字符的精简工具索引，而非 29 KB 的原始 JSON Schema。
- 模型需要调用具体工具时，按需查询由 JSON Schema 编译生成的 TypeScript 声明（用户亦可通过 `/mcp dts zotero` 查看），并通过 [TypeScript 代码沙箱（PTC）](/zh/docs/code-sandbox) 发起调用。

例如，执行 `/mcp dts zotero zotero_search_items` 将生成如下声明：

```typescript
declare namespace mcp.zotero {
  /** Keyword search of item metadata: substring match on title, creators and year */
  function zotero_search_items(args: {
    query?: string;
    qmode?: "titleCreatorYear" | "everything";
    item_type?: string;
    limit?: number;
    tag?: string[];
    collection_key?: string;
    include_subcollections?: boolean;
    search_all_libraries?: boolean;
  }): Promise<McpResult>;
}
```

接入 Zotero 后，面对「检索 KV-Cache 相关论文、汇总各篇 PDF 批注并导出 BibTeX 引用」这类多步骤任务，模型即可在一轮内依次完成文献检索（`zotero_search_items`）、并行读取批注（`zotero_get_annotations`）与引用导出（`zotero_export_bibliography`）。

## 代码模式与直连模式 {#modes}

MCP 协议接入与代码沙箱是两个独立的能力。如某些场景需要将 MCP 工具直接暴露为顶层工具，可随时切换：

```bash
/mcp mode direct   # 直接注册为顶层工具
/mcp mode code     # 切换回默认的代码模式
```

## 配置项 {#settings}

可在 `~/.iki/settings.toml` 中调整 MCP 默认行为：

```toml
[mcp]
enabled = true
exposureMode = "code"      # "code"（默认）| "direct"
connectOnStartup = true
requestTimeoutMs = 20000
maxConcurrentRequests = 4
```
