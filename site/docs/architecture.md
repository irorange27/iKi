---
title: Codebase & Development
description: Package layout, dependency boundaries, and common commands for working on iKi.
---

# Codebase & Development

iKi is organized as a layered TypeScript monorepo.

## Package Layout {#layout}

All core logic lives in pure Node/TypeScript packages (`packages/core` up to `packages/harness`). `packages/cli`, `packages/web`, `packages/im`, and `packages/desktop` sit on top of `@iki/harness` as thin shells—15 packages in total.

Dependencies only point downward—shells depend on `harness`, `harness` depends on lower runtime/storage packages, and nothing loops back up. This is checked automatically on every run with `.dependency-cruiser.cjs`.

Click any package below to see what it owns and what it can import:

<ArchitectureMap locale="en" />

::: tip Checking a module before editing
Run `pnpm run arch:context <module-id>` (for example `pnpm run arch:context harness/mcp`) to print a short summary of that module's boundaries and exports from `scripts/module_registry.json`.
:::

## Common Dev Commands {#commands}

```bash
# Run the full static check (eslint, tsc, vue-tsc, depcruise, knip)
pnpm run ci:quality

# Unit & integration tests
pnpm exec vitest run packages/*/tests

# Deterministic end-to-end tests (no API key required)
pnpm run test:e2e:cli:faux
pnpm run test:e2e:web:faux
pnpm run test:e2e:parity:faux
pnpm run test:e2e:gateway:faux
pnpm run test:e2e:desktop:faux
pnpm run test:e2e           # runs cli + web + parity + desktop faux suites

# Build the Web workbench client & standalone npm package (@irorange27/iki)
pnpm run web:build
pnpm run cli:pack

# Run or build this documentation site
pnpm run site:dev
pnpm run site:build
```
