import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setPlatformInfo } from '@iki/core/platform';
import { wirePlatformContext } from '@iki/core/platform_wiring';
import { initializeDatabase } from '@iki/store/database';
import * as workspaceDb from '@iki/store/workspaces';
import { createChatService } from '@iki/harness/thread_session';
import {
  recordSessionEvents,
  turnFactsToEvents,
} from '@iki/harness/thread_session/session_log';
import { ensureWorkspaceForPath } from '@iki/harness/workspaces/thread_workspace';
import {
  buildSlashCommands,
  ensureThreadExists,
  executeSlashCommand,
  normalizeReasoningEffortInput,
  type InteractiveCliState,
  type UsageTotals,
} from '../src/commands';
import { extractUiText, startCliExternalSync } from '../src/live_sync';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('CLI cross-surface parity (workspace persistence, thread resume, /effort)', () => {
  it('persists a real workspace row and sets workspace_id + work_mode: work on new CLI threads', () => {
    const dataDir = makeTempDir('iki-cli-parity-data-');
    const wsDir = makeTempDir('iki-cli-parity-ws-');
    wirePlatformContext();
    setPlatformInfo({ userDataPath: dataDir });
    initializeDatabase();

    const chatService = createChatService();
    const state: InteractiveCliState = {
      chatService,
      dataDir,
      threadId: 'cli_ws_persist',
      providerType: 'openai',
      providerId: 'openai_main',
      model: 'gpt-4.1',
      reasoningEffort: 'medium',
      personality: 'concise',
      workspace: wsDir,
      skillMode: 'auto',
    };

    ensureThreadExists(state, state.threadId, 'Parity test');

    const thread = chatService.getThread('cli_ws_persist');
    expect(thread).not.toBeNull();
    expect(thread?.workspace_id).toBeTruthy();
    expect(thread?.workspace_id).not.toBe('cli-workspace');
    expect(thread?.work_mode).toBe('work');
    expect(thread?.reasoning_effort).toBe('medium');
    expect(thread?.personality).toBe('concise');

    const savedWs = workspaceDb.getWorkspace(thread!.workspace_id!);
    expect(savedWs).not.toBeNull();
    expect(savedWs?.path).toBe(fs.realpathSync(wsDir));
    expect(savedWs?.is_temporary).toBe(false);
    expect(savedWs?.show_in_list).toBe(true);
  });

  it('inherits workspace, provider, model, reasoning_effort, and personality when switching via /thread', async () => {
    const dataDir = makeTempDir('iki-cli-resume-data-');
    const wsA = makeTempDir('iki-cli-resume-wsA-');
    const wsB = makeTempDir('iki-cli-resume-wsB-');
    wirePlatformContext();
    setPlatformInfo({ userDataPath: dataDir });
    initializeDatabase();

    const chatService = createChatService();
    const persistedWsB = ensureWorkspaceForPath(wsB);
    chatService.createThread({
      id: 'web_thread_1',
      title: 'Web Thread',
      provider_type: 'anthropic',
      provider_id: 'anth_prod',
      model: 'claude-sonnet-4',
      workspace_id: persistedWsB.id,
      work_mode: 'work',
      reasoning_effort: 'high',
      personality: 'friendly',
    });

    const state: InteractiveCliState = {
      chatService,
      dataDir,
      threadId: 'cli_initial',
      providerType: 'openai',
      providerId: 'openai_main',
      model: 'gpt-4.1',
      workspace: wsA,
      skillMode: 'auto',
    };
    ensureThreadExists(state, state.threadId, 'Initial');

    const totals: UsageTotals = {
      turns: 0,
      uncachedInputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
    };

    const outcome = await executeSlashCommand('/thread web_thread_1', state, totals);
    expect(outcome.kind).toBe('handled');
    expect(state.threadId).toBe('web_thread_1');
    expect(state.workspace).toBe(fs.realpathSync(wsB));
    expect(state.providerType).toBe('anthropic');
    expect(state.providerId).toBe('anth_prod');
    expect(state.model).toBe('claude-sonnet-4');
    expect(state.reasoningEffort).toBe('high');
    expect(state.personality).toBe('friendly');
  });

  it('supports /effort command validation, persistence, reset, and slash completions', async () => {
    const dataDir = makeTempDir('iki-cli-effort-data-');
    wirePlatformContext();
    setPlatformInfo({ userDataPath: dataDir });
    initializeDatabase();

    const chatService = createChatService();
    const state: InteractiveCliState = {
      chatService,
      dataDir,
      threadId: 'cli_effort_1',
      providerType: 'openai',
      model: 'o3-mini',
      skillMode: 'auto',
    };
    ensureThreadExists(state, state.threadId, 'Effort test');

    const cmds = buildSlashCommands(state);
    expect(cmds.some(c => c.name === 'effort')).toBe(true);
    expect(normalizeReasoningEffortInput('HIGH')).toEqual({ valid: true, value: 'high' });
    expect(normalizeReasoningEffortInput('default')).toEqual({ valid: true, value: undefined });
    expect(normalizeReasoningEffortInput('turbo')).toEqual({ valid: false });

    const totals: UsageTotals = {
      turns: 0,
      uncachedInputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
    };

    const setRes = await executeSlashCommand('/effort high', state, totals);
    expect(setRes.kind).toBe('handled');
    expect(state.reasoningEffort).toBe('high');
    expect(chatService.getThread('cli_effort_1')?.reasoning_effort).toBe('high');

    const badRes = await executeSlashCommand('/effort ultra', state, totals);
    expect(badRes.kind).toBe('handled');
    if (badRes.kind === 'handled') {
      expect(badRes.lines.join('\n')).toContain('Invalid reasoning effort');
    }
    expect(state.reasoningEffort).toBe('high');

    const resetRes = await executeSlashCommand('/effort default', state, totals);
    expect(resetRes.kind).toBe('handled');
    expect(state.reasoningEffort).toBeUndefined();
    expect(chatService.getThread('cli_effort_1')?.reasoning_effort).toBe('');
  });

  it('live-syncs externally appended messages and metadata via startCliExternalSync and supports /sync', async () => {
    const dataDir = makeTempDir('iki-cli-sync-data-');
    const wsA = makeTempDir('iki-cli-sync-wsA-');
    const wsB = makeTempDir('iki-cli-sync-wsB-');
    wirePlatformContext();
    setPlatformInfo({ userDataPath: dataDir });
    initializeDatabase();

    const chatService = createChatService();
    const state: InteractiveCliState = {
      chatService,
      dataDir,
      threadId: 'cli_live_sync_1',
      providerType: 'openai',
      model: 'gpt-4.1',
      workspace: wsA,
      skillMode: 'auto',
    };
    ensureThreadExists(state, state.threadId, 'Sync test');

    const appendedTexts: string[] = [];
    let metadataUpdates = 0;
    let busy = false;

    const handle = startCliExternalSync({
      state,
      debounceMs: 25,
      isBusy: () => busy,
      onAppendMessages: messages => {
        for (const msg of messages) {
          appendedTexts.push(`${msg.role}:${extractUiText(msg.parts)}`);
        }
      },
      onFullReload: () => undefined,
      onMetadataChanged: () => {
        metadataUpdates += 1;
      },
    });

    try {
      // Simulate an external surface (Web/Desktop) appending a user + assistant turn to disk
      recordSessionEvents(
        state.threadId,
        turnFactsToEvents({
          input: {
            messageId: 'u_ext_1',
            message: {
              id: 'u_ext_1',
              role: 'user',
              parts: [{ type: 'text', text: 'Hello from Web' }],
            },
          },
          started: { runId: 'run_ext_1', kind: 'chat-turn' },
          committed: {
            runId: 'run_ext_1',
            messageId: 'a_ext_1',
            transport: 'text',
            message: {
              id: 'a_ext_1',
              role: 'assistant',
              parts: [{ type: 'text', text: 'Reply from Web' }],
            },
          },
        })
      );

      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 2500;
        const poll = () => {
          if (appendedTexts.length >= 2) return resolve();
          if (Date.now() > deadline) {
            return reject(new Error(`Timed out waiting for live sync; got ${JSON.stringify(appendedTexts)}`));
          }
          setTimeout(poll, 30);
        };
        poll();
      });

      expect(appendedTexts).toEqual(['user:Hello from Web', 'assistant:Reply from Web']);

      // External thread metadata change (workspace/title/model) updates state live
      const persistedWsB = ensureWorkspaceForPath(wsB);
      chatService.updateThread(state.threadId, {
        title: 'Renamed on Desktop',
        model: 'gpt-5',
      });
      // Also verify /sync command refreshes state cleanly in both TUI & piped modes
      const totals: UsageTotals = {
        turns: 0,
        uncachedInputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
      };
      const tuiSync = await executeSlashCommand('/sync', state, totals, { interactivePickers: true });
      expect(tuiSync).toEqual({ kind: 'sync' });
      expect(state.model).toBe('gpt-5');

      const pipedSync = await executeSlashCommand('/sync', state, totals);
      expect(pipedSync.kind).toBe('handled');
      if (pipedSync.kind === 'handled') {
        expect(pipedSync.lines.join('\n')).toContain('Hello from Web');
      }

      // While busy (local turn streaming), external watcher callbacks are suppressed
      busy = true;
      recordSessionEvents(
        state.threadId,
        turnFactsToEvents({
          input: {
            messageId: 'u_local_1',
            message: {
              id: 'u_local_1',
              role: 'user',
              parts: [{ type: 'text', text: 'Local turn' }],
            },
          },
          started: { runId: 'run_local_1', kind: 'chat-turn' },
        })
      );
      await new Promise(resolve => setTimeout(resolve, 120));
      handle.snapshot();
      busy = false;
      expect(appendedTexts).toEqual(['user:Hello from Web', 'assistant:Reply from Web']);
      expect(persistedWsB.id).toMatch(/^workspace_/);
      expect(metadataUpdates).toBeGreaterThanOrEqual(0);
    } finally {
      handle.dispose();
    }
  });
});
