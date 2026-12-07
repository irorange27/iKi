---
title: Getting Started
description: Install iKi, connect a model provider, and launch CLI, Web, IM, or macOS Desktop surfaces.
---

# Getting Started

iKi is an early `0.1.x` local-first TypeScript AI agent harness built on `@earendil-works/pi-ai` and `@earendil-works/pi-tui`.

It requires **Node.js 24+** (used for native TypeScript type stripping in `ptc` and native `fetch`/`WebSocket`). The npm package `@irorange27/iki` ships with zero runtime dependencies (~3 MB tarball) bundling the CLI (`bin/iki.mjs`) and the static Web workbench client (`web-client/`).

::: warning Execution model & current limits
iKi currently runs shell (`bash`/`pwsh`) and `ptc` commands directly with your local user's OS permissions—there is **no OS-level sandbox and no interactive tool-approval prompt yet**. Use iKi only in trusted local workspaces.
:::

## Install {#install}

::: code-group

```bash [npm / npx]
# Install globally
npm install -g @irorange27/iki
iki

# Or run once without installing
npx @irorange27/iki
```

```bash [From source]
git clone https://github.com/irorange27/iKi.git
cd iKi
corepack enable && pnpm install --frozen-lockfile
pnpm cli                              # start the terminal TUI
pnpm run web:build && pnpm web        # build & launch the local Web workbench
pnpm app:dev                          # launch the macOS Electron app
pnpm run cli:pack                     # build the standalone @irorange27/iki tarball
```

:::

Prebuilt macOS Apple Silicon `.dmg` packages are published on [GitHub Releases](https://github.com/irorange27/iKi/releases/latest).

## Configure a Model {#setup}

iKi uses `@earendil-works/pi-ai` under the hood, covering 40+ providers across Anthropic, OpenAI, Gemini, Vertex, Bedrock, Azure, Mistral, DeepSeek, Moonshot, OpenRouter, and custom OpenAI/Anthropic-compatible gateways.

There are two ways to get started:

1. **Use an existing API key in your environment.** If `~/.iki/models.toml` has no active provider yet, iKi picks up common keys automatically on startup (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`, `IKI_BASE_URL`, etc.) without touching anything you already configured.
2. **Run the setup wizard.** If no key is set—or you want to add more providers later—run:

```bash
iki setup
```

Inside `iki setup`, you can pick from common providers, type any `pi-ai` provider ID directly (such as `groq`, `mistral`, or `amazon-bedrock`), or enter `all` to browse the full list. The result is saved to `~/.iki/models.toml`.

## Launch Any Surface {#surfaces}

All surfaces read and write the same `~/.iki/` local store:

```bash
iki                                          # interactive terminal TUI
iki -p "Summarize the last 10 commits" --json # headless one-shot run
iki web                                      # local browser workbench (127.0.0.1)
iki connect feishu && iki gateway            # Feishu/Lark IM bot + local gateway
```

## Updating {#updates}

```bash
iki --version        # print the current version
iki update --check   # check npm for a newer release
iki update           # upgrade @irorange27/iki using your package manager
```

In interactive mode, iKi checks for updates in the background every 12 hours (cached in `~/.iki/state/cli_update_check.json`) so startup is never blocked. You can turn this off with `IKI_NO_UPDATE_CHECK=1` or `[general].autoUpdate = false` in `~/.iki/settings.toml`.
