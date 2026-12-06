import fs from 'node:fs';
import path from 'node:path';
import type { PlatformAdapter } from '@iki/core/types/im';
import { getAppConfig } from '@iki/harness/config';
import { getMcpManager } from '@iki/harness/mcp';
import type { ThreadMailboxChatPort } from '@iki/harness/thread_session/mailbox';
import type { ChatTransportMessage } from '@iki/harness/thread_session/types';
import { getBuiltinToolNames } from '@iki/harness/tools';
import {
  createDefaultPlatformRegistry,
  createDefaultPolicyResolver,
  createGroupHistoryBuffer,
  createIdentityStore,
  createImGateway,
  listPlatformInstances,
  savePlatformInstance,
  type PlatformInstanceConfig,
  type PlatformRegistry,
} from '@iki/im';
import {
  normalizePersonality,
  PERSONA_FILENAME,
  readPersonaMarkdown,
} from '@iki/system-prompt';
import {
  buildGatewayResumeArgv,
  type RexProgramResumeController,
  type RexProgramStatusController,
} from './rex_protocol';

export interface RunConnectPlatformOptions {
  readonly platform: string;
  readonly options?: Record<string, string | boolean>;
  readonly registry?: PlatformRegistry;
  readonly programStatus?: RexProgramStatusController;
}

export interface RunGatewayOptions {
  readonly chat: ThreadMailboxChatPort & {
    listMessages: (threadId: string) => ChatTransportMessage[];
  };
  readonly dataDir: string;
  readonly providerType: string;
  readonly providerId?: string;
  readonly model: string;
  readonly workspace: string;
  readonly personality?: string;
  readonly welcomeInstanceId?: string;
  readonly registry?: PlatformRegistry;
  readonly resumeController?: RexProgramResumeController;
  readonly programStatus?: RexProgramStatusController;
}

/**
 * Platform-agnostic IM onboarding command (`iki connect <platform>`).
 * Delegates platform-specific setup (QR code, token prompt, OAuth) to the registered PlatformProvider.
 */
export const runConnectPlatformCommand = async (
  opts: RunConnectPlatformOptions
): Promise<PlatformInstanceConfig | null> => {
  const registry = opts.registry ?? createDefaultPlatformRegistry();
  const provider = registry.resolve(opts.platform);
  if (!provider) {
    const supported = registry
      .list()
      .map(p => `${p.kind}${p.aliases?.length ? ` (${p.aliases.join(', ')})` : ''}`)
      .join(', ');
    console.error(`Unknown IM platform "${opts.platform}". Supported platforms: ${supported}`);
    return null;
  }

  const abortController = new AbortController();
  const onSigInt = () => abortController.abort();
  process.once('SIGINT', onSigInt);

  try {
    opts.programStatus?.blocked('auth', `Connect ${opts.platform} bot`);
    const instance = await provider.connect({
      requestedName: opts.platform,
      ...(opts.options ? { options: opts.options } : {}),
      print: line => console.log(line),
      printError: line => console.error(line),
      signal: abortController.signal,
    });
    if (!instance) return null;

    savePlatformInstance(instance);

    if (instance.ownerExternalId) {
      createIdentityStore().linkAccount({
        instanceId: instance.instanceId,
        senderId: instance.ownerExternalId,
        principalId: 'owner',
        isOwner: true,
      });
    }
    return instance;
  } finally {
    opts.programStatus?.clear();
    process.off('SIGINT', onSigInt);
  }
};

/**
 * Platform-agnostic local IM gateway (`iki gateway`).
 * Dynamically loads every enabled instance across all registered IM platforms.
 */
