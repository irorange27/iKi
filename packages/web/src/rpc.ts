import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChatThread } from '@iki/core/types/chat';
import type { ChatUsagePeriod } from '@iki/core/types/chat_usage';
import type { McpServerInput } from '@iki/core/types/mcp';
import type { Provider } from '@iki/core/types/provider';
import type { AppConfig } from '@iki/core/types/config';
import type { EvalExportPayload } from '@iki/core/types/agent_run';
import { applyAppLoggingConfig, createLogger } from '@iki/core/logger';
import { decideToolApproval } from '@iki/core/utils/action_risk';
import { getErrorMessage } from '@iki/core/utils/errors';
import { toPlainData } from '@iki/core/utils/plain_clone';
import { toIsoNow } from '@iki/core/utils/text';
import { getAppConfig } from '@iki/harness/config';
import { normalizeAppConfig } from '@iki/harness/config/normalize';
import { getMcpManager } from '@iki/harness/mcp';
import type { ChatService } from '@iki/harness/thread_session';
import { defaultToolRegistry } from '@iki/harness/tools';
import {
  getSkillFolderPath,
  getSkillRootsForUi,
  listSkills,
  readSkillContent,
} from '@iki/harness/tools/skills';
import {
  ensureWorkspaceForPath,
  getThreadWorkspaceSelection,
  resolveWorkspaceById,
} from '@iki/harness/workspaces/thread_workspace';
import { generateTitle, getToolModel, testToolModelLatency } from '@iki/llm-pi-ai/tool_model';
import * as agentEvalDb from '@iki/store/agent_eval';
import * as agentRunDb from '@iki/store/agent_runs';
import { getStorePath, setConfig } from '@iki/store/database';
import * as promptAppDb from '@iki/store/prompt_apps';
import * as providerDb from '@iki/store/providers';
import * as workspaceDb from '@iki/store/workspaces';
import { listHostDirectories } from './directory_browser';
import type { WebEventHub } from './events';
import { runWebNetworkDiagnostics } from './network_probe';

const rpcLogger = createLogger({ module: 'web_rpc' });

const AGENT_INSTRUCTIONS_FILE = 'IKI.md';
const AGENT_INSTRUCTIONS_TEMPLATE = [
  '# IKI',
  '',
  '<!-- Standing instructions for iKi. Edit this file to guide how iKi should behave in this project. -->',
  '',
  '## Behavior',
  '',
  '- (Add your guidelines here. Keep them concise and actionable.)',
  '',
  '## Boundaries',
  '',
  '- (Add boundaries or rules iKi should follow.)',
  '',
].join('\n');

export interface WebRpcContext {
  readonly dataDir: string;
  readonly chatService: ChatService;
  readonly eventHub: WebEventHub;
  readonly appVersion?: string;
}

export type WebRpcDispatcher = (
  method: string,
  args: unknown[],
  clientId?: number
) => Promise<unknown>;

const readWorkspacePathOption = (value: unknown): string | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = (value as { workspacePath?: unknown }).workspacePath;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
};

const applyMcpConfigSideEffects = async (
  prevConfig: AppConfig,
  nextConfig: AppConfig
): Promise<void> => {
  const manager = getMcpManager();
  const prevEnabled = Boolean(prevConfig.mcp?.enabled);
  const nextEnabled = Boolean(nextConfig.mcp?.enabled);

  if (prevEnabled && !nextEnabled) {
    await manager.disconnectAll();
    return;
  }
  if ((!prevEnabled && nextEnabled && nextConfig.mcp.connectOnStartup) ||
      (prevEnabled && nextEnabled && !prevConfig.mcp.connectOnStartup && nextConfig.mcp.connectOnStartup)) {
    await manager.initialize();
  }
  if (prevEnabled && nextEnabled && prevConfig.mcp.defaultApprovalMode !== nextConfig.mcp.defaultApprovalMode) {
    manager.refreshToolPolicies();
  }
};

