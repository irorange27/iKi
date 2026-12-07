import { getAppConfig } from '@iki/harness/config';
import { createLogger } from '@iki/core/logger';
import { getStreamErrorMessage } from '@iki/core/utils/errors';
import {
  assembleExecutionPlan,
  planToRunTrackerParams,
} from './execution_plan';
import { createAgentRunTracker } from './run_tracker';
import { summarizeContextComposition } from '../turn_prep/context_helpers';
import { selectTurnHarness } from './turn_supply_selection';
import { createChatStreamingModels } from './models';
import { createChatTurnPreparer, type ChatTurnOptions } from '../turn_prep/turn_preparer';
import type { ActiveStreamState, ChatStreamTarget, RunStatusEvent } from './types';
import { createUiChunkEmitter } from './ui_stream';
import {
  getCompanion,
} from './platform';
import { resolveSkillsSystemPrompt } from './skills';
import { resolveMcpAnchoredReminders } from '../mcp/mcp_delta';
import { resolveThreadWorkspaceSelectionSnapshot } from '../workspaces/thread_workspace';
import { parseApprovalPolicy } from '../workspaces/thread_mode';
import {
  persistAssistantTurnMessage,
  pickIdLessSendInput,
  pickUserTurnMessage,
} from './turn_persistence';
import {
  asChatUiMessage,
  compactionCheckpointToEvent,
  mapUiMessagesToModelIds,
  recordSessionEvents,
  rebuildThreadViewFromEvents,
  selectMessagesForCompaction,
  turnFactsToEvents,
} from './session_log';
import type { ChatUiMessage } from '@iki/llm/message/message_parts';
import type { ThreadStreamCoordinator } from './thread_stream_coordinator';
import { createTurnDriver, type TurnDriverHandle } from './turn_driver';
import {
  finalizeTurn,
  finalizeTurnCancelled,
  finalizeTurnFailure,
  runFailureFromError,
} from './turn_finalize';

const chatStreamingLogger = createLogger({ module: 'chat_streaming' });

/**
 * Reconciles a potentially stale client UI message snapshot against the authoritative
 * persisted session-log view on disk before a new user turn is prepared.
 *
 * Activates only when the caller is appending a new user turn (or re-sending the tail
 * user message already persisted at the end of the disk log) and its prior history is
 * a stale subset missing newer turns appended by another surface (e.g. CLI). Explicit
 * edit/regenerate flows targeting an earlier persisted message id are left untouched.
 */
export const reconcileIncomingUiMessages = (
  incoming: readonly ChatUiMessage[],
  persisted: readonly ChatUiMessage[]
): ChatUiMessage[] => {
  if (incoming.length === 0 || persisted.length === 0) return incoming as ChatUiMessage[];

  const tail = incoming[incoming.length - 1];
  if (!tail || tail.role !== 'user') return incoming as ChatUiMessage[];

  const persistedIds = new Set(persisted.map(message => message.id));
  const tailAlreadyPersistedAtEnd = persisted[persisted.length - 1]?.id === tail.id;

  if (persistedIds.has(tail.id) && !tailAlreadyPersistedAtEnd) {
    return incoming as ChatUiMessage[];
  }

  const authoritativePrefix = tailAlreadyPersistedAtEnd ? persisted.slice(0, -1) : persisted;
  const incomingPrefix = incoming.slice(0, -1);

  if (authoritativePrefix.length <= incomingPrefix.length) {
    return incoming as ChatUiMessage[];
  }

  const prefixIds = new Set(authoritativePrefix.map(message => message.id));
  if (!incomingPrefix.every(message => prefixIds.has(message.id))) {
    return incoming as ChatUiMessage[];
  }

  return [...authoritativePrefix, tail];
};

