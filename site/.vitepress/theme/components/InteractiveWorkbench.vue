<script setup lang="ts">
import { FastForward, Pause, Play, RotateCcw } from '@lucide/vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Locale } from './types';

const props = defineProps<{
  locale: Locale;
}>();

type ScenarioId = 'mcp' | 'cache' | 'swarm';

type TranscriptEntry =
  | { kind: 'banner'; lines: string[] }
  | { kind: 'user'; text: string }
  | { kind: 'thinking'; text: string; done: boolean }
  | {
      kind: 'tool';
      id: string;
      header: string;
      status: 'running' | 'done';
      duration?: string;
      body: string[];
      accent?: 'ok' | 'warn';
    }
  | { kind: 'assistant'; lines: string[] }
  | { kind: 'note'; label: string; text: string; tone?: 'accent' | 'ok' | 'warn' };

type DemoStep = {
  delayMs: number;
  typePrompt?: string;
  entries?: TranscriptEntry[];
  updateTool?: {
    id: string;
    status: 'done';
    duration: string;
    body: string[];
    accent?: 'ok' | 'warn';
  };
  finishThinking?: string;
  activityStrip?: string | null;
  footer?: {
    turns: string;
    tokens: string;
    extra: string;
    working?: boolean;
  };
};

type ScenarioDef = {
  id: ScenarioId;
  label: Record<Locale, string>;
  banner: string[];
  initialFooter: {
    path: string;
    model: string;
    turns: string;
    tokens: string;
    extra: string;
  };
  steps: (locale: Locale) => DemoStep[];
};

