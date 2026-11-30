import { cleanupOldAgentRuns } from '@iki/store/agent_runs';
import { getAppConfig } from '@iki/harness/config';
import { recoverStuckRunsOnStartup } from '@iki/harness/thread_session/run_recovery';
import { createLogger } from '@iki/core/logger';
import { startAwaiterScheduler, stopAwaiterScheduler } from '../awaiters/awaiters';

const runtimeLogger = createLogger({ module: 'background_runtime' });

const RUN_TTL_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // every hour
const RUN_TTL_MAX_AGE_DAYS = 90;

let started = false;
let cleanupInterval: ReturnType<typeof setInterval> | undefined;

const runTtlCleanup = () => {
  try {
    const maxAgeDays = getAppConfig().agent.runRetentionDays ?? RUN_TTL_MAX_AGE_DAYS;
    if (maxAgeDays <= 0) return;
    const result = cleanupOldAgentRuns(maxAgeDays);
    if (result.deletedRuns > 0) {
      runtimeLogger.event({
        level: 'info',
        event: 'runtime.ttl.cleanup',
        outcome: 'succeeded',
        message: `Cleaned up ${result.deletedRuns} old terminal runs older than ${maxAgeDays} days`,
        data: { deletedRuns: result.deletedRuns, maxAgeDays },
      });
    }
  } catch (error) {
    runtimeLogger.event({
      level: 'error',
      event: 'runtime.ttl.cleanup',
      outcome: 'failed',
      message: 'Failed to clean up old terminal runs',
      error,
    });
  }
};

export const startBackgroundRuntime = () => {
  if (started) return;
  started = true;

  try {
    const recovery = recoverStuckRunsOnStartup();
    if (recovery.totalRuns > 0) {
      runtimeLogger.event({
        level: 'warn',
        event: 'runtime.startup.recovery',
        outcome: 'succeeded',
        message: `Recovered ${recovery.totalRuns} stuck runs from previous session (${recovery.failedRuns} running, ${recovery.blockedRuns} waiting on an approval that died with the process — all marked failed; ${recovery.interruptedToolParts} tool parts marked interrupted)`,
        data: {
          failedRuns: recovery.failedRuns,
          blockedRuns: recovery.blockedRuns,
          totalRuns: recovery.totalRuns,
          interruptedToolParts: recovery.interruptedToolParts,
        },
      });
    }
  } catch (error) {
    runtimeLogger.event({
      level: 'error',
      event: 'runtime.startup.recovery',
      outcome: 'failed',
      message: 'Failed to recover stuck runs on startup',
      error,
    });
  }

  startAwaiterScheduler();

  runTtlCleanup();
  cleanupInterval = setInterval(runTtlCleanup, RUN_TTL_CLEANUP_INTERVAL_MS);
};

export const stopBackgroundRuntime = () => {
  if (!started) return;
  started = false;
  stopAwaiterScheduler();
  if (cleanupInterval !== undefined) {
    clearInterval(cleanupInterval);
    cleanupInterval = undefined;
  }
};
