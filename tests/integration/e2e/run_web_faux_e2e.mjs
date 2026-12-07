// Keyless deterministic Web E2E test:
// Boots real `startWebServer` + real `ChatService` (zero internal mocks!) against
// the local faux OpenAI server (`faux_openai_server.mjs`) and verifies:
//   1. Auth gate (unauthenticated RPC -> 401), `/auth?token=...` signed HttpOnly cookie,
//      and authenticated `/` serving built SPA static assets (when present)
//   2. SSE `/api/events` handshake (`ready` with `clientId`) + live `chat:ui-chunk` streaming
//   3. Workspace registration (`workspaces:add-by-path`, `workspaces:getById`, `workspaces:getVisible`)
//      and thread workspace binding (`chat:threads:create` / `chat:threads:get`)
//   4. Real shell tool execution (`bash`/`pwsh`) in bound workspace (`e2e/hello.txt` & `e2e/second.txt`)
//   5. Multi-turn history replay (`CHECK_HISTORY`) & KV-cache prefix stability on the wire
//   6. `/compact` RPC (`chat:threads:compact`) persisting compaction checkpoint & subsequent turn continuity
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'smol-toml';
import { createWebClient, getFreePort, rawHttpRequest } from './web_rpc_client.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const FAUX_SERVER = path.join(ROOT, 'tests/integration/e2e/faux_openai_server.mjs');
const BUILT_WEB_CLIENT_DIR = path.join(ROOT, 'packages/web/dist/client');
const SHELL_TOOL = process.platform === 'win32' ? 'pwsh' : 'bash';

const { startWebServer } = await import(path.join(ROOT, 'packages/web/src/index.ts'));
const { closeDatabase } = await import(path.join(ROOT, 'packages/store/src/database.ts'));

const FAUX_PORT = Number(process.env.IKI_WEB_E2E_FAUX_PORT || (await getFreePort()));
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-web-faux-e2e-'));
const dataDir = path.join(workDir, 'data');
const workspaceDir = path.join(workDir, 'workspace');
const fauxLog = path.join(workDir, 'faux.log');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(workspaceDir, { recursive: true });

fs.writeFileSync(
  path.join(dataDir, 'settings.toml'),
  '[general]\nlanguage = "en"\nautoApproveToolRequests = true\n'
);
fs.writeFileSync(
  path.join(dataDir, 'models.toml'),
  stringify({
    providers: {
      faux_web: {
        type: 'openai-compatible',
        name: 'Faux Web OpenAI',
        apiKey: 'sk-faux-web',
        baseUrl: `http://127.0.0.1:${FAUX_PORT}/v1`,
        models: ['faux-e2e-model', 'faux-e2e-model-b'],
        availableModels: ['faux-e2e-model', 'faux-e2e-model-b'],
        modelOptions: {},
        enabled: true,
      },
    },
  })
);

