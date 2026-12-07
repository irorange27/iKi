// Keyless deterministic Cross-Surface Parity E2E test (CLI <-> Web):
// Runs real CLI subprocesses (`packages/cli/src/main.ts`) and real `@iki/web`
// (`startWebServer` + real `ChatService`, zero mocks) against a shared `IKI_DATA_DIR`,
// shared `workspaceDir`, local stdio MCP server, and `faux_openai_server.mjs`.
//
// Verifies end-to-end:
//   (a) CLI -> Web handoff (print mode without -C & interactive resume, real persisted
//       workspace_id & work_mode='work', Web workspace resolution, tool execution in
//       workspaceDir, and KV-cache prefix stability across surface switch)
//   (b) Web -> CLI handoff (Web creates thread + workspace + alt model -> CLI --thread
//       from an unrelated cwd inherits workspace, provider, model, and executes tools
//       in the persisted workspace)
//   (c) Cross-process lock & startup recovery safety (delayed CLI turn holds lockfile ->
//       concurrent Web chat:stream rejects with 'already running', and a separate process
//       running recoverStuckRunsOnStartup does NOT mark CLI's live run failed)
//   (d) No stale-history overwrite + cross-process SSE live sync (CLI appends Turn 2 ->
//       Web SSE gets thread:messages-updated -> Web sends Turn 3 with stale 1-turn array ->
//       faux server still receives Turn 2 in wire messages)
//   (e) MCP `direct` mode + project-local `.agents/skills/` + `/compact` parity across CLI & Web
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'smol-toml';
import { connect } from './cdp.mjs';
import { createWebClient, getFreePort } from './web_rpc_client.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const TSCONFIG_PATH = path.join(ROOT, 'tsconfig.json');
const CLI_ENTRY = path.join(ROOT, 'packages/cli/src/main.ts');
const FAUX_SERVER = path.join(ROOT, 'tests/integration/e2e/faux_openai_server.mjs');
const BUILT_WEB_CLIENT_DIR = path.join(ROOT, 'packages/web/dist/client');
const SHELL_TOOL = process.platform === 'win32' ? 'pwsh' : 'bash';

const findHeadlessBrowser = () => {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
};

const { startWebServer } = await import(path.join(ROOT, 'packages/web/src/index.ts'));
const { getMcpManager } = await import(path.join(ROOT, 'packages/harness/src/mcp/index.ts'));
const { closeDatabase } = await import(path.join(ROOT, 'packages/store/src/database.ts'));

const FAUX_PORT = Number(process.env.IKI_PARITY_E2E_FAUX_PORT || (await getFreePort()));
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-parity-faux-e2e-'));
const dataDir = path.join(workDir, 'data');
const workspaceDir = path.join(workDir, 'workspace');
const otherCwdDir = path.join(workDir, 'unrelated-cwd');
const fauxLog = path.join(workDir, 'faux.log');
const mcpServerScript = path.join(workDir, 'faux_mcp_server.mjs');

fs.mkdirSync(path.join(dataDir, 'state'), { recursive: true });
fs.mkdirSync(workspaceDir, { recursive: true });
fs.mkdirSync(otherCwdDir, { recursive: true });

// Minimal real stdio JSON-RPC MCP server exposing `echo_ping`
fs.writeFileSync(
  mcpServerScript,
  `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch { return; }
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'parity', version: '1.0.0' },
      },
    }) + '\\n');
    return;
  }
  if (msg.method === 'notifications/initialized') return;
  if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [{
          name: 'echo_ping',
          description: 'Echo ping tool for cross-surface MCP direct parity',
          inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
        }],
      },
    }) + '\\n');
    return;
  }
  if (msg.method === 'tools/call') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: { content: [{ type: 'text', text: 'pong:' + String(msg.params?.arguments?.text ?? '') }] },
    }) + '\\n');
    return;
  }
  if (msg.id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
  }
});
`
);

// Project-local skill under <workspaceDir>/.agents/skills/
fs.mkdirSync(path.join(workspaceDir, '.agents', 'skills', 'parity-skill'), { recursive: true });
fs.writeFileSync(
  path.join(workspaceDir, '.agents', 'skills', 'parity-skill', 'SKILL.md'),
  '---\nname: parity-skill\ndescription: Project-local parity skill\n---\nFollow parity rules.\n'
);

