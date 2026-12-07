import { ref, type Ref } from 'vue';
import { toPlainData } from '@iki/core/utils/plain_clone';
import type { ElectronApi } from '../../shared/electron_api';
import {
  requestWebDirectoryPick,
  type WebDirectoryListing,
} from './web_directory_picker';

export type WebConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

const connectionState = ref<WebConnectionState>('idle');
const isWebRuntimeFlag = ref(false);

export const useWebRuntimeState = (): {
  isWebRuntime: Readonly<Ref<boolean>>;
  connectionState: Readonly<Ref<WebConnectionState>>;
} => ({
  isWebRuntime: isWebRuntimeFlag,
  connectionState,
});

interface RpcResponseEnvelope {
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface DownloadableExportResult {
  success: boolean;
  filePath?: string;
  error?: string;
  download?: {
    filename: string;
    mimeType: string;
    content: string;
  };
}

const triggerBrowserDownload = (payload: {
  filename: string;
  mimeType: string;
  content: string;
}): void => {
  if (typeof document === 'undefined') return;
  const blob = new Blob([payload.content], { type: payload.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = payload.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

let activeClientId: number | null = null;
let readyPromise: Promise<number | null> | null = null;
let resolveReady: ((id: number | null) => void) | null = null;

const channelListeners = new Map<string, Set<(payload: unknown) => void>>();

const subscribeChannel = <T>(channel: string, callback: (payload: T) => void): (() => void) => {
  let set = channelListeners.get(channel);
  if (!set) {
    set = new Set();
    channelListeners.set(channel, set);
  }
  const wrapped = callback as (payload: unknown) => void;
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
  };
};

const dispatchChannel = (channel: string, payload: unknown): void => {
  const listeners = channelListeners.get(channel);
  if (!listeners || listeners.size === 0) return;
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch (error) {
      console.error(`[web-api] listener for "${channel}" threw`, error);
    }
  }
};

const resetReadyWaiter = (): void => {
  readyPromise = new Promise<number | null>(resolve => {
    resolveReady = resolve;
  });
};

const waitForClientId = async (timeoutMs = 2500): Promise<number | null> => {
  if (activeClientId !== null) return activeClientId;
  if (!readyPromise) return null;
  return await Promise.race([
    readyPromise,
    new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs)),
  ]);
};

const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 10_000];

const startEventStream = (): void => {
  if (typeof EventSource === 'undefined') return;

  let source: EventSource | null = null;
  let retryAttempt = 0;
  let hasConnectedOnce = false;
  let reconnectTimer: number | null = null;

  const scheduleReconnect = () => {
    if (reconnectTimer !== null) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      connectionState.value = 'reconnecting';
      return;
    }
    connectionState.value = 'reconnecting';
    const baseDelay = RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)] ?? 10_000;
    retryAttempt += 1;
    const jittered = Math.round(baseDelay * (0.5 + Math.random() * 0.5));
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, jittered);
  };

  const connect = () => {
    if (source) {
      source.close();
      source = null;
    }
    activeClientId = null;
    resetReadyWaiter();
    if (connectionState.value === 'idle') {
      connectionState.value = 'connecting';
    }

    const nextSource = new EventSource('/api/events', { withCredentials: true });
    source = nextSource;

    nextSource.addEventListener('ready', event => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data as string) as { clientId?: unknown };
        if (typeof parsed.clientId === 'number') {
          const isReconnect = hasConnectedOnce;
          hasConnectedOnce = true;
          activeClientId = parsed.clientId;
          retryAttempt = 0;
          connectionState.value = 'connected';
          resolveReady?.(activeClientId);
          resolveReady = null;
          if (isReconnect) {
            dispatchChannel('workspaces:updated', {});
            dispatchChannel('threads:updated', {});
          }
        }
      } catch {
        /* ignore malformed ready event */
      }
    });

    nextSource.addEventListener('message', event => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data as string) as {
          channel?: unknown;
          payload?: unknown;
        };
        if (typeof parsed.channel === 'string') {
          dispatchChannel(parsed.channel, parsed.payload);
        }
      } catch {
        /* ignore malformed event payload */
      }
    });

    nextSource.onerror = () => {
      if (source !== nextSource) return;
      nextSource.close();
      source = null;
      activeClientId = null;
      resolveReady?.(null);
      resolveReady = null;
      scheduleReconnect();
    };
  };

  window.addEventListener('online', () => {
    if (!source) {
      retryAttempt = 0;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connect();
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!source) {
        retryAttempt = 0;
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connect();
        return;
      }
      if (connectionState.value === 'connected') {
        dispatchChannel('workspaces:updated', {});
        dispatchChannel('threads:updated', {});
      }
    });
  }

  connect();
};

