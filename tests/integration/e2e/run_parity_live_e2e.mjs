// Real-API Cross-Surface Parity E2E test (CLI -> Web -> CLI relay on ONE threadId):
// Runs against a live LLM endpoint (default: local gateway on port 3425 using
// `workbuddy/hy4flash-free`). Self-skips cleanly if the endpoint is unreachable.
//
// Proves end-to-end across real surfaces with a real LLM:
//   - Turn 1 (CLI, implicit cwd, NO -C): live model writes `relay-1.txt` via shell tool
//     and persists a real `workspace_id` + `work_mode === 'work'`
//   - Turn 2 (Web, real `startWebServer`, same `dataDir` & `threadId`): live model reads
//     `relay-1.txt` via shell tool (proving workspace & tools stay active!) and writes `relay-2.txt`
//   - Turn 3 (CLI `--thread <id>` from an unrelated cwd, NO -C): live model recalls both
//     files from persisted session history and reports real `inputTokens > 0`
//
// Env overrides:
//   IKI_LIVE_BASE_URL   (default: http://127.0.0.1:3425/v1)
//   IKI_LIVE_MODEL      (default: workbuddy/hy4flash-free)
//   IKI_LIVE_PROVIDER   (default: openai-compatible)
//   IKI_LIVE_API_KEY    (default: local-gateway)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'smol-toml';
import { createWebClient } from './web_rpc_client.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BASE_URL = process.env.IKI_LIVE_BASE_URL || 'http://127.0.0.1:3425/v1';
const MODEL = process.env.IKI_LIVE_MODEL || 'workbuddy/hy4flash-free';
const PROVIDER_TYPE = process.env.IKI_LIVE_PROVIDER || 'openai-compatible';
const API_KEY = process.env.IKI_LIVE_API_KEY || 'local-gateway';
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const TSCONFIG_PATH = path.join(ROOT, 'tsconfig.json');
const CLI_ENTRY = path.join(ROOT, 'packages/cli/src/main.ts');
const SHELL_TOOL = process.platform === 'win32' ? 'pwsh' : 'bash';

const isGatewayReachable = async () => {
  try {
    const res = await fetch(`${BASE_URL.replace(/\/+$/, '')}/models`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
};

if (!(await isGatewayReachable())) {
  console.log(`[parity-live-e2e] SKIP — live endpoint unreachable at ${BASE_URL}`);
  process.exit(0);
}

const { startWebServer } = await import(path.join(ROOT, 'packages/web/src/index.ts'));
const { closeDatabase } = await import(path.join(ROOT, 'packages/store/src/database.ts'));

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-parity-live-e2e-'));
const dataDir = path.join(workDir, 'data');
const workspaceDir = path.join(workDir, 'workspace');
const unrelatedCwd = path.join(workDir, 'other-cwd');
const staticDir = path.join(workDir, 'static');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(workspaceDir, { recursive: true });
fs.mkdirSync(unrelatedCwd, { recursive: true });
fs.mkdirSync(staticDir, { recursive: true });
fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><div id="app">live</div>');

fs.writeFileSync(
  path.join(dataDir, 'settings.toml'),
  '[general]\nlanguage = "en"\nautoApproveToolRequests = true\n'
);
fs.writeFileSync(
  path.join(dataDir, 'models.toml'),
  stringify({
    providers: {
      live_gateway: {
        type: PROVIDER_TYPE,
        name: 'Live Gateway',
        apiKey: API_KEY,
        baseUrl: BASE_URL,
        models: [MODEL],
        availableModels: [MODEL],
        modelOptions: {},
        enabled: true,
      },
    },
  })
);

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
  fs.rmSync(workDir, { recursive: true, force: true });
};

const runCli = (args, cwd) => {
  const out = execFileSync(TSX_BIN, ['--tsconfig', TSCONFIG_PATH, CLI_ENTRY, '--json', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: workDir,
      IKI_DATA_DIR: dataDir,
      NO_COLOR: '1',
    },
  });
  return JSON.parse(out);
};

const THREAD_ID = 'parity-live-relay-1';
const TOKEN_1 = 'RELAY_ALPHA_42';
const TOKEN_2 = 'RELAY_BETA_99';