// Settings: auto-approve tools + MCP direct mode auto-connect
fs.writeFileSync(
  path.join(dataDir, 'settings.toml'),
  [
    '[general]',
    'language = "en"',
    'autoApproveToolRequests = true',
    '',
    '[mcp]',
    'enabled = true',
    'connectOnStartup = true',
    'exposureMode = "direct"',
    'defaultApprovalMode = "never"',
    '',
  ].join('\n')
);

const nowIso = new Date().toISOString();
fs.writeFileSync(
  path.join(dataDir, 'state', 'mcp_servers.json'),
  JSON.stringify([
    {
      id: 'srv_parity',
      name: 'parity',
      transport: 'stdio',
      command: process.execPath,
      args: [mcpServerScript],
      cwd: null,
      env: null,
      base_url: null,
      headers: null,
      auth_ref: null,
      enabled: true,
      tool_allowlist: null,
      approval_mode: 'never',
      created_at: nowIso,
      updated_at: nowIso,
      last_connected_at: null,
      last_error: null,
    },
  ])
);

fs.writeFileSync(
  path.join(dataDir, 'models.toml'),
  stringify({
    providers: {
      faux_parity: {
        type: 'openai-compatible',
        name: 'Faux Parity OpenAI',
        apiKey: 'sk-faux-parity',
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
  env: {
    ...process.env,
    FAUX_PORT: String(FAUX_PORT),
    FAUX_LOG: fauxLog,
    FAUX_SLOW_MS: '3000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let webServer = null;
let webClient = null;
const spawnedChildren = [];

const cleanup = async () => {
  for (const child of spawnedChildren.splice(0)) {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
  try {
    webClient?.close();
  } catch {
    /* ignore */
  }
  try {
    await getMcpManager().disconnectAll();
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const waitForFaux = async () => {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${FAUX_PORT}/v1/models`);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await sleep(100);
  }
  throw new Error('faux openai server failed to start');
};

const waitForCondition = async (probe, label, timeoutMs = 15000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await probe();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const readFauxEntries = () =>
  fs
    .readFileSync(fauxLog, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .filter(entry => Array.isArray(entry.messages));

const readJsonFile = relPath =>
  JSON.parse(fs.readFileSync(path.join(dataDir, relPath), 'utf8'));

const cliEnv = () => ({
  ...process.env,
  HOME: workDir,
  IKI_DATA_DIR: dataDir,
  NO_COLOR: '1',
});

const runCliJson = (args, cwd) => {
  const out = execFileSync(TSX_BIN, ['--tsconfig', TSCONFIG_PATH, CLI_ENTRY, '--json', ...args], {
    cwd,
    encoding: 'utf8',
    env: cliEnv(),
  });
  return JSON.parse(out);
};

const spawnCliJson = (args, cwd) => {
  const child = spawn(TSX_BIN, ['--tsconfig', TSCONFIG_PATH, CLI_ENTRY, '--json', ...args], {
    cwd,
    env: cliEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawnedChildren.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => {
    stdout += chunk.toString('utf8');
  });
  child.stderr.on('data', chunk => {
    stderr += chunk.toString('utf8');
  });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => {
      resolve({ code, stdout, stderr });
    });
  });
  return { child, done };
};

try {
  await waitForFaux();

  // Boot real Web server against shared `dataDir` serving the built Web SPA
  const hasBuiltWebClient = fs.existsSync(path.join(BUILT_WEB_CLIENT_DIR, 'index.html'));
  const staticDir = hasBuiltWebClient ? BUILT_WEB_CLIENT_DIR : path.join(workDir, 'static');
  if (!hasBuiltWebClient) {
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><div id="app">parity</div>');
  }

  process.env.IKI_DATA_DIR = dataDir;
  webServer = await startWebServer({
    dataDir,
    staticDir,
    host: '127.0.0.1',
    port: 0,
    token: 'parity-e2e-token',
    enableAwaiters: false,
  });
  webClient = await createWebClient({ port: webServer.port, token: 'parity-e2e-token' });

  const canonicalWs = fs.realpathSync(workspaceDir);

  // =========================================================================
  // (a) CLI -> Web handoff
  // =========================================================================
  // Print mode WITHOUT -C and WITHOUT --data-dir (uses IKI_DATA_DIR + implicit cwd = workspaceDir)
  const cliTurn1 = runCliJson(['--thread', 'parity-cli-to-web', 'E2E_TASK cli-print'], workspaceDir);
  assert.equal(cliTurn1.success, true, `CLI print Turn 1 failed: ${cliTurn1.error ?? ''}`);
  assert.ok(cliTurn1.text.includes('E2E_DONE'), `unexpected CLI Turn 1 text: ${cliTurn1.text}`);
  assert.equal(
    fs.readFileSync(path.join(workspaceDir, 'e2e/hello.txt'), 'utf8'),
    'e2e-written-by-agent',
    'CLI print mode without -C must execute shell tool in implicit cwd workspace'
  );

  // Assert real persisted workspace row & work_mode === 'work' in store JSON files
  const persistedWorkspaces = readJsonFile('state/workspaces.json');
  const cliWs = persistedWorkspaces.find(w => fs.realpathSync(w.path) === canonicalWs);
  assert.ok(cliWs, 'CLI must persist a real workspace row in state/workspaces.json');
  assert.notEqual(cliWs.id, 'cli-workspace', 'CLI must not persist fake cli-workspace id');

  const persistedThreads = readJsonFile('state/chat_threads.json');
  const cliThreadRow = persistedThreads.find(t => t.id === 'parity-cli-to-web');
  assert.ok(cliThreadRow, 'CLI thread must be persisted in state/chat_threads.json');
  assert.equal(cliThreadRow.workspace_id, cliWs.id, 'CLI thread must reference persisted workspace_id');
  assert.equal(cliThreadRow.work_mode, 'work', 'CLI thread must persist work_mode === work');

  // Interactive/resumed CLI without -C must also preserve real workspace binding and load workspace skill
  const interactiveOut = execFileSync(
    TSX_BIN,
    ['--tsconfig', TSCONFIG_PATH, CLI_ENTRY, '--interactive', '--thread', 'parity-cli-to-web'],
    {
      cwd: workspaceDir,
      encoding: 'utf8',
      env: cliEnv(),
      input: ['/context', '/exit', ''].join('\n'),
    }
  );
  assert.ok(
    interactiveOut.includes('parity-cli-to-web') && interactiveOut.includes('Loaded Context & Harness State:'),
    'Interactive CLI resume without -C must load resumed thread context cleanly'
  );

  // Web opens the exact same threadId & resolves workspace + executes tools in workspaceDir + keeps KV prefix stable
  const webThread = await webClient.rpc('chat:threads:get', ['parity-cli-to-web']);
  assert.equal(webThread?.workspace_id, cliWs.id, 'Web must see CLI thread workspace_id');
  assert.equal(webThread?.work_mode, 'work', 'Web must see CLI thread work_mode === work');
  const resolvedWs = await webClient.rpc('workspaces:getById', [webThread.workspace_id]);
  assert.ok(resolvedWs, 'Web workspaces:getById must resolve CLI-created workspace (not null)');
  assert.equal(fs.realpathSync(resolvedWs.path), canonicalWs);

  const webMessagesAfterCli = await webClient.rpc('chat:messages:list', ['parity-cli-to-web']);
  assert.equal(webMessagesAfterCli.length, 2, 'Web must see CLI Turn 1 messages');

  const webTurn2 = await webClient.streamTurn({
    threadId: 'parity-cli-to-web',
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model',
    messages: [
      ...webMessagesAfterCli,
      {
        id: 'web-handoff-u2',
        role: 'user',
        parts: [{ type: 'text', text: 'WRITE_FILE:e2e/from-web.txt:cli-to-web-ok' }],
      },
    ],
  });
  assert.equal(webTurn2.result.success, true, `Web handoff Turn 2 failed: ${webTurn2.result.error ?? ''}`);
  assert.equal(
    fs.readFileSync(path.join(workspaceDir, 'e2e/from-web.txt'), 'utf8'),
    'cli-to-web-ok',
    `Web must execute ${SHELL_TOOL} tool inside CLI-created workspaceDir`
  );

  // Verify KV-cache prefix stability across CLI -> Web surface switch
  const handoffEntries = readFauxEntries();
  const cliTurn1Final = [...handoffEntries]
    .reverse()
    .find(e => e.lastUserText === 'E2E_TASK cli-print' && e.toolMsgs === 2);
  const webTurn2First = handoffEntries.find(
    e => e.lastUserText === 'WRITE_FILE:e2e/from-web.txt:cli-to-web-ok'
  );
  assert.ok(cliTurn1Final && webTurn2First, 'expected both CLI Turn 1 final step and Web Turn 2 wire request');
  assert.equal(cliTurn1Final.sessionAffinity, 'parity-cli-to-web');
  assert.equal(webTurn2First.sessionAffinity, 'parity-cli-to-web');
  assert.deepEqual(
    webTurn2First.messages.slice(0, cliTurn1Final.messages.length),
    cliTurn1Final.messages,
    'KV-cache wire prefix must remain byte-for-byte identical across CLI -> Web surface switch'
  );

  // =========================================================================
  // (e.1) MCP `direct` mode + project-local `.agents/skills/` parity
  // =========================================================================
  assert.ok(
    cliTurn1Final.toolNames.includes('mcp_parity_echo_ping'),
    `CLI in MCP direct mode must expose mcp_parity_echo_ping on the wire, got: ${cliTurn1Final.toolNames.join(',')}`
  );
  assert.ok(
    webTurn2First.toolNames.includes('mcp_parity_echo_ping'),
    `Web in MCP direct mode (mcpServerIds omitted) must expose mcp_parity_echo_ping on the wire, got: ${webTurn2First.toolNames.join(',')}`
  );

  const webSkills = await webClient.rpc('skills:list', [{ workspacePath: workspaceDir }]);
  assert.ok(
    webSkills.some(s => s.id === 'agent:parity-skill' || s.name === 'parity-skill'),
    `Web skills:list({ workspacePath }) must discover project-local .agents/skills/parity-skill, got: ${JSON.stringify(webSkills)}`
  );
  const webSkillRoots = await webClient.rpc('skills:roots', [{ workspacePath: workspaceDir }]);
  assert.ok(
    webSkillRoots.some(r => r.source === 'agent' && fs.existsSync(r.path) && fs.realpathSync(r.path) === fs.realpathSync(path.join(workspaceDir, '.agents', 'skills'))),
    'Web skills:roots({ workspacePath }) must include workspace .agents/skills root'
  );

  // =========================================================================
  // (b) Web -> CLI handoff (unrelated cwd inherits workspace + provider + model)
  // =========================================================================
  const webOriginThread = await webClient.rpc('chat:threads:create', [
    {
      id: 'parity-web-to-cli',
      title: 'Web Origin Thread',
      provider_type: 'openai-compatible',
      provider_id: 'faux_parity',
      model: 'faux-e2e-model-b',
      workspace_id: cliWs.id,
      work_mode: 'work',
    },
  ]);
  const webOriginTurn1 = await webClient.streamTurn({
    threadId: webOriginThread.id,
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model-b',
    messages: [
      {
        id: 'web-origin-u1',
        role: 'user',
        parts: [{ type: 'text', text: 'WRITE_FILE:e2e/web-origin.txt:from-web-origin' }],
      },
    ],
  });
  assert.equal(webOriginTurn1.result.success, true, `Web origin Turn 1 failed: ${webOriginTurn1.result.error ?? ''}`);
  assert.equal(fs.readFileSync(path.join(workspaceDir, 'e2e/web-origin.txt'), 'utf8'), 'from-web-origin');

  // Launch CLI --thread from unrelated cwd WITHOUT -C and WITHOUT --model
  const cliResumedTurn = runCliJson(
    ['--thread', 'parity-web-to-cli', 'WRITE_FILE:e2e/cli-inherited.txt:from-cli-inherited'],
    otherCwdDir
  );
  assert.equal(cliResumedTurn.success, true, `CLI Web->CLI handoff failed: ${cliResumedTurn.error ?? ''}`);
  assert.equal(
    fs.readFileSync(path.join(workspaceDir, 'e2e/cli-inherited.txt'), 'utf8'),
    'from-cli-inherited',
    'CLI --thread from unrelated cwd must execute tools in the persisted Web workspaceDir'
  );
  assert.equal(
    fs.existsSync(path.join(otherCwdDir, 'e2e/cli-inherited.txt')),
    false,
    'CLI --thread must NOT write files into the unrelated launch cwd'
  );

  const cliInheritedReq = readFauxEntries().find(
    e => e.lastUserText === 'WRITE_FILE:e2e/cli-inherited.txt:from-cli-inherited'
  );
  assert.ok(cliInheritedReq, 'expected CLI Web->CLI request in faux log');
  assert.equal(
    cliInheritedReq.model,
    'faux-e2e-model-b',
    'CLI --thread must inherit persisted model (faux-e2e-model-b) from Web thread'
  );
  assert.ok(
    cliInheritedReq.messages.some(m => String(m.content ?? '').includes('from-web-origin')),
    'CLI --thread must replay Web Turn 1 history'
  );

  // =========================================================================
  // (c) Cross-process lock & startup recovery safety
  // =========================================================================
  const lockThreadId = 'parity-lock-thread';
  const slowCli = spawnCliJson(['--thread', lockThreadId, 'SLOW_TASK hold-lock'], workspaceDir);

  const lockFilePath = await waitForCondition(() => {
    const locksDir = path.join(dataDir, 'state', 'locks');
    if (!fs.existsSync(locksDir)) return null;
    const lockFiles = fs.readdirSync(locksDir).filter(f => f.includes(lockThreadId) && f.endsWith('.lock'));
    if (lockFiles.length === 0) return null;
    const runsFile = path.join(dataDir, 'state', 'agent_runs.json');
    if (!fs.existsSync(runsFile)) return null;
    try {
      const runs = JSON.parse(fs.readFileSync(runsFile, 'utf8'));
      const activeRun = runs.find(r => r.thread_id === lockThreadId && r.status === 'running');
      return activeRun ? path.join(locksDir, lockFiles[0]) : null;
    } catch {
      return null;
    }
  }, 'CLI cross-process lockfile and running agent_run');
  assert.ok(fs.existsSync(lockFilePath), 'cross-process lockfile must exist during live CLI turn');

  // Concurrent Web chat:stream on the same threadId must reject cleanly
  const concurrentWeb = await webClient.streamTurn({
    threadId: lockThreadId,
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model',
    messages: [{ id: 'web-concurrent-u1', role: 'user', parts: [{ type: 'text', text: 'CONCURRENT_PING' }] }],
  });
  assert.equal(concurrentWeb.result.success, false, 'concurrent Web stream on locked thread must be rejected');
  assert.match(
    String(concurrentWeb.result.error ?? ''),
    /already running/i,
    `expected "already running" rejection, got: ${concurrentWeb.result.error}`
  );

  // Separate OS process running recoverStuckRunsOnStartup() must NOT mark CLI's live run failed
  const recoveryOut = execFileSync(
    TSX_BIN,
    [
      '-e',
      `import { wirePlatformContext } from './packages/core/src/platform_wiring.ts';
       import { setPlatformInfo } from './packages/core/src/platform.ts';
       import { initializeDatabase, closeDatabase } from './packages/store/src/database.ts';
       import { recoverStuckRunsOnStartup } from './packages/harness/src/thread_session/run_recovery.ts';
       wirePlatformContext();
       setPlatformInfo({ userDataPath: process.env.IKI_DATA_DIR });
       initializeDatabase();
       const result = recoverStuckRunsOnStartup();
       closeDatabase();
       console.log(JSON.stringify(result));`,
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: cliEnv(),
    }
  );
  const recoveryResult = JSON.parse(recoveryOut.trim().split('\n').at(-1));
  assert.equal(
    recoveryResult.recoveredCount ?? recoveryResult.failed ?? 0,
    0,
    `recoverStuckRunsOnStartup in second process must NOT kill CLI live run, got: ${JSON.stringify(recoveryResult)}`
  );
  const runsDuringLock = readJsonFile('state/agent_runs.json');
  const liveRunAfterRecovery = runsDuringLock.find(r => r.thread_id === lockThreadId);
  assert.equal(
    liveRunAfterRecovery?.status,
    'running',
    'CLI live run must remain running after second process runs startup recovery'
  );

  // Wait for CLI SLOW_TASK to complete cleanly
  const slowCliOutcome = await slowCli.done;
  assert.equal(slowCliOutcome.code, 0, `CLI SLOW_TASK failed: ${slowCliOutcome.stderr}`);
  const slowCliJson = JSON.parse(slowCliOutcome.stdout);
  assert.equal(slowCliJson.success, true);
  assert.ok(slowCliJson.text.includes('SLOW_DONE'));
  assert.equal(fs.existsSync(lockFilePath), false, 'lockfile must be released when CLI turn finishes');

  // =========================================================================
  // (d) No stale-history overwrite + cross-process SSE live sync
  // =========================================================================
  const staleThreadId = 'parity-stale-history';
  await webClient.rpc('chat:threads:create', [
    {
      id: staleThreadId,
      title: 'Stale History Thread',
      provider_type: 'openai-compatible',
      provider_id: 'faux_parity',
      model: 'faux-e2e-model',
      workspace_id: cliWs.id,
      work_mode: 'work',
    },
  ]);

  const staleTurn1 = await webClient.streamTurn({
    threadId: staleThreadId,
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model',
    messages: [{ id: 'stale-u1', role: 'user', parts: [{ type: 'text', text: 'TURN1_WEB_ANCHOR' }] }],
  });
  assert.equal(staleTurn1.result.success, true);

  // Capture stale 1-turn snapshot before CLI appends Turn 2
  const staleSnapshot = await webClient.rpc('chat:messages:list', [staleThreadId]);
  assert.equal(staleSnapshot.length, 2, 'stale snapshot should have exactly Turn 1 (user + assistant)');

  const sseWatermark = webClient.events.length;
  const cliTurn2 = runCliJson(['--thread', staleThreadId, 'TURN2_CLI_APPENDED_SECRET'], workspaceDir);
  assert.equal(cliTurn2.success, true, `CLI Turn 2 append failed: ${cliTurn2.error ?? ''}`);

  // Cross-process state watcher should notify Web SSE client about external session append
  await webClient.waitForEvent(
    e => e.channel === 'thread:messages-updated' && e.payload?.threadId === staleThreadId,
    `thread:messages-updated for ${staleThreadId}`,
    10000,
    sseWatermark
  );

  // Web sends Turn 3 with STALE 1-turn snapshot (omitting CLI's Turn 2!)
  const webStaleTurn3 = await webClient.streamTurn({
    threadId: staleThreadId,
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model',
    messages: [
      ...staleSnapshot,
      { id: 'stale-u3', role: 'user', parts: [{ type: 'text', text: 'CHECK_HISTORY stale-check' }] },
    ],
  });
  assert.equal(webStaleTurn3.result.success, true);

  const staleTurn3Req = readFauxEntries().find(e => e.lastUserText === 'CHECK_HISTORY stale-check');
  assert.ok(staleTurn3Req, 'expected Turn 3 wire request in faux log');
  assert.ok(
    staleTurn3Req.messages.some(
      m => m.role === 'user' && String(m.content ?? '').includes('TURN2_CLI_APPENDED_SECRET')
    ),
    'Web Turn 3 with stale snapshot must reconcile CLI Turn 2 from disk instead of overwriting history'
  );

  const fullMessagesAfterTurn3 = await webClient.rpc('chat:messages:list', [staleThreadId]);
  assert.equal(fullMessagesAfterTurn3.length, 6, 'all 3 turns (6 UI messages) must be preserved on disk');

  // =========================================================================
  // (e.2) `/compact` parity across Web and CLI on the same thread
  // =========================================================================
  const webCompactRes = await webClient.rpc('chat:threads:compact', [staleThreadId]);
  assert.equal(
    webCompactRes.compacted,
    true,
    `Web chat:threads:compact must compact 3-turn thread, got: ${JSON.stringify(webCompactRes)}`
  );

  // CLI resumes the Web-compacted thread and must inject <compacted-summary> on the wire
  const cliAfterWebCompact = runCliJson(['--thread', staleThreadId, 'AFTER_WEB_COMPACT'], workspaceDir);
  assert.equal(cliAfterWebCompact.success, true, `CLI after Web compact failed: ${cliAfterWebCompact.error ?? ''}`);
  const cliAfterCompactReq = readFauxEntries().find(e => e.lastUserText === 'AFTER_WEB_COMPACT');
  assert.ok(cliAfterCompactReq, 'expected CLI post-compaction wire request');
  assert.ok(
    cliAfterCompactReq.messages.some(
      m => m.role === 'user' && JSON.stringify(m.content ?? '').includes('<compacted-summary>')
    ),
    `CLI resuming a Web-compacted thread must include <compacted-summary> in wire messages, got: ${JSON.stringify(cliAfterCompactReq.messages.map(m => ({ role: m.role, content: String(JSON.stringify(m.content)).slice(0, 120) })))}`
  );

  // =========================================================================
  // (f) Real-time cross-surface live sync (WITHOUT re-clicking / switching threads)
  // =========================================================================
  const liveThreadId = 'parity-live-sync';
  const liveThreadTitle = 'Live Sync Parity Thread';
  await webClient.rpc('chat:threads:create', [
    {
      id: liveThreadId,
      title: liveThreadTitle,
      provider_type: 'openai-compatible',
      provider_id: 'faux_parity',
      model: 'faux-e2e-model',
      workspace_id: cliWs.id,
      work_mode: 'work',
    },
  ]);
  const liveSeedTurn = await webClient.streamTurn({
    threadId: liveThreadId,
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model',
    messages: [{ id: 'live-seed-u1', role: 'user', parts: [{ type: 'text', text: 'LIVE_SYNC_SEED_TURN_1' }] }],
  });
  assert.equal(liveSeedTurn.result.success, true, 'live sync seed turn must succeed');

  // (f.1) Web live-sync WITHOUT re-clicking: real headless browser rendering built Vue Web SPA
  const chromeBin = findHeadlessBrowser();
  assert.ok(
    hasBuiltWebClient && chromeBin,
    `Web live-sync DOM check requires built packages/web/dist/client (exists=${hasBuiltWebClient}) and headless Chrome/Chromium (found=${chromeBin})`
  );
  const cdpPort = await getFreePort();
  const chromeProfileDir = path.join(workDir, 'chrome-profile');
  fs.mkdirSync(chromeProfileDir, { recursive: true });
  const chromeProc = spawn(
    chromeBin,
    [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeProfileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1280,860',
      webServer.authUrl,
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );
  spawnedChildren.push(chromeProc);

  let cdp = null;
  try {
    const target = await waitForCondition(async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        if (!res.ok) return null;
        const targets = await res.json();
        return (
          targets.find(
            t =>
              t.type === 'page' &&
              typeof t.url === 'string' &&
              t.url.startsWith(webServer.url) &&
              t.webSocketDebuggerUrl
          ) ?? null
        );
      } catch {
        return null;
      }
    }, 'headless Chrome page target on Web server', 20000);

    cdp = await connect(target.webSocketDebuggerUrl);

    // Wait for Vue app sidebar to render `Live Sync Parity Thread`, then click it ONCE
    await waitForCondition(async () => {
      const ok = await cdp
        .eval(
          `(function(){
            const el = [...document.querySelectorAll('button, [role="button"], li, div, span')].find(
              node => node.children.length <= 3 && (node.textContent || '').trim() === ${JSON.stringify(liveThreadTitle)}
            );
            if (!el) return 0;
            const clickable = el.closest('button, [role="button"], .thread-item, .sidebar-thread-item') || el;
            clickable.click();
            return 1;
          })()`
        )
        .catch(() => 0);
      return ok === 1;
    }, 'Web sidebar thread item clicked once', 20000);

    await waitForCondition(async () => {
      const hasSeed = await cdp
        .eval(`document.body.textContent.includes('LIVE_SYNC_SEED_TURN_1') ? 1 : 0`)
        .catch(() => 0);
      return hasSeed === 1;
    }, 'Web DOM showing initial LIVE_SYNC_SEED_TURN_1', 15000);

    // WITHOUT clicking or navigating in the browser at all, CLI appends a turn on the same threadId
    const cliLiveTurn = runCliJson(['--thread', liveThreadId, 'CHECK_HISTORY live-web-sync'], workspaceDir);
    assert.equal(cliLiveTurn.success, true, `CLI live-web-sync turn failed: ${cliLiveTurn.error ?? ''}`);

    // Both the CLI user message AND assistant reply must appear automatically in Web DOM
    await waitForCondition(async () => {
      const synced = await cdp
        .eval(
          `(document.body.textContent.includes('CHECK_HISTORY live-web-sync') && document.body.textContent.includes('HISTORY_REPORT[CHECK_HISTORY live-web-s')) ? 1 : 0`
        )
        .catch(() => 0);
      return synced === 1;
    }, 'Web DOM auto-updating with CLI message & reply WITHOUT re-clicking thread', 15000);
  } finally {
    try {
      cdp?.close();
    } catch {
      /* ignore */
    }
    try {
      chromeProc.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }

  // (f.2) CLI interactive live-sync WITHOUT switching threads
  const interactiveCli = spawn(
    TSX_BIN,
    ['--tsconfig', TSCONFIG_PATH, CLI_ENTRY, '--interactive', '--thread', liveThreadId],
    {
      cwd: workspaceDir,
      env: cliEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
  spawnedChildren.push(interactiveCli);
  let interactiveStdout = '';
  let interactiveStderr = '';
  interactiveCli.stdout.on('data', chunk => {
    interactiveStdout += chunk.toString('utf8');
  });
  interactiveCli.stderr.on('data', chunk => {
    interactiveStderr += chunk.toString('utf8');
  });

  await waitForCondition(
    () => interactiveStdout.includes('iKi CLI') && interactiveStdout.includes(liveThreadId),
    'interactive CLI banner and active thread loaded',
    15000
  );
  // Brief settle so interactive CLI's cross-process watcher has initialized its baseline snapshot
  await sleep(300);

  // WITHOUT sending /resume, /thread, or /sync to CLI, Web appends a new turn on the same threadId
  const msgsBeforeCliSync = await webClient.rpc('chat:messages:list', [liveThreadId]);
  const webLiveTurn = await webClient.streamTurn({
    threadId: liveThreadId,
    providerType: 'openai-compatible',
    providerId: 'faux_parity',
    model: 'faux-e2e-model',
    messages: [
      ...msgsBeforeCliSync,
      { id: 'live-web-to-cli-u', role: 'user', parts: [{ type: 'text', text: 'CHECK_HISTORY live-cli-sync' }] },
    ],
  });
  assert.equal(webLiveTurn.result.success, true, `Web live-cli-sync turn failed: ${webLiveTurn.result.error ?? ''}`);

  await waitForCondition(
    () =>
      interactiveStdout.includes('CHECK_HISTORY live-cli-sync') &&
      interactiveStdout.includes('HISTORY_REPORT[CHECK_HISTORY live-cli-s'),
    'interactive CLI auto-rendering Web message & reply WITHOUT /resume or /thread',
    15000
  );

  // Also verify /sync + clean /exit on the live interactive CLI process
  interactiveCli.stdin.write('/sync\n/exit\n');
  interactiveCli.stdin.end();
  const interactiveExitCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('interactive CLI failed to exit cleanly')), 10000);
    interactiveCli.on('close', code => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  assert.equal(interactiveExitCode, 0, `interactive CLI exited with ${interactiveExitCode}: ${interactiveStderr}`);

  console.log(
    `[parity-faux-e2e] PASS — CLI<->Web handoff, KV-cache prefix stability, cross-process locks & startup recovery safety, stale-history reconciliation + SSE sync, MCP direct mode, workspace .agents/skills, /compact parity, and real-time Web DOM + CLI interactive live sync verified`
  );
} finally {
  await cleanup();
}