const invokeRpc = async <T = unknown>(
  method: string,
  args: unknown[] = [],
  options?: { awaitClientReady?: boolean }
): Promise<T> => {
  const clientId = options?.awaitClientReady ? await waitForClientId() : activeClientId;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (clientId !== null) {
    headers['X-Iki-Client-Id'] = String(clientId);
  }

  const response = await fetch('/api/rpc', {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify({ method, args }),
  });

  if (response.status === 401) {
    window.location.reload();
    throw new Error('Authentication required');
  }

  const envelope = (await response.json()) as RpcResponseEnvelope;
  if (!response.ok || !envelope.ok) {
    throw new Error(envelope.error || `RPC "${method}" failed (${response.status})`);
  }
  return envelope.result as T;
};

export const browseWebDirectories = (
  requestedPath?: string,
  options?: { includeHidden?: boolean }
): Promise<WebDirectoryListing> =>
  invokeRpc<WebDirectoryListing>('workspaces:browse', [requestedPath, options]);

const handleExportDownload = (raw: DownloadableExportResult): {
  success: boolean;
  filePath?: string;
  error?: string;
} => {
  if (raw?.success && raw.download) {
    triggerBrowserDownload(raw.download);
  }
  return {
    success: Boolean(raw?.success),
    ...(raw?.filePath ? { filePath: raw.filePath } : {}),
    ...(raw?.error ? { error: raw.error } : {}),
  };
};

