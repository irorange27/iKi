import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { getSessionEventRevision } from '@iki/session/session_events';
import { listAgentRunSteps, listAgentRunsByThread } from '@iki/store/agent_runs';
import { getProviders } from '@iki/store/providers';
import {
  getCachedInputTokens,
  getUncachedInputTokens,
  type TokenUsageCounts,
} from '@iki/core/utils/token_usage';
import {
  deriveThreadTitleFromPrompt,
  isPlaceholderThreadTitle,
} from '@iki/harness/turn_prep/thread_hints';
import { rebuildThreadViewFromEvents } from '@iki/harness/thread_session/session_log';
import { buildCoordinatorSystemPrompt } from '@iki/harness/swarm';
import { getBuiltinToolNames } from '@iki/harness/tools';
import {
  bindThreadWorkspace,
  ensureWorkspaceForPath,
  resolveWorkspaceById,
} from '@iki/harness/workspaces/thread_workspace';
import type { ChatService } from '@iki/harness/thread_session';
import type { McpManager } from '@iki/harness/mcp';
import type { SwarmManager } from '@iki/harness/swarm';
import type { RexProgramResumeController } from './rex_protocol';

export type InteractiveCliState = {
  chatService: ChatService;
  swarmManager?: SwarmManager;
  mcpManager?: McpManager;
  resumeController?: RexProgramResumeController;
  dataDir: string;
  threadId: string;
  providerType: string;
  providerId?: string;
  model: string;
  reasoningEffort?: string;
  personality?: string;
  workspace?: string;
  tools?: string[];
  mcpServerIds?: string[];
  skills?: string[];
  skillMode: 'manual' | 'auto';
  initialPrompt?: string;
};

export const REASONING_EFFORT_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const;

export const normalizeReasoningEffortInput = (
  raw: string
): { valid: true; value: string | undefined } | { valid: false } => {
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === 'default' || normalized === 'clear' || normalized === 'off') {
    return { valid: true, value: undefined };
  }
  if ((REASONING_EFFORT_LEVELS as readonly string[]).includes(normalized)) {
    return { valid: true, value: normalized };
  }
  return { valid: false };
};

export type UsageTotals = {
  turns: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
};

export type TurnTokenUsage = TokenUsageCounts;

export const extractTurnTokenUsage = (data: Record<string, unknown>): TurnTokenUsage => ({
  ...(typeof data.inputTokens === 'number' ? { inputTokens: data.inputTokens } : {}),
  ...(typeof data.cacheReadTokens === 'number' ? { cacheReadTokens: data.cacheReadTokens } : {}),
  ...(typeof data.cacheWriteTokens === 'number'
    ? { cacheWriteTokens: data.cacheWriteTokens }
    : {}),
  ...(typeof data.outputTokens === 'number' ? { outputTokens: data.outputTokens } : {}),
});

export const accumulateUsageTotals = (totals: UsageTotals, usage: TurnTokenUsage): void => {
  totals.uncachedInputTokens += getUncachedInputTokens(usage);
  totals.cacheReadTokens += getCachedInputTokens(usage);
  totals.outputTokens += Math.max(0, usage.outputTokens ?? 0);
};

export const formatTurnUsageBadge = (usage: TurnTokenUsage, elapsedSec: string): string =>
  `[in ${getUncachedInputTokens(usage)} · cache ${getCachedInputTokens(usage)} · out ${Math.max(0, usage.outputTokens ?? 0)} · ${elapsedSec}s]`;

