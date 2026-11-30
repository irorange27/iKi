<script setup lang="ts">
import { ref } from 'vue';
import type { Locale } from './types';

defineProps<{
  locale: Locale;
}>();

type PkgInfo = {
  id: string;
  layer: 'shell' | 'composition' | 'runtime' | 'leaf';
  role: Record<Locale, string>;
  deps: string[];
};

const packages: PkgInfo[] = [
  {
    id: '@iki/cli',
    layer: 'shell',
    role: {
      en: 'Terminal UI (pi-tui), interactive Swarm/Jobs views, IM gateway commands, setup wizard, updater, and standalone npm bundle (@irorange27/iki).',
      zh: '终端界面（pi-tui）、Swarm/后台任务查看器、IM 网关命令、配置向导、自更新以及独立的 npm 包（@irorange27/iki）。',
    },
    deps: ['@iki/im', '@iki/harness', '@iki/tools', '@iki/store', '@iki/core'],
  },
  {
    id: '@iki/im',
    layer: 'shell',
    role: {
      en: 'Decoupled IM gateway shell: platform plugin registry (Feishu/Lark & extensible adapters), /pair identity linking, Default-Deny policy, and group access gate.',
      zh: '解耦的即时通信网关壳层：平台插件注册表（飞书/Lark 及可扩展适配器）、/pair 身份认主、Default-Deny 权限策略与群聊治理门禁。',
    },
    deps: ['@iki/harness', '@iki/system-prompt', '@iki/store', '@iki/core'],
  },
  {
    id: '@iki/desktop',
    layer: 'shell',
    role: {
      en: 'macOS Electron + Vue 3 desktop app sharing the same harness runtime and local session files as the CLI.',
      zh: 'macOS Electron + Vue 3 桌面端，和 CLI 共用同一套运行时和本地会话记录。',
    },
    deps: ['@iki/harness', '@iki/theme', '@iki/core'],
  },
  {
    id: '@iki/harness',
    layer: 'composition',
    role: {
      en: 'Core orchestration: session management, turn preparation, MCP Code Mode manager, git-worktree Swarm coordinator, and tool wiring.',
      zh: '核心编排层：负责会话管理、请求上下文准备、MCP 代码模式调度、git worktree 多 Agent 协调及工具装配。',
    },
    deps: ['@iki/tools', '@iki/agent-loop', '@iki/llm-pi-ai', '@iki/system-prompt', '@iki/session', '@iki/store'],
  },
  {
    id: '@iki/tools',
    layer: 'runtime',
    role: {
      en: 'Built-in tools: bash/pwsh + background job runner, Node 24 TypeScript sandbox (ptc) + .d.ts generator, and Swarm board tool.',
      zh: '内置工具实现：bash/pwsh 和后台任务管理、Node 24 TypeScript 沙箱（ptc）与类型生成，以及 Swarm 消息板工具。',
    },
    deps: ['@iki/agent', '@iki/core'],
  },
  {
    id: '@iki/agent-loop',
    layer: 'runtime',
    role: {
      en: 'Pure multi-step tool-calling loop with step limits, cancellation, and lifecycle hooks.',
      zh: '纯函数式的多步工具调用循环，负责步数限制、取消信号和钩子回调。',
    },
    deps: ['@iki/agent', '@iki/llm'],
  },
  {
    id: '@iki/llm-pi-ai',
    layer: 'runtime',
    role: {
      en: 'Provider adapter on top of @earendil-works/pi-ai, model discovery, sessionId forwarding, and cache hints.',
      zh: '基于 @earendil-works/pi-ai 的模型适配层，处理服务商接入、模型列表拉取和缓存参数。',
    },
    deps: ['@iki/llm', '@iki/store', '@iki/system-prompt', '@iki/core'],
  },
  {
    id: '@iki/system-prompt',
    layer: 'runtime',
    role: {
      en: 'Assembles the static system prompt in a fixed order and formats dynamic <system_reminder> messages.',
      zh: '按固定顺序组装系统提示词，以及格式化动态补充的 <system_reminder> 消息。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/session',
    layer: 'runtime',
    role: {
      en: 'Append-only JSONL session log (~/.iki/sessions/<threadId>.jsonl) for full history replay and crash recovery.',
      zh: '用追加写 JSONL 文件记录每次对话事件（~/.iki/sessions/<threadId>.jsonl），支持完整回放和重启恢复。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/store',
    layer: 'runtime',
    role: {
      en: 'Reads and writes local TOML/JSON config and state files (models.toml, settings.toml, thread metadata).',
      zh: '读写本地 TOML/JSON 配置文件和状态（models.toml、settings.toml、会话元数据）。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/llm',
    layer: 'leaf',
    role: {
      en: 'Provider-agnostic message types and conversion between UI history and model messages.',
      zh: '与模型服务商无关的消息类型，以及界面记录和模型请求消息之间的转换。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/agent',
    layer: 'leaf',
    role: {
      en: 'Shared interfaces for tools, registries, agent steps, and hooks.',
      zh: '工具、注册表、执行步骤和钩子的公共接口定义。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/theme',
    layer: 'leaf',
    role: {
      en: 'Base46 theme presets and color token definitions.',
      zh: 'Base46 配色预设与主题色定义。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/core',
    layer: 'leaf',
    role: {
      en: 'Shared foundations: Zod config schemas (settings.toml / models.toml), platform paths, logging, and command risk checks.',
      zh: '最底层公共模块：配置文件校验（settings.toml / models.toml）、跨平台路径、日志和命令风险判断。',
    },
    deps: [],
  },
];

const selectedId = ref<string>('@iki/harness');

const layers: Array<{ key: PkgInfo['layer']; title: Record<Locale, string> }> = [
  { key: 'shell', title: { en: 'App & Gateway Shells', zh: '入口与壳层（CLI / 桌面端 / IM）' } },
  { key: 'composition', title: { en: 'Core Orchestration', zh: '核心编排' } },
  { key: 'runtime', title: { en: 'Runtime & Storage', zh: '运行时与存储' } },
  { key: 'leaf', title: { en: 'Base Types & Config', zh: '基础类型与配置' } },
];

const selectedPkg = () =>
  packages.find(p => p.id === selectedId.value) ??
  packages.find(p => p.id === '@iki/harness') ??
  packages[0]!;
</script>

<template>
  <div class="grid gap-6 lg:grid-cols-12">
    <!-- Layered package matrix -->
    <div class="space-y-3 lg:col-span-8">
      <div
        v-for="layer in layers"
        :key="layer.key"
        class="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5"
      >
        <div class="mb-2.5 flex items-center justify-between">
          <span class="font-mono text-[11px] uppercase tracking-wider text-[var(--fg-faint)]">
            {{ layer.title[locale] }}
          </span>
          <span class="font-mono text-[11px] text-[var(--fg-faint)]">↓</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="pkg in packages.filter(p => p.layer === layer.key)"
            :key="pkg.id"
            type="button"
            class="cursor-pointer rounded-md border px-3 py-1.5 font-mono text-[12.5px] transition-colors"
            :class="
              selectedId === pkg.id
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)] font-semibold'
                : selectedPkg().deps.includes(pkg.id)
                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--fg)]'
                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)] hover:border-[var(--border-strong)] hover:text-[var(--fg)]'
            "
            @click="selectedId = pkg.id"
          >
            {{ pkg.id }}
          </button>
        </div>
      </div>
    </div>

    <!-- Selected package detail -->
    <div class="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] p-5 lg:col-span-4">
      <div>
        <div class="font-mono text-[11px] uppercase tracking-wider text-[var(--fg-faint)]">
          {{ locale === 'zh' ? '包说明' : 'Selected Package' }}
        </div>
        <h3 class="mt-1.5 font-mono text-[18px] font-semibold text-[var(--fg)]">
          {{ selectedPkg().id }}
        </h3>
        <p class="mt-3 text-[14.5px] leading-relaxed text-[var(--fg-muted)]">
          {{ selectedPkg().role[locale] }}
        </p>

        <div class="mt-5 border-t border-[var(--border)] pt-4">
          <div class="font-mono text-[11px] uppercase tracking-wider text-[var(--fg-faint)]">
            {{ locale === 'zh' ? '依赖的内部包' : 'Internal Dependencies' }}
          </div>
          <div v-if="selectedPkg().deps.length > 0" class="mt-2 flex flex-wrap gap-1.5">
            <button
              v-for="dep in selectedPkg().deps"
              :key="dep"
              type="button"
              class="cursor-pointer rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg-muted)] hover:border-[var(--accent)] hover:text-[var(--fg)]"
              @click="selectedId = dep"
            >
              {{ dep }}
            </button>
          </div>
          <div v-else class="mt-2 font-mono text-[12px] text-[var(--fg-muted)]">
            {{ locale === 'zh' ? '无内部依赖' : 'None' }}
          </div>
        </div>
      </div>

      <div class="mt-6 border-t border-[var(--border)] pt-3.5 font-mono text-[11.5px] text-[var(--fg-faint)]">
        checked by dependency-cruiser &amp; knip
      </div>
    </div>
  </div>
</template>