const SCENARIOS: ScenarioDef[] = [
  {
    id: 'mcp',
    label: { en: 'Zotero MCP (35 tools)', zh: 'Zotero MCP（35 工具）' },
    banner: [
      'iKi CLI (anthropic) — claude-sonnet-4-6',
      'thread: thr_8a2f (0 msgs)',
      '[Context] AGENTS.md (94 lines) · PERSONA.md (312 chars)',
      '[Tools]   builtin (bash, job, ptc, swarm) · MCP: zotero (35 tools, code mode)',
    ],
    initialFooter: {
      path: '~/papers/agent-harness (main)',
      model: 'claude-sonnet-4-6',
      turns: 'turn:0/step:0',
      tokens: '0in/0c',
      extra: 'mcp:35t',
    },
    steps: locale => [
      {
        delayMs: 350,
        typePrompt:
          locale === 'zh'
            ? '在 Zotero 中检索 KV-Cache 相关论文，汇总各篇的 PDF 批注并导出 BibTeX 引用。'
            : 'Find KV-Cache papers in Zotero, gather their PDF annotations, and export BibTeX citations.',
      },
      {
        delayMs: 260,
        entries: [
          {
            kind: 'user',
            text:
              locale === 'zh'
                ? '在 Zotero 中检索 KV-Cache 相关论文，汇总各篇的 PDF 批注并导出 BibTeX 引用。'
                : 'Find KV-Cache papers in Zotero, gather their PDF annotations, and export BibTeX citations.',
          },
          {
            kind: 'note',
            label: 'mcp',
            text: 'zotero (35 tools · 29,125 chars raw schema → 360 chars summary · mcp.describe("zotero"))',
            tone: 'accent',
          },
          {
            kind: 'thinking',
            text: 'Thinking...',
            done: false,
          },
        ],
        footer: { turns: 'turn:1/step:1', tokens: '1.3k in/0c', extra: 'mcp:35t', working: true },
      },
      {
        delayMs: 700,
        finishThinking: 'Thinking (0.7s · 3 lines)',
        entries: [
          {
            kind: 'tool',
            id: 'ptc-1',
            header: 'ptc  orchestrate zotero-mcp (node:vm)',
            status: 'running',
            body: [
              'const hits = await mcp.zotero.zotero_search_items({ query: "KV-Cache", limit: 5 });',
              'const keys = hits.data.items.map(i => i.key);',
              'const [notes, bib] = await Promise.all([',
              '  Promise.all(keys.map(k => mcp.zotero.zotero_get_annotations({ item_key: k, format: "json" }))),',
              '  mcp.zotero.zotero_export_bibliography({ item_keys: keys, export_format: "bibtex" }),',
              ']);',
              'return { matched: keys.length, highlights: notes.flatMap(n => n.data).slice(0, 12), bibtex: bib.text };',
            ],
          },
        ],
      },
      {
        delayMs: 950,
        updateTool: {
          id: 'ptc-1',
          status: 'done',
          duration: '612ms · 5 MCP calls',
          accent: 'ok',
          body: [
            'const hits = await mcp.zotero.zotero_search_items({ query: "KV-Cache", limit: 5 });',
            'const keys = hits.data.items.map(i => i.key);',
            'const [notes, bib] = await Promise.all([',
            '  Promise.all(keys.map(k => mcp.zotero.zotero_get_annotations({ item_key: k, format: "json" }))),',
            '  mcp.zotero.zotero_export_bibliography({ item_keys: keys, export_format: "bibtex" }),',
            ']);',
            '↳ 3 papers matched (X9K2M4P1, B7Q4R8T2, M3N6V9W5) · 12 PDF highlights · 3 BibTeX entries',
          ],
        },
        footer: { turns: 'turn:1/step:2', tokens: '540in/2.1k c', extra: 'mcp:35t', working: true },
      },
      {
        delayMs: 520,
        entries: [
          {
            kind: 'assistant',
            lines:
              locale === 'zh'
                ? [
                    '已检索到 3 篇相关文献并提取 12 条 PDF 批注（聚焦前缀复用、PagedAttention 与跨轮次缓存命中）。',
                    '对应 BibTeX 引用条目（@inproceedings{kwon2023vllm}, @article{zheng2024sglang}, @misc{gim2024promptcache}）已整理完毕，可直接写入 references.bib。',
                  ]
                : [
                    'Matched 3 papers and aggregated 12 PDF highlights covering prefix reuse, PagedAttention, and multi-turn cache hits.',
                    'Exported 3 BibTeX entries (@inproceedings{kwon2023vllm}, @article{zheng2024sglang}, @misc{gim2024promptcache}), ready for references.bib.',
                  ],
          },
        ],
        footer: { turns: 'turn:1/step:2', tokens: '540in/2.1k c', extra: 'mcp:35t', working: false },
      },
    ],
  },
  {
    id: 'swarm',
    label: { en: 'Swarm & Jobs', zh: '多 Agent 与后台任务' },
    banner: [
      'iKi CLI (anthropic) — claude-sonnet-4-6',
      'thread: thr_4c91 (2 msgs)',
      '[Context] AGENTS.md (94 lines) · git branch: main',
      '[Tools]   builtin (bash, job, ptc, swarm) · swarm ready',
    ],
    initialFooter: {
      path: '~/dev/iki (main)',
      model: 'claude-sonnet-4-6',
      turns: 'turn:1/step:2',
      tokens: '840in/12.4k c',
      extra: '',
    },
    steps: locale => [
      {
        delayMs: 350,
        typePrompt:
          locale === 'zh'
            ? '/swarm 并行拆分 catalog 逻辑并运行全量质量检查'
            : '/swarm extract catalog helpers in parallel and run ci:quality',
      },
      {
        delayMs: 260,
        entries: [
          {
            kind: 'user',
            text:
              locale === 'zh'
                ? '/swarm 并行拆分 catalog 逻辑并运行全量质量检查'
                : '/swarm extract catalog helpers in parallel and run ci:quality',
          },
          {
            kind: 'tool',
            id: 'swarm-spawn',
            header: 'swarm  spawn 2 workers (git worktree)',
            status: 'running',
            body: [
              '● refactor-1   workspace=share (branch iki/worker-1)  model=fast',
              '● reviewer-2   workspace=inherit (read-only)          model=fast',
            ],
          },
        ],
        activityStrip: '● Swarm: 2 working (refactor-1, reviewer-2) · Ctrl+W watch',
        footer: {
          turns: 'turn:2/step:3',
          tokens: '610in/13.2k c',
          extra: 'swarm:2w',
          working: true,
        },
      },
      {
        delayMs: 850,
        updateTool: {
          id: 'swarm-spawn',
          status: 'done',
          duration: '410ms',
          accent: 'ok',
          body: [
            '● refactor-1   git worktree ready · editing packages/harness/src/mcp/catalog.ts',
            '● reviewer-2   inspecting exports and dependency boundaries',
          ],
        },
        entries: [
          {
            kind: 'tool',
            id: 'job-ci',
            header: '$ pnpm run ci:quality  (promoted to background · job_9f2a)',
            status: 'running',
            accent: 'warn',
            body: ['eslint . && tsc && vue-tsc --noEmit && depcruise && knip --production'],
          },
        ],
        activityStrip: '● Swarm: 2 working · ● Jobs: 1 running (job_9f2a) · Ctrl+W / Ctrl+J',
        footer: {
          turns: 'turn:2/step:4',
          tokens: '420in/14.1k c',
          extra: 'swarm:2w · jobs:1',
          working: true,
        },
      },
      {
        delayMs: 950,
        updateTool: {
          id: 'job-ci',
          status: 'done',
          duration: '14.2s · exit 0',
          accent: 'ok',
          body: [
            '✔ no dependency violations found (532 modules, 1721 dependencies cruised)',
            '✂ Excellent, Knip found no issues.',
          ],
        },
        entries: [
          {
            kind: 'note',
            label: 'board',
            text: '@refactor-1: catalog.ts extracted (312 lines); vitest green.  @reviewer-2: diff verified.',
            tone: 'ok',
          },
          {
            kind: 'assistant',
            lines:
              locale === 'zh'
                ? [
                    '两个并行 Worker 已完成任务，且后台 `pnpm run ci:quality` 全部通过（0 依赖违规）。',
                    '工作区改动位于独立 worktree 分支 `iki/worker-1`，可直接合并。',
                  ]
                : [
                    'Both workers finished and background `pnpm run ci:quality` passed with zero violations.',
                    'Changes are isolated on worktree branch `iki/worker-1`, ready to merge.',
                  ],
          },
        ],
        activityStrip: null,
        footer: {
          turns: 'turn:2/step:5',
          tokens: '290in/15.4k c',
          extra: 'swarm:idle',
          working: false,
        },
      },
    ],
  },
  {
    id: 'cache',
    label: { en: 'Prompt Cache', zh: '缓存命中' },
    banner: [
      'iKi CLI (anthropic) — claude-sonnet-4-6',
      'thread: thr_8a2f (4 msgs)',
      '[Context] AGENTS.md (94 lines) · system prompt fixed · sessionId=thr_8a2f',
      '[Tools]   builtin (bash, job, ptc, swarm) · MCP: zotero (35 tools, code mode)',
    ],
    initialFooter: {
      path: '~/papers/agent-harness (main)',
      model: 'claude-sonnet-4-6',
      turns: 'turn:2/step:4',
      tokens: '1.8k in/14.2k c',
      extra: 'mcp:35t',
    },
    steps: locale => [
      {
        delayMs: 350,
        typePrompt: '/mcp disconnect zotero',
      },
      {
        delayMs: 260,
        entries: [
          { kind: 'user', text: '/mcp disconnect zotero' },
          {
            kind: 'note',
            label: 'mcp',
            text: 'Disconnected zotero (35 tools). System prompt & top-level tools unchanged.',
            tone: 'warn',
          },
        ],
        footer: {
          turns: 'turn:2/step:4',
          tokens: '1.8k in/14.2k c',
          extra: 'mcp:0t',
          working: false,
        },
      },
      {
        delayMs: 500,
        typePrompt:
          locale === 'zh'
            ? '基于刚才提取的 3 篇论文批注，起草一段 Related Work 并附上引用键。'
            : 'Draft a short Related Work paragraph from those 3 papers with citation keys.',
      },
      {
        delayMs: 280,
        entries: [
          {
            kind: 'user',
            text:
              locale === 'zh'
                ? '基于刚才提取的 3 篇论文批注，起草一段 Related Work 并附上引用键。'
                : 'Draft a short Related Work paragraph from those 3 papers with citation keys.',
          },
          {
            kind: 'note',
            label: 'delta',
            text: '<system_reminder name="mcp"> disconnected: zotero (appended at turn 3 only)',
            tone: 'accent',
          },
          { kind: 'thinking', text: 'Thinking...', done: false },
        ],
        footer: {
          turns: 'turn:3/step:5',
          tokens: '220in/16.0k c',
          extra: 'mcp:0t',
          working: true,
        },
      },
      {
        delayMs: 720,
        finishThinking: 'Thinking (0.5s · 2 lines)',
        entries: [
          {
            kind: 'assistant',
            lines:
              locale === 'zh'
                ? [
                    '已基于 12 条批注生成 Related Work 草稿，包含 \\cite{kwon2023vllm,zheng2024sglang,gim2024promptcache} 引用。',
                    '尽管中途断开了包含 35 个工具的 Zotero MCP，本轮缓存命中率仍达 98.6%（16.0k cache read / 220 uncached input）。',
                  ]
                : [
                    'Drafted the Related Work section using the 12 highlights with \\cite{kwon2023vllm,zheng2024sglang,gim2024promptcache}.',
                    'Even after disconnecting the 35-tool Zotero MCP server, cache hit rate remained 98.6% (16.0k cached / 220 uncached input).',
                  ],
          },
        ],
        footer: {
          turns: 'turn:3/step:5',
          tokens: '220in/16.0k c',
          extra: 'mcp:0t',
          working: false,
        },
      },
    ],
  },
];