try {
  // Turn 1 (CLI, implicit cwd = workspaceDir, NO -C): write relay-1.txt
  const turn1 = runCli(
    [
      '--thread',
      THREAD_ID,
      `Use the ${SHELL_TOOL} tool to create a file named "relay-1.txt" in the current working directory containing the exact text "${TOKEN_1}" (and nothing else).`,
    ],
    workspaceDir
  );
  assert.equal(turn1.success, true, `Turn 1 (CLI) failed: ${turn1.error ?? 'unknown error'}`);
  assert.ok(turn1.usage && turn1.usage.inputTokens > 0, 'Turn 1 (CLI) must report real inputTokens > 0');

  const relay1Path = path.join(workspaceDir, 'relay-1.txt');
  assert.ok(fs.existsSync(relay1Path), 'Turn 1 (CLI) must write relay-1.txt in implicit cwd workspace');
  assert.ok(
    fs.readFileSync(relay1Path, 'utf8').includes(TOKEN_1),
    `relay-1.txt must contain ${TOKEN_1}`
  );

  // Turn 2 (Web, real startWebServer, same dataDir & threadId): read relay-1.txt & write relay-2.txt
  process.env.IKI_DATA_DIR = dataDir;
  webServer = await startWebServer({
    dataDir,
    staticDir,
    host: '127.0.0.1',
    port: 0,
    token: 'parity-live-token',
    enableAwaiters: false,
  });
  webClient = await createWebClient({ port: webServer.port, token: 'parity-live-token' });

  const webThread = await webClient.rpc('chat:threads:get', [THREAD_ID]);
  assert.ok(webThread?.workspace_id, 'Web must see persisted workspace_id on CLI-created thread');
  assert.equal(webThread.work_mode, 'work', 'Web must see work_mode === work on CLI-created thread');
  const webWs = await webClient.rpc('workspaces:getById', [webThread.workspace_id]);
  assert.equal(
    fs.realpathSync(webWs.path),
    fs.realpathSync(workspaceDir),
    'Web workspace must resolve to CLI workspaceDir'
  );

  const msgsAfterTurn1 = await webClient.rpc('chat:messages:list', [THREAD_ID]);
  const turn2 = await webClient.streamTurn({
    threadId: THREAD_ID,
    providerType: PROVIDER_TYPE,
    providerId: 'live_gateway',
    model: MODEL,
    messages: [
      ...msgsAfterTurn1,
      {
        id: 'relay-web-u2',
        role: 'user',
        parts: [
          {
            type: 'text',
            text: `Use the ${SHELL_TOOL} tool to read "relay-1.txt" and then create "relay-2.txt" in the current working directory containing the exact text "${TOKEN_2}" (and nothing else). Reply with both file contents.`,
          },
        ],
      },
    ],
  });
  assert.equal(turn2.result.success, true, `Turn 2 (Web) failed: ${turn2.result.error ?? 'unknown error'}`);

  const relay2Path = path.join(workspaceDir, 'relay-2.txt');
  assert.ok(fs.existsSync(relay2Path), 'Turn 2 (Web) must write relay-2.txt in inherited CLI workspace');
  assert.ok(
    fs.readFileSync(relay2Path, 'utf8').includes(TOKEN_2),
    `relay-2.txt must contain ${TOKEN_2}`
  );

  // Close Web server cleanly before Turn 3 CLI handoff (simulating real surface switch)
  webClient.close();
  webClient = null;
  await webServer.close();
  webServer = null;
  closeDatabase();

  // Turn 3 (CLI --thread <id> from unrelated cwd, NO -C): recall both tokens from session history
  const turn3 = runCli(
    [
      '--thread',
      THREAD_ID,
      'Without running any tools, what exact tokens were written to relay-1.txt and relay-2.txt earlier in this conversation? Reply with both tokens.',
    ],
    unrelatedCwd
  );
  assert.equal(turn3.success, true, `Turn 3 (CLI) failed: ${turn3.error ?? 'unknown error'}`);
  assert.ok(turn3.usage && turn3.usage.inputTokens > 0, 'Turn 3 (CLI) must report real inputTokens > 0');
  assert.ok(
    turn3.text.includes(TOKEN_1) && turn3.text.includes(TOKEN_2),
    `Turn 3 (CLI) must recall both ${TOKEN_1} and ${TOKEN_2} from persisted history, got: ${turn3.text}`
  );

  console.log(
    `[parity-live-e2e] PASS (${MODEL}) — 3-turn CLI -> Web -> CLI relay on one threadId verified ` +
      `(turn1 in=${turn1.usage.inputTokens}, turn3 in=${turn3.usage.inputTokens} cacheRead=${turn3.usage.cacheReadTokens ?? 0})`
  );
} finally {
  await cleanup();
}
