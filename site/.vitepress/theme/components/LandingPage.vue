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

const installMode = ref<'npm' | 'npx' | 'source'>('npm');
const copied = ref(false);

const installCommand = computed(() => {
  if (installMode.value === 'npm') return 'npm install -g @irorange27/iki && iki';
  if (installMode.value === 'npx') return 'npx @irorange27/iki';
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
        eyebrow: 'AI AGENT HARNESS · NODE 24 · TYPESCRIPT',
        h1: '面向长会话与并行开发的开源 AI Agent 工具。',
        lead: 'iKi 致力于保持提示词缓存稳定，将 MCP 工具运行于 TypeScript 代码沙箱中按需调用，并支持在终端内使用多个 git worktree 并行协作与实时查看进度。',
        ctaDocs: '快速开始',
        ctaUsage: '日常使用',
        ch1Num: '01',
        ch1Title: '保持提示词缓存稳定',
        ch1Body:
          '系统提示词与顶层内置工具（bash/pwsh、job、ptc）在会话期间保持固定；工作区、Skill 或 MCP 发生变更时，仅在当前轮次追加简短说明，避免破坏历史前缀缓存。',
        ch2Num: '02',
        ch2Title: '轻量 MCP 接入与 TypeScript 代码沙箱',
        ch2Body:
          'MCP 接入与代码沙箱（PTC）各自独立又紧密配合：接入像 Zotero MCP（35 个工具、原始 JSON Schema 约 29 KB）这类外部服务时，代码模式仅注入约 360 字符索引，按需查询 TS 声明并在 Node 24 沙箱中并发编排与本地过滤；也可随时切换回直连模式。',
        ch3Num: '03',
        ch3Title: '多 Agent 并行协作与后台任务',
        ch3Body:
          '可将复杂任务拆分为多个运行在独立 git worktree 中的并行 Worker，并按角色选用不同模型。终端状态栏实时展示执行进度与日志，长耗时命令自动转入后台执行。',
        archTitle: '清晰分层的 13 包 Monorepo',
        archSub: '点击任意包查看其职责与允许的向下依赖，每次提交检查均通过 dependency-cruiser 与 knip 自动验证。',
        nextTitle: '阅读文档',
        nextItems: [
          { slug: 'getting-started', title: '快速开始', desc: '安装、模型服务商配置（环境变量或 iki setup）与版本更新。' },
          { slug: 'mcp', title: 'MCP 接入', desc: '以 Zotero MCP（35 工具）为例，演示注册、代码模式与直连模式切换。' },
          { slug: 'code-sandbox', title: 'TypeScript 代码沙箱', desc: '独立的 Node 24 沙箱，支持单轮编排内置工具与外部 MCP 服务。' },
          { slug: 'swarm-and-jobs', title: '多 Agent 协作与后台任务', desc: 'git worktree 隔离、实时进度查看与长耗时命令自动转后台。' },
        ],
      }
    : {
        eyebrow: 'AI AGENT HARNESS · NODE 24 · TYPESCRIPT',
        h1: 'An open-source agent harness that respects your prompt cache.',
        lead: 'Keep top-level tools small, call MCP servers from a lightweight Node 24 TypeScript sandbox instead of dumping huge JSON Schemas, and run parallel git-worktree agents right inside your terminal.',
        ctaDocs: 'Get Started',
        ctaUsage: 'Everyday Usage',
        ch1Num: '01',
        ch1Title: 'Built to Keep Prompt Caches Warm',
        ch1Body:
          'The system prompt and the 3 built-in tools (bash/pwsh, job, ptc) stay fixed across turns. When workspace state, skills, or MCP servers change, iKi appends a short note to the latest turn instead of editing earlier history.',
        ch2Num: '02',
        ch2Title: 'Lightweight MCP & Independent Code Sandbox',
        ch2Body:
          'MCP integration and the TypeScript sandbox (PTC) are distinct capabilities that compose cleanly. Connecting a 35-tool server like Zotero MCP (~29 KB raw JSON Schema) adds only a ~360-char summary in Code Mode, with on-demand TypeScript types and batched execution in Node 24—or switch to Direct Mode anytime.',
        ch3Num: '03',
        ch3Title: 'Parallel Agents & Background Jobs',
        ch3Body:
          'Split larger tasks across parallel workers in isolated git worktrees, using a stronger coordinator and faster workers. A live status strip shows what every worker and background command is doing so you are never waiting in the dark.',
        archTitle: 'A 13-Package Monorepo With Clear Layers',
        archSub: 'Click any package to see what it owns and what it can depend on—checked automatically with dependency-cruiser and knip.',
        nextTitle: 'Explore the Docs',
        nextItems: [
          { slug: 'getting-started', title: 'Getting Started', desc: 'Install iKi, connect a model provider, and keep the CLI up to date.' },
          { slug: 'mcp', title: 'MCP Integration', desc: 'Walkthrough with Zotero MCP (35 tools), mcp.json import, and Code vs. Direct Mode.' },
          { slug: 'code-sandbox', title: 'TypeScript Code Sandbox', desc: 'Independent Node 24 sandbox for orchestrating built-in tools and MCP servers.' },
          { slug: 'swarm-and-jobs', title: 'Multi-Agent Swarm & Jobs', desc: 'Worktree isolation, live progress views, and long-running background shell jobs.' },
        ],
      }
);
</script>

