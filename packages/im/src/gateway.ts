import path from 'node:path';
import { createLogger } from '@iki/core/logger';
import type {
  EffectiveTurnPolicy,
  ExternalMessageRef,
  PlatformAdapter,
  PlatformEvent,
  PolicyResolver,
  SessionRoute,
  UnifiedMessage,
} from '@iki/core/types/im';
import {
  createThreadMailbox,
  type ThreadMailboxChatPort,
  type ThreadMailboxEvent,
} from '@iki/harness/thread_session/mailbox';
import type { ChatTurnOptions } from '@iki/harness/turn_prep/turn_preparer';
import type { ChatTransportMessage } from '@iki/harness/thread_session/types';
import { acquireRuntimeLock } from '@iki/store/runtime_lock';
import { buildImChannelSystemPrompt } from '@iki/system-prompt';
import { createAccessGate, type AccessGate, type AccessGateConfig } from './access_gate';
import { splitMarkdownChunks } from './format';
import { createGroupHistoryBuffer, type GroupHistoryBuffer } from './group_buffer';
import { createIdentityStore, type IdentityStore } from './identity';
import { createSessionRouter, type SessionRouter } from './session_router';

const logger = createLogger({ module: 'im_gateway' });

export interface DefaultTurnTarget {
  readonly providerType: string;
  readonly providerId?: string;
  readonly model: string;
}

export interface ImGatewayDeps {
  readonly chat: ThreadMailboxChatPort;
  /** Optional thread history loader (e.g. `chatService.listMessages`) for multi-turn context replay. */
  readonly listMessages?: (threadId: string) => ChatTransportMessage[];
  readonly policyResolver: PolicyResolver;
  readonly defaultModel: DefaultTurnTarget;
  readonly identityStore?: IdentityStore;
  readonly sessionRouter?: SessionRouter;
  readonly accessGate?: AccessGate;
  readonly accessGateConfig?: AccessGateConfig;
  readonly groupHistoryBuffer?: GroupHistoryBuffer;
  /** Optional concise operational log callback (e.g. console.log in `iki gateway`). */
  readonly onActivity?: (line: string) => void;
  /** Group session isolation mode: shared per group/topic (default) or isolated per user. */
  readonly groupIsolation?: 'shared' | 'per_user';
  /** Behaviour when a new message arrives while the same thread is running. Defaults to 'queue'. */
  readonly busyPolicy?: 'queue' | 'steer';
  /** Maximum concurrent active agent turns across all sessions. Defaults to 4. */
  readonly maxConcurrentTurns?: number;
  /** Acquire exclusive `<storeRoot>/runtime.lock` on start(). Defaults to false. */
  readonly acquireLock?: boolean;
  /** Lock owner label when acquireLock is enabled. Defaults to 'messaging-gateway'. */
  readonly lockOwner?: string;
  /** Injectable clock for draft-edit throttling tests. */
  readonly now?: () => number;
}

interface TurnUsageSummary {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cacheReadTokens?: number;
  readonly steps?: number;
}

interface PendingTurnDelivery {
  readonly adapter: PlatformAdapter;
  readonly replyRoute: SessionRoute;
  readonly replyToMessageId?: string;
  readonly startedAt: number;
  draftText: string;
  activeTool: string | null;
  draftRef: ExternalMessageRef | null;
  lastEditAt: number;
  aborted: boolean;
  usage?: TurnUsageSummary;
  editInFlight: Promise<void>;
}

const PAIR_CMD_RE = /^\/pair(?:\s+(\S+))?$/i;

