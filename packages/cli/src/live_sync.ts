import { getSessionEventRevision } from '@iki/session/session_events';
import type { ChatUiMessage } from '@iki/llm/message/message_parts';
import {
  createHarnessStateWatcher,
  type HarnessStateWatcher,
} from '@iki/harness/runtimes/state_watcher';
import { rebuildThreadViewFromEvents } from '@iki/harness/thread_session/session_log';
import { resolveWorkspaceById } from '@iki/harness/workspaces/thread_workspace';
import { adoptThreadState, type InteractiveCliState } from './thread_state';

export const extractUiText = (parts: unknown): string => {
  if (!Array.isArray(parts)) return '';
  return parts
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
};

const fingerprintMessage = (msg: ChatUiMessage): string => {
  try {
    return `${msg.role}:${JSON.stringify(msg.parts ?? [])}`;
  } catch {
    return `${msg.role}:${msg.id}`;
  }
};

type CliExternalSyncDelta =
  | { kind: 'noop'; metadataChanged: boolean }
  | {
      kind: 'append';
      messages: ChatUiMessage[];
      metadataChanged: boolean;
    }
  | {
      kind: 'full-reload';
      messages: ChatUiMessage[];
      metadataChanged: boolean;
    };

class CliExternalSyncTracker {
  private trackedThreadId: string | null = null;
  private lastRevision = -1;
  private lastCompactionKey = '';
  private renderedOrder: string[] = [];
  private renderedFingerprints = new Map<string, string>();
  private lastTitle = '';
  private lastWorkspaceId = '';
  private lastModel = '';
  private lastProviderType = '';
  private lastProviderId = '';
  private lastReasoningEffort = '';
  private lastPersonality = '';

  snapshot(state: InteractiveCliState): void {
    const view = rebuildThreadViewFromEvents(state.threadId);
    const thread = state.chatService.getThread(state.threadId);
    this.trackedThreadId = state.threadId;
    this.lastRevision = getSessionEventRevision(state.threadId);
    this.lastCompactionKey = view.compaction
      ? `${view.compaction.compactedAt ?? ''}:${view.compaction.omittedCount}:${view.compaction.firstKeptMessageId ?? ''}`
      : '';
    this.renderedOrder = view.messages.map(m => m.id);
    this.renderedFingerprints = new Map(view.messages.map(m => [m.id, fingerprintMessage(m)]));
    this.lastTitle = thread?.title ?? '';
    this.lastWorkspaceId = thread?.workspace_id ?? '';
    this.lastModel = thread?.model ?? state.model;
    this.lastProviderType = thread?.provider_type ?? state.providerType;
    this.lastProviderId = thread?.provider_id ?? state.providerId ?? '';
    this.lastReasoningEffort = thread?.reasoning_effort ?? state.reasoningEffort ?? '';
    this.lastPersonality = thread?.personality ?? state.personality ?? '';
  }

  syncMetadata(state: InteractiveCliState): boolean {
    const thread = state.chatService.getThread(state.threadId);
    if (!thread) return false;

    const nextTitle = thread.title ?? '';
    const nextWorkspaceId = thread.workspace_id ?? '';
    const nextModel = thread.model ?? state.model;
    const nextProviderType = thread.provider_type ?? state.providerType;
    const nextProviderId = thread.provider_id ?? state.providerId ?? '';
    const nextEffort = thread.reasoning_effort ?? '';
    const nextPersonality = thread.personality ?? '';

    const changed =
      nextTitle !== this.lastTitle ||
      nextWorkspaceId !== this.lastWorkspaceId ||
      nextModel !== this.lastModel ||
      nextProviderType !== this.lastProviderType ||
      nextProviderId !== this.lastProviderId ||
      nextEffort !== this.lastReasoningEffort ||
      nextPersonality !== this.lastPersonality;

    if (changed) {
      adoptThreadState(state, state.threadId);
      if (nextWorkspaceId) {
        const ws = resolveWorkspaceById(nextWorkspaceId);
        if (ws?.path) state.workspace = ws.path;
      }
      this.lastTitle = nextTitle;
      this.lastWorkspaceId = nextWorkspaceId;
      this.lastModel = nextModel;
      this.lastProviderType = nextProviderType;
      this.lastProviderId = nextProviderId;
      this.lastReasoningEffort = nextEffort;
      this.lastPersonality = nextPersonality;
    }

    return changed;
  }