export const clipSingleLine = (text: string, max = 96): string => {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 3)}...` : single;
};

export const readMessagePreview = (parts: unknown): string => {
  if (!Array.isArray(parts)) return '';
  const text = parts
    .filter(
      (part): part is { type: string; text: string } =>
        Boolean(part) &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string'
    )
    .map(part => part.text)
    .join('\n')
    .trim();
  if (!text) return `[${parts.length} non-text part(s)]`;
  return clipSingleLine(text, 120);
};

/** Counts persisted user turns and LLM model-inference steps for a thread across runs/restarts. */
export const countThreadTurnsAndSteps = (
  threadId: string,
  messages?: ReadonlyArray<{ role: string }>
): { turns: number; steps: number } => {
  const threadMessages = messages ?? rebuildThreadViewFromEvents(threadId).messages;
  const turns = threadMessages.filter(m => m.role === 'user').length;
  const steps = listAgentRunsByThread(threadId).reduce(
    (total, run) =>
      total + listAgentRunSteps(run.id).filter(step => step.type === 'model').length,
    0
  );
  return { turns, steps };
};

/** Resolves a human-recognizable thread title, falling back to the first user message for legacy placeholder titles. */
export const resolveThreadDisplayTitle = (thread: { id: string; title?: string | null }): string => {
  const rawTitle = thread.title?.trim() ?? '';
  if (rawTitle && !isPlaceholderThreadTitle(rawTitle)) return rawTitle;
  const view = rebuildThreadViewFromEvents(thread.id);
  const firstUser = view.messages.find(m => m.role === 'user');
  if (firstUser) {
    const preview = deriveThreadTitleFromPrompt(readMessagePreview(firstUser.parts));
    if (preview) return preview;
  }
  return rawTitle || 'New Chat';
};

/**
 * Adopts persisted workspace, provider, model, reasoning effort, and personality
 * when switching to or resuming an existing thread.
 */
export const adoptThreadState = (state: InteractiveCliState, threadId: string): boolean => {
  const thread = state.chatService.getThread(threadId);
  if (!thread) return false;

  if (thread.workspace_id) {
    const ws = resolveWorkspaceById(thread.workspace_id);
    if (ws?.path) {
      state.workspace = ws.path;
    }
  }
  if (thread.provider_type?.trim()) {
    state.providerType = thread.provider_type.trim();
  }
  if (thread.provider_id?.trim()) {
    state.providerId = thread.provider_id.trim();
  } else if (thread.provider_type?.trim()) {
    const matched = getProviders()
      .filter(p => p.enabled)
      .find(p => p.type === thread.provider_type);
    state.providerId = matched?.id;
  }
  if (thread.model?.trim()) {
    state.model = thread.model.trim();
  }
  state.reasoningEffort = thread.reasoning_effort?.trim() || undefined;
  state.personality = thread.personality?.trim() || undefined;
  return true;
};

export const ensureThreadExists = (
  state: InteractiveCliState,
  id: string,
  title: string
): void => {
  const existing = state.chatService.getThread(id);
  if (!existing) {
    const workspace = state.workspace ? ensureWorkspaceForPath(state.workspace) : null;
    state.chatService.createThread({
      id,
      title,
      provider_type: state.providerType,
      ...(state.providerId ? { provider_id: state.providerId } : {}),
      model: state.model,
      ...(workspace ? { workspace_id: workspace.id, work_mode: 'work' as const } : {}),
      ...(state.reasoningEffort ? { reasoning_effort: state.reasoningEffort } : {}),
      ...(state.personality ? { personality: state.personality } : {}),
    });
    return;
  }
  if (state.workspace && !existing.workspace_id) {
    bindThreadWorkspace(id, state.workspace);
  }
};

/** Removes an unused thread (zero session events, zero runs, no active swarm) so empty sessions do not pollute /resume. */
export const pruneEmptyThreadIfUnused = (
  state: InteractiveCliState,
  threadId: string
): boolean => {
  const id = threadId.trim();
  if (!id) return false;
  if (!state.chatService.getThread(id)) return false;
  if (getSessionEventRevision(id) > 0) return false;
  if (listAgentRunsByThread(id).length > 0) return false;
  if (state.swarmManager?.getSwarmForThread(id)) return false;
  state.chatService.deleteThread(id);
  return true;
};

export const resolveGitBranch = (cwd?: string): string | null => {
  if (!cwd) return null;
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 800,
    }).trim();
    return branch || null;
  } catch {
    return null;
  }
};

export const formatDisplayPath = (targetPath?: string): string => {
  if (!targetPath) return '';
  const home = os.homedir();
  return targetPath === home || targetPath.startsWith(`${home}/`)
    ? `~${targetPath.slice(home.length)}`
    : targetPath;
};

export const buildTurnStreamRequest = (state: InteractiveCliState, prompt: string) => {
  const history = state.chatService.listMessages(state.threadId);
  const userMessage = {
    id: `msg_${randomUUID()}`,
    role: 'user' as const,
    parts: [{ type: 'text' as const, text: prompt }],
  };
  const activeSwarm = state.swarmManager?.getSwarmForThread(state.threadId);
  const effectiveTools = activeSwarm
    ? [...new Set([...(state.tools ?? getBuiltinToolNames()), 'swarm'])]
    : state.tools;
  const connectedMcpIds = state.mcpServerIds ?? state.mcpManager?.getConnectedServerIds() ?? [];
  return {
    threadId: state.threadId,
    providerType: state.providerType,
    ...(state.providerId ? { providerId: state.providerId } : {}),
    model: state.model,
    ...(state.reasoningEffort ? { reasoningEffort: state.reasoningEffort } : {}),
    ...(state.personality ? { personality: state.personality } : {}),
    ...(effectiveTools ? { tools: effectiveTools } : {}),
    ...(connectedMcpIds.length > 0 ? { mcpServerIds: connectedMcpIds } : {}),
    ...(activeSwarm ? { extraSystemPrompt: buildCoordinatorSystemPrompt(activeSwarm.id) } : {}),
    ...(state.skills ? { skillIds: state.skills } : {}),
    skillMode: state.skillMode,
    ...(state.workspace
      ? { workspaceSelection: bindThreadWorkspace(state.threadId, state.workspace) }
      : {}),
    messages: [...history, userMessage],
  };
};
