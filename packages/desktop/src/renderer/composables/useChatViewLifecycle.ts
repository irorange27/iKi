import { onMounted, onUnmounted } from 'vue';

import type { ElectronApi, ThreadMessagesUpdatedEvent } from '../../shared/electron_api';
import { createLogger } from '../logger';

type ConfigInitializer = {
  initialized: boolean;
  initialize: () => Promise<void>;
};

const chatViewLifecycleLogger = createLogger({ module: 'chat_view_lifecycle' });

const runSafe = (fn: () => unknown) => {
  try {
    const result = fn();
    if (result instanceof Promise) {
      result.catch((error: unknown) => {
        chatViewLifecycleLogger.event({
          level: 'warn',
          event: 'chat.lifecycle.callback_error',
          outcome: 'failed',
          error,
        });
      });
    }
  } catch (error) {
    chatViewLifecycleLogger.event({
      level: 'warn',
      event: 'chat.lifecycle.callback_error',
      outcome: 'failed',
      error,
    });
  }
};

export const useChatViewLifecycle = (deps: {
  configStore: ConfigInitializer;
  refreshThreads: () => Promise<void>;
  loadToolSources: () => Promise<void>;
  electronAPI: Pick<
    ElectronApi,
    'chat' | 'awaiters' | 'onThreadsUpdated' | 'onWorkspacesUpdated' | 'onThreadMessagesUpdated'
  >;
  handleAwaiterPush: (payload: unknown) => Promise<void> | void;
  handleExternalThreadsUpdated?: () => Promise<void> | void;
  handleExternalWorkspacesUpdated?: () => Promise<void> | void;
  handleExternalThreadMessagesUpdated?: (payload: ThreadMessagesUpdatedEvent) => Promise<void> | void;
}) => {
  let removeAwaiterPushListener: () => void = () => undefined;
  let removeThreadsUpdatedListener: () => void = () => undefined;
  let removeWorkspacesUpdatedListener: () => void = () => undefined;
  let removeThreadMessagesUpdatedListener: () => void = () => undefined;

  let disposed = false;

  onMounted(async () => {
    try {
      removeAwaiterPushListener();
      removeAwaiterPushListener =
        deps.electronAPI.awaiters?.onPush?.((payload: unknown) => {
          runSafe(() => deps.handleAwaiterPush(payload));
        }) ?? (() => undefined);
    } catch {
      /* empty: error is not actionable here */
    }

    try {
      removeThreadsUpdatedListener();
      if (deps.handleExternalThreadsUpdated) {
        const handler = deps.handleExternalThreadsUpdated;
        removeThreadsUpdatedListener =
          deps.electronAPI.onThreadsUpdated?.(() => {
            runSafe(() => handler());
          }) ?? (() => undefined);
      }
    } catch {
      /* empty: error is not actionable here */
    }

    try {
      removeWorkspacesUpdatedListener();
      if (deps.handleExternalWorkspacesUpdated) {
        const handler = deps.handleExternalWorkspacesUpdated;
        removeWorkspacesUpdatedListener =
          deps.electronAPI.onWorkspacesUpdated?.(() => {
            runSafe(() => handler());
          }) ?? (() => undefined);
      }
    } catch {
      /* empty: error is not actionable here */
    }

    try {
      removeThreadMessagesUpdatedListener();
      if (deps.handleExternalThreadMessagesUpdated) {
        const handler = deps.handleExternalThreadMessagesUpdated;
        removeThreadMessagesUpdatedListener =
          deps.electronAPI.onThreadMessagesUpdated?.(payload => {
            runSafe(() => handler(payload));
          }) ?? (() => undefined);
      }
    } catch {
      /* empty: error is not actionable here */
    }

    if (!deps.configStore.initialized) {
      await deps.configStore.initialize();
    }
    if (disposed) return;

    await deps.refreshThreads();
    if (disposed) return;

    await deps.loadToolSources();
  });

  onUnmounted(() => {
    disposed = true;
    for (const remove of [
      removeAwaiterPushListener,
      removeThreadsUpdatedListener,
      removeWorkspacesUpdatedListener,
      removeThreadMessagesUpdatedListener,
    ]) {
      try {
        remove();
      } catch {
        /* empty: error is not actionable here */
      }
    }
  });
};
