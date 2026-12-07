import { createLogger } from '@iki/core/logger';
import { cleanupOldAgentRuns } from '@iki/store/agent_runs';
import { getStorePath } from '@iki/store/database';
import { getProviders } from '@iki/store/providers';
import { getAppConfig } from '@iki/harness/config';
import { getMcpManager } from '@iki/harness/mcp';
import {
  bootstrapProvidersFromEnv,
  type BootstrappedEnvProvider,
} from '@iki/harness/providers';
import { createSwarmManager, type SwarmManager } from '@iki/harness/swarm';
import {
  recoverStuckRunsOnStartup,
  type RunRecoveryResult,
} from '@iki/harness/thread_session/run_recovery';
import type { ChatService } from '@iki/harness/thread_session/service';
import {
  getBuiltinToolNames,
  registerStandardTools,
  registerSwarmTool,
  type ShellToolPluginDeps,
} from '@iki/harness/tools';

const bootstrapLogger = createLogger({ module: 'harness_host_bootstrap' });

const DEFAULT_RUN_TTL_MAX_AGE_DAYS = 90;

export type AgentRunTtlCleanupResult = {
  deletedRuns: number;
  maxAgeDays: number;
};

export type BootstrapHarnessHostOptions = {
  /** Shell tool dependency overrides passed to `registerStandardTools()`. */
  shellToolDeps?: ShellToolPluginDeps;
  /** Register standard built-in tools (shell + ptc). Default: true. */
  registerTools?: boolean;
  /**
   * Wire the `swarm` tool backed by a `SwarmManager`.
   * Pass `{ chatService }` (or an existing `swarmManager`) to enable; omit or pass `false` to skip.
   */
  swarm?:
    | false
    | {
        chatService: ChatService;
        swarmManager?: SwarmManager;
      };
  /** Initialize MCP server connections on startup (`getMcpManager().initialize()`). Default: true. */
  initializeMcp?: boolean;
  /**
   * Auto-detect and persist providers from environment variables when no enabled provider
   * exists in `models.toml`. Default: true.
   */
  bootstrapEnvProviders?: boolean;
  /** Environment map used for env-var provider bootstrap (defaults to `process.env`). */
  env?: Readonly<Record<string, string | undefined>>;
  /** Run startup recovery for orphaned stuck runs whose cross-process lease is gone. Default: true. */
  recoverStuckRuns?: boolean;
  /** Run agent-run TTL cleanup according to `agent.runRetentionDays`. Default: true. */
  runTtlCleanup?: boolean;
  /** Optional periodic interval (ms) to repeat TTL cleanup (e.g. hourly for Desktop/Web). */
  ttlCleanupIntervalMs?: number;
};

export type BootstrapHarnessHostResult = {
  bootstrappedProviders: BootstrappedEnvProvider[];
  swarmManager: SwarmManager | null;
  recovery: RunRecoveryResult | null;
  ttlCleanup: AgentRunTtlCleanupResult | null;
  dispose: () => void;
};

type HostBootstrapState = {
  storeRoot: string;
  toolsRegistered: boolean;
  swarmManager: SwarmManager | null;
  mcpInitPromise: Promise<void> | null;
  recoveryDone: boolean;
  ttlDone: boolean;
};

let hostState: HostBootstrapState | null = null;

const getOrResetHostState = (): HostBootstrapState => {
  const currentRoot = getStorePath();
  if (!hostState || hostState.storeRoot !== currentRoot) {
    hostState = {
      storeRoot: currentRoot,
      toolsRegistered: false,
      swarmManager: null,
      mcpInitPromise: null,
      recoveryDone: false,
      ttlDone: false,
    };
  }
  return hostState;
};

/**
 * Deletes terminal agent runs older than `config.agent.runRetentionDays` (default 90 days).
 * Safe to invoke from any host surface (CLI, Desktop, Web).
 */
export const runAgentRunTtlCleanup = (): AgentRunTtlCleanupResult => {
  try {
    const maxAgeDays = getAppConfig().agent.runRetentionDays ?? DEFAULT_RUN_TTL_MAX_AGE_DAYS;
    if (maxAgeDays <= 0) {
      return { deletedRuns: 0, maxAgeDays };
    }
    const result = cleanupOldAgentRuns(maxAgeDays);
    if (result.deletedRuns > 0) {
      bootstrapLogger.event({
        level: 'info',
        event: 'runtime.ttl.cleanup',
        outcome: 'succeeded',
        message: `Cleaned up ${result.deletedRuns} old terminal runs older than ${maxAgeDays} days`,
        data: { deletedRuns: result.deletedRuns, maxAgeDays },
      });
    }
    return { deletedRuns: result.deletedRuns, maxAgeDays };
  } catch (error) {
    bootstrapLogger.event({
      level: 'error',
      event: 'runtime.ttl.cleanup',
      outcome: 'failed',
      message: 'Failed to clean up old terminal runs',
      error,
    });
    return { deletedRuns: 0, maxAgeDays: DEFAULT_RUN_TTL_MAX_AGE_DAYS };
  }
};

