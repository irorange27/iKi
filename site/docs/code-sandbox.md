---
title: Programmatic Tool Calling (PTC)
description: Run short in-process TypeScript snippets in Node 24 to batch built-in tools and MCP calls and filter payloads locally.
---

# Programmatic Tool Calling (PTC)

`ptc` (Programmatic Tool Calling) is a built-in tool that executes short TypeScript or JavaScript snippets in-process inside Node 24.

Unlike MCP—which defines how iKi connects to external services—`ptc` is a script runner for tool orchestration. It can call **both** allowed built-in tools (such as `tools.bash` / `tools.pwsh`) and any connected MCP server (`mcp.<server>.<tool>`) inside a single turn.

::: warning Not a security sandbox
`ptc` runs inside a `node:vm` context, which Node.js explicitly documents as **not a security boundary**. In addition, `ptc` can invoke allowed built-in tools (including `tools.bash`/`tools.pwsh`, which execute with the current user's OS permissions) and exposes host utilities (`Buffer`, `URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`, `structuredClone`).

Treat `ptc` as a convenience layer for batching and payload filtering—**not** as isolation for untrusted code. Run iKi only in trusted local workspaces.
:::

## Why Use PTC {#why}

When a task requires looping, parallel requests, or filtering large payloads, sequential tool calls spend extra round-trips and fill conversation history with raw intermediate data.

Inside `ptc`, the model can combine multiple steps into one script. For example, combining Zotero MCP calls in parallel and returning only the filtered result:

```typescript
// 1. Search Zotero for papers matching a topic
const hits = await mcp.zotero.zotero_search_items({
  query: 'KV-Cache',
  limit: 5,
});

const keys: string[] = hits.data?.items?.map((item: { key: string }) => item.key) ?? [];

// 2. Fetch PDF annotations in parallel and export BibTeX
const [annotations, bib] = await Promise.all([
  Promise.all(keys.map(key => mcp.zotero.zotero_get_annotations({ item_key: key, format: 'json' }))),
  mcp.zotero.zotero_export_bibliography({ item_keys: keys, export_format: 'bibtex' }),
]);

// 3. Return only the distilled summary to the model context
return {
  matched: keys.length,
  highlights: annotations.flatMap(res => res.data ?? []).slice(0, 20),
  bibtex: bib.text,
};
```

## Available Globals {#globals}

Scripts execute as an async function body with the following globals:

| Global | Purpose |
| --- | --- |
| `mcp.servers()` | List connected MCP servers and their tool counts |
| `mcp.describe(server?, tool?)` | Inspect generated TypeScript declarations on demand |
| `mcp.call(server, tool, args?)` | Invoke an MCP tool dynamically by server and tool name |
| `mcp.<server>.<tool>(args)` | Call an MCP tool and receive normalized `{ content, text, data?, isError? }` |
| `tools.list()` / `tools.<name>(args)` | Call allowed built-in tools (for example `await tools.bash({ command: 'git status -s' })`) |
| `workspace`, `console`, `sleep(ms)` | Current workspace path, captured logs, and abortable async delay |

Standard helpers (`URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`, `Buffer`, `structuredClone`) are also provided in the context.

## Runtime Guardrails {#guardrails}

These guardrails bound runaway scripts and accidental recursion, though they do **not** provide OS-level security isolation:

- **Minimal `node:vm` context:** TypeScript is stripped natively by Node 24 (`stripTypeScriptTypes`); `process`, `fs`, `require`, `eval`, and `new Function` are not injected directly (note that `tools.bash`/`tools.pwsh` remain callable when enabled).
- **No recursion:** `ptc` cannot invoke `ptc`.
- **Bounded execution:** Script size, execution timeout, total tool-call count, log lines, and serialized return bytes are capped.

## Configuration {#settings}

Tune `ptc` limits in `~/.iki/settings.toml` (defaults shown below):

```toml
[tools.ptc]
enabled = true
defaultTimeoutMs = 30000
maxTimeoutMs = 120000
maxCodeBytes = 32000
maxToolCalls = 24
maxOutputBytes = 24000
maxLogLines = 100
```