const activeScenarioId = ref<ScenarioId>('mcp');
const entries = ref<TranscriptEntry[]>([]);
const editorText = ref('');
const activityStrip = ref<string | null>(null);
const footerState = ref({
  turns: 'turn:0/step:0',
  tokens: '0in/0c',
  extra: 'mcp:10t',
  working: false,
});

const isPlaying = ref(false);
const isFinished = ref(false);
const viewportRef = ref<HTMLElement | null>(null);

let runToken = 0;
let timers: number[] = [];

const currentScenario = computed(
  () => SCENARIOS.find(s => s.id === activeScenarioId.value) ?? SCENARIOS[0]!
);

const clearTimers = () => {
  for (const id of timers) window.clearTimeout(id);
  timers = [];
};

const scrollToBottom = () => {
  nextTick(() => {
    if (viewportRef.value) {
      viewportRef.value.scrollTop = viewportRef.value.scrollHeight;
    }
  });
};

const applyStepInstant = (step: DemoStep) => {
  editorText.value = '';
  if (step.finishThinking) {
    for (let i = entries.value.length - 1; i >= 0; i--) {
      const e = entries.value[i];
      if (e && e.kind === 'thinking' && !e.done) {
        entries.value[i] = { kind: 'thinking', text: step.finishThinking, done: true };
        break;
      }
    }
  }
  if (step.updateTool) {
    const idx = entries.value.findIndex(e => e.kind === 'tool' && e.id === step.updateTool!.id);
    if (idx >= 0) {
      const prev = entries.value[idx];
      if (prev && prev.kind === 'tool') {
        entries.value[idx] = {
          ...prev,
          status: step.updateTool.status,
          duration: step.updateTool.duration,
          body: step.updateTool.body,
          accent: step.updateTool.accent ?? prev.accent,
        };
      }
    }
  }
  if (step.entries) {
    entries.value.push(...step.entries.map(e => ({ ...e })));
  }
  if (step.activityStrip !== undefined) {
    activityStrip.value = step.activityStrip;
  }
  if (step.footer) {
    footerState.value = {
      turns: step.footer.turns,
      tokens: step.footer.tokens,
      extra: step.footer.extra,
      working: step.footer.working ?? false,
    };
  }
};