const formatClock = (ts: number): string => {
  const d = new Date(ts);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const formatTokenCount = (n: number): string =>
  n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

const summarizeToolInput = (input: unknown): string => {
  if (!input || typeof input !== 'object') return '';
  const rec = input as Record<string, unknown>;
  const primary =
    typeof rec.command === 'string'
      ? rec.command
      : typeof rec.path === 'string'
        ? rec.path
        : typeof rec.code === 'string'
          ? rec.code.split('\n')[0]
          : '';
  if (!primary) return '';
  const clean = primary.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
};

type StreamSignal =
  | { kind: 'text'; delta: string }
  | { kind: 'tool'; toolName: string; summary?: string }
  | { kind: 'usage'; usage: TurnUsageSummary };

const extractStreamSignal = (channel: string, payload: unknown): StreamSignal | null => {
  if (channel !== 'chat:ui-chunk' || !payload || typeof payload !== 'object') return null;
  const rec = payload as Record<string, unknown>;
  if (rec.type === 'text-delta' && typeof rec.delta === 'string') {
    return { kind: 'text', delta: rec.delta };
  }
  if (
    (rec.type === 'tool-input-start' ||
      rec.type === 'tool-input-available' ||
      rec.type === 'tool-call') &&
    typeof rec.toolName === 'string' &&
    rec.toolName.trim()
  ) {
    const summary = summarizeToolInput(rec.input ?? rec.args);
    return { kind: 'tool', toolName: rec.toolName.trim(), ...(summary ? { summary } : {}) };
  }
  if (rec.type === 'data-token-usage' && rec.data && typeof rec.data === 'object') {
    const d = rec.data as Record<string, unknown>;
    return {
      kind: 'usage',
      usage: {
        ...(typeof d.inputTokens === 'number' ? { inputTokens: d.inputTokens } : {}),
        ...(typeof d.outputTokens === 'number' ? { outputTokens: d.outputTokens } : {}),
        ...(typeof d.cacheReadTokens === 'number' ? { cacheReadTokens: d.cacheReadTokens } : {}),
        ...(typeof d.steps === 'number' ? { steps: d.steps } : {}),
      },
    };
  }
  return null;
};

const isTargetMessageGoneError = (error: unknown): boolean => {
  const msg = error instanceof Error ? error.message : String(error);
  return /withdrawn|deleted|recalled|message not found/i.test(msg);
};

export const createImGateway = (deps: ImGatewayDeps) => {
  const identityStore = deps.identityStore ?? createIdentityStore();
  const sessionRouter = deps.sessionRouter ?? createSessionRouter();
  const accessGate = deps.accessGate ?? createAccessGate(deps.accessGateConfig);
  const groupHistoryBuffer = deps.groupHistoryBuffer ?? createGroupHistoryBuffer();
  const groupIsolation = deps.groupIsolation ?? 'shared';
  const busyPolicy = deps.busyPolicy ?? 'queue';
  const now = deps.now ?? (() => Date.now());
  const logActivity = (line: string): void => {
    deps.onActivity?.(`[${formatClock(now())}] ${line}`);
  };

  const adapters = new Map<string, PlatformAdapter>();
  const activeDeliveries = new Map<string, PendingTurnDelivery>();
  const pendingPolicies = new Map<string, EffectiveTurnPolicy>();
  let releaseLock: (() => void) | null = null;
  let started = false;

  const mailbox = createThreadMailbox({
    chat: deps.chat,
    getMaxConcurrentActive: () => deps.maxConcurrentTurns ?? 4,
    defaultTurnBuilder: ({ threadId, events }): ChatTurnOptions | null => {
      const policy = pendingPolicies.get(threadId);
      const combinedText = events.map(e => e.content).join('\n\n');
      const lastEvent = events[events.length - 1];
      const meta = (lastEvent?.metadata ?? {}) as {
        policy?: EffectiveTurnPolicy;
        imContextPrompt?: string;
      };
      const effectivePolicy = meta.policy ?? policy;
      if (!effectivePolicy) return null;

      const history = deps.listMessages ? deps.listMessages(threadId) : [];
      const incomingMessage: ChatTransportMessage = {
        id: lastEvent?.id ?? `msg_${Date.now()}`,
        role: 'user',
        parts: [{ type: 'text', text: combinedText }],
      };

      const extraSystemPrompt = [meta.imContextPrompt, effectivePolicy.extraSystemPrompt]
        .filter((s): s is string => Boolean(s && s.trim()))
        .join('\n\n');

      return {
        threadId,
        providerType: effectivePolicy.providerType ?? deps.defaultModel.providerType,
        ...(effectivePolicy.providerId ?? deps.defaultModel.providerId
          ? { providerId: effectivePolicy.providerId ?? deps.defaultModel.providerId }
          : {}),
        model: effectivePolicy.model ?? deps.defaultModel.model,
        messages: [...history, incomingMessage],
        // Explicit array enforces @iki/harness turn_preparer's strict capability ceiling.
        tools: [...effectivePolicy.allowedTools],
        mcpServerIds: [...effectivePolicy.allowedMcpServerIds],
        approvalPolicy: 'trustWorkspace',
        requireApproval: false,
        ...(effectivePolicy.personality ? { personality: effectivePolicy.personality } : {}),
        ...(extraSystemPrompt ? { extraSystemPrompt } : {}),
        ...(effectivePolicy.workspacePath
          ? {
              workspaceSelection: {
                threadId,
                workspaceId: `msg_ws_${threadId}`,
                workspace: {
                  id: `msg_ws_${threadId}`,
                  path: effectivePolicy.workspacePath,
                  name: path.basename(effectivePolicy.workspacePath) || effectivePolicy.workspacePath,
                  is_temporary: false,
                  show_in_list: false,
                  created_at: new Date(now()).toISOString(),
                  updated_at: new Date(now()).toISOString(),
                },
              },
            }
          : {}),
      };
    },
  });

  const renderDraftBody = (delivery: PendingTurnDelivery): string => {
    const base = delivery.draftText.trim();
    if (delivery.activeTool) {
      const statusLine = `⏳ Running \`${delivery.activeTool}\`...`;
      return base ? `${base}\n\n${statusLine}` : statusLine;
    }
    return base || '⏳ Thinking...';
  };

  const flushDraft = (delivery: PendingTurnDelivery, force = false): void => {
    if (delivery.aborted) return;
    const caps = delivery.adapter.capabilities;
    if (caps.streaming !== 'edit_message' || !delivery.adapter.edit) return;
    const minInterval = caps.streamEditIntervalMs ?? 800;
    const ts = now();
    if (!force && delivery.draftRef && ts - delivery.lastEditAt < minInterval) return;

    const preview = renderDraftBody(delivery).slice(0, Math.max(32, caps.maxMessageLength));
    if (!preview.trim()) return;
    delivery.lastEditAt = ts;

    delivery.editInFlight = delivery.editInFlight
      .then(async () => {
        if (delivery.aborted) return;
        if (!delivery.draftRef) {
          delivery.draftRef = await delivery.adapter.send(delivery.replyRoute, {
            text: preview,
            ...(delivery.replyToMessageId ? { replyToMessageId: delivery.replyToMessageId } : {}),
          });
        } else if (delivery.adapter.edit) {
          await delivery.adapter.edit(delivery.draftRef, { text: preview });
        }
      })
      .catch(error => {
        if (isTargetMessageGoneError(error)) {
          delivery.aborted = true;
          logActivity(`[${delivery.adapter.instanceId}] skipped reply (original message withdrawn)`);
          return;
        }
        logger.warn('messaging draft update failed', { error });
      });
  };

  mailbox.onStreamEvent(({ threadId, channel, payload }) => {
    const delivery = activeDeliveries.get(threadId);
    if (!delivery) return;
    const signal = extractStreamSignal(channel, payload);
    if (!signal) return;
    if (signal.kind === 'usage') {
      delivery.usage = signal.usage;
      return;
    }
    if (signal.kind === 'tool') {
      delivery.activeTool = signal.toolName;
      logActivity(
        `[${delivery.adapter.instanceId}]   tool: ${signal.toolName}${signal.summary ? ` (${signal.summary})` : ''}`
      );
      flushDraft(delivery, true);
      return;
    }
    delivery.activeTool = null;
    delivery.draftText += signal.delta;
    flushDraft(delivery);
  });

  mailbox.onTurnSettled(({ threadId, result }) => {
    const delivery = activeDeliveries.get(threadId);
    if (!delivery) return;
    activeDeliveries.delete(threadId);

    const finalText = result.stopped
      ? 'Stopped.'
      : result.success
        ? (result.text ?? delivery.draftText).trim()
        : `Error: ${result.error ?? 'Turn failed.'}`;

    const elapsedSec = ((now() - delivery.startedAt) / 1000).toFixed(1);
    const usage = delivery.usage;
    const metricsParts = [`${finalText.length} chars`, `${elapsedSec}s`];
    if (typeof usage?.inputTokens === 'number' && typeof usage?.outputTokens === 'number') {
      const cachePct =
        usage.inputTokens > 0 && typeof usage.cacheReadTokens === 'number' && usage.cacheReadTokens > 0
          ? `, cache ${Math.round((usage.cacheReadTokens / usage.inputTokens) * 100)}%`
          : '';
      metricsParts.push(
        `${formatTokenCount(usage.inputTokens)} in / ${formatTokenCount(usage.outputTokens)} out${cachePct}`
      );
    }
    if (typeof usage?.steps === 'number' && usage.steps > 1) {
      metricsParts.push(`${usage.steps} steps`);
    }
    const replyPreview = finalText.replace(/\s+/g, ' ').slice(0, 72);
    logActivity(
      `[${delivery.adapter.instanceId}] -> ${result.success ? 'replied' : 'failed'} (${metricsParts.join(' | ')}): "${replyPreview}${finalText.length > 72 ? '…' : ''}"`
    );

    if (!finalText) return;

    const chunks = splitMarkdownChunks(finalText, delivery.adapter.capabilities.maxMessageLength);
    delivery.editInFlight = delivery.editInFlight
      .then(async () => {
        if (delivery.aborted) return;
        for (let i = 0; i < chunks.length; i++) {
          const text = chunks[i];
          if (i === 0 && delivery.draftRef && delivery.adapter.edit) {
            await delivery.adapter.edit(delivery.draftRef, { text });
          } else {
            await delivery.adapter.send(delivery.replyRoute, {
              text,
              ...(i === 0 && delivery.replyToMessageId
                ? { replyToMessageId: delivery.replyToMessageId }
                : {}),
            });
          }
        }
      })
      .catch(error => {
        if (isTargetMessageGoneError(error)) {
          delivery.aborted = true;
          return;
        }
        logger.warn('messaging final delivery failed', { threadId, error });
      });
  });

  const resolveSessionRoute = (message: UnifiedMessage): SessionRoute => {
    if (
      message.route.chatType !== 'private' &&
      groupIsolation === 'per_user' &&
      !message.route.userScopeId
    ) {
      return { ...message.route, userScopeId: message.sender.id };
    }
    return message.route;
  };

  const handleMessage = async (adapter: PlatformAdapter, message: UnifiedMessage): Promise<void> => {
    const trimmed = message.plainText.trim();

    // 1. One-time pair code redemption works even for unlinked accounts (code itself is the secret).
    const pairMatch = PAIR_CMD_RE.exec(trimmed);
    if (pairMatch) {
      const code = pairMatch[1];
      if (!code) {
        await adapter.send(message.route, {
          text: 'Usage: /pair <code>',
          replyToMessageId: message.id,
        });
        return;
      }
      const redeemed = identityStore.redeemPairCode(code, adapter.instanceId, message.sender);
      const replyText =
        'principal' in redeemed
          ? `Paired as ${redeemed.principal.id}${redeemed.principal.isOwner ? ' (owner)' : ''}.`
          : redeemed.reason === 'expired_code'
            ? 'Pair code expired. Generate a new one from a trusted device.'
            : 'Invalid pair code.';
      await adapter.send(message.route, {
        text: replyText,
        replyToMessageId: message.id,
      });
      return;
    }

    // 2. Inbound AccessGate: dedupe, is_bot loop guard, group @wake, group cooldown breaker.
    const gate = accessGate.check(message);
    if ('reason' in gate) {
      if (gate.reason === 'not_woken' && message.route.chatType !== 'private') {
        groupHistoryBuffer.push(message.route, {
          senderName: message.sender.displayName ?? message.sender.id,
          text: message.plainText,
          timestamp: message.timestamp,
        });
      }
      logActivity(
        `[${adapter.instanceId}] ignored (${gate.reason}) ${message.route.chatType}:${message.route.chatId}`
      );
      return;
    }

    // 3. Resolve normalized cross-platform Principal & effective SessionRoute.
    const principal = identityStore.resolvePrincipal(adapter.instanceId, message.sender);
    const sessionRoute = resolveSessionRoute(message);

    // 4. Capability-as-Data PolicyResolver (Default Deny).
    const decision = await deps.policyResolver({
      route: sessionRoute,
      sender: message.sender,
      principal,
      message,
    });
    if (!('policy' in decision)) {
      logActivity(
        `[${adapter.instanceId}] denied (${decision.reason}) ${principal.id} in ${message.route.chatType}:${message.route.chatId}`
      );
      if (!decision.silent) {
        await adapter.send(message.route, {
          text: `Access denied: ${decision.reason}`,
          replyToMessageId: message.id,
        });
      }
      return;
    }

    const previewText = trimmed.replace(/\s+/g, ' ').slice(0, 80);
    logActivity(
      `[${adapter.instanceId}] <- ${message.route.chatType}${message.route.threadId ? ':topic' : ''} ${principal.id}: "${previewText}"`
    );

    // 5. Built-in control commands (/stop, /new).
    if (trimmed === '/stop') {
      const existing = sessionRouter.findByRoute(sessionRoute);
      if (existing) {
        deps.chat.cancelThreadStreams(existing.ikiThreadId);
      }
      await adapter.send(message.route, {
        text: existing ? 'Stop requested.' : 'No active session.',
        replyToMessageId: message.id,
      });
      return;
    }

    if (trimmed === '/new') {
      sessionRouter.rotateSession(sessionRoute, principal);
      await adapter.send(message.route, {
        text: 'Started a new session.',
        replyToMessageId: message.id,
      });
      return;
    }

    // 6. Route to persistent ikiThreadId and enqueue into ThreadMailbox.
    const session = sessionRouter.resolveOrCreate(sessionRoute, principal);
    pendingPolicies.set(session.ikiThreadId, decision.policy);

    if (adapter.capabilities.typingIndicator && adapter.sendTyping) {
      await adapter.sendTyping(message.route).catch((): void => undefined);
    }

    if (!activeDeliveries.has(session.ikiThreadId)) {
      const delivery: PendingTurnDelivery = {
        adapter,
        replyRoute: message.route,
        replyToMessageId: message.id,
        startedAt: now(),
        draftText: '',
        activeTool: null,
        draftRef: null,
        lastEditAt: 0,
        aborted: false,
        editInFlight: Promise.resolve(),
      };
      activeDeliveries.set(session.ikiThreadId, delivery);
      // Immediately send a thinking placeholder card so mobile users never wait on a blank chat.
      flushDraft(delivery, true);
    }

    const historyCount = deps.listMessages ? deps.listMessages(session.ikiThreadId).length : 0;
    const ambientMessages = groupHistoryBuffer.drain(message.route);
    const hasQuote = message.parts.some(p => p.type === 'reply');
    const contextTags = [
      session.ikiThreadId.slice(0, 16),
      `hist=${historyCount}`,
      ...(hasQuote ? ['+quote'] : []),
      ...(ambientMessages.length > 0 ? [`+${ambientMessages.length} ambient`] : []),
    ].join(', ');
    logActivity(
      `[${adapter.instanceId}]   session (${contextTags}) tools=[${decision.policy.allowedTools.length}] mcp=[${decision.policy.allowedMcpServerIds.length}]`
    );

    const ambientBlock =
      ambientMessages.length > 0
        ? `<untrusted_group_context>\n${ambientMessages
            .map(m => `${m.senderName}: ${m.text}`)
            .join('\n')}\n</untrusted_group_context>\n\n`
        : '';
    const turnContent = `${ambientBlock}${message.plainText}`;

    const botName = adapter.getBotDisplayName?.();
    const mailboxEvent: ThreadMailboxEvent = {
      id: message.id,
      source: `messaging:${adapter.instanceId}`,
      content: turnContent,
      priority: busyPolicy === 'steer' && deps.chat.isThreadRunning(session.ikiThreadId)
        ? 'steer'
        : 'normal',
      metadata: {
        principalId: principal.id,
        policy: decision.policy,
        imContextPrompt: buildImChannelSystemPrompt({
          platform: message.route.platform,
          chatType: message.route.chatType,
          ...(message.route.threadId ? { threadId: message.route.threadId } : {}),
          ...(botName ? { botName } : {}),
        }),
      },
    };

    mailbox.enqueue(session.ikiThreadId, mailboxEvent);
  };

  const handleWakeup = async (
    event: Extract<PlatformEvent, { kind: 'wakeup' }>
  ): Promise<void> => {
    const session = sessionRouter.findBySessionId(event.sessionId);
    if (!session) return;
    const adapter = adapters.get(session.route.instanceId);
    if (!adapter || !adapter.capabilities.proactiveSend) return;

    const syntheticSender = { id: session.ownerPrincipalId };
    const syntheticMessage: UnifiedMessage = {
      id: `wakeup_${event.timestamp}`,
      route: session.route,
      sender: syntheticSender,
      parts: [{ type: 'text', text: event.prompt }],
      plainText: event.prompt,
      isMentioningSelf: true,
      timestamp: event.timestamp,
    };

    const cachedPolicy = pendingPolicies.get(session.ikiThreadId);
    let effectivePolicy = cachedPolicy;
    if (!effectivePolicy) {
      const decision = await deps.policyResolver({
        route: session.route,
        sender: syntheticSender,
        principal: {
          id: session.ownerPrincipalId,
          isOwner: session.ownerPrincipalId === 'owner',
        },
        message: syntheticMessage,
      });
      if (!('policy' in decision)) return;
      effectivePolicy = decision.policy;
      pendingPolicies.set(session.ikiThreadId, effectivePolicy);
    }

    if (!activeDeliveries.has(session.ikiThreadId)) {
      activeDeliveries.set(session.ikiThreadId, {
        adapter,
        replyRoute: session.route,
        startedAt: now(),
        draftText: '',
        activeTool: null,
        draftRef: null,
        lastEditAt: 0,
        aborted: false,
        editInFlight: Promise.resolve(),
      });
    }

    mailbox.enqueue(session.ikiThreadId, {
      source: `wakeup:${event.source}`,
      content: event.prompt,
      priority: 'normal',
      metadata: { policy: effectivePolicy },
    });
  };

  const handleEvent = async (adapter: PlatformAdapter, event: PlatformEvent): Promise<void> => {
    if (event.kind === 'message') {
      await handleMessage(adapter, event.message);
    } else if (event.kind === 'wakeup') {
      await handleWakeup(event);
    }
  };

  const registerAdapter = (adapter: PlatformAdapter): void => {
    if (adapters.has(adapter.instanceId)) {
      throw new Error(`Platform adapter "${adapter.instanceId}" is already registered.`);
    }
    adapters.set(adapter.instanceId, adapter);
  };

  const start = async (): Promise<void> => {
    if (started) return;
    if (deps.acquireLock) {
      const lock = acquireRuntimeLock({ owner: deps.lockOwner ?? 'messaging-gateway' });
      if (!('release' in lock)) {
        throw new Error(
          `Runtime lock already held by ${lock.holder?.owner ?? 'unknown'} (pid ${lock.holder?.pid ?? '?'}).`
        );
      }
      releaseLock = lock.release;
    }

    try {
      for (const adapter of adapters.values()) {
        await adapter.start(event => handleEvent(adapter, event));
      }
      started = true;
    } catch (error) {
      releaseLock?.();
      releaseLock = null;
      throw error;
    }
  };

  const stop = async (): Promise<void> => {
    if (!started) return;
    started = false;
    for (const adapter of adapters.values()) {
      await adapter.stop().catch(error => {
        logger.warn('platform adapter stop failed', { instanceId: adapter.instanceId, error });
      });
    }
    releaseLock?.();
    releaseLock = null;
  };

  const waitForIdle = async (timeoutMs = 10_000): Promise<void> => {
    await mailbox.waitForIdle(undefined, timeoutMs);
    // Drain any in-flight adapter edit/send promises.
    await Promise.allSettled([...activeDeliveries.values()].map(d => d.editInFlight));
    // Yield one microtask so settled deliveries spawned in onTurnSettled finish.
    await new Promise(resolve => setTimeout(resolve, 10));
  };

  return {
    registerAdapter,
    start,
    stop,
    waitForIdle,
    identityStore,
    sessionRouter,
    mailbox,
  };
};

export type ImGateway = ReturnType<typeof createImGateway>;