export const runGatewayCommand = async (options: RunGatewayOptions): Promise<number> => {
  const registry = options.registry ?? createDefaultPlatformRegistry();
  const instances = listPlatformInstances().filter(inst => inst.enabled);
  if (instances.length === 0) {
    const first = registry.list()[0]?.kind ?? 'feishu';
    console.error(
      `No IM platforms configured yet.\n` +
        `Run \`iki connect ${first}\` to set up and connect your first IM bot.`
    );
    return 1;
  }

  const identityStore = createIdentityStore();
  for (const inst of instances) {
    if (inst.ownerExternalId) {
      identityStore.linkAccount({
        instanceId: inst.instanceId,
        senderId: inst.ownerExternalId,
        principalId: 'owner',
        isOwner: true,
      });
    }
  }

  const mcpServers = getMcpManager()
    .listServers()
    .filter(s => s.enabled)
    .map(s => ({ id: s.id, scope: 'owner_only' as const }));

  const allowedGroups = instances.flatMap(inst =>
    (inst.allowedGroups ?? []).map(groupId => `${inst.instanceId}:${groupId}`)
  );

  const imConfig = getAppConfig().im;
  const resolvedPersonality =
    normalizePersonality(options.personality) ?? imConfig.defaultPersonality;
  const builtinTools = getBuiltinToolNames();
  const policyResolver = createDefaultPolicyResolver({
    ownerTools: builtinTools,
    memberTools: [],
    mcpServers,
    allowedGroups,
    allowOwnerInAnyGroup: true,
    ownerWorkspacePath: options.workspace,
    defaultPersonality: resolvedPersonality,
  });

  const gateway = createImGateway({
    chat: options.chat,
    listMessages: threadId => options.chat.listMessages(threadId),
    policyResolver,
    identityStore,
    groupHistoryBuffer: createGroupHistoryBuffer({ maxPerRoute: imConfig.groupHistoryLimit }),
    accessGateConfig: {
      ignoreBots: imConfig.ignoreBots,
      requireMentionInGroups: imConfig.requireMentionInGroups,
      groupMaxTriggersPerWindow: imConfig.groupMaxTriggersPerWindow,
      groupWindowMs: imConfig.groupWindowMs,
      groupCooldownMs: imConfig.groupCooldownMs,
    },
    groupIsolation: imConfig.groupIsolation,
    busyPolicy: imConfig.busyPolicy,
    maxConcurrentTurns: imConfig.maxConcurrentTurns,
    onActivity: line => console.log(line),
    defaultModel: {
      providerType: options.providerType,
      ...(options.providerId ? { providerId: options.providerId } : {}),
      model: options.model,
    },
    acquireLock: true,
    lockOwner: 'iki-gateway',
  });

  const connectedBots: Array<{
    instanceId: string;
    platform: string;
    botName: string;
    botId: string;
    streaming: string;
  }> = [];
  const registeredAdapters: Array<{ config: PlatformInstanceConfig; adapter: PlatformAdapter }> = [];
  for (const inst of instances) {
    const provider = registry.resolve(inst.platform);
    if (!provider) {
      console.error(
        `[gateway] Skipping instance "${inst.instanceId}": no provider registered for "${inst.platform}".`
      );
      continue;
    }
    const adapter = provider.createAdapter(inst, {
      onConnected: ({ platform, botName, botId }) => {
        connectedBots.push({
          instanceId: inst.instanceId,
          platform,
          botName: botName || inst.instanceId,
          botId: botId || inst.instanceId,
          streaming: adapter.capabilities.streaming,
        });
        console.log(
          `[gateway] Connected ${platform} bot "${botName || inst.instanceId}" (${botId || inst.instanceId})`
        );
      },
    });
    gateway.registerAdapter(adapter);
    registeredAdapters.push({ config: inst, adapter });
  }

  if (registeredAdapters.length === 0) {
    console.error('[gateway] No runnable IM adapters were loaded.');
    return 1;
  }

  await gateway.start();

  const personaPath = path.join(options.dataDir, PERSONA_FILENAME);
  const hasPersonaFile = fs.existsSync(personaPath);
  const personaText = readPersonaMarkdown(options.dataDir);
  const personaFirstLine =
    personaText.split('\n').map(l => l.trim()).find(Boolean) ?? 'You are iKi.';
  const personaPreview =
    personaFirstLine.length > 64 ? `${personaFirstLine.slice(0, 64)}…` : personaFirstLine;
  const linkedOwners = identityStore.listLinkedAccounts('owner');
  const savedSessions = gateway.sessionRouter.listAccessibleSessions({ id: 'owner', isOwner: true });

  console.log('');
  console.log('=== iKi Personal Agent Gateway ===');
  console.log(
    `  Model:      ${options.providerType}/${options.model}${options.providerId ? ` (provider: ${options.providerId})` : ''}`
  );
  console.log(`  Workspace:  ${options.workspace}`);
  console.log(
    `  Persona:    ${hasPersonaFile ? personaPath : 'default'} ("${personaPreview}")`
  );
  console.log(`  Style:      ${resolvedPersonality} (via @iki/system-prompt)`);
  console.log(
    `  Tools/MCP:  ${builtinTools.length} built-in [${builtinTools.join(', ')}] | ${mcpServers.length} MCP (${mcpServers.length} owner_only)`
  );
  console.log(
    `  Owners:     ${linkedOwners.length > 0 ? linkedOwners.join(', ') : '(none — use /pair)'}`
  );
  console.log(
    `  Groups:     ${allowedGroups.length > 0 ? allowedGroups.join(', ') : '(owner-triggered only)'} | Saved sessions: ${savedSessions.length}`
  );
  for (const bot of connectedBots) {
    console.log(
      `  Platform:   [${bot.instanceId}] ${bot.platform} "${bot.botName}" (${bot.botId}, mode: ${bot.streaming})`
    );
  }
  console.log('==================================');

  if (linkedOwners.length === 0) {
    const pair = identityStore.createPairCode({
      principalId: 'owner',
      isOwner: true,
      ttlMs: imConfig.pairCodeTtlMs,
    });
    console.log(
      `\n[gateway] No owner account linked yet. Send this message to your bot to claim ownership:\n` +
        `  /pair ${pair.code}\n`
    );
  }

  if (options.welcomeInstanceId) {
    const target = registeredAdapters.find(r => r.config.instanceId === options.welcomeInstanceId);
    if (target?.config.ownerExternalId && target.adapter.capabilities.proactiveSend) {
      await target.adapter
        .send(
          {
            platform: target.adapter.platform,
            instanceId: target.config.instanceId,
            chatType: 'private',
            chatId: target.config.ownerExternalId,
          },
          {
            text: `Hi! iKi is now connected (${options.model}, home: \`${options.workspace}\`). Send me a message to get started.`,
          }
        )
        .catch((): void => undefined);
    }
  }

  console.log(
    `[gateway] Running (${options.providerType}/${options.model}, workspace: ${options.workspace}). Press Ctrl+C to stop.`
  );

  options.resumeController?.report({
    argv: buildGatewayResumeArgv({
      dataDir: options.dataDir,
      workspace: options.workspace,
      providerType: options.providerType,
      ...(options.providerId ? { providerId: options.providerId } : {}),
      model: options.model,
      ...(options.personality ? { personality: options.personality } : {}),
    }),
    cwd: options.workspace,
  });
  if (linkedOwners.length === 0) {
    options.programStatus?.blocked('auth', 'Send /pair code to claim IM gateway');
  } else {
    options.programStatus?.idle('IM gateway running');
  }

  let shutdownSignal: NodeJS.Signals = 'SIGINT';
  await new Promise<void>(resolve => {
    const shutdown = (signal: NodeJS.Signals) => {
      shutdownSignal = signal;
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      resolve();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

  if (shutdownSignal === 'SIGINT') {
    options.resumeController?.clear();
  }
  options.programStatus?.clear();
  console.log('\n[gateway] Shutting down...');
  await gateway.stop();
  return 0;
};
