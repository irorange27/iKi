<script setup lang="ts">
import { ArrowRight, Check, Copy } from '@lucide/vue';
import { withBase } from 'vitepress';
import { computed, ref } from 'vue';
import ArchitectureMap from './ArchitectureMap.vue';
import InteractiveWorkbench from './InteractiveWorkbench.vue';
import type { Locale } from './types';

const props = defineProps<{
  locale: Locale;
}>();

const docLink = (slug: string) =>
  withBase(props.locale === 'zh' ? `/zh/docs/${slug}` : `/docs/${slug}`);

const installMode = ref<'npm' | 'npx' | 'web' | 'source'>('npm');
const copied = ref(false);

const installCommand = computed(() => {
  if (installMode.value === 'npm') return 'npm install -g @irorange27/iki && iki setup';
  if (installMode.value === 'npx') return 'npx @irorange27/iki';
  if (installMode.value === 'web') return 'iki web';
  return 'git clone https://github.com/irorange27/iKi.git && cd iKi && pnpm install && pnpm cli';
});

const copyInstall = async () => {
  try {
    await navigator.clipboard.writeText(installCommand.value);
    copied.value = true;
    window.setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    /* ignore clipboard permission errors */
  }
};

const copy = computed(() =>
  props.locale === 'zh'
    ? {
        eyebrow: '早期 0.1.X · NODE 24+ · TYPESCRIPT',
        h1: '一套 ~/.iki/ 存储，连接四端的本地优先 AI Agent Harness。',
        lead: '通过共享追加写 JSONL 会话存储，连接终端 CLI/TUI、本地 Web 工作台、macOS 桌面端与飞书/Lark 网关。基于 pi-ai，专注 KV-Cache 前缀稳定、MCP 代码模式、Node 24 PTC 工具编排与 git worktree 并行协作。',
        ctaDocs: '快速开始',
        ctaUsage: '日常使用',
        surfacesTitle: '四端共享同一套 ~/.iki/ 本地存储',
        surfacesSub:
          '会话以追加写 JSONL 保存，带残尾修复、跨进程原子租约锁（O_CREAT|O_EXCL）与文件监听同步，切换界面不丢上下文也不踩踏进行中的轮次。',
        surfaces: [
          {
            name: 'CLI / TUI',
            cmd: 'iki · iki -p --json',
            desc: '全屏 pi-tui 交互终端、无头脚本输出、/compact、持久化 /jobs 与 /swarm 视图。',
          },
          {
            name: '本地 Web 工作台',
            cmd: 'iki web',
            desc: '绑定 127.0.0.1 的浏览器工作台，复用桌面端界面、Base46 主题与 SSE 实时同步。',
          },
          {
            name: 'macOS 桌面端',
            cmd: 'Apple Silicon .dmg',
            desc: 'Electron + Vue 3 桌面应用，支持 Base46 主题定制、Whisper 语音输入与伴侣窗口。',
          },
          {
            name: '飞书 / Lark 网关',
            cmd: 'iki connect feishu && iki gateway',
            desc: '扫码配对、流式卡片 Card 2.0、Default-Deny 工具策略过滤与路由线程映射。',
          },
        ],
        ch1Num: '01',
        ch1Title: 'KV-Cache 前缀稳定与 sessionId 亲和',
        ch1Body:
          '系统提示词（@iki/system-prompt）与顶层内置工具在会话期间保持固定；工作区、Skill、MCP 变更（<system_reminder>）与 <compacted-summary> 摘要仅追加在 user 消息中，且每次请求透传 sessionId: threadId。',
        ch2Num: '02',
        ch2Title: 'MCP 代码模式与进程内 TypeScript 编排（ptc）',
        ch2Body:
          '默认启用 [mcp].exposureMode = "code"，接入 35 个工具的 Zotero MCP（原始 JSON Schema 约 29 KB）时仅注入约 360 字符索引，按需通过 mcp.describe() 拉取 .d.ts 声明。ptc 借助 Node 24 原生类型擦除与 node:vm 并发编排工具调用并本地裁剪大结果（仅用于编排，非安全沙箱）。',
        ch3Num: '03',
        ch3Title: '持久化后台命令与 CLI git worktree Swarm',
        ch3Body:
          '耗时命令超时后自动转为独立进程组后台任务（job），CLI 重启后仍可通过 Ctrl+J 查看或终止。在终端中使用 /swarm 可在独立 git worktree（share）或完整克隆（branch）上拉起并行进程内 Worker，通过共享追加写留言板协作（Ctrl+W）。',
        archTitle: '15 个包的单向分层 TypeScript Monorepo',
        archSub:
          '点击任意包查看其职责与向下依赖；packages/core 至 packages/harness 为纯 Node/TS 核心逻辑，四端薄壳仅单向依赖，由 dependency-cruiser 与 knip 静态校验。',
        nextTitle: '文档目录',
        nextItems: [
          { slug: 'getting-started', title: '快速开始', desc: '安装、环境变量或 iki setup 模型配置，以及启动各端界面。' },
          { slug: 'usage', title: '日常使用', desc: '快捷键、斜杠命令、会话恢复与无头 JSON 脚本调用。' },
          { slug: 'mcp', title: 'MCP 接入', desc: '以 Zotero MCP（35 工具）为例，配置代码模式与直连模式切换。' },
          { slug: 'code-sandbox', title: '程序化工具调用（PTC）', desc: '基于 Node 24 与 node:vm 的工具并发编排、约束上限与安全边界说明。' },
          { slug: 'swarm-and-jobs', title: '多 Agent 协作与后台任务', desc: 'CLI git worktree 隔离、实时进度查看与持久化后台命令。' },
          { slug: 'im-gateway', title: '即时通信网关与平台接入', desc: '飞书/Lark 扫码接入、/pair 认主与 Default-Deny 权限策略。' },
          { slug: 'context-and-cache', title: '上下文与缓存', desc: '静态系统提示词顺序、增量提醒与长会话压缩机制。' },
          { slug: 'architecture', title: '代码结构与开发', desc: '15 包边界、本地构建命令与无密钥确定性 E2E 验证。' },
        ],
      }
    : {
        eyebrow: 'EARLY 0.1.X · NODE 24+ · TYPESCRIPT',
        h1: 'Local-first AI agent harness across four surfaces.',
        lead: 'Share one append-only ~/.iki/ session store across terminal CLI/TUI, local Web workbench, macOS Desktop, and Feishu/Lark IM—built on pi-ai with KV-cache prefix stability, MCP Code Mode, Node 24 PTC orchestration, and git-worktree Swarm.',
        ctaDocs: 'Get Started',
        ctaUsage: 'Everyday Usage',
        surfacesTitle: 'Four surfaces, one ~/.iki/ local store',
        surfacesSub:
          'Conversations persist as append-only JSONL logs with torn-tail recovery, cross-process atomic lease locks (O_CREAT|O_EXCL), and file-watch sync so surfaces stay live without clobbering active turns.',
        surfaces: [
          {
            name: 'CLI / TUI',
            cmd: 'iki · iki -p --json',
            desc: 'Fullscreen pi-tui REPL, headless JSON scripting, /compact, durable /jobs, and /swarm views.',
          },
          {
            name: 'Local Web Workbench',
            cmd: 'iki web',
            desc: '127.0.0.1 browser workbench reusing the desktop renderer, Base46 themes, and live SSE sync.',
          },
          {
            name: 'macOS Desktop',
            cmd: 'Apple Silicon .dmg',
            desc: 'Electron + Vue 3 app with Base46 theme customization, Whisper voice input, and Companion window.',
          },
          {
            name: 'Feishu / Lark IM',
            cmd: 'iki connect feishu && iki gateway',
            desc: 'QR pairing, streaming Card 2.0 replies, Default-Deny tool filtering, and route-to-thread mapping.',
          },
        ],
        ch1Num: '01',
        ch1Title: 'KV-Cache Prefix Stability & sessionId Affinity',
        ch1Body:
          'The static system prompt (@iki/system-prompt) and top-level tool schema stay fixed across turns. Per-turn workspace, skill, or MCP deltas (<system_reminder>) and <compacted-summary> checkpoints append in user messages, while every provider call forwards sessionId: threadId.',
        ch2Num: '02',
        ch2Title: 'MCP Code Mode & In-Process TypeScript Runner (ptc)',
        ch2Body:
          'Defaults to [mcp].exposureMode = "code", replacing large tool catalogs (such as 35-tool Zotero MCP at ~29 KB raw JSON Schema) with a ~360-char index and on-demand .d.ts via mcp.describe(). ptc uses Node 24 native type stripping and node:vm to batch Promise.all() tool calls and filter payloads locally (orchestration convenience, not an OS security sandbox).',
        ch3Num: '03',
        ch3Title: 'Durable Background Jobs & CLI git-worktree Swarm',
        ch3Body:
          'Long-running shell commands promote automatically to detached process-group jobs that survive CLI restarts (Ctrl+J). In the CLI, /swarm spawns parallel in-process workers over isolated git worktree checkouts (share) or clones (branch) coordinated through a shared append-only board (Ctrl+W).',
        archTitle: '15-Package Unidirectional TypeScript Monorepo',
        archSub:
          'Click any package to inspect its ownership and downstream dependencies. Core logic lives in packages/core through packages/harness; thin shells depend one way only, verified statically with dependency-cruiser and knip.',
        nextTitle: 'Documentation',
        nextItems: [
          { slug: 'getting-started', title: 'Getting Started', desc: 'Install @irorange27/iki, configure providers via env or iki setup, and launch any surface.' },
          { slug: 'usage', title: 'Everyday Usage', desc: 'Keybindings, slash commands, thread resume, and headless --json runs.' },
          { slug: 'mcp', title: 'MCP Integration', desc: 'Register servers, inspect Zotero MCP (35 tools) in Code Mode, or switch to Direct Mode.' },
          { slug: 'code-sandbox', title: 'Programmatic Tool Calling (PTC)', desc: 'Node 24 in-process TypeScript runner for tool batching, limits, and security boundaries.' },
          { slug: 'swarm-and-jobs', title: 'Swarm & Background Jobs', desc: 'CLI git-worktree workers, live progress inspector, and durable background jobs.' },
          { slug: 'im-gateway', title: 'IM Gateway & Platforms', desc: 'Feishu/Lark QR setup, /pair owner linking, and Default-Deny policy filters.' },
          { slug: 'context-and-cache', title: 'Context & Prompt Caching', desc: 'Static system prompt slot order, forward-appended reminders, and compaction.' },
          { slug: 'architecture', title: 'Codebase & Development', desc: '15-package layout, quality gates, and keyless deterministic E2E suites.' },
        ],
      }
);
</script>

