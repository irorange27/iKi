import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatUiMessage } from '@iki/llm/message/message_parts';
import { setPlatformInfo } from '@iki/core/platform';
import { wirePlatformContext } from '@iki/core/platform_wiring';
import { createAgentRun, getAgentRun } from '@iki/store/agent_runs';
import { addChatThread } from '@iki/store/chat_thread';
import { closeDatabase, initializeDatabase } from '@iki/store/database';
import { addProvider, getProviders } from '@iki/store/providers';
import { addWorkspace } from '@iki/store/workspaces';
import {
  resetThreadRunLocksForTests,
  tryAcquireCrossProcessThreadRun,
} from '@iki/store/thread_run_locks';
import { bootstrapHarnessHost } from '../src/runtimes/host_bootstrap';
import {
  createHarnessStateWatcher,
  type HarnessStateChangeEvent,
} from '../src/runtimes/state_watcher';
import { createChatService } from '../src/thread_session/service';
import {
  INPUT_ACCEPTED,
  MODEL_OUTPUT_COMMITTED,
  SESSION_EVENT_VERSION,
  compactionCheckpointToEvent,
  recordSessionEvents,
} from '../src/thread_session/session_log';
import { reconcileIncomingUiMessages } from '../src/thread_session/session_loop';
import { defaultToolRegistry, registerStandardTools } from '../src/tools';
import { getSkillRootsForUi } from '../src/tools/skills';
import { createChatTurnPreparer } from '../src/turn_prep/turn_preparer';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const setupStore = (): string => {
  const dataDir = makeTempDir('iki-harness-parity-');
  wirePlatformContext();
  setPlatformInfo({ userDataPath: dataDir });
  initializeDatabase({ dbPath: path.join(dataDir, 'iki.db') });
  return dataDir;
};

const userMsg = (id: string, text: string): ChatUiMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text }],
});

const assistantMsg = (id: string, text: string): ChatUiMessage => ({
  id,
  role: 'assistant',
  parts: [{ type: 'text', text }],
});