const faux = spawn(process.execPath, [FAUX_SERVER], {
  env: { ...process.env, FAUX_PORT: String(FAUX_PORT), FAUX_LOG: fauxLog },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let webServer = null;
let webClient = null;

const cleanup = async () => {
  try {
    webClient?.close();
  } catch {
    /* ignore */
  }
  try {
    if (webServer) await webServer.close();
  } catch {
    /* ignore */
  }
  try {
    closeDatabase();
  } catch {
    /* ignore */
  }
  try {
    faux.kill('SIGKILL');
  } catch {
    /* ignore */
  }
  fs.rmSync(workDir, { recursive: true, force: true });
};

const waitForFaux = async () => {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${FAUX_PORT}/v1/models`);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('faux openai server failed to start');
};

const readFauxEntries = () =>
  fs
    .readFileSync(fauxLog, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .filter(entry => Array.isArray(entry.messages));

try {
  await waitForFaux();

  const staticDir = fs.existsSync(path.join(BUILT_WEB_CLIENT_DIR, 'index.html'))
    ? BUILT_WEB_CLIENT_DIR
    : undefined;
  const fallbackStaticDir = staticDir ?? path.join(workDir, 'static');
  if (!staticDir) {
    fs.mkdirSync(fallbackStaticDir, { recursive: true });
    fs.writeFileSync(path.join(fallbackStaticDir, 'index.html'), '<!doctype html><div id="app">web-e2e</div>');
  }

  webServer = await startWebServer({
    dataDir,
    staticDir: fallbackStaticDir,
    host: '127.0.0.1',
    port: 0,
    token: 'web-faux-e2e-token',
    enableAwaiters: false,
  });

  // 1. Auth gate & cookie issuance
  const unauthRpc = await rawHttpRequest({
    port: webServer.port,
    method: 'POST',
    path: '/api/rpc',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'config:get', args: [] }),
  });
  assert.equal(unauthRpc.status, 401, 'unauthenticated /api/rpc must be rejected with 401');

  webClient = await createWebClient({ port: webServer.port, token: 'web-faux-e2e-token' });
  assert.ok(webClient.setCookieHeader.includes('HttpOnly'), 'session cookie must be HttpOnly');
  assert.ok(webClient.setCookieHeader.includes('SameSite=Strict'), 'session cookie must be SameSite=Strict');
  assert.ok(webClient.clientId > 0, 'SSE ready event must provide positive clientId');

  const rootHtml = await rawHttpRequest({
    port: webServer.port,
    method: 'GET',
    path: '/',
    headers: { Cookie: webClient.cookie },
  });
  assert.equal(rootHtml.status, 200, 'authenticated GET / must serve index.html');
  assert.ok(rootHtml.body.includes('<!doctype html>') || rootHtml.body.includes('<!DOCTYPE html>'));

  // 2. Workspace selection & thread creation via real RPC
  const addedWorkspace = await webClient.rpc('workspaces:add-by-path', [workspaceDir]);
  assert.ok(addedWorkspace?.id, 'workspaces:add-by-path must return a real persisted workspace id');
  assert.equal(
    fs.realpathSync(addedWorkspace.path),
    fs.realpathSync(workspaceDir),
    'persisted workspace path must match canonical workspaceDir'
  );

  const visibleWorkspaces = await webClient.rpc('workspaces:getVisible', []);
  assert.ok(
    visibleWorkspaces.some(ws => ws.id === addedWorkspace.id),
    'workspaces:getVisible must include added workspace'
  );
  const fetchedWorkspace = await webClient.rpc('workspaces:getById', [addedWorkspace.id]);
  assert.equal(fetchedWorkspace?.id, addedWorkspace.id, 'workspaces:getById must resolve added workspace');

  const thread = await webClient.rpc('chat:threads:create', [
    {
      id: 'web-faux-thread-1',
      title: 'Web Faux Thread',
      provider_type: 'openai-compatible',
      provider_id: 'faux_web',
      model: 'faux-e2e-model',
      workspace_id: addedWorkspace.id,
      work_mode: 'work',
    },
  ]);
  assert.equal(thread.id, 'web-faux-thread-1');
  assert.equal(thread.workspace_id, addedWorkspace.id);
  assert.equal(thread.work_mode, 'work');

  // 3. Turn 1: E2E_TASK executes real shell tool (bash/pwsh) x2 and streams SSE UI chunks
  const turn1 = await webClient.streamTurn({
    threadId: thread.id,
    providerType: 'openai-compatible',
    providerId: 'faux_web',
    model: 'faux-e2e-model',
    messages: [{ id: 'web-u1', role: 'user', parts: [{ type: 'text', text: 'E2E_TASK web-run' }] }],
  });
  assert.equal(turn1.result.success, true, `web turn 1 failed: ${turn1.result.error ?? ''}`);
  assert.ok(
    turn1.chunks.some(c => c.type === 'start') && turn1.chunks.some(c => c.type === 'finish'),
    'SSE stream must emit start and finish UI chunks'
  );
  assert.ok(
    turn1.chunks.some(c => c.type === 'tool-input-available' || c.type === 'tool-output-available'),
    'SSE stream must emit live tool lifecycle chunks'
  );
  assert.equal(
    fs.readFileSync(path.join(workspaceDir, 'e2e/hello.txt'), 'utf8'),
    'e2e-written-by-agent',
    `Web ${SHELL_TOOL} tool must write e2e/hello.txt inside bound workspace`
  );
  assert.equal(
    fs.readFileSync(path.join(workspaceDir, 'e2e/second.txt'), 'utf8'),
    'e2e-second-approval',
    `Web ${SHELL_TOOL} tool must write e2e/second.txt inside bound workspace`
  );

  // 4. Turn 2: Multi-turn history replay (CHECK_HISTORY) + KV-cache prefix stability
  const messagesAfterTurn1 = await webClient.rpc('chat:messages:list', [thread.id]);
  assert.equal(messagesAfterTurn1.length, 2, 'chat:messages:list must return user + assistant messages');

  const turn2 = await webClient.streamTurn({
    threadId: thread.id,
    providerType: 'openai-compatible',
    providerId: 'faux_web',
    model: 'faux-e2e-model',
    messages: [
      ...messagesAfterTurn1,
      { id: 'web-u2', role: 'user', parts: [{ type: 'text', text: 'CHECK_HISTORY web-t2' }] },
    ],
  });
  assert.equal(turn2.result.success, true, `web turn 2 failed: ${turn2.result.error ?? ''}`);
  const turn2Text = turn2.chunks
    .filter(c => c.type === 'text-delta')
    .map(c => c.delta ?? '')
    .join('');
  assert.ok(
    turn2Text.includes('HISTORY_REPORT') && turn2Text.includes('tool_msgs=2'),
    `expected HISTORY_REPORT with tool_msgs=2, got: ${turn2Text}`
  );

  const fauxEntries = readFauxEntries();
  const turn1FinalReq = [...fauxEntries]
    .reverse()
    .find(e => e.lastUserText === 'E2E_TASK web-run' && e.toolMsgs === 2);
  const turn2Req = fauxEntries.find(e => e.lastUserText === 'CHECK_HISTORY web-t2');
  assert.ok(turn1FinalReq && turn2Req, 'expected turn 1 final step and turn 2 request in faux log');
  assert.equal(turn1FinalReq.sessionAffinity, thread.id);
  assert.equal(turn2Req.sessionAffinity, thread.id);
  assert.deepEqual(
    turn2Req.messages.slice(0, turn1FinalReq.messages.length),
    turn1FinalReq.messages,
    'Web turn 2 wire prefix must match turn 1 final step byte-for-byte for KV cache hit'
  );

  // 5. Turn 3 + /compact RPC (`chat:threads:compact`) + post-compaction turn
  const messagesAfterTurn2 = await webClient.rpc('chat:messages:list', [thread.id]);
  const turn3 = await webClient.streamTurn({
    threadId: thread.id,
    providerType: 'openai-compatible',
    providerId: 'faux_web',
    model: 'faux-e2e-model',
    messages: [
      ...messagesAfterTurn2,
      { id: 'web-u3', role: 'user', parts: [{ type: 'text', text: 'WRITE_FILE:e2e/turn3.txt:before-compact' }] },
    ],
  });
  assert.equal(turn3.result.success, true, `web turn 3 failed: ${turn3.result.error ?? ''}`);
  assert.equal(fs.readFileSync(path.join(workspaceDir, 'e2e/turn3.txt'), 'utf8'), 'before-compact');

  const compactRes = await webClient.rpc('chat:threads:compact', [thread.id]);
  assert.equal(compactRes.compacted, true, `expected chat:threads:compact to compact, got: ${JSON.stringify(compactRes)}`);
  assert.ok(compactRes.omittedCount >= 1, 'compaction must omit at least one older message');
  assert.ok(typeof compactRes.summary === 'string' && compactRes.summary.length > 0, 'compaction must persist summary');

  const sessionJsonl = fs.readFileSync(path.join(dataDir, 'sessions', `${thread.id}.jsonl`), 'utf8');
  assert.ok(sessionJsonl.includes('compaction_checkpoint'), 'session JSONL must persist compaction_checkpoint event');

  // Post-compaction turn must carry <compacted-summary> on the wire
  const messagesAfterCompact = await webClient.rpc('chat:messages:list', [thread.id]);
  const turn4 = await webClient.streamTurn({
    threadId: thread.id,
    providerType: 'openai-compatible',
    providerId: 'faux_web',
    model: 'faux-e2e-model',
    messages: [
      ...messagesAfterCompact,
      { id: 'web-u4', role: 'user', parts: [{ type: 'text', text: 'POST_COMPACT_PING' }] },
    ],
  });
  assert.equal(turn4.result.success, true, `post-compaction web turn failed: ${turn4.result.error ?? ''}`);
  const turn4Req = readFauxEntries().find(e => e.lastUserText === 'POST_COMPACT_PING');
  assert.ok(turn4Req, 'expected post-compaction request in faux log');
  assert.ok(
    turn4Req.messages.some(m => m.role === 'user' && JSON.stringify(m.content ?? '').includes('<compacted-summary>')),
    `post-compaction turn must inject <compacted-summary> in a user message, got: ${JSON.stringify(turn4Req.messages.map(m => ({ role: m.role, content: String(JSON.stringify(m.content)).slice(0, 120) })))}`
  );

  console.log(
    `[web-faux-e2e] PASS — real startWebServer + ChatService auth cookie, SSE streaming, workspace binding, ${SHELL_TOOL} tool execution, KV-cache prefix stability, and /compact verified`
  );
} finally {
  await cleanup();
}