export const createChatStreaming = (deps: {
  streamCoordinator: ThreadStreamCoordinator;
  getThreadTitle?: (threadId: string) => string | undefined;
  usage: {
    recordUsageEvent: (params: {
      threadId?: string;
      messageId?: string;
      providerType: string;
      model: string;
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
        reasoningTokens?: number;
        estimatedCostUsd?: number;
      };
      source?: string;
      metadata?: Record<string, unknown>;
    }) => void;
  };
  conversation: {
    createMessage: (input: unknown) => unknown;
    upsertTurnMessage: (input: unknown) => unknown;
  };
}) => {
  const turnPreparer = createChatTurnPreparer({
    resolveSkillsSystemPrompt,
    resolveMcpReminders: resolveMcpAnchoredReminders,
    getRuntimeConfig: () => {
      try {
        const config = getAppConfig();
        return {
          autoApproveToolRequests: config?.general?.autoApproveToolRequests === true,
          contextBudget: config?.context ?? null,
          mcpExposureMode: config?.mcp?.exposureMode ?? 'code',
        };
      } catch {
        return { autoApproveToolRequests: false, contextBudget: null, mcpExposureMode: 'code' };
      }
    },
  });
  const streamingModels = createChatStreamingModels();
  const coordinator = deps.streamCoordinator;

  const stream = async (target: ChatStreamTarget, options: ChatTurnOptions) => {
    const senderId = target.id;

    const executionAbort: { current: (() => void) | null } = { current: null };
    const release = coordinator.tryAcquireThreadRun(options.threadId, {
      onExecutionAbort: () => executionAbort.current?.(),
    });
    if (!release) return { success: false, error: 'A turn is already running on this thread.' };

    const uiChunkEmitter = createUiChunkEmitter(target);

    if (options.threadId) {
      const rateCheck = coordinator.checkThreadRunRate(options.threadId);
      if (!rateCheck.allowed) {
        const delaySec = Math.ceil((rateCheck.retryAfterMs ?? 1000) / 1000);
        release();
        uiChunkEmitter.error(`Too many requests on this thread. Retry in ${delaySec}s.`);
        return {
          success: false,
          error: `Too many requests on this thread. Retry in ${delaySec}s.`,
        };
      }
    }

    coordinator.supersedeActiveStream(senderId);
    if (options.threadId) {
      coordinator.cancelThreadStreams(options.threadId, senderId);
      coordinator.trackThreadStream(options.threadId, senderId);
    }

    const streamState: ActiveStreamState = {
      cancelled: false,
      stoppedByUser: false,
      abortController: new AbortController(),
    };
    executionAbort.current = () => {
      streamState.cancelled = true;
      streamState.abortController.abort('thread-lease-lost');
    };
    const companionThinkingKey = `renderer:${senderId}:${Date.now().toString(36)}`;
    coordinator.registerStream(senderId, streamState);

    const execution = coordinator.registerExecution({
      runId: null,
      cancel: reason => {
        streamState.cancelled = true;
        streamState.abortController.abort(reason);
      },
    });

    let driver: TurnDriverHandle | null = null;

    let sessionLogTracker: import('./run_tracker').AgentRunTracker | null = null;

    let turnPersistFinalized = false;
    const notifyRunStatus = () => {
      const run = driver?.getRunTracker().getRun();
      if (!run) return;
      target.send('chat:run-status', {
        runId: run.id,
        status: run.status,
        threadId: run.threadId,
        timestamp: run.updatedAt,
      } satisfies RunStatusEvent);
    };

    try {

      const turnStartWorkspace =
        options.workspaceSelection !== undefined
          ? options.workspaceSelection
          : resolveThreadWorkspaceSelectionSnapshot(options.threadId);
      const threadView = options.threadId ? rebuildThreadViewFromEvents(options.threadId) : null;
      const incomingUiMessages = options.messages
        .map(asChatUiMessage)
        .filter((message): message is NonNullable<typeof message> => message !== null);
      const allIncomingAreUi =
        options.messages.length > 0 && incomingUiMessages.length === options.messages.length;
      const reconciledUiMessages =
        allIncomingAreUi &&
        threadView &&
        threadView.messages.length > 0 &&
        !options.runConfig?.adoptRunId &&
        options.runConfig?.metadata?.continuation !== true
          ? reconcileIncomingUiMessages(incomingUiMessages, threadView.messages)
          : incomingUiMessages;
      const didReconcile = allIncomingAreUi && reconciledUiMessages !== incomingUiMessages;
      const slicedUi =
        allIncomingAreUi && threadView?.compaction
          ? selectMessagesForCompaction(reconciledUiMessages, threadView.compaction)
          : undefined;
      const activeUiForBoundaries = slicedUi
        ? slicedUi.messages
        : allIncomingAreUi
          ? reconciledUiMessages
          : threadView
            ? selectMessagesForCompaction(threadView.messages, threadView.compaction).messages
            : [];
      const initialModelMessageIds = await mapUiMessagesToModelIds(
        activeUiForBoundaries,
        allIncomingAreUi
      );
      const effectiveMessages = slicedUi
        ? slicedUi.messages
        : didReconcile
          ? reconciledUiMessages
          : undefined;
      const turnOptions: ChatTurnOptions = {
        ...options,
        ...(effectiveMessages ? { messages: effectiveMessages } : {}),
        ...(threadView?.compaction?.summary
          ? { compactionSummary: threadView.compaction.summary }
          : {}),
        workspaceSelection: turnStartWorkspace,
      };
      const preparedTurn = await turnPreparer.prepareChatTurn(turnOptions);
      streamState.abortController.signal.throwIfAborted();

      if (preparedTurn.usedSkills.length > 0) {
        uiChunkEmitter.emitSkillUsage({
          mode: preparedTurn.skillMode,
          skills: preparedTurn.usedSkills.map(skill => ({
            id: skill.id,
            name: skill.name,
            ...(skill.description ? { description: skill.description } : {}),
          })),
        });
      }

      const approvalPolicy = parseApprovalPolicy(options.approvalPolicy);
      if (preparedTurn.enableTools && !approvalPolicy && !preparedTurn.requireApproval) {

        chatStreamingLogger.event({
          level: 'warn',
          event: 'chat.stream.approval_policy',
          outcome: 'degraded',
          entity: { thread_id: options.threadId || null },
          message:
            'Tool-enabled turn started without an explicit approval policy; legacy defaults may auto-run workspace writes.',
          data: {
            hint: 'The composer should send approvalPolicy (ChatInput approvalPolicy prop).',
          },
        });
      }

      const streamHistory = preparedTurn.history;
      const streamPrompt = preparedTurn.prompt;

      const plan = assembleExecutionPlan({
        options: turnOptions,
        preparedTurn,
        transport: 'stream',
        workspaceSelection: turnStartWorkspace,
      });

      const runTracker = createAgentRunTracker(
        planToRunTrackerParams(plan, {
          input: {
            ...(preparedTurn.prompt.trim() ? { prompt: preparedTurn.prompt } : {}),
            messages: preparedTurn.finalMessages,
          },
          working: {
            accumulatedText: '',
            pendingApprovalIds: [],
            lastStepIndex: 0,
          },
          metadataExtras: { assistantMessageId: uiChunkEmitter.messageId },
        })
      );
      streamState.runId = runTracker.id;
      execution.setRunId(runTracker.id);
      sessionLogTracker = runTracker;

      // A caller that sends without message ids (a wake, a scheduled turn) still
      // accepted input, so synthesise the id from the run. A resumed or retried
      // turn replays an input that already has a fact: recording another one
      // would move the replay tail onto this attempt and strand its own retry.
      const userTurnInput = pickUserTurnMessage(options);
      const idLessInput =
        userTurnInput === undefined && !plan.adoptRunId
          ? pickIdLessSendInput(options, runTracker.id)
          : undefined;
      const userTurnMessage = userTurnInput ? asChatUiMessage(userTurnInput.message) : null;
      const acceptedInput =
        userTurnInput && userTurnMessage
          ? { messageId: userTurnInput.messageId, message: userTurnMessage }
          : idLessInput;
      recordSessionEvents(
        options.threadId ?? '',
        turnFactsToEvents({
          ...(acceptedInput ? { input: acceptedInput } : {}),
          started: { runId: runTracker.id, kind: plan.kind },
        })
      );

      const harness = selectTurnHarness(plan, streamHistory);

      if (!preparedTurn.prompt.trim() && options.runConfig?.metadata?.continuation !== true) {
        throw new Error('No user prompt provided for streaming');
      }

      getCompanion().beginThinking(companionThinkingKey);

      let progressTimer: ReturnType<typeof setTimeout> | null = null;
      let progressPending = false;
      const persistTurnProgress = () => {
        if (!options.threadId || turnPersistFinalized) return;
        progressPending = true;
        if (progressTimer) return;
        progressTimer = setTimeout(() => {
          progressTimer = null;
          if (!progressPending || turnPersistFinalized) return;
          progressPending = false;
          void uiChunkEmitter.buildPersistedMessage().then(persisted => {

            if (!persisted || turnPersistFinalized) return;
            return persistAssistantTurnMessage(
              deps.conversation,
              options.threadId as string,
              persisted,
              'stream-progress',
              // The live tracker, not the entry tracker: a handoff re-keys the
              // run, and the progress copy must carry the id of the segment
              // writing it so the dead-chain exclusion drops it with the run.
              { runId: activeDriver.getRunTracker().id }
            );
          });
        }, 300);
      };
      const activeDriver = createTurnDriver(
        {
          harness,
          runTracker,
          streamHistory,
          streamPrompt,
          workspaceSelectionBox: { selection: plan.workspaceSelection },
        },
        {
          target,
          plan,
          streamState,
          uiChunkEmitter,
          notifyRunStatus,
          drainSteerMessages: () => coordinator.takeSteerMessages(senderId),
          onToolActivity: persistTurnProgress,
          onRunIdChanged: runId => execution.setRunId(runId),
          onCompacted: checkpoint => {
            if (!options.threadId) return;
            const mappedAnchor =
              checkpoint.firstKeptInitialIndex >= 0
                ? initialModelMessageIds[checkpoint.firstKeptInitialIndex]
                : undefined;
            const firstKeptMessageId = mappedAnchor ?? acceptedInput?.messageId;
            recordSessionEvents(options.threadId, [
              compactionCheckpointToEvent({
                runId: activeDriver.getRunTracker().id,
                summary: checkpoint.summary,
                ...(firstKeptMessageId ? { firstKeptMessageId } : {}),
                omittedCount: checkpoint.omittedCount,
                keptCount: checkpoint.keptCount,
                compactedAt: checkpoint.compactedAt,
              }),
            ]);
          },
          registerChildRunAlias: coordinator.registerChildRunAlias,
        }
      );
      driver = activeDriver;

      const streamResult = await activeDriver.run();

      if (!streamResult) {
        throw new Error('Unreachable: stream loop produced no result');
      }

      if (streamResult.outcome !== 'cancelled') {
        deps.usage.recordUsageEvent({
          threadId: options.threadId,
          messageId: uiChunkEmitter.messageId,
          providerType: options.providerType,
          model: options.model,
          usage: streamResult.usage,
          source: 'chat.stream',
          metadata: {
            awaitingApproval: false,
            contextTokens: preparedTurn.report.totalEstimatedTokens,
            ...(activeDriver.getBatchCount() > 0
              ? { autonomousBatches: activeDriver.getBatchCount() + 1 }
              : {}),
          },
        });

        uiChunkEmitter.emitTokenUsage({
          ...(streamResult.usage ?? {}),
          ...(typeof streamResult.lastStepInputTokens === 'number'
            ? { lastStepInputTokens: streamResult.lastStepInputTokens }
            : {}),
          maxInputTokens: preparedTurn.maxInputTokens,
          maxOutputTokens: preparedTurn.maxOutputTokens,
          model: options.model,
          providerType: options.providerType,
          ...(options.providerId ? { providerId: options.providerId } : {}),
          ...(streamResult.perf ?? {}),
          contextComposition: summarizeContextComposition({
            report: preparedTurn.report,
            toolSchemaTokens: streamResult.toolSchemaTokens ?? null,
          }),
        });
      }

      const finalResponse = activeDriver.getAccumulatedResponse() || streamResult.response;
      const finalRunTracker = activeDriver.getRunTracker();

      const lastFacts = activeDriver.getLastFacts();

      let settledMessageRef: Awaited<
        ReturnType<typeof uiChunkEmitter.buildPersistedMessage>
      > = undefined;
      if (options.threadId) {

        uiChunkEmitter.settleParts();
        const settledMessage = (await uiChunkEmitter.buildPersistedMessage()) ?? {
          id: uiChunkEmitter.messageId,
          role: 'assistant' as const,
          parts: [],
        };
        settledMessageRef = settledMessage;
        turnPersistFinalized = true;
        await persistAssistantTurnMessage(
          deps.conversation,
          options.threadId,
          settledMessage,
          'stream',
          { runId: finalRunTracker.id }
        );
      }
      uiChunkEmitter.finish();

      finalizeTurn({
        tracker: finalRunTracker,
        outcome: streamResult.outcome,
        text: finalResponse,
        ...(lastFacts.usage ? { usage: lastFacts.usage } : {}),
        ...(options.threadId ? { threadId: options.threadId } : {}),
        transport: 'stream',
        ...(settledMessageRef
          ? { committed: { messageId: settledMessageRef.id, message: settledMessageRef as never } }
          : {}),
        notify: notifyRunStatus,
      });
      return {
        success: true,
        awaitingApproval: false,
        ...(finalResponse ? { text: finalResponse } : {}),
        stopped: streamState.stoppedByUser,
        runId: finalRunTracker.id,
      };
    } catch (error: unknown) {
      if (streamState.cancelled) {
        if (coordinator.peekStream(senderId) === streamState) uiChunkEmitter.abort();
        const cancelledTracker = driver?.getRunTracker() ?? sessionLogTracker;
        let abortedMessage:
          | { id: string; role: 'assistant'; parts: [] }
          | Awaited<ReturnType<typeof uiChunkEmitter.buildPersistedMessage>>
          | undefined;
        if (options.threadId && cancelledTracker) {
          turnPersistFinalized = true;
          const persistedAbort = (await uiChunkEmitter.buildPersistedMessage()) ?? {
            id: uiChunkEmitter.messageId,
            role: 'assistant' as const,
            parts: [],
          };
          abortedMessage = persistedAbort;
          await persistAssistantTurnMessage(
            deps.conversation,
            options.threadId,
            persistedAbort,
            'stream-abort',
            { runId: cancelledTracker.id }
          );
        }
        if (cancelledTracker) {

          const rowStatus = cancelledTracker.getRun().status;
          finalizeTurnCancelled({
            tracker: cancelledTracker,
            ...(abortedMessage
              ? { committed: { messageId: abortedMessage.id, message: abortedMessage as never } }
              : {}),
            ...(options.threadId ? { threadId: options.threadId } : {}),
            transport: 'stream-abort',
            ...(rowStatus !== 'running' ? { keepRowStatus: rowStatus } : {}),
            notify: notifyRunStatus,
          });
        }
        return { success: true, stopped: streamState.stoppedByUser };
      }

      const message = getStreamErrorMessage(error);
      chatStreamingLogger.event({
        level: 'error',
        event: 'chat.stream',
        outcome: 'failed',
        message: 'Stream failed',
        error,
        data: {
          thread_id: options.threadId || null,
          provider_type: options.providerType,
          model: options.model,
          user_facing_error: message,
        },
      });

      const failedTracker = driver?.getRunTracker() ?? sessionLogTracker;
      if (failedTracker) {
        const retry = runFailureFromError(error, message);
        finalizeTurnFailure({
          tracker: failedTracker,
          failure: {
            status: 'failed',
            errorText: message,
            ...(retry.code ? { code: retry.code } : {}),
            ...(typeof retry.retryable === 'boolean' ? { retryable: retry.retryable } : {}),
          },

          ...(typeof retry.text === 'string' && retry.text.length > 0
            ? { text: retry.text }
            : {}),
          ...(options.threadId ? { threadId: options.threadId } : {}),
          transport: 'stream',
          skipRow: failedTracker.getRun().status !== 'running',
          loudGuard: true,
          notify: notifyRunStatus,
        });
      }
      uiChunkEmitter.error(message);
      return {
        success: false,
        error: message,
        ...(failedTracker ? { runId: failedTracker.id } : {}),
      };
    } finally {
      getCompanion().clearConversationPreview();
      getCompanion().endThinking(companionThinkingKey);
      if (driver?.hasToolCalls() && !streamState.cancelled) {
        const threadLabel = options.threadId ? deps.getThreadTitle?.(options.threadId) : undefined;
        getCompanion().notifyReplyComplete(threadLabel);
      }
      if (coordinator.peekStream(senderId) === streamState && options.threadId) {
        coordinator.untrackThreadStream(options.threadId, senderId);
      }
      coordinator.unregisterStream(senderId, streamState);
      execution.dispose();
      release();
    }
  };

  return {
    getModels: streamingModels.getModels,
    isProviderConfigured: streamingModels.isProviderConfigured,
    stream,
    stopStream: coordinator.stopStream,
  };
};