afterEach(() => {
  resetThreadRunLocksForTests();
  defaultToolRegistry.removeBySource(s => s?.kind === 'mcp');
  closeDatabase();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('MCP direct mode parity with mcpServerIds undefined vs []', () => {
  it('treats mcpServerIds: undefined as all connected servers in direct mode while reserving [] for no MCP', async () => {
    setupStore();
    registerStandardTools();

    defaultToolRegistry.register({
      name: 'mcp_alpha_ping',
      type: 'function',
      description: 'Ping alpha',
      parameters: { type: 'object', properties: {} },
      autoAllowed: true,
      source: { kind: 'mcp', id: 'srv_alpha', name: 'alpha' },
      handler: async () => ({ content: [{ type: 'text', text: 'pong-alpha' }] }),
    });
    defaultToolRegistry.register({
      name: 'mcp_beta_ping',
      type: 'function',
      description: 'Ping beta',
      parameters: { type: 'object', properties: {} },
      autoAllowed: true,
      source: { kind: 'mcp', id: 'srv_beta', name: 'beta' },
      handler: async () => ({ content: [{ type: 'text', text: 'pong-beta' }] }),
    });

    const noSkills = async () => ({
      skillsSystemPrompt: '',
      usedSkills: [],
      skillMode: 'manual' as const,
    });

    const directPreparer = createChatTurnPreparer({
      getRuntimeConfig: () => ({
        autoApproveToolRequests: true,
        contextBudget: null,
        mcpExposureMode: 'direct',
      }),
      resolveSkillsSystemPrompt: noSkills,
    });

    // Omitting mcpServerIds (Desktop/Web default) exposes all connected MCP tools in direct mode
    const allTurn = await directPreparer.prepareChatTurn({
      providerType: 'openai',
      model: 'gpt-4o-mini',
      threadId: 'thread_direct_all',
      messages: [userMsg('m1', 'hi')],
    });
    expect(allTurn.guardedTools).toContain('mcp_alpha_ping');
    expect(allTurn.guardedTools).toContain('mcp_beta_ping');

    // Explicit empty array disables MCP tools completely
    const noneTurn = await directPreparer.prepareChatTurn({
      providerType: 'openai',
      model: 'gpt-4o-mini',
      threadId: 'thread_direct_none',
      mcpServerIds: [],
      messages: [userMsg('m1', 'hi')],
    });
    expect(noneTurn.guardedTools).not.toContain('mcp_alpha_ping');
    expect(noneTurn.guardedTools).not.toContain('mcp_beta_ping');

    // Explicit subset exposes only the selected server
    const subsetTurn = await directPreparer.prepareChatTurn({
      providerType: 'openai',
      model: 'gpt-4o-mini',
      threadId: 'thread_direct_subset',
      mcpServerIds: ['srv_alpha'],
      messages: [userMsg('m1', 'hi')],
    });
    expect(subsetTurn.guardedTools).toContain('mcp_alpha_ping');
    expect(subsetTurn.guardedTools).not.toContain('mcp_beta_ping');

    // Code mode with mcpServerIds: undefined still keeps top-level guardedTools free of mcp_* tools
    const codePreparer = createChatTurnPreparer({
      getRuntimeConfig: () => ({
        autoApproveToolRequests: true,
        contextBudget: null,
        mcpExposureMode: 'code',
      }),
      resolveSkillsSystemPrompt: noSkills,
    });
    const codeTurn = await codePreparer.prepareChatTurn({
      providerType: 'openai',
      model: 'gpt-4o-mini',
      threadId: 'thread_code_all',
      messages: [userMsg('m1', 'hi')],
    });
    expect(codeTurn.guardedTools.some(name => name.startsWith('mcp_'))).toBe(false);
    expect(codeTurn.guardedTools).toContain('ptc');
  });
});

describe('Authoritative disk history reconciliation', () => {
  it('reconciles stale client snapshots while preserving explicit edit/regenerate flows', () => {
    const u1 = userMsg('u1', 'turn 1');
    const a1 = assistantMsg('a1', 'reply 1');
    const u2 = userMsg('u2', 'turn 2 from CLI');
    const a2 = assistantMsg('a2', 'reply 2 from CLI');
    const u3 = userMsg('u3', 'turn 3 from stale Web');
    const persisted = [u1, a1, u2, a2];

    // Stale 1-turn client snapshot + new u3 -> pulls in u2 & a2 from disk
    expect(reconcileIncomingUiMessages([u1, a1, u3], persisted).map(m => m.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ]);

    // Empty client history + new u3 -> pulls in full disk history
    expect(reconcileIncomingUiMessages([u3], persisted).map(m => m.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ]);

    // Already persisted tail user message + stale prefix -> pulls in missed turns without duplicating u3
    expect(reconcileIncomingUiMessages([u1, a1, u3], [...persisted, u3]).map(m => m.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
      'u3',
    ]);

    // Up-to-date client -> returns exact incoming array reference
    const upToDate = [u1, a1, u2, a2, u3];
    expect(reconcileIncomingUiMessages(upToDate, persisted)).toBe(upToDate);

    // Explicit edit/regenerate of earlier message u1 (without prior truncation) -> untouched
    const editedU1 = userMsg('u1', 'edited turn 1');
    const editIncoming = [editedU1];
    expect(reconcileIncomingUiMessages(editIncoming, persisted)).toBe(editIncoming);
  });

  it('prevents a stale client stream() call from erasing turns appended by another surface on disk', async () => {
    setupStore();
    registerStandardTools();

    const capturedBodies: Array<{ messages?: Array<{ role: string; content?: unknown }> }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        try {
          capturedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          capturedBodies.push({});
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const chunk1 = {
          id: 'chatcmpl_1',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'faux-model',
          choices: [{ index: 0, delta: { role: 'assistant', content: 'Turn 3 ok' }, finish_reason: null }],
        };
        const chunk2 = {
          id: 'chatcmpl_1',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'faux-model',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
        };
        res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
        res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      addProvider({
        id: 'faux_local',
        name: 'Faux Local',
        type: 'openai-compatible',
        apiKey: 'test-key',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        models: ['faux-model'],
        enabled: true,
      });

      const threadId = 'thread_reconcile_e2e';
      addChatThread({
        id: threadId,
        title: 'Reconcile E2E',
        provider_type: 'openai-compatible',
        provider_id: 'faux_local',
        model: 'faux-model',
      });

      // Persist Turn 1 + Turn 2 on disk (simulating CLI appending Turn 2 after Web loaded Turn 1)
      recordSessionEvents(threadId, [
        { type: INPUT_ACCEPTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'u1', message: userMsg('u1', 'ALPHA_TURN_1'), runId: 'r1' } },
        { type: MODEL_OUTPUT_COMMITTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'a1', message: assistantMsg('a1', 'ALPHA_REPLY_1'), runId: 'r1', transport: 'stream' } },
        { type: INPUT_ACCEPTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'u2', message: userMsg('u2', 'CLI_TURN_2_SECRET'), runId: 'r2' } },
        { type: MODEL_OUTPUT_COMMITTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'a2', message: assistantMsg('a2', 'CLI_REPLY_2_SECRET'), runId: 'r2', transport: 'stream' } },
      ]);

      const chatService = createChatService();
      const result = await chatService.stream(
        { id: 1, send: () => {} },
        {
          threadId,
          providerType: 'openai-compatible',
          providerId: 'faux_local',
          model: 'faux-model',
          tools: [],
          // Stale client only knows about Turn 1 and appends Turn 3
          messages: [
            userMsg('u1', 'ALPHA_TURN_1'),
            assistantMsg('a1', 'ALPHA_REPLY_1'),
            userMsg('u3', 'WEB_TURN_3'),
          ],
        }
      );

      expect(result.success).toBe(true);
      expect(capturedBodies).toHaveLength(1);
      const wireText = JSON.stringify(capturedBodies[0]?.messages ?? []);
      expect(wireText).toContain('ALPHA_TURN_1');
      expect(wireText).toContain('CLI_TURN_2_SECRET');
      expect(wireText).toContain('CLI_REPLY_2_SECRET');
      expect(wireText).toContain('WEB_TURN_3');
      // Verify chronological order (Turn 2 precedes Turn 3)
      expect(wireText.indexOf('CLI_TURN_2_SECRET')).toBeLessThan(wireText.indexOf('WEB_TURN_3'));
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('forwards persisted compactionSummary into ExecutionPlan so post-compaction turns include <compacted-summary> on the wire', async () => {
    setupStore();
    registerStandardTools();

    const capturedBodies: Array<{ messages?: Array<{ role: string; content?: unknown }> }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        try {
          capturedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          capturedBodies.push({});
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const chunk1 = {
          id: 'chatcmpl_compact',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'faux-model',
          choices: [{ index: 0, delta: { role: 'assistant', content: 'Post-compaction ok' }, finish_reason: null }],
        };
        const chunk2 = {
          id: 'chatcmpl_compact',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'faux-model',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
        };
        res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
        res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      addProvider({
        id: 'faux_compact',
        name: 'Faux Compact',
        type: 'openai-compatible',
        apiKey: 'test-key',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        models: ['faux-model'],
        enabled: true,
      });

      const threadId = 'thread_post_compact_wire';
      addChatThread({
        id: threadId,
        title: 'Post Compaction Wire',
        provider_type: 'openai-compatible',
        provider_id: 'faux_compact',
        model: 'faux-model',
      });

      recordSessionEvents(threadId, [
        { type: INPUT_ACCEPTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'u1', message: userMsg('u1', 'OMITTED_OLD_TURN_1'), runId: 'r1' } },
        { type: MODEL_OUTPUT_COMMITTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'a1', message: assistantMsg('a1', 'OMITTED_OLD_REPLY_1'), runId: 'r1', transport: 'stream' } },
        { type: INPUT_ACCEPTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'u2', message: userMsg('u2', 'KEPT_RECENT_TURN_2'), runId: 'r2' } },
        { type: MODEL_OUTPUT_COMMITTED, version: SESSION_EVENT_VERSION, payload: { messageId: 'a2', message: assistantMsg('a2', 'KEPT_RECENT_REPLY_2'), runId: 'r2', transport: 'stream' } },
        compactionCheckpointToEvent({
          runId: 'r2',
          summary: 'SUMMARY_TOKEN_98765: User finished turn 1.',
          firstKeptMessageId: 'u2',
          omittedCount: 2,
          keptCount: 2,
          compactedAt: new Date().toISOString(),
        }),
      ]);

      const chatService = createChatService();
      const result = await chatService.stream(
        { id: 1, send: () => {} },
        {
          threadId,
          providerType: 'openai-compatible',
          providerId: 'faux_compact',
          model: 'faux-model',
          tools: [],
          messages: [
            userMsg('u1', 'OMITTED_OLD_TURN_1'),
            assistantMsg('a1', 'OMITTED_OLD_REPLY_1'),
            userMsg('u2', 'KEPT_RECENT_TURN_2'),
            assistantMsg('a2', 'KEPT_RECENT_REPLY_2'),
            userMsg('u3', 'POST_COMPACT_QUESTION'),
          ],
        }
      );

      expect(result.success).toBe(true);
      expect(capturedBodies).toHaveLength(1);
      const wireMessages = capturedBodies[0]?.messages ?? [];
      const wireText = JSON.stringify(wireMessages);

      expect(wireText).toContain('<compacted-summary>');
      expect(wireText).toContain('SUMMARY_TOKEN_98765');
      expect(wireText).toContain('KEPT_RECENT_TURN_2');
      expect(wireText).toContain('POST_COMPACT_QUESTION');
      expect(wireText).not.toContain('OMITTED_OLD_TURN_1');
      // Compaction summary must live in a user message (never polluting static system prompt)
      const systemText = wireMessages
        .filter(m => m.role === 'system')
        .map(m => String(m.content ?? ''))
        .join('\n');
      expect(systemText).not.toContain('<compacted-summary>');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

describe('Cross-process state watcher & shared host bootstrap', () => {
  it('emits debounced threads, workspaces, and session events while ignoring lock/temp files', async () => {
    const dataDir = setupStore();
    const events: HarnessStateChangeEvent[] = [];
    const watcher = createHarnessStateWatcher({
      storeRoot: dataDir,
      debounceMs: 25,
      onChange: event => events.push(event),
    });

    const waitFor = async (predicate: () => boolean, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };

    try {
      // Allow macOS FSEvents stream registration to settle before triggering writes
      await new Promise(resolve => setTimeout(resolve, 60));

      const stateDir = path.join(dataDir, 'state');
      const sessionsDir = path.join(dataDir, 'sessions');

      // Write temp/lock files (should be ignored) and real files (should emit debounced)
      fs.writeFileSync(path.join(stateDir, 'chat_threads.json.lock'), '{}', 'utf8');
      fs.writeFileSync(path.join(stateDir, '.chat_threads.tmp'), '[]', 'utf8');
      fs.writeFileSync(path.join(stateDir, 'chat_threads.json'), '[]', 'utf8');
      fs.writeFileSync(path.join(stateDir, 'chat_threads.json'), '[{"id":"t1"}]', 'utf8');
      fs.writeFileSync(path.join(stateDir, 'workspaces.json'), '[]', 'utf8');
      fs.writeFileSync(path.join(sessionsDir, `${encodeURIComponent('thread/1')}.jsonl`), '{}\n', 'utf8');

      await waitFor(
        () =>
          events.some(e => e.kind === 'threads') &&
          events.some(e => e.kind === 'workspaces') &&
          events.some(e => e.kind === 'session' && e.threadId === 'thread/1')
      );

      expect(events.some(e => e.kind === 'threads')).toBe(true);
      expect(events.some(e => e.kind === 'workspaces')).toBe(true);
      expect(events.some(e => e.kind === 'session' && e.threadId === 'thread/1')).toBe(true);
    } finally {
      watcher.dispose();
    }

    const countAfterDispose = events.length;
    fs.writeFileSync(path.join(dataDir, 'state', 'chat_threads.json'), '[{"id":"t2"}]', 'utf8');
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(events.length).toBe(countAfterDispose);
  });

  it('reliably detects locked atomic writes from store/session immediately without spurious lock-only events', async () => {
    const dataDir = setupStore();
    const events: HarnessStateChangeEvent[] = [];
    const watcher = createHarnessStateWatcher({
      storeRoot: dataDir,
      debounceMs: 20,
      pollIntervalMs: 100,
      onChange: event => events.push(event),
    });

    const waitFor = async (predicate: () => boolean, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };

    try {
      // Lock/temp-only touches without mutating target files must emit zero events
      fs.writeFileSync(path.join(dataDir, 'state', 'chat_threads.json.lock'), '{"pid":1}', 'utf8');
      fs.unlinkSync(path.join(dataDir, 'state', 'chat_threads.json.lock'));
      fs.writeFileSync(path.join(dataDir, 'state', '.workspaces.1.tmp'), '[]', 'utf8');
      fs.unlinkSync(path.join(dataDir, 'state', '.workspaces.1.tmp'));
      await new Promise(resolve => setTimeout(resolve, 140));
      expect(events).toHaveLength(0);

      // Real locked atomic store/session mutations (withFileLockSync + atomicWriteFileSync)
      addChatThread({ id: 'thread_atomic_watch', title: 'Atomic Watch' });
      addWorkspace({
        id: 'workspace_atomic_watch',
        path: dataDir,
        name: 'Atomic WS',
        is_temporary: false,
        show_in_list: true,
      });
      recordSessionEvents('thread_atomic_watch', [
        {
          type: INPUT_ACCEPTED,
          version: SESSION_EVENT_VERSION,
          payload: { messageId: 'u_atomic', message: userMsg('u_atomic', 'ping'), runId: 'r_atomic' },
        },
      ]);

      await waitFor(
        () =>
          events.some(e => e.kind === 'threads') &&
          events.some(e => e.kind === 'workspaces') &&
          events.some(e => e.kind === 'session' && e.threadId === 'thread_atomic_watch')
      );

      expect(events.some(e => e.kind === 'threads')).toBe(true);
      expect(events.some(e => e.kind === 'workspaces')).toBe(true);
      expect(events.some(e => e.kind === 'session' && e.threadId === 'thread_atomic_watch')).toBe(true);
    } finally {
      watcher.dispose();
    }
  });

  it('bootstraps host idempotently, preserves live cross-process leases during startup recovery, and resolves workspace skill roots', async () => {
    const dataDir = setupStore();
    const wsDir = makeTempDir('iki-skills-obj-ws-');

    // Skill roots accepts both positional string and options object
    expect(getSkillRootsForUi({ workspacePath: wsDir })).toEqual(getSkillRootsForUi(wsDir));
    expect(getSkillRootsForUi({ workspacePath: wsDir }).some(r => r.path === path.resolve(wsDir, '.agents', 'skills'))).toBe(true);

    // Seed two running agent runs: one with a live cross-process lease, one orphaned
    const leasedRun = createAgentRun({
      id: 'run_live_lease',
      rootRunId: 'run_live_lease',
      threadId: 'thread_live_lease',
      kind: 'chat-turn',
      status: 'running',
      providerType: 'openai',
      model: 'gpt-4o-mini',
      systemPrompt: '',
      enabledTools: [],
      availableSkillIds: [],
      input: {},
      working: { accumulatedText: '', pendingApprovalIds: [], lastStepIndex: 0 },
    });
    const orphanRun = createAgentRun({
      id: 'run_orphan',
      rootRunId: 'run_orphan',
      threadId: 'thread_orphan',
      kind: 'chat-turn',
      status: 'running',
      providerType: 'openai',
      model: 'gpt-4o-mini',
      systemPrompt: '',
      enabledTools: [],
      availableSkillIds: [],
      input: {},
      working: { accumulatedText: '', pendingApprovalIds: [], lastStepIndex: 0 },
    });

    const releaseLease = tryAcquireCrossProcessThreadRun('thread_live_lease', { storeDir: dataDir });
    expect(releaseLease).not.toBeNull();

    const chatService = createChatService();
    let handle1: Awaited<ReturnType<typeof bootstrapHarnessHost>> | null = null;
    let handle2: Awaited<ReturnType<typeof bootstrapHarnessHost>> | null = null;
    try {
      handle1 = await bootstrapHarnessHost({
        swarm: { chatService },
        initializeMcp: false,
        bootstrapEnvProviders: true,
        env: { OPENAI_API_KEY: 'sk-test-bootstrap' },
        recoverStuckRuns: true,
        runTtlCleanup: true,
      });

      expect(handle1.swarmManager).not.toBeNull();
      expect(defaultToolRegistry.get('swarm')).toBeDefined();
      expect(handle1.bootstrappedProviders.length).toBeGreaterThan(0);
      expect(getProviders().some(p => p.enabled)).toBe(true);

      // Startup recovery skipped the live-leased run and reclaimed only the orphan run
      expect(handle1.recovery?.skippedLiveLease).toBe(1);
      expect(handle1.recovery?.failedRuns).toBe(1);
      expect(getAgentRun(leasedRun.id)?.status).toBe('running');
      expect(getAgentRun(orphanRun.id)?.status).toBe('failed');

      // Second call on same store root is idempotent and reuses swarmManager
      handle2 = await bootstrapHarnessHost({
        swarm: { chatService },
        initializeMcp: false,
        bootstrapEnvProviders: true,
        env: { OPENAI_API_KEY: 'sk-test-bootstrap' },
        recoverStuckRuns: true,
        runTtlCleanup: true,
      });
      expect(handle2.swarmManager).toBe(handle1.swarmManager);
      expect(handle2.bootstrappedProviders).toHaveLength(0);
      expect(handle2.recovery).toBeNull();
    } finally {
      handle2?.dispose();
      handle1?.dispose();
      releaseLease?.();
    }
  });
});
