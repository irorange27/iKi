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
      en: 'Fullscreen pi-tui REPL, iki web / iki connect / iki gateway commands, Swarm & Jobs views, setup wizard, and standalone npm bundle (@irorange27/iki).',
      zh: '全屏 pi-tui 终端界面、iki web / iki connect / iki gateway 命令、Swarm/后台任务视图、配置向导与独立 npm 包（@irorange27/iki）。',
    },
    deps: ['@iki/web', '@iki/im', '@iki/harness', '@iki/tools', '@iki/system-prompt', '@iki/store', '@iki/core'],
  },
  {
    id: '@iki/web',
    layer: 'shell',
    role: {
      en: 'Local/LAN HTTP RPC + SSE event stream and static SPA host for the browser workbench (iki web), reusing the desktop renderer bundle.',
      zh: '本地/局域网 HTTP RPC + SSE 事件流与静态 SPA 服务（iki web），复用桌面端渲染器构建产物。',
    },
    deps: ['@iki/harness', '@iki/llm-pi-ai', '@iki/llm', '@iki/store', '@iki/core'],
  },
  {
    id: '@iki/desktop',
    layer: 'shell',
    role: {
      en: 'macOS Electron + Vue 3 desktop shell sharing the same harness runtime, Base46 theme engine, and ~/.iki/ session store.',
      zh: 'macOS Electron + Vue 3 桌面端壳层，复用同一套 harness 运行时、Base46 主题引擎与 ~/.iki/ 本地存储。',
    },
    deps: ['@iki/harness', '@iki/theme', '@iki/core'],
  },
  {
    id: '@iki/im',
    layer: 'shell',
    role: {
      en: 'Outer IM gateway shell: platform provider registry (Feishu/Lark), /pair identity linking, Default-Deny tool policy, and group access gate.',
      zh: '外层即时通信网关壳层：平台插件注册表（飞书/Lark）、/pair 身份认主、Default-Deny 工具策略与群聊访问门禁。',
    },
    deps: ['@iki/harness', '@iki/system-prompt', '@iki/store', '@iki/core'],
  },
  {
    id: '@iki/harness',
    layer: 'composition',
    role: {
      en: 'Composition root: thread sessions, cross-process leases, turn preparation, MCP Code Mode manager, git-worktree Swarm coordinator, and tool wiring.',
      zh: '核心组合根：会话状态与跨进程租约锁、上下文准备、MCP 代码模式调度、git worktree 多 Agent 协调与工具装配。',
    },
    deps: ['@iki/tools', '@iki/agent-loop', '@iki/llm-pi-ai', '@iki/system-prompt', '@iki/session', '@iki/store'],
  },
  {
    id: '@iki/tools',
    layer: 'runtime',
    role: {
      en: 'Built-in tools: OS-split bash/pwsh + durable background job runner, Node 24 TypeScript runner (ptc) + .d.ts generator, and Swarm board tool.',
      zh: '内置工具实现：分平台 bash/pwsh 与持久化后台任务（job）、Node 24 TypeScript 编排运行器（ptc）与类型生成，以及 Swarm 消息板工具。',
    },
    deps: ['@iki/agent', '@iki/core'],
  },
  {
    id: '@iki/agent-loop',
    layer: 'runtime',
    role: {
      en: 'Pure multi-step tool-calling loop with step limits, cancellation, and lifecycle hooks.',
      zh: '纯函数式多步工具调用循环，负责步数限制、取消信号与生命周期钩子。',
    },
    deps: ['@iki/agent', '@iki/llm'],
  },
  {
    id: '@iki/llm-pi-ai',
    layer: 'runtime',
    role: {
      en: 'Provider adapter on top of @earendil-works/pi-ai, model capability resolution, sessionId affinity, and prompt-cache retention.',
      zh: '基于 @earendil-works/pi-ai 的模型适配层，处理 40+ 服务商接入、能力解析、sessionId 亲和与缓存参数。',
    },
    deps: ['@iki/llm', '@iki/store', '@iki/system-prompt', '@iki/core'],
  },
  {
    id: '@iki/system-prompt',
    layer: 'runtime',
    role: {
      en: 'Assembles static system prompt slots in fixed order and formats dynamic <system_reminder> snapshots.',
      zh: '按固定槽位顺序组装静态系统提示词，并格式化动态追加的 <system_reminder> 快照。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/session',
    layer: 'runtime',
    role: {
      en: 'Append-only JSONL session log (~/.iki/sessions/<threadId>.jsonl) with torn-tail recovery and history replay.',
      zh: '追加写 JSONL 会话日志（~/.iki/sessions/<threadId>.jsonl），具备残尾修复与完整回放能力。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/store',
    layer: 'runtime',
    role: {
      en: 'Local JSON/TOML persistence for models.toml, settings.toml, and thread state under ~/.iki/.',
      zh: '本地 JSON/TOML 持久化层，读写 ~/.iki/ 下的 models.toml、settings.toml 与会话状态。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/llm',
    layer: 'leaf',
    role: {
      en: 'Model-neutral transcript types and chronological UI ↔ ModelMessage projection.',
      zh: '与模型服务商无关的对话记录类型，以及界面消息与模型请求之间的时序投影。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/agent',
    layer: 'leaf',
    role: {
      en: 'Shared contracts for BaseTool, ToolRegistry, AgentStep, and AgentHooks.',
      zh: 'BaseTool、ToolRegistry、AgentStep 与 AgentHooks 公共契约定义。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/theme',
    layer: 'leaf',
    role: {
      en: 'Base46 semantic theme presets, schema validation, and palette compiler shared across UI surfaces.',
      zh: '跨界面复用的 Base46 语义主题预设、Schema 校验与调色板编译器。',
    },
    deps: ['@iki/core'],
  },
  {
    id: '@iki/core',
    layer: 'leaf',
    role: {
      en: 'Leaf contracts: Zod config schemas (settings.toml / models.toml), platform paths, logger, and action risk checks.',
      zh: '最底层公共契约：Zod 配置校验（settings.toml / models.toml）、跨平台路径、日志与命令风险判断。',
    },
    deps: [],
  },
];

const selectedId = ref<string>('@iki/harness');

const layers: Array<{ key: PkgInfo['layer']; title: Record<Locale, string> }> = [
  { key: 'shell', title: { en: 'App & Gateway Shells (CLI · Web · Desktop · IM)', zh: '外层壳与入口（CLI · Web · 桌面端 · IM）' } },
  { key: 'composition', title: { en: 'Composition Root', zh: '核心组合根' } },
  { key: 'runtime', title: { en: 'Runtime & Storage', zh: '运行时与存储' } },
  { key: 'leaf', title: { en: 'Leaf Contracts & Theme', zh: '底层契约与主题' } },
];

const selectedPkg = () =>
  packages.find(p => p.id === selectedId.value) ??
  packages.find(p => p.id === '@iki/harness') ??
  packages[0]!;
</script>

<template>
  <div class="grid gap-5 lg:grid-cols-12">
    <!-- Layered package matrix -->
    <div class="space-y-3 lg:col-span-8">
      <div
        v-for="layer in layers"
        :key="layer.key"
        class="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4"
      >
        <div class="mb-2.5 flex items-center justify-between">
          <span class="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--fg-faint)]">
            {{ layer.title[locale] }}
          </span>
          <span class="font-mono text-[11px] text-[var(--fg-faint)]">↓</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="pkg in packages.filter(p => p.layer === layer.key)"
            :key="pkg.id"
            type="button"
            class="cursor-pointer rounded-[8px] border px-2.5 py-1 font-mono text-[12px] transition-colors"
            :class="
              selectedId === pkg.id
                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                : selectedPkg().deps.includes(pkg.id)
                  ? 'border-[var(--border-strong)] bg-[var(--bg-soft)] text-[var(--fg)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-alt)] text-[var(--fg-muted)] hover:border-[var(--border-strong)] hover:text-[var(--fg)]'
            "
            @click="selectedId = pkg.id"
          >
            {{ pkg.id }}
          </button>
        </div>
      </div>
    </div>

    <!-- Selected package detail -->
    <div class="flex flex-col justify-between rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-5 lg:col-span-4">
      <div>
        <div class="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--fg-faint)]">
          {{ locale === 'zh' ? '包职责' : 'Selected Package' }}
        </div>
        <h3 class="mt-1.5 font-mono text-[17px] font-semibold text-[var(--fg)]">
          {{ selectedPkg().id }}
        </h3>
        <p class="mt-3 text-[14px] leading-[1.65] text-[var(--fg-muted)]">
          {{ selectedPkg().role[locale] }}
        </p>

        <div class="mt-5 border-t border-[var(--border-subtle)] pt-4">
          <div class="font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--fg-faint)]">
            {{ locale === 'zh' ? '向下依赖' : 'Downstream Dependencies' }}
          </div>
          <div v-if="selectedPkg().deps.length > 0" class="mt-2.5 flex flex-wrap gap-1.5">
            <button
              v-for="dep in selectedPkg().deps"
              :key="dep"
              type="button"
              class="cursor-pointer rounded-[6px] border border-[var(--border)] bg-[var(--bg-soft)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg-muted)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent)]"
              @click="selectedId = dep"
            >
              {{ dep }}
            </button>
          </div>
          <div v-else class="mt-2 font-mono text-[12px] text-[var(--fg-faint)]">
            {{ locale === 'zh' ? '无内部依赖（叶节点）' : 'None (leaf package)' }}
          </div>
        </div>
      </div>

      <div class="mt-6 border-t border-[var(--border-subtle)] pt-3.5 font-mono text-[11px] text-[var(--fg-faint)]">
        15 packages · verified by dependency-cruiser &amp; knip
      </div>
    </div>
  </div>
</template>