const resetScenario = (scenario: ScenarioDef) => {
  clearTimers();
  entries.value = [{ kind: 'banner', lines: scenario.banner }];
  editorText.value = '';
  activityStrip.value = null;
  footerState.value = {
    turns: scenario.initialFooter.turns,
    tokens: scenario.initialFooter.tokens,
    extra: scenario.initialFooter.extra,
    working: false,
  };
  isFinished.value = false;
};

let currentStepIndex = 0;

const scheduleNext = (token: number) => {
  if (token !== runToken || !isPlaying.value) return;
  const steps = currentScenario.value.steps(props.locale);
  if (currentStepIndex >= steps.length) {
    isPlaying.value = false;
    isFinished.value = true;
    return;
  }

  const step = steps[currentStepIndex]!;
  const timerId = window.setTimeout(() => {
    if (token !== runToken || !isPlaying.value) return;

    if (step.typePrompt) {
      const fullText = step.typePrompt;
      let charIdx = 0;
      const typeChar = () => {
        if (token !== runToken || !isPlaying.value) return;
        charIdx += 2;
        editorText.value = fullText.slice(0, charIdx);
        scrollToBottom();
        if (charIdx < fullText.length) {
          timers.push(window.setTimeout(typeChar, 22));
        } else {
          currentStepIndex += 1;
          scheduleNext(token);
        }
      };
      typeChar();
      return;
    }

    applyStepInstant(step);
    scrollToBottom();
    currentStepIndex += 1;
    scheduleNext(token);
  }, step.delayMs);

  timers.push(timerId);
};