  collectDelta(state: InteractiveCliState): CliExternalSyncDelta {
    const metadataChanged = this.syncMetadata(state);
    const view = rebuildThreadViewFromEvents(state.threadId);
    const rev = getSessionEventRevision(state.threadId);
    const compactionKey = view.compaction
      ? `${view.compaction.compactedAt ?? ''}:${view.compaction.omittedCount}:${view.compaction.firstKeptMessageId ?? ''}`
      : '';

    if (this.trackedThreadId !== state.threadId) {
      this.snapshot(state);
      return { kind: 'full-reload', messages: view.messages, metadataChanged: true };
    }

    if (compactionKey !== this.lastCompactionKey || view.messages.length < this.renderedOrder.length) {
      this.snapshot(state);
      return { kind: 'full-reload', messages: view.messages, metadataChanged };
    }

    for (let i = 0; i < this.renderedOrder.length; i += 1) {
      const existingId = this.renderedOrder[i]!;
      const msg = view.messages[i];
      if (!msg || msg.id !== existingId || fingerprintMessage(msg) !== this.renderedFingerprints.get(existingId)) {
        this.snapshot(state);
        return { kind: 'full-reload', messages: view.messages, metadataChanged };
      }
    }

    const appended = view.messages.slice(this.renderedOrder.length);
    this.lastRevision = rev;
    this.lastCompactionKey = compactionKey;
    for (const msg of appended) {
      this.renderedOrder.push(msg.id);
      this.renderedFingerprints.set(msg.id, fingerprintMessage(msg));
    }

    if (appended.length > 0) {
      return { kind: 'append', messages: appended, metadataChanged };
    }

    return { kind: 'noop', metadataChanged };
  }

  hasRevisionChanged(threadId: string): boolean {
    return this.trackedThreadId !== threadId || getSessionEventRevision(threadId) !== this.lastRevision;
  }
}

interface CliExternalSyncHandle {
  snapshot(): void;
  syncNow(): CliExternalSyncDelta;
  dispose(): void;
}

export const startCliExternalSync = (options: {
  state: InteractiveCliState;
  isBusy: () => boolean;
  onAppendMessages: (messages: ChatUiMessage[], metadataChanged: boolean) => void;
  onFullReload: (messages: ChatUiMessage[], metadataChanged: boolean) => void;
  onMetadataChanged: () => void;
  debounceMs?: number;
}): CliExternalSyncHandle => {
  const tracker = new CliExternalSyncTracker();
  tracker.snapshot(options.state);

  const dispatchDelta = (delta: CliExternalSyncDelta) => {
    if (delta.kind === 'append') {
      options.onAppendMessages(delta.messages, delta.metadataChanged);
    } else if (delta.kind === 'full-reload') {
      options.onFullReload(delta.messages, delta.metadataChanged);
    } else if (delta.metadataChanged) {
      options.onMetadataChanged();
    }
  };

  let watcher: HarnessStateWatcher | null = null;
  watcher = createHarnessStateWatcher({
    storeRoot: options.state.dataDir,
    ...(options.debounceMs !== undefined ? { debounceMs: options.debounceMs } : {}),
    onChange: event => {
      if (options.isBusy()) return;
      if (event.kind === 'session') {
        if (event.threadId !== options.state.threadId) return;
        dispatchDelta(tracker.collectDelta(options.state));
        return;
      }
      if (event.kind === 'threads' || event.kind === 'workspaces') {
        if (tracker.hasRevisionChanged(options.state.threadId)) {
          dispatchDelta(tracker.collectDelta(options.state));
        } else if (tracker.syncMetadata(options.state)) {
          options.onMetadataChanged();
        }
      }
    },
    onError: () => {
      /* ignore non-fatal fs.watch errors in interactive CLI */
    },
  });

  return {
    snapshot: () => {
      tracker.snapshot(options.state);
    },
    syncNow: () => {
      const delta = tracker.collectDelta(options.state);
      dispatchDelta(delta);
      return delta;
    },
    dispose: () => {
      watcher?.dispose();
      watcher = null;
    },
  };
};