<template>
  <div>
    <!-- Hero Band -->
    <section class="drafting-surface border-b border-[var(--border)]">
      <div class="mx-auto grid max-w-[1220px] items-start gap-10 px-5 py-14 sm:px-8 lg:grid-cols-12 lg:gap-12 lg:py-20">
        <!-- Left thesis -->
        <div class="reveal lg:col-span-5">
          <div class="font-mono text-[11.5px] font-medium tracking-wider text-[var(--accent)]">
            {{ copy.eyebrow }}
          </div>
          <h1
            class="mt-4 font-display font-bold leading-[1.08] text-[var(--fg)]"
            style="font-size: clamp(2.15rem, 3.8vw, 3.35rem)"
          >
            {{ copy.h1 }}
          </h1>
          <p class="mt-5 max-w-[56ch] text-[16px] leading-[1.68] text-[var(--fg-muted)]">
            {{ copy.lead }}
          </p>

          <!-- Install command switcher -->
          <div class="mt-7 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2">
            <div class="mb-2 flex items-center justify-between px-1">
              <div class="flex gap-1 font-mono text-[11.5px]">
                <button
                  v-for="mode in (['npm', 'npx', 'source'] as const)"
                  :key="mode"
                  type="button"
                  class="cursor-pointer rounded px-2 py-0.5 transition-colors"
                  :class="
                    installMode === mode
                      ? 'bg-[var(--accent-soft)] text-[var(--fg)] font-semibold'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  "
                  @click="installMode = mode"
                >
                  {{ mode }}
                </button>
              </div>
              <span class="font-mono text-[11px] text-[var(--fg-faint)]">Node 24+</span>
            </div>

            <div class="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2">
              <code class="overflow-x-auto whitespace-nowrap text-[12.5px] text-[var(--fg)]">
                {{ installCommand }}
              </code>
              <button
                type="button"
                class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--fg-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg)]"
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
              class="inline-flex items-center gap-2 rounded-md bg-[var(--accent)] px-4 py-2.5 text-[14px] font-semibold text-[var(--accent-ink)] no-underline transition-colors hover:bg-[var(--accent-strong)]"
            >
              <span>{{ copy.ctaDocs }}</span>
              <ArrowRight class="h-4 w-4" />
            </a>
            <a
              :href="docLink('usage')"
              class="inline-flex items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[14px] font-medium text-[var(--fg)] no-underline transition-colors hover:bg-[var(--bg-subtle)]"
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

    <!-- Chapter 01: Context & Caching -->
    <section class="border-b border-[var(--border)]">
      <div class="mx-auto grid max-w-[1220px] gap-10 px-5 py-16 sm:px-8 lg:grid-cols-12 lg:py-24">
        <div class="lg:col-span-5">
          <span class="font-mono text-[12px] font-semibold text-[var(--accent)]">{{ copy.ch1Num }}</span>
          <h2 class="mt-2 font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-bold leading-tight text-[var(--fg)]">
            {{ copy.ch1Title }}
          </h2>
          <p class="mt-4 text-[15.5px] leading-[1.7] text-[var(--fg-muted)]">
            {{ copy.ch1Body }}
          </p>
          <a
            :href="docLink('context-and-cache')"
            class="mt-5 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--accent)] no-underline hover:underline"
          >
            <span>{{ locale === 'zh' ? '了解上下文与缓存设计' : 'Read about context & caching' }}</span>
            <ArrowRight class="h-3.5 w-3.5" />
          </a>
        </div>

        <div class="lg:col-span-7">
          <div class="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <table class="w-full border-collapse text-left text-[13.5px]">
              <thead>
                <tr class="border-b border-[var(--border)] bg-[var(--bg-subtle)]">
                  <th class="px-4 py-3 font-mono text-[11.5px] uppercase tracking-wider text-[var(--fg-faint)]">
                    {{ locale === 'zh' ? '对比项' : 'Area' }}
                  </th>
                  <th class="px-4 py-3 font-mono text-[11.5px] uppercase tracking-wider text-[var(--fg-faint)]">
                    {{ locale === 'zh' ? '常见做法' : 'Typical Setup' }}
                  </th>
                  <th class="px-4 py-3 font-mono text-[11.5px] uppercase tracking-wider text-[var(--accent)]">
                    iKi
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border)]">
                <tr>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? 'MCP 上下文开销' : 'MCP Context Cost' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '每轮请求注入全部工具的完整 JSON Schema' : 'Full JSON Schema sent on every turn' }}
                  </td>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '精简索引 + 按需声明（如 Zotero 35 工具：29 KB → 约 360 字符）' : 'Compact index + on-demand types (e.g. Zotero 35 tools: 29 KB → ~360 chars)' }}
                  </td>
                </tr>
                <tr>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '多工具协作调用' : 'Calling Multiple Tools' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '逐轮串行调用，冗余原始输出持续累积' : 'One round-trip per call; noisy outputs pile up' }}
                  </td>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '沙箱内 Promise.all 并发，本地过滤后单轮返回' : 'Promise.all in the sandbox, filtered locally in 1 turn' }}
                  </td>
                </tr>
                <tr>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '提示词缓存命中' : 'Prompt Cache Hits' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '动态时间戳或工具列表变更导致缓存失效' : 'Dynamic timestamps or changing tools bust the cache' }}
                  </td>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '固定系统提示词与顶层工具，变更按轮次追加' : 'Fixed system prompt & tools; changes append forward' }}
                  </td>
                </tr>
                <tr>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? '多 Agent 进度观测' : 'Parallel Progress' }}
                  </td>
                  <td class="px-4 py-3.5 text-[var(--fg-muted)]">
                    {{ locale === 'zh' ? '缺少过程反馈，或需手动切换多个终端窗口' : 'Wait blindly or juggle tmux panes by hand' }}
                  </td>
                  <td class="px-4 py-3.5 font-medium text-[var(--fg)]">
                    {{ locale === 'zh' ? 'git worktree 隔离 + 实时状态栏与日志视图' : 'git worktree isolation + live status bar and log viewer' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>

    <!-- Chapter 02: MCP & Code Sandbox -->
    <section class="border-b border-[var(--border)] bg-[var(--bg-subtle)]">
      <div class="mx-auto grid max-w-[1220px] items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-12 lg:py-24">
        <div class="order-2 lg:order-1 lg:col-span-7">
          <div class="grid gap-3 sm:grid-cols-3">
            <div class="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div class="font-mono text-[11px] font-semibold text-[var(--accent)]">
                {{ locale === 'zh' ? '01 · 精简清单' : '01 · SUMMARY' }}
              </div>
              <p class="mt-2 text-[13.5px] leading-relaxed text-[var(--fg-muted)]">
                {{
                  locale === 'zh'
                    ? '小型服务附带单行签名，大型服务仅列出工具名称；状态未变更时不重复注入。'
                    : 'Compact signatures for small servers, tool names for large ones—never repeated unless something changes.'
                }}
              </p>
            </div>
            <div class="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div class="font-mono text-[11px] font-semibold text-[var(--accent)]">
                {{ locale === 'zh' ? '02 · 按需声明' : '02 · ON-DEMAND TYPES' }}
              </div>
              <p class="mt-2 text-[13.5px] leading-relaxed text-[var(--fg-muted)]">
                {{
                  locale === 'zh'
                    ? '需要特定服务时调用 mcp.describe() 获取 TypeScript 声明，远比原始 JSON Schema 紧凑。'
                    : 'Call mcp.describe() when a server is actually needed to get clean TypeScript declarations instead of verbose JSON Schema.'
                }}
              </p>
            </div>
            <div class="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div class="font-mono text-[11px] font-semibold text-[var(--accent)]">
                {{ locale === 'zh' ? '03 · 沙箱执行' : '03 · SANDBOX' }}
              </div>
              <p class="mt-2 text-[13.5px] leading-relaxed text-[var(--fg-muted)]">
                {{
                  locale === 'zh'
                    ? '在隔离的 Node 24 沙箱中执行 TypeScript 代码并发调用工具，本地过滤后仅返回所需结果。'
                    : 'Run TypeScript inside an isolated Node 24 VM to batch calls and return only the cleaned result.'
                }}
              </p>
            </div>
          </div>
        </div>

        <div class="order-1 lg:order-2 lg:col-span-5">
          <span class="font-mono text-[12px] font-semibold text-[var(--accent)]">{{ copy.ch2Num }}</span>
          <h2 class="mt-2 font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-bold leading-tight text-[var(--fg)]">
            {{ copy.ch2Title }}
          </h2>
          <p class="mt-4 text-[15.5px] leading-[1.7] text-[var(--fg-muted)]">
            {{ copy.ch2Body }}
          </p>
          <div class="mt-5 flex flex-wrap items-center gap-5">
            <a
              :href="docLink('mcp')"
              class="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--accent)] no-underline hover:underline"
            >
              <span>{{ locale === 'zh' ? '查看 MCP 接入文档' : 'Read MCP docs' }}</span>
              <ArrowRight class="h-3.5 w-3.5" />
            </a>
            <a
              :href="docLink('code-sandbox')"
              class="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--accent)] no-underline hover:underline"
            >
              <span>{{ locale === 'zh' ? '查看代码沙箱文档' : 'Read Code Sandbox docs' }}</span>
              <ArrowRight class="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </section>

    <!-- Chapter 03: Swarm & Background Jobs -->
    <section class="border-b border-[var(--border)]">
      <div class="mx-auto grid max-w-[1220px] items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-12 lg:py-24">
        <div class="lg:col-span-5">
          <span class="font-mono text-[12px] font-semibold text-[var(--accent)]">{{ copy.ch3Num }}</span>
          <h2 class="mt-2 font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-bold leading-tight text-[var(--fg)]">
            {{ copy.ch3Title }}
          </h2>
          <p class="mt-4 text-[15.5px] leading-[1.7] text-[var(--fg-muted)]">
            {{ copy.ch3Body }}
          </p>
          <a
            :href="docLink('swarm-and-jobs')"
            class="mt-5 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--accent)] no-underline hover:underline"
          >
            <span>{{ locale === 'zh' ? '查看多 Agent 协作与后台任务' : 'Read Swarm & Jobs docs' }}</span>
            <ArrowRight class="h-3.5 w-3.5" />
          </a>
        </div>

        <div class="lg:col-span-7">
          <div class="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <div class="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
              <div>
                <div class="font-mono text-[13px] font-semibold text-[var(--fg)]">workspace: "share" (git worktree)</div>
                <div class="mt-0.5 text-[13.5px] text-[var(--fg-muted)]">
                  {{ locale === 'zh' ? '各编码 Worker 拥有独立分支与工作目录并共享 .git 对象库，并行修改互不冲突。' : 'Each coding worker gets its own branch and working directory while sharing .git objects.' }}
                </div>
              </div>
              <span class="shrink-0 rounded-full bg-[var(--ok-soft)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ok)]">
                {{ locale === 'zh' ? '并行隔离' : 'parallel edits' }}
              </span>
            </div>
            <div class="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
              <div>
                <div class="font-mono text-[13px] font-semibold text-[var(--fg)]">
                  {{ locale === 'zh' ? '实时查看 Worker 与共享消息板' : 'Live Worker & Board View' }}
                </div>
                <div class="mt-0.5 text-[13.5px] text-[var(--fg-muted)]">
                  {{ locale === 'zh' ? '无需离开当前终端，随时切换查看任意 Worker 的工具输出流与共享消息板。' : 'Inspect any worker stream or the shared message board without leaving the terminal.' }}
                </div>
              </div>
              <span class="shrink-0 rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg)]">/swarm watch</span>
            </div>
            <div class="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
              <div>
                <div class="font-mono text-[13px] font-semibold text-[var(--fg)]">
                  {{ locale === 'zh' ? '长耗时命令自动转后台' : 'Auto-Background Long Commands' }}
                </div>
                <div class="mt-0.5 text-[13.5px] text-[var(--fg-muted)]">
                  {{ locale === 'zh' ? '构建或测试命令超时后自动转入后台执行，支持实时日志追踪与进程组终止。' : 'Slow builds and test runs move to the background on timeout with live logs and instant kill.' }}
                </div>
              </div>
              <span class="shrink-0 rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--fg)]">/jobs</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Architecture Map Band -->
    <section class="border-b border-[var(--border)] bg-[var(--bg-subtle)]">
      <div class="mx-auto max-w-[1220px] px-5 py-16 sm:px-8 lg:py-24">
        <div class="mb-8 max-w-[64ch]">
          <h2 class="font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-bold text-[var(--fg)]">
            {{ copy.archTitle }}
          </h2>
          <p class="mt-2.5 text-[15px] text-[var(--fg-muted)]">
            {{ copy.archSub }}
          </p>
        </div>
        <ArchitectureMap :locale="locale" />
      </div>
    </section>

    <!-- Docs Directory Strip -->
    <section>
      <div class="mx-auto max-w-[1220px] px-5 py-16 sm:px-8 lg:py-20">
        <h2 class="font-display text-[clamp(1.4rem,2.2vw,1.8rem)] font-bold text-[var(--fg)]">
          {{ copy.nextTitle }}
        </h2>
        <div class="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <a
            v-for="item in copy.nextItems"
            :key="item.slug"
            :href="docLink(item.slug)"
            class="group flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-5 no-underline transition-colors hover:border-[var(--accent)]"
          >
            <div>
              <div class="font-display text-[15.5px] font-semibold text-[var(--fg)] group-hover:text-[var(--accent)]">
                {{ item.title }}
              </div>
              <p class="mt-2 text-[13.5px] leading-relaxed text-[var(--fg-muted)]">
                {{ item.desc }}
              </p>
            </div>
            <div class="mt-4 inline-flex items-center gap-1 font-mono text-[12px] text-[var(--accent)]">
              <span>{{ locale === 'zh' ? '阅读' : 'Read' }}</span>
              <ArrowRight class="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </div>
          </a>
        </div>
      </div>
    </section>
  </div>
</template>