const startScenario = (id: ScenarioId, instant = false) => {
  runToken += 1;
  const token = runToken;
  activeScenarioId.value = id;
  const scenario = currentScenario.value;
  resetScenario(scenario);
  currentStepIndex = 0;

  if (instant) {
    for (const step of scenario.steps(props.locale)) {
      applyStepInstant(step);
    }
    currentStepIndex = scenario.steps(props.locale).length;
    isPlaying.value = false;
    isFinished.value = true;
    scrollToBottom();
    return;
  }

  isPlaying.value = true;
  scheduleNext(token);
};

const togglePlay = () => {
  if (isFinished.value) {
    startScenario(activeScenarioId.value);
    return;
  }
  if (isPlaying.value) {
    isPlaying.value = false;
    clearTimers();
  } else {
    isPlaying.value = true;
    scheduleNext(runToken);
  }
};

const skipToEnd = () => {
  startScenario(activeScenarioId.value, true);
};

// Render initial banner during SSR so there is no blank box before hydration
resetScenario(currentScenario.value);

onMounted(() => {
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  startScenario(activeScenarioId.value, Boolean(prefersReducedMotion));
});

watch(
  () => props.locale,
  () => {
    if (typeof window !== 'undefined') {
      startScenario(activeScenarioId.value, isFinished.value);
    }
  }
);

onBeforeUnmount(() => {
  runToken += 1;
  clearTimers();
});
</script>

