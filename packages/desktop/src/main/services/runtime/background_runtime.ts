import {
  bootstrapHarnessHost,
  type BootstrapHarnessHostResult,
} from '@iki/harness/runtimes/host_bootstrap';
import {
  createHarnessStateWatcher,
  type HarnessStateWatcher,
} from '@iki/harness/runtimes/state_watcher';
import { createLogger } from '@iki/core/logger';
import { broadcastToRenderers } from '../../utils/ipc_helpers';
import { startAwaiterScheduler, stopAwaiterScheduler } from '../awaiters/awaiters';
import { chatService } from '../chat/service';

const runtimeLogger = createLogger({ module: 'background_runtime' });

const RUN_TTL_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // every hour

let started = false;
let hostBootstrapHandle: BootstrapHarnessHostResult | null = null;
let stateWatcher: HarnessStateWatcher | null = null;

export const bootstrapDesktopHost = (): Promise<BootstrapHarnessHostResult> =>
  bootstrapHarnessHost({
    swarm: { chatService },
    initializeMcp: true,
    bootstrapEnvProviders: true,
    recoverStuckRuns: false,
    runTtlCleanup: false,
  });

export const startBackgroundRuntime = () => {
  if (started) return;
  started = true;

  void bootstrapHarnessHost({
    registerTools: false,
    bootstrapEnvProviders: false,
    initializeMcp: false,
    recoverStuckRuns: true,
    runTtlCleanup: true,
    ttlCleanupIntervalMs: RUN_TTL_CLEANUP_INTERVAL_MS,
  })
    .then(handle => {
      if (!started) {
        handle.dispose();
        return;
      }
      hostBootstrapHandle = handle;
    })
    .catch(error => {
      runtimeLogger.event({
        level: 'error',
        event: 'runtime.bootstrap',
        outcome: 'failed',
        message: 'Failed to start desktop background harness runtime',
        error,
      });
    });

  stateWatcher = createHarnessStateWatcher({
    onChange: event => {
      if (event.kind === 'threads') {
        broadcastToRenderers('threads:updated', {});
      } else if (event.kind === 'workspaces') {
        broadcastToRenderers('workspaces:updated', {});
      } else if (event.kind === 'session') {
        broadcastToRenderers('thread:messages-updated', { threadId: event.threadId });
      }
    },
    onError: error => {
      runtimeLogger.event({
        level: 'warn',
        event: 'runtime.state_watcher',
        outcome: 'degraded',
        message: 'Cross-process state watcher error',
        error,
      });
    },
  });

  startAwaiterScheduler();
};

export const stopBackgroundRuntime = () => {
  if (!started) return;
  started = false;
  stopAwaiterScheduler();
  stateWatcher?.dispose();
  stateWatcher = null;
  hostBootstrapHandle?.dispose();
  hostBootstrapHandle = null;
};