<template>
  <div class="bg-[var(--bg)] text-[var(--fg)]">
    <!-- Hero Band: clean flat canvas, zero blobs or dot grids -->
    <section class="border-b border-[var(--border-subtle)]">
      <div class="mx-auto grid max-w-[1220px] items-start gap-10 px-5 py-14 sm:px-8 lg:grid-cols-12 lg:gap-12 lg:py-20">
        <!-- Left thesis -->
        <div class="reveal lg:col-span-5">
          <div class="font-mono text-[11px] font-medium tracking-[0.08em] text-[var(--accent)]">
            {{ copy.eyebrow }}
          </div>
          <h1
            class="mt-3.5 font-display font-semibold leading-[1.1] tracking-[-0.03em] text-[var(--fg)]"
            style="font-size: clamp(2rem, 3.4vw, 2.95rem)"
          >
            {{ copy.h1 }}
          </h1>
          <p class="mt-4 max-w-[54ch] text-[15.5px] leading-[1.68] text-[var(--fg-muted)]">
            {{ copy.lead }}
          </p>

          <!-- Install command switcher -->
          <div class="mt-7 rounded-[12px] border border-[var(--border)] bg-[var(--bg-soft)] p-2">
            <div class="mb-2 flex items-center justify-between px-1">
              <div class="flex gap-1 font-mono text-[11.5px]">
                <button
                  v-for="mode in (['npm', 'npx', 'web', 'source'] as const)"
                  :key="mode"
                  type="button"
                  class="cursor-pointer rounded-[6px] px-2 py-0.5 transition-colors"
                  :class="
                    installMode === mode
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg)]'
                  "
                  @click="installMode = mode"
                >
                  {{ mode }}
                </button>
              </div>
              <span class="font-mono text-[11px] text-[var(--fg-faint)]">Node 24+ · 0 runtime deps</span>
            </div>

            <div class="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg)] px-3 py-2">
              <code class="overflow-x-auto whitespace-nowrap text-[12.5px] text-[var(--fg)]">
                {{ installCommand }}
              </code>
              <button
                type="button"
                class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg-soft)] px-2 py-1 font-mono text-[11px] text-[var(--fg-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
                @click="copyInstall"
              >
                <Check v-if="copied" class="h-3.5 w-3.5 text-[var(--ok)]" />
                <Copy v-else class="h-3.5 w-3.5" />
                <span>{{ copied ? (locale === 'zh' ? '已复制' : 'Copied') : (locale === 'zh' ? '复制' : 'Copy') }}</span>
              </button>
            </div>
          </div>

          <!-- Primary & secondary actions -->
          <div class="mt-6 flex flex-wrap items-center gap-3">
            <a
              :href="docLink('getting-started')"
              class="inline-flex h-[38px] items-center gap-2 rounded-[10px] bg-[var(--accent)] px-4 text-[13.5px] font-medium text-[var(--accent-ink)] no-underline transition-colors hover:bg-[var(--accent-hover)]"
            >
              <span>{{ copy.ctaDocs }}</span>
              <ArrowRight class="h-4 w-4" />
            </a>
            <a
              :href="docLink('usage')"
              class="inline-flex h-[38px] items-center gap-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg)] px-4 text-[13.5px] font-medium text-[var(--fg)] no-underline transition-colors hover:bg-[var(--bg-hover)]"
            >
              {{ copy.ctaUsage }}
            </a>
          </div>
        </div>

        <!-- Right interactive demo -->
        <div class="reveal reveal-delay-1 lg:col-span-7">
          <InteractiveWorkbench :locale="locale" />
        </div>
      </div>
    </section>

    <!-- Four Surfaces Band -->
    <section class="border-b border-[var(--border-subtle)] bg-[var(--bg-alt)]">
      <div class="mx-auto max-w-[1220px] px-5 py-14 sm:px-8 lg:py-16">
        <div class="max-w-[66ch]">
          <h2 class="font-display text-[clamp(1.35rem,2.2vw,1.75rem)] font-semibold leading-tight text-[var(--fg)]">
            {{ copy.surfacesTitle }}
          </h2>
          <p class="mt-2.5 text-[14.5px] leading-[1.65] text-[var(--fg-muted)]">
            {{ copy.surfacesSub }}
          </p>
        </div>

        <div class="mt-7 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div
            v-for="surface in copy.surfaces"
            :key="surface.name"
            class="flex flex-col justify-between rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4"
          >
            <div>
              <div class="text-[14.5px] font-semibold text-[var(--fg)]">
                {{ surface.name }}
              </div>
              <p class="mt-2 text-[13px] leading-[1.6] text-[var(--fg-muted)]">
                {{ surface.desc }}
              </p>
            </div>
            <div class="mt-4 border-t border-[var(--border-subtle)] pt-2.5 font-mono text-[11px] text-[var(--accent)]">
              {{ surface.cmd }}
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Chapter 01: Context & Caching -->
    <section class="border-b border-[var(--border-subtle)]">
      <div class="mx-auto grid max-w-[1220px] gap-10 px-5 py-16 sm:px-8 lg:grid-cols-12 lg:py-20">
        <div class="lg:col-span-5">
          <span class="font-mono text-[11.5px] font-semibold text-[var(--accent)]">{{ copy.ch1Num }}</span>
          <h2 class="mt-2 font-display text-[clamp(1.5rem,2.4vw,2rem)] font-semibold leading-tight text-[var(--fg)]">
            {{ copy.ch1Title }}
          </h2>
          <p class="mt-4 text-[15px] leading-[1.7] text-[var(--fg-muted)]">
            {{ copy.ch1Body }}
          </p>
          <a
            :href="docLink('context-and-cache')"
            class="mt-5 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--accent)] no-underline hover:text-[var(--accent-hover)]"
          >
            <span>{{ locale === 'zh' ? '了解上下文与缓存设计' : 'Read about context & caching' }}</span>
            <ArrowRight class="h-3.5 w-3.5" />
          </a>
        </div>

        <div class="lg:col-span-7">
          <div class="overflow-x-auto rounded-[12px] border border-[var(--border)] bg-[var(--bg-soft)] px-5 py-2">
            <table class="w-full border-collapse text-left text-[13.5px]">
              <thead>
                <tr class="border-b border-[var(--border)]">
                  <th class="py-3 pr-4 font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--fg-faint)]">
                    {{ locale === 'zh' ? '机制' : 'Mechanism' }}
                  </th>
                  <th class="px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--fg-faint)]">
                    {{ locale === 'zh' ? '常见做法' : 'Typical Setup' }}
                  </th>
                  <th class="py-3 pl-4 font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--accent)]">
                    iKi
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr class="border-b border-[var(--border-subtle)]">
                  <td class="py-3.5 pr-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '跨端会话同步' : 'Cross-Surface Sync' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '各端独立状态，切换界面需重新导入上下文' : 'Separate histories per client; manual export' }}
                  </td>
                  <td class="py-3.5 pl-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '共享 ~/.iki/ JSONL + 原子租约锁 + 文件监听' : 'Shared ~/.iki/ JSONL + atomic leases + file watch' }}
                  </td>
                </tr>
                <tr class="border-b border-[var(--border-subtle)]">
                  <td class="py-3.5 pr-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '提示词缓存命中' : 'Prompt Cache Hits' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '动态时间戳或工具列表变更导致前缀失效' : 'Dynamic timestamps or changing tools bust prefix' }}
                  </td>
                  <td class="py-3.5 pl-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '固定系统提示词与顶层工具，变更按轮次追加' : 'Static system prompt & tools; deltas append forward' }}
                  </td>
                </tr>
                <tr class="border-b border-[var(--border-subtle)]">
                  <td class="py-3.5 pr-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? 'MCP 上下文开销' : 'MCP Context Cost' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '每轮注入全部工具的完整 JSON Schema' : 'Full JSON Schema sent on every turn' }}
                  </td>
                  <td class="py-3.5 pl-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '精简索引 + 按需声明（Zotero 35 工具：29 KB → ~360 字符）' : 'Compact index + on-demand .d.ts (Zotero 35 tools: 29 KB → ~360 chars)' }}
                  </td>
                </tr>
                <tr>
                  <td class="py-3.5 pr-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '多工具编排（ptc）' : 'Tool Batching (ptc)' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '逐轮串行调用，冗余原始输出持续累积' : 'One round-trip per call; raw payloads pile up' }}
                  </td>
                  <td class="py-3.5 pl-4 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? 'Node 24 node:vm 内 Promise.all 并发，本地过滤返回' : 'Promise.all in Node 24 node:vm, filtered locally in 1 turn' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>

    <!-- Chapter 02: MCP Code Mode & PTC Runner -->
    <section class="border-b border-[var(--border-subtle)] bg-[var(--bg-alt)]">
      <div class="mx-auto grid max-w-[1220px] items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-12 lg:py-20">
        <div class="order-2 lg:order-1 lg:col-span-7">
          <div class="grid gap-3.5 sm:grid-cols-3">
            <div class="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4">
              <div class="font-mono text-[11px] font-medium text-[var(--accent)]">
                {{ locale === 'zh' ? '01 · 精简索引' : '01 · INDEX' }}
              </div>
              <p class="mt-2 text-[13px] leading-[1.6] text-[var(--fg-muted)]">
                {{
                  locale === 'zh'
                    ? '小型服务附带单行签名，大型服务仅列工具名；状态未变时不重复注入。'
                    : 'Compact signatures for small servers, tool names for large ones—only injected when changed.'
                }}
              </p>
            </div>
            <div class="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4">
              <div class="font-mono text-[11px] font-medium text-[var(--accent)]">
                {{ locale === 'zh' ? '02 · 按需声明' : '02 · ON-DEMAND .D.TS' }}
              </div>
              <p class="mt-2 text-[13px] leading-[1.6] text-[var(--fg-muted)]">
                {{
                  locale === 'zh'
                    ? '调用 mcp.describe() 按需读取 TypeScript 声明，也可随时切回直连模式。'
                    : 'Call mcp.describe() when a server is needed for compact TypeScript types, or switch to Direct Mode anytime.'
                }}
              </p>
            </div>
            <div class="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-4">
              <div class="font-mono text-[11px] font-medium text-[var(--accent)]">
                {{ locale === 'zh' ? '03 · 进程内编排' : '03 · PTC RUNNER' }}
              </div>
              <p class="mt-2 text-[13px] leading-[1.6] text-[var(--fg-muted)]">
                {{
                  locale === 'zh'
                    ? '在 Node 24 node:vm 中并发编排内置工具与 MCP 并本地过滤结果；非 OS 安全沙箱，请仅用于受信任本地工作区。'
                    : 'Batch built-in tools and MCP calls in Node 24 node:vm and filter locally. Not an OS security sandbox—use in trusted workspaces.'
                }}
              </p>
            </div>
          </div>
        </div>

        <div class="order-1 lg:order-2 lg:col-span-5">
          <span class="font-mono text-[11.5px] font-semibold text-[var(--accent)]">{{ copy.ch2Num }}</span>
          <h2 class="mt-2 font-display text-[clamp(1.5rem,2.4vw,2rem)] font-semibold leading-tight text-[var(--fg)]">
            {{ copy.ch2Title }}
          </h2>
          <p class="mt-4 text-[15px] leading-[1.7] text-[var(--fg-muted)]">
            {{ copy.ch2Body }}
          </p>
          <div class="mt-5 flex flex-wrap items-center gap-5">
            <a
              :href="docLink('mcp')"
              class="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--accent)] no-underline hover:text-[var(--accent-hover)]"
            >
              <span>{{ locale === 'zh' ? '查看 MCP 接入文档' : 'Read MCP docs' }}</span>
              <ArrowRight class="h-3.5 w-3.5" />
            </a>
            <a
              :href="docLink('code-sandbox')"
              class="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--accent)] no-underline hover:text-[var(--accent-hover)]"
            >
              <span>{{ locale === 'zh' ? '查看 PTC 文档' : 'Read PTC docs' }}</span>
              <ArrowRight class="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </section>

    <!-- Chapter 03: Swarm & Background Jobs -->
    <section class="border-b border-[var(--border-subtle)]">
      <div class="mx-auto grid max-w-[1220px] items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-12 lg:py-20">
        <div class="lg:col-span-5">
          <span class="font-mono text-[11.5px] font-semibold text-[var(--accent)]">{{ copy.ch3Num }}</span>
          <h2 class="mt-2 font-display text-[clamp(1.5rem,2.4vw,2rem)] font-semibold leading-tight text-[var(--fg)]">
            {{ copy.ch3Title }}
          </h2>
          <p class="mt-4 text-[15px] leading-[1.7] text-[var(--fg-muted)]">
            {{ copy.ch3Body }}
          </p>
          <a
            :href="docLink('swarm-and-jobs')"
            class="mt-5 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--accent)] no-underline hover:text-[var(--accent-hover)]"
          >
            <span>{{ locale === 'zh' ? '查看多 Agent 协作与后台任务' : 'Read Swarm & Jobs docs' }}</span>
            <ArrowRight class="h-3.5 w-3.5" />
          </a>
        </div>

        <div class="lg:col-span-7">
          <div class="divide-y divide-[var(--border-subtle)] rounded-[12px] border border-[var(--border)] bg-[var(--bg-soft)]">
            <div class="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
              <div>
                <div class="font-mono text-[13px] font-medium text-[var(--fg)]">workspace: "share" (git worktree)</div>
                <div class="mt-1 text-[13px] text-[var(--fg-muted)]">
                  {{ locale === 'zh' ? '各编码 Worker 拥有独立分支与工作目录，并行修改互不冲突（目前仅 CLI 支持，Worker 运行在进程内）。' : 'Each coding worker gets its own branch and checkout while sharing .git objects (CLI-only; workers run in-process).' }}
                </div>
              </div>
              <span class="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)]">
                {{ locale === 'zh' ? '并行工作树' : 'git worktree' }}
              </span>
            </div>
            <div class="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
              <div>
                <div class="font-mono text-[13px] font-medium text-[var(--fg)]">
                  {{ locale === 'zh' ? '实时查看 Worker 与共享留言板' : 'Live Worker & Shared Board' }}
                </div>
                <div class="mt-1 text-[13px] text-[var(--fg-muted)]">
                  {{ locale === 'zh' ? '无需离开终端，按 Ctrl+W 切换查看任意 Worker 的工具输出流与追加写留言板。' : 'Inspect any worker stream or the shared append-only board inside the terminal via Ctrl+W.' }}
                </div>
              </div>
              <span class="shrink-0 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg-muted)]">/swarm watch</span>
            </div>
            <div class="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
              <div>
                <div class="font-mono text-[13px] font-medium text-[var(--fg)]">
                  {{ locale === 'zh' ? '持久化后台命令（job）' : 'Durable Background Jobs' }}
                </div>
                <div class="mt-1 text-[13px] text-[var(--fg-muted)]">
                  {{ locale === 'zh' ? '构建或测试超时后自动转为独立进程组后台任务，CLI 重启后仍可通过 Ctrl+J 查看日志或终止。' : 'Slow commands promote to detached process-group jobs that survive CLI restarts (Ctrl+J).' }}
                </div>
              </div>
              <span class="shrink-0 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg-muted)]">/jobs</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Architecture Map Band -->
    <section class="border-b border-[var(--border-subtle)] bg-[var(--bg-alt)]">
      <div class="mx-auto max-w-[1220px] px-5 py-16 sm:px-8 lg:py-20">
        <div class="mb-8 max-w-[68ch]">
          <h2 class="font-display text-[clamp(1.5rem,2.4vw,2rem)] font-semibold text-[var(--fg)]">
            {{ copy.archTitle }}
          </h2>
          <p class="mt-2.5 text-[14.5px] leading-[1.65] text-[var(--fg-muted)]">
            {{ copy.archSub }}
          </p>
        </div>
        <ArchitectureMap :locale="locale" />
      </div>
    </section>

    <!-- Docs Directory Strip -->
    <section>
      <div class="mx-auto max-w-[1220px] px-5 py-16 sm:px-8 lg:py-20">
        <h2 class="font-display text-[clamp(1.35rem,2.1vw,1.75rem)] font-semibold text-[var(--fg)]">
          {{ copy.nextTitle }}
        </h2>
        <div class="mt-6 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <a
            v-for="item in copy.nextItems"
            :key="item.slug"
            :href="docLink(item.slug)"
            class="group flex flex-col justify-between rounded-[12px] border border-[var(--border)] bg-[var(--bg-soft)] p-4.5 no-underline transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg)]"
          >
            <div>
              <div class="text-[14.5px] font-semibold text-[var(--fg)] transition-colors group-hover:text-[var(--accent)]">
                {{ item.title }}
              </div>
              <p class="mt-2 text-[13px] leading-[1.6] text-[var(--fg-muted)]">
                {{ item.desc }}
              </p>
            </div>
            <div class="mt-4 inline-flex items-center gap-1 font-mono text-[11.5px] text-[var(--accent)]">
              <span>{{ locale === 'zh' ? '阅读' : 'Read' }}</span>
              <ArrowRight class="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </div>
          </a>
        </div>
      </div>
    </section>
  </div>
</template>