/**
 * Shared, idempotent runtime bootstrap for all iKi host shells (CLI, Desktop, Web).
 * Scoped by the active store root so repeated calls within one process do not duplicate
 * initialization while tests switching temp store directories still bootstrap cleanly.
 */
export const bootstrapHarnessHost = async (
  options: BootstrapHarnessHostOptions = {}
): Promise<BootstrapHarnessHostResult> => {
  const state = getOrResetHostState();

  if (options.registerTools !== false) {
    if (!state.toolsRegistered || options.shellToolDeps !== undefined) {
      registerStandardTools(options.shellToolDeps);
      state.toolsRegistered = true;
    }
  }

  let bootstrappedProviders: BootstrappedEnvProvider[] = [];
  if (options.bootstrapEnvProviders !== false) {
    const enabledProviders = getProviders().filter(p => p.enabled);
    if (enabledProviders.length === 0) {
      bootstrappedProviders = bootstrapProvidersFromEnv(options.env ?? process.env);
    }
  }

  let swarmManager = state.swarmManager;
  if (options.swarm) {
    if (options.swarm.swarmManager) {
      swarmManager = options.swarm.swarmManager;
      registerSwarmTool(swarmManager);
      state.swarmManager = swarmManager;
    } else if (!swarmManager) {
      swarmManager = createSwarmManager({
        chatService: options.swarm.chatService,
        getBuiltinTools: getBuiltinToolNames,
      });
      registerSwarmTool(swarmManager);
      state.swarmManager = swarmManager;
    }
  }

  if (options.initializeMcp !== false) {
    if (!state.mcpInitPromise) {
      state.mcpInitPromise = getMcpManager()
        .initialize()
        .catch(error => {
          state.mcpInitPromise = null;
          bootstrapLogger.event({
            level: 'warn',
            event: 'runtime.mcp.initialize',
            outcome: 'failed',
            message: 'Failed to initialize MCP manager during host bootstrap',
            error,
          });
        });
    }
    await state.mcpInitPromise;
  }

  let recovery: RunRecoveryResult | null = null;
  if (options.recoverStuckRuns !== false && !state.recoveryDone) {
    state.recoveryDone = true;
    try {
      recovery = recoverStuckRunsOnStartup();
      if (recovery.totalRuns > 0) {
        bootstrapLogger.event({
          level: 'warn',
          event: 'runtime.startup.recovery',
          outcome: 'succeeded',
          message: `Recovered ${recovery.totalRuns} stuck runs from previous session (${recovery.failedRuns} running, ${recovery.blockedRuns} blocked; ${recovery.interruptedToolParts} tool parts marked interrupted; ${recovery.skippedLiveLease} skipped with live cross-process lease)`,
          data: recovery,
        });
      }
    } catch (error) {
      bootstrapLogger.event({
        level: 'error',
        event: 'runtime.startup.recovery',
        outcome: 'failed',
        message: 'Failed to recover stuck runs on startup',
        error,
      });
    }
  }

  let ttlCleanup: AgentRunTtlCleanupResult | null = null;
  if (options.runTtlCleanup !== false && !state.ttlDone) {
    state.ttlDone = true;
    ttlCleanup = runAgentRunTtlCleanup();
  }

  let ttlInterval: ReturnType<typeof setInterval> | undefined;
  if (
    typeof options.ttlCleanupIntervalMs === 'number' &&
    Number.isFinite(options.ttlCleanupIntervalMs) &&
    options.ttlCleanupIntervalMs > 0
  ) {
    ttlInterval = setInterval(runAgentRunTtlCleanup, options.ttlCleanupIntervalMs);
    ttlInterval.unref?.();
  }

  let disposed = false;
  return {
    bootstrappedProviders,
    swarmManager,
    recovery,
    ttlCleanup,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (ttlInterval !== undefined) {
        clearInterval(ttlInterval);
        ttlInterval = undefined;
      }
    },
  };
};