const createWebElectronApi = (): ElectronApi => ({
  config: {
    get: () => invokeRpc('config:get'),
    getRuntimeInfo: () => invokeRpc('config:get-runtime-info'),
    testNetwork: network => invokeRpc('config:test-network', [toPlainData(network)]),
    set: config => invokeRpc('config:set', [toPlainData(config)]),
    onUpdated: callback => subscribeChannel('config:updated', callback),
  },
  updates: {
    getStatus: () => invokeRpc('updates:get-status'),
    check: () => invokeRpc('updates:check'),
    install: () => invokeRpc('updates:install'),
    onStatusChanged: callback => subscribeChannel('updates:status-changed', callback),
  },
  providers: {
    list: () => invokeRpc('providers:list'),
    get: id => invokeRpc('providers:get', [id]),
    add: provider => invokeRpc('providers:add', [toPlainData(provider)]),
    update: (id, provider) => invokeRpc('providers:update', [id, toPlainData(provider)]),
    delete: id => invokeRpc('providers:delete', [id]),
    onUpdated: callback => subscribeChannel('providers:updated', callback),
  },
  chat: {
    getModels: (providerType, providerId, providerOverride) =>
      invokeRpc('chat:getModels', [providerType, providerId, providerOverride ?? null]),
    isProviderConfigured: (providerType, providerId) =>
      invokeRpc('chat:isProviderConfigured', [providerType, providerId]),
    stream: options =>
      invokeRpc('chat:stream', [toPlainData(options)], { awaitClientReady: true }),
    stopStream: () => invokeRpc('chat:stop-stream'),
    onUiChunk: callback => subscribeChannel('chat:ui-chunk', callback),
    onRunStatus: callback => subscribeChannel('chat:run-status', callback),
    threads: {
      list: () => invokeRpc('chat:threads:list'),
      get: id => invokeRpc('chat:threads:get', [id]),
      create: thread => invokeRpc('chat:threads:create', [toPlainData(thread)]),
      clear: (id, thread) => invokeRpc('chat:threads:clear', [id, toPlainData(thread)]),
      update: (id, thread) => invokeRpc('chat:threads:update', [id, toPlainData(thread)]),
      exportMarkdown: async threadId =>
        handleExportDownload(
          await invokeRpc<DownloadableExportResult>('chat:threads:export-markdown', [threadId])
        ),
      compact: threadId => invokeRpc('chat:threads:compact', [threadId]),
      delete: id => invokeRpc('chat:threads:delete', [id]),
      searchContent: (query, limit) => invokeRpc('chat:threads:search-content', [query, limit]),
    },
    messages: {
      list: threadId => invokeRpc('chat:messages:list', [threadId]),
      update: (id, message) => invokeRpc('chat:messages:update', [id, toPlainData(message)]),
      truncateAfter: (threadId, messageId) =>
        invokeRpc('chat:messages:truncate-after', [threadId, messageId]),
    },
    runs: {
      list: threadId => invokeRpc('chat:runs:list', [threadId]),
      getTrace: runId => invokeRpc('chat:runs:trace:get', [runId]),
      cancel: runId => invokeRpc('chat:runs:cancel', [runId]),
      retryAndExecute: runId =>
        invokeRpc('chat:runs:retry-and-execute', [runId], { awaitClientReady: true }),
      resume: runId => invokeRpc('chat:runs:resume', [runId], { awaitClientReady: true }),
      eval: {
        exportTrace: async runId =>
          handleExportDownload(
            await invokeRpc<DownloadableExportResult>('chat:eval:export-trace', [runId])
          ),
        addLabel: input => invokeRpc('chat:eval:add-label', [toPlainData(input)]),
        listLabels: runId => invokeRpc('chat:eval:list-labels', [runId]),
        deleteLabel: labelId => invokeRpc('chat:eval:delete-label', [labelId]),
      },
    },
    usage: {
      summary: (period = '30d') => invokeRpc('chat:usage:summary', [period]),
    },
  },
  workspaces: {
    list: () => invokeRpc('workspaces:list'),
    getVisible: () => invokeRpc('workspaces:getVisible'),
    getById: id => invokeRpc('workspaces:getById', [id]),
    pickDirectory: async () => {
      const selectedPath = await requestWebDirectoryPick();
      if (!selectedPath) return null;
      return await invokeRpc('workspaces:add-by-path', [selectedPath]);
    },
    initAgentInstructions: threadId =>
      invokeRpc('workspaces:init-agent-instructions', [threadId]),
  },
  promptApps: {
    getEnabled: () => invokeRpc('promptApps:getEnabled'),
  },
  toolModel: {
    get: () => invokeRpc('toolModel:get'),
    generateTitle: content => invokeRpc('toolModel:generateTitle', [content]),
    testLatency: config => invokeRpc('toolModel:testLatency', [config ? toPlainData(config) : null]),
  },
  tools: {
    list: () => invokeRpc('tools:list'),
  },
  speech: {
    getStatus: () => invokeRpc('speech:get-status'),
    transcribe: input => invokeRpc('speech:transcribe', [toPlainData(input)]),
    listModels: () => invokeRpc('speech:list-models'),
    downloadModel: modelName => invokeRpc('speech:download-model', [modelName]),
    onDownloadProgress: callback => subscribeChannel('speech:download-progress', callback),
  },
  skills: {
    list: options => invokeRpc('skills:list', options ? [toPlainData(options)] : []),
    roots: options => invokeRpc('skills:roots', options ? [toPlainData(options)] : []),
    openRoot: (source, options) =>
      invokeRpc('skills:open-root', options ? [source, toPlainData(options)] : [source]),
    openSkill: (id, options) =>
      invokeRpc('skills:open-skill', options ? [id, toPlainData(options)] : [id]),
    read: (id, options) => invokeRpc('skills:read', options ? [id, toPlainData(options)] : [id]),
  },
  awaiters: {
    onPush: callback => subscribeChannel('awaiters:push', callback),
  },
  mcp: {
    list: () => invokeRpc('mcp:list'),
    add: input => invokeRpc('mcp:add', [toPlainData(input)]),
    update: (id, updates) => invokeRpc('mcp:update', [id, toPlainData(updates)]),
    delete: id => invokeRpc('mcp:delete', [id]),
    connect: id => invokeRpc('mcp:connect', [id]),
    disconnect: id => invokeRpc('mcp:disconnect', [id]),
    refreshTools: id => invokeRpc('mcp:refresh-tools', [id]),
  },
  companion: {
    getSnapshot: () => invokeRpc('companion:get-snapshot'),
    onUpdated: callback => subscribeChannel('companion:updated', callback),
    openMainWindow: () => invokeRpc('companion:open-main-window'),
    disable: () => invokeRpc('companion:disable'),
  },
  dev: {
    getStatus: () => invokeRpc('dev:get-status'),
    restartApp: () => invokeRpc('dev:restart-app'),
  },
  devtools: {
    installRecorder: request => invokeRpc('devtools:install-recorder', [request]),
    probeElement: request => invokeRpc('devtools:probe-element', [request]),
    resolveElement: request => invokeRpc('devtools:resolve-element', [request]),
  },
  onOpenSettings: () => () => undefined,
  onThreadsUpdated: callback => subscribeChannel('threads:updated', callback),
  onWorkspacesUpdated: callback => subscribeChannel('workspaces:updated', callback),
  onThreadMessagesUpdated: callback => subscribeChannel('thread:messages-updated', callback),
  closeWindow: () => undefined,
  setWindowShadow: () => undefined,
});

/**
 * Installs the Web HTTP RPC + SSE transport onto `window.electronAPI` when running
 * outside Electron. Completely inactive when Electron preload already injected `electronAPI`.
 */
export const bootstrapWebElectronApi = (): boolean => {
  if (typeof window === 'undefined' || window.electronAPI) {
    return false;
  }
  isWebRuntimeFlag.value = true;
  document.documentElement.dataset.runtime = 'web';
  window.electronAPI = createWebElectronApi();
  startEventStream();
  return true;
};