<template>
  <div
    class="overflow-hidden rounded-[14px] border border-[var(--term-border)] bg-[var(--term-bg)] text-[var(--term-fg)]"
  >
    <!-- Terminal window top bar -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--term-border-subtle)] bg-[var(--term-surface)] px-3.5 py-2.5"
    >
      <div class="flex flex-wrap items-center gap-1" role="tablist" aria-label="Live session scenarios">
        <button
          v-for="scenario in SCENARIOS"
          :key="scenario.id"
          type="button"
          role="tab"
          :aria-selected="activeScenarioId === scenario.id"
          class="cursor-pointer rounded-[8px] px-2.5 py-1 font-mono text-[11.5px] transition-colors"
          :class="
            activeScenarioId === scenario.id
              ? 'bg-[var(--accent-soft)] font-medium text-[var(--term-accent)]'
              : 'text-[var(--term-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--term-fg)]'
          "
          @click="startScenario(scenario.id)"
        >
          {{ scenario.label[locale] }}
        </button>
      </div>

      <div class="flex items-center gap-1 font-mono text-[11px]">
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--term-border)] bg-[var(--term-bg)] px-2 py-0.5 text-[var(--term-muted)] transition-colors hover:text-[var(--term-fg)]"
          :aria-label="isPlaying ? 'Pause' : isFinished ? 'Replay' : 'Play'"
          @click="togglePlay"
        >
          <Pause v-if="isPlaying" class="h-3 w-3" />
          <RotateCcw v-else-if="isFinished" class="h-3 w-3" />
          <Play v-else class="h-3 w-3" />
          <span>
            {{
              isPlaying
                ? locale === 'zh'
                  ? '暂停'
                  : 'Pause'
                : isFinished
                  ? locale === 'zh'
                    ? '重播'
                    : 'Replay'
                  : locale === 'zh'
                    ? '继续'
                    : 'Play'
            }}
          </span>
        </button>
        <button
          v-if="!isFinished"
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--term-border)] bg-[var(--term-bg)] px-2 py-0.5 text-[var(--term-muted)] transition-colors hover:text-[var(--term-fg)]"
          :aria-label="locale === 'zh' ? '跳过动画' : 'Show full output'"
          @click="skipToEnd"
        >
          <FastForward class="h-3 w-3" />
        </button>
      </div>
    </div>

    <!-- Scrollable TUI transcript viewport -->
    <div
      ref="viewportRef"
      class="h-[340px] space-y-3 overflow-y-auto px-4 py-3.5 font-mono text-[12px] leading-[1.6]"
    >
      <template v-for="(entry, idx) in entries" :key="idx">
        <!-- Startup banner -->
        <div v-if="entry.kind === 'banner'" class="space-y-0.5 border-b border-[var(--term-border-subtle)] pb-3 text-[11.5px]">
          <div
            v-for="(line, li) in entry.lines"
            :key="li"
            :class="
              li === 0
                ? 'font-semibold text-[var(--term-fg)]'
                : line.startsWith('[')
                  ? 'text-[var(--term-accent)]'
                  : 'text-[var(--term-muted)]'
            "
          >
            {{ line }}
          </div>
        </div>

        <!-- User prompt block (matches GUI/TUI user bubble surface) -->
        <div
          v-else-if="entry.kind === 'user'"
          class="rounded-[10px] border border-[var(--term-border-subtle)] bg-[var(--term-user-bg)] px-3 py-2 text-[var(--term-fg)]"
        >
          <span class="mr-1.5 font-semibold text-[var(--term-accent)]">›</span>
          <span>{{ entry.text }}</span>
        </div>

        <!-- System/MCP/Board compact note -->
        <div
          v-else-if="entry.kind === 'note'"
          class="flex items-start gap-2 rounded-[8px] border border-[var(--term-border-subtle)] bg-[var(--term-card)] px-2.5 py-1.5 text-[11.5px]"
        >
          <span
            class="shrink-0 font-semibold"
            :class="
              entry.tone === 'ok'
                ? 'text-[var(--term-ok)]'
                : entry.tone === 'warn'
                  ? 'text-[var(--term-warn)]'
                  : 'text-[var(--term-accent)]'
            "
          >
            [{{ entry.label }}]
          </span>
          <span class="text-[var(--term-muted)]">{{ entry.text }}</span>
        </div>

        <!-- Thinking line -->
        <div v-else-if="entry.kind === 'thinking'" class="italic text-[var(--term-faint)]">
          {{ entry.text }}
        </div>

        <!-- Tool execution card -->
        <div
          v-else-if="entry.kind === 'tool'"
          class="overflow-hidden rounded-[10px] border border-[var(--term-border-subtle)] bg-[var(--term-card)]"
        >
          <div class="flex items-center justify-between gap-2 border-b border-[var(--term-border-subtle)] bg-[var(--term-surface)] px-3 py-1.5 text-[11.5px]">
            <span class="truncate font-medium text-[var(--term-fg)]">
              <span
                class="mr-1.5"
                :class="
                  entry.status === 'running'
                    ? 'text-[var(--term-warn)]'
                    : entry.accent === 'warn'
                      ? 'text-[var(--term-warn)]'
                      : 'text-[var(--term-ok)]'
                "
              >
                {{ entry.status === 'running' ? '◌' : '✓' }}
              </span>
              {{ entry.header }}
            </span>
            <span class="shrink-0 text-[11px] text-[var(--term-faint)]">
              {{ entry.status === 'running' ? 'running…' : entry.duration }}
            </span>
          </div>
          <div class="space-y-0.5 overflow-x-auto px-3 py-2 text-[11.5px]">
            <div
              v-for="(line, bi) in entry.body"
              :key="bi"
              class="whitespace-pre"
              :class="line.startsWith('↳') ? 'pt-1 font-medium text-[var(--term-accent)]' : 'text-[var(--term-muted)]'"
            >
              {{ line }}
            </div>
          </div>
        </div>

        <!-- Assistant response -->
        <div v-else-if="entry.kind === 'assistant'" class="space-y-1 text-[12.5px] text-[var(--term-fg)]">
          <div v-for="(line, ai) in entry.lines" :key="ai">{{ line }}</div>
        </div>
      </template>
    </div>

    <!-- Live activity strip (when Swarm or background jobs are active) -->
    <div
      v-if="activityStrip"
      class="border-t border-[var(--term-border-subtle)] bg-[var(--term-surface)] px-3.5 py-1.5 font-mono text-[11px] text-[var(--term-accent)]"
    >
      {{ activityStrip }}
    </div>

    <!-- Prompt input box -->
    <div class="border-t border-[var(--term-border-subtle)] bg-[var(--term-bg)] px-3.5 py-2 font-mono text-[12px]">
      <div class="flex items-center gap-1.5">
        <span class="font-semibold text-[var(--term-accent)]">›</span>
        <span v-if="editorText" class="text-[var(--term-fg)]">{{ editorText }}</span>
        <span v-else class="text-[var(--term-faint)]">
          {{
            footerState.working
              ? locale === 'zh'
                ? '正在执行…'
                : 'working…'
              : locale === 'zh'
                ? '输入任务或 / 命令…'
                : 'Ask iKi or type / for commands…'
          }}
        </span>
        <span
          v-if="editorText || isPlaying"
          class="inline-block h-3.5 w-1.5 animate-pulse bg-[var(--term-accent)]"
        />
      </div>
    </div>

    <!-- Authentic 2-line iKi TUI footer -->
    <div
      class="border-t border-[var(--term-border-subtle)] bg-[var(--term-surface)] px-3.5 py-2 font-mono text-[11px] text-[var(--term-faint)]"
    >
      <div class="flex items-center justify-between gap-2">
        <span>{{ currentScenario.initialFooter.path }}</span>
        <span>{{ footerState.working ? `working · ${currentScenario.initialFooter.model}` : currentScenario.initialFooter.model }}</span>
      </div>
      <div class="mt-0.5 flex flex-wrap items-center gap-x-2">
        <span>{{ footerState.turns }}</span>
        <span>·</span>
        <span class="text-[var(--term-ok)]">{{ footerState.tokens }}</span>
        <template v-if="footerState.extra">
          <span>·</span>
          <span>{{ footerState.extra }}</span>
        </template>
      </div>
    </div>
  </div>
</template>