export const createWebRpcDispatcher = (ctx: WebRpcContext): WebRpcDispatcher => {
  const mcpManager = getMcpManager();

  return async (method: string, args: unknown[], clientId?: number): Promise<unknown> => {
    const target = ctx.eventHub.getStreamTarget(clientId);

    switch (method) {
      // --- Config ---
      case 'config:get':
        return getAppConfig();
      case 'config:get-runtime-info':
        return { userDataPath: ctx.dataDir, storePath: getStorePath() };
      case 'config:test-network':
        return await runWebNetworkDiagnostics(args[0] as AppConfig['network']);
      case 'config:set': {
        const prev = getAppConfig();
        const normalized = normalizeAppConfig(args[0]);
        setConfig('app_config', normalized);
        applyAppLoggingConfig(normalized);
        const shouldAwaitMcp = Boolean(prev.mcp?.enabled) && !normalized.mcp.enabled;
        const mcpPromise = applyMcpConfigSideEffects(prev, normalized).catch(error => {
          rpcLogger.warn('Failed to apply MCP config update', error);
        });
        if (shouldAwaitMcp) await mcpPromise;
        ctx.eventHub.broadcast('config:updated', normalized);
        return true;
      }

      // --- Providers ---
      case 'providers:list':
        return providerDb.getProviders();
      case 'providers:get':
        return providerDb.getProvider(String(args[0] ?? ''));
      case 'providers:add': {
        const input = args[0] as Provider;
        const added = providerDb.addProvider(input);
        ctx.eventHub.broadcast('providers:updated', { action: 'added', providerId: added.id });
        return added;
      }
      case 'providers:update': {
        const id = String(args[0] ?? '');
        const updated = providerDb.updateProvider(id, (args[1] ?? {}) as Partial<Provider>);
        ctx.eventHub.broadcast('providers:updated', { action: 'updated', providerId: id });
        return updated;
      }
      case 'providers:delete': {
        const id = String(args[0] ?? '');
        providerDb.deleteProvider(id);
        ctx.eventHub.broadcast('providers:updated', { action: 'deleted', providerId: id });
        return undefined;
      }

      // --- Chat & Threads ---
      case 'chat:getModels':
        return await ctx.chatService.getModels(
          String(args[0] ?? ''),
          typeof args[1] === 'string' ? args[1] : undefined,
          (args[2] as Record<string, unknown> | null | undefined) ?? null
        );
      case 'chat:isProviderConfigured':
        return ctx.chatService.isProviderConfigured(
          String(args[0] ?? ''),
          typeof args[1] === 'string' ? args[1] : undefined
        );
      case 'chat:stream':
        return await ctx.chatService.stream(target, args[0] as Parameters<ChatService['stream']>[1]);
      case 'chat:stop-stream':
        return ctx.chatService.stopStream(target.id);

      case 'chat:threads:list':
        return ctx.chatService.listThreads();
      case 'chat:threads:get':
        return ctx.chatService.getThread(String(args[0] ?? ''));
      case 'chat:threads:create':
        return ctx.chatService.createThread(args[0] as Partial<ChatThread>);
      case 'chat:threads:clear':
        return ctx.chatService.clearThread(String(args[0] ?? ''), (args[1] ?? {}) as Partial<ChatThread>);
      case 'chat:threads:update':
        return ctx.chatService.updateThread(String(args[0] ?? ''), (args[1] ?? {}) as Partial<ChatThread>);
      case 'chat:threads:delete':
        ctx.chatService.deleteThread(String(args[0] ?? ''));
        return undefined;
      case 'chat:threads:search-content':
        return toPlainData(
          ctx.chatService.searchThreadContent(
            String(args[0] ?? ''),
            typeof args[1] === 'number' ? args[1] : undefined
          )
        );
      case 'chat:threads:export-markdown':
        return await ctx.chatService.exportThreadMarkdown(String(args[0] ?? ''));
      case 'chat:threads:compact':
        return toPlainData(await ctx.chatService.compactThread(String(args[0] ?? '')));

      // --- Messages ---
      case 'chat:messages:list':
        return ctx.chatService.listMessages(String(args[0] ?? ''));
      case 'chat:messages:update':
        return ctx.chatService.updateMessage(
          String(args[0] ?? ''),
          args[1] as Parameters<ChatService['updateMessage']>[1]
        );
      case 'chat:messages:truncate-after':
        return ctx.chatService.truncateAfterMessage(String(args[0] ?? ''), String(args[1] ?? ''));

      // --- Runs & Trajectory ---
      case 'chat:runs:list':
        return toPlainData(ctx.chatService.listRuns(String(args[0] ?? '')));
      case 'chat:runs:trace:get':
        return toPlainData(ctx.chatService.getRunTrace(String(args[0] ?? '')));
      case 'chat:runs:cancel':
        return ctx.chatService.cancelRun(String(args[0] ?? ''));
      case 'chat:runs:retry-and-execute':
        return await ctx.chatService.retryAndExecute(target, String(args[0] ?? ''));
      case 'chat:runs:resume':
        return await ctx.chatService.resumeRun(target, String(args[0] ?? ''));
      case 'chat:eval:export-trace': {
        const runId = String(args[0] ?? '');
        const trace = agentRunDb.getAgentRunTrace(runId);
        if (!trace) return { success: false, error: 'Run not found' };
        const labels = agentEvalDb.listEvalLabelsByRun(runId);
        const payload: EvalExportPayload = {
          exportedAt: toIsoNow(),
          version: '1',
          trace,
          labels,
        };
        return {
          success: true,
          filePath: `agent-trace-${runId}.json`,
          download: {
            filename: `agent-trace-${runId}.json`,
            mimeType: 'application/json;charset=utf-8',
            content: JSON.stringify(payload, null, 2),
          },
        };
      }
      case 'chat:eval:add-label':
        return ctx.chatService.eval.addLabel(
          args[0] as Parameters<ChatService['eval']['addLabel']>[0]
        );
      case 'chat:eval:list-labels':
        return ctx.chatService.eval.listLabels(String(args[0] ?? ''));
      case 'chat:eval:delete-label':
        return ctx.chatService.eval.deleteLabel(String(args[0] ?? ''));
      case 'chat:usage:summary':
        return ctx.chatService.getUsageSummary((args[0] as ChatUsagePeriod | undefined) ?? '30d');

      // --- Workspaces & Web Directory Browser ---
      case 'workspaces:list':
        return workspaceDb.getWorkspaces();
      case 'workspaces:getVisible':
        return workspaceDb.getVisibleWorkspaces();
      case 'workspaces:getById':
        return resolveWorkspaceById(String(args[0] ?? ''));
      case 'workspaces:browse':
        return await listHostDirectories(
          typeof args[0] === 'string' ? args[0] : undefined,
          typeof args[1] === 'object' && args[1] !== null
            ? (args[1] as { includeHidden?: boolean })
            : undefined
        );
      case 'workspaces:add-by-path': {
        const rawPath = String(args[0] ?? '').trim();
        if (!rawPath) return null;
        return ensureWorkspaceForPath(rawPath, { showInList: true, requireDirectory: true });
      }
      case 'workspaces:init-agent-instructions': {
        try {
          const selection = getThreadWorkspaceSelection(String(args[0] ?? ''));
          const workspacePath = selection?.workspace?.path;
          if (!workspacePath) {
            return { ok: false, error: 'No active workspace for this thread. Select a workspace first.' };
          }
          const filePath = path.join(workspacePath, AGENT_INSTRUCTIONS_FILE);
          try {
            await fs.access(filePath);
            return {
              ok: false,
              error: `${AGENT_INSTRUCTIONS_FILE} already exists. Edit it directly to customize instructions.`,
            };
          } catch {
            /* file does not exist yet */
          }
          await fs.writeFile(filePath, AGENT_INSTRUCTIONS_TEMPLATE, 'utf8');
          return { ok: true, path: filePath };
        } catch (error) {
          return { ok: false, error: `Failed to create ${AGENT_INSTRUCTIONS_FILE}: ${getErrorMessage(error)}` };
        }
      }

      // --- Prompt Apps, Tool Model, Tools ---
      case 'promptApps:getEnabled':
        return promptAppDb.getEnabledPromptApps();
      case 'toolModel:get':
        return getToolModel();
      case 'toolModel:generateTitle':
        return await generateTitle(String(args[0] ?? ''));
      case 'toolModel:testLatency': {
        try {
          const result = await testToolModelLatency(
            (args[0] as { providerId?: string; providerType?: string; model: string } | null | undefined) ?? null
          );
          return {
            success: true,
            ...(result.providerId ? { providerId: result.providerId } : {}),
            providerType: result.providerType,
            model: result.model,
            responseTimeMs: result.responseTimeMs,
          };
        } catch (error) {
          return { success: false, error: getErrorMessage(error) };
        }
      }
      case 'tools:list': {
        let autoApprove = false;
        try {
          autoApprove = getAppConfig()?.general?.autoApproveToolRequests === true;
        } catch {
          autoApprove = false;
        }
        return defaultToolRegistry.getToolMetadata().map(tool => ({
          ...tool,
          needsApproval: decideToolApproval(tool, { autoApprove }) === 'ask',
        }));
      }

      // --- Skills ---
      case 'skills:list': {
        const workspacePath = readWorkspacePathOption(args[0]);
        return await listSkills({
          forceRefresh: true,
          ...(workspacePath ? { workspacePath } : {}),
        });
      }
      case 'skills:roots': {
        const workspacePath = readWorkspacePathOption(args[0]);
        return getSkillRootsForUi(workspacePath ? { workspacePath } : undefined);
      }
      case 'skills:read': {
        try {
          const opts = args[1] as { maxChars?: number; workspacePath?: string } | undefined;
          const content = await readSkillContent(String(args[0] ?? ''), {
            ...(opts?.maxChars !== undefined ? { maxChars: opts.maxChars } : {}),
            ...(opts?.workspacePath ? { workspacePath: opts.workspacePath } : {}),
          });
          if (!content) return { success: false, error: 'Skill not found' };
          return { success: true, ...content };
        } catch (error) {
          return { success: false, error: getErrorMessage(error) };
        }
      }
      case 'skills:open-root': {
        const workspacePath = readWorkspacePathOption(args[1]);
        const roots = getSkillRootsForUi(workspacePath ? { workspacePath } : undefined);
        const normalizedSource = args[0] === 'agent' ? 'agent' : 'user';
        const targetRoot = roots.find(r => r.source === normalizedSource) ?? roots[0];
        return targetRoot?.path
          ? { success: false, error: 'Opening local folders is available in Desktop app only.', path: targetRoot.path }
          : { success: false, error: 'No skills folder configured' };
      }
      case 'skills:open-skill': {
        const workspacePath = readWorkspacePathOption(args[1]);
        const folderPath = await getSkillFolderPath(
          String(args[0] ?? ''),
          workspacePath ? { workspacePath } : undefined
        );
        return folderPath
          ? { success: false, error: 'Opening local folders is available in Desktop app only.', path: folderPath }
          : { success: false, error: 'Skill not found' };
      }

      // --- MCP ---
      case 'mcp:list':
        return mcpManager.listServers();
      case 'mcp:add':
        return await mcpManager.addServer(args[0] as McpServerInput);
      case 'mcp:update':
        return await mcpManager.updateServer(String(args[0] ?? ''), (args[1] ?? {}) as Partial<McpServerInput>);
      case 'mcp:delete':
        await mcpManager.deleteServer(String(args[0] ?? ''));
        return { success: true };
      case 'mcp:connect':
        return await mcpManager.connectServer(String(args[0] ?? ''));
      case 'mcp:disconnect':
        await mcpManager.disconnectServer(String(args[0] ?? ''));
        return { success: true };
      case 'mcp:refresh-tools':
        return await mcpManager.refreshTools(String(args[0] ?? ''));

      // --- Desktop-only graceful stubs ---
      case 'updates:get-status':
      case 'updates:check':
        return {
          supported: false,
          enabled: false,
          state: 'unsupported',
          currentVersion: ctx.appVersion ?? '0.0.0',
          latestVersion: null,
          releaseNotes: null,
          downloadProgress: null,
          error: null,
          lastCheckedAt: null,
        };
      case 'updates:install':
        return undefined;
      case 'speech:get-status':
        return {
          available: false,
          provider: 'whisper-node',
          ready: false,
          downloading: false,
          modelName: null,
          reason: 'Local Whisper transcription is available in Desktop app only.',
        };
      case 'speech:list-models':
        return [];
      case 'speech:transcribe':
        return { success: false, error: 'Speech transcription is not available in Web mode.' };
      case 'speech:download-model':
        return { success: false, error: 'Model download is not available in Web mode.' };
      case 'companion:get-snapshot':
        return { enabled: false, visible: false, state: 'idle', statusText: '' };
      case 'companion:open-main-window':
      case 'companion:disable':
        return { success: false, error: 'Companion is available in Desktop app only.' };
      case 'dev:get-status':
        return {
          available: false,
          hotReload: false,
          isPackaged: true,
          appVersion: ctx.appVersion ?? '0.0.0',
          appPath: ctx.dataDir,
        };
      case 'dev:restart-app':
        return { ok: false, reason: 'Restart is managed by the terminal running `iki web`.' };
      case 'devtools:install-recorder':
      case 'devtools:probe-element':
      case 'devtools:resolve-element':
        return { ok: false, error: 'Desktop devtools bridge is unavailable in Web mode.' };

      default:
        throw new Error(`Unknown RPC method: ${method}`);
    }
  };
};
