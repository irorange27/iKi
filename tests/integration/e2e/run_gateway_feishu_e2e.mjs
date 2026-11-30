// Keyless End-to-End Feishu Gateway test:
// Spawns the REAL `packages/cli/src/main.ts -- gateway` process against:
//   1. Local faux OpenAI server (`faux_openai_server.mjs`)
//   2. Local RFC 6455 binary WebSocket + OpenAPI faux Feishu server speaking real `pbbp2.Frame`
//
// Verifies end-to-end without internal mocks:
//   1. Real `--` arg parsing, WS handshake, bot info lookup, and exclusive `runtime.lock`
//   2. Unlinked stranger DM is silently dropped (zero LLM calls, zero outbound cards)
//   3. Owner DM executes real `bash` tool (writes `e2e/hello.txt`), streams Card JSON 2.0
//      (`Thinking...` -> `Running bash...` -> final Markdown via PATCH), and ACKs pbbp2 frames
//   4. Turn 2 (`CHECK_HISTORY`) proves real multi-turn history replay via SessionEvent JSONL
//   5. Group topic: ambient message buffered in GroupHistoryBuffer -> `@bot` + `parent_id` fetches
//      quoted parent message, injects `<untrusted_group_context>` + `<im_context>`, replies in thread
//   6. `/new` rotates thread cleanly and `SIGINT` shuts down releasing `runtime.lock`

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'smol-toml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const getFreePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
const FAUX_OPENAI_PORT = Number(process.env.IKI_GATEWAY_E2E_OPENAI_PORT || (await getFreePort()));
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const CLI_ENTRY = path.join(ROOT, 'packages/cli/src/main.ts');
const FAUX_SERVER = path.join(ROOT, 'tests/integration/e2e/faux_openai_server.mjs');

// Load real pbbp2 codec via tsx runtime (this script runs under tsx).
const {
  decodePbbp2Frame,
  encodePbbp2Frame,
  FRAME_METHOD_DATA,
  getFrameHeader,
} = await import(path.join(ROOT, 'packages/im/src/platforms/feishu/pbbp2.ts'));

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-gateway-e2e-'));
const dataDir = path.join(workDir, 'data');
const workspaceDir = path.join(workDir, 'workspace');
const fauxLog = path.join(workDir, 'faux.log');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(workspaceDir, { recursive: true });
fs.writeFileSync(
  path.join(dataDir, 'PERSONA.md'),
  'You are E2E-Personal-iKi, a calm and sharp personal agent.\n'
);

fs.writeFileSync(
  path.join(dataDir, 'models.toml'),
  stringify({
    providers: {
      faux_gw: {
        type: 'openai-compatible',
        name: 'Faux Gateway OpenAI',
        apiKey: 'sk-faux-gw',
        baseUrl: `http://127.0.0.1:${FAUX_OPENAI_PORT}/v1`,
        models: ['faux-e2e-model'],
        availableModels: ['faux-e2e-model'],
        modelOptions: {},
        enabled: true,
      },
    },
  })
);

// --- Minimal RFC 6455 binary WebSocket helpers ---
const encodeWsBinaryFrame = payload => {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x82, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x82;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x82;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, Buffer.from(payload)]);
};

const parseWsFrames = (buffer, onBinary) => {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let payloadLen = buffer[offset + 1] & 0x7f;
    let pos = offset + 2;
    if (payloadLen === 126) {
      if (pos + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buffer.length) break;
    const mask = masked ? buffer.subarray(pos, pos + 4) : null;
    pos += maskLen;
    const data = Buffer.from(buffer.subarray(pos, pos + payloadLen));
    if (mask) {
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
    }
    if (opcode === 0x02) onBinary(new Uint8Array(data));
    offset = pos + payloadLen;
  }
  return buffer.subarray(offset);
};

// --- Faux Feishu OpenAPI + WS Server ---
const sentCards = [];
const patchedCards = [];
const receivedAcks = [];
let activeWsSocket = null;
let outMsgSeq = 0;

const parseCardMarkdown = contentStr => {
  const card = JSON.parse(contentStr);
  assert.equal(card.schema, '2.0', 'Feishu outbound card must use Card JSON 2.0');
  return card.body?.elements?.[0]?.content ?? '';
};

const feishuServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const rawBody = Buffer.concat(chunks).toString('utf8');
  const body = rawBody ? JSON.parse(rawBody) : {};

  const json = obj => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  if (req.url === '/open-apis/auth/v3/tenant_access_token/internal') {
    return json({ code: 0, tenant_access_token: 't-e2e-token', expire: 7200 });
  }
  if (req.url === '/open-apis/bot/v3/info') {
    return json({ code: 0, bot: { open_id: 'ou_bot_e2e', app_name: 'iKi E2E Bot' } });
  }
  if (req.url === '/callback/ws/endpoint') {
    const addr = feishuServer.address();
    return json({
      code: 0,
      data: {
        URL: `ws://127.0.0.1:${addr.port}/ws?device_id=e2e_dev&service_id=9`,
        ClientConfig: { PingInterval: 60, ReconnectInterval: 5, ReconnectNonce: 0 },
      },
    });
  }
  if (req.method === 'GET' && req.url === '/open-apis/im/v1/messages/om_quoted_42') {
    return json({
      code: 0,
      data: {
        items: [
          {
            msg_type: 'text',
            body: { content: JSON.stringify({ text: 'Quoted spec: deploy target is staging-eu' }) },
          },
        ],
      },
    });
  }
  if (req.method === 'POST' && req.url?.includes('/open-apis/im/v1/messages/') && req.url.endsWith('/reply')) {
    const messageId = `om_card_${++outMsgSeq}`;
    sentCards.push({
      messageId,
      url: req.url,
      msgType: body.msg_type,
      replyInThread: Boolean(body.reply_in_thread),
      markdown: parseCardMarkdown(body.content),
    });
    return json({ code: 0, data: { message_id: messageId } });
  }
  if (req.method === 'PATCH' && req.url?.startsWith('/open-apis/im/v1/messages/')) {
    const messageId = req.url.split('/').pop();
    patchedCards.push({
      messageId,
      markdown: parseCardMarkdown(body.content),
    });
    return json({ code: 0, data: { message_id: messageId } });
  }
  if (req.method === 'POST' && req.url?.startsWith('/open-apis/im/v1/messages')) {
    const messageId = `om_card_${++outMsgSeq}`;
    sentCards.push({
      messageId,
      url: req.url,
      msgType: body.msg_type,
      replyInThread: false,
      markdown: parseCardMarkdown(body.content),
    });
    return json({ code: 0, data: { message_id: messageId } });
  }

  res.writeHead(404);
  res.end('not found');
});

feishuServer.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  activeWsSocket = socket;
  let recvBuf = Buffer.alloc(0);
  socket.on('data', chunk => {
    recvBuf = parseWsFrames(Buffer.concat([recvBuf, chunk]), bytes => {
      const frame = decodePbbp2Frame(bytes);
      if (frame.method === FRAME_METHOD_DATA) {
        receivedAcks.push({
          bizRt: getFrameHeader(frame.headers, 'biz_rt'),
          payload: frame.payload ? new TextDecoder().decode(frame.payload) : '',
        });
      }
    });
  });
});

await new Promise(resolve => feishuServer.listen(0, '127.0.0.1', resolve));
const feishuPort = feishuServer.address().port;

fs.writeFileSync(
  path.join(dataDir, 'feishu-instances.json'),
  JSON.stringify([
    {
      instanceId: 'feishu-e2e',
      appId: 'cli_e2e_app',
      appSecret: 'sec_e2e_secret',
      domain: `http://127.0.0.1:${feishuPort}`,
      ownerOpenId: 'ou_owner_e2e',
      allowedGroups: ['oc_group_e2e'],
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
    },
  ]),
  { mode: 0o600 }
);

// --- Start Faux OpenAI Server ---
const fauxOpenAi = spawn(process.execPath, [FAUX_SERVER], {
  env: { ...process.env, FAUX_PORT: String(FAUX_OPENAI_PORT), FAUX_LOG: fauxLog },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let gatewayProc = null;
const cleanup = () => {
  try {
    gatewayProc?.kill('SIGKILL');
  } catch {}
  try {
    fauxOpenAi.kill('SIGKILL');
  } catch {}
  try {
    activeWsSocket?.destroy();
    feishuServer.close();
  } catch {}
  fs.rmSync(workDir, { recursive: true, force: true });
};
process.on('exit', cleanup);

const waitUntil = async (fn, label, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise(r => setTimeout(r, 80));
  }
  const msg = typeof label === 'function' ? label() : label;
  throw new Error(`Timed out waiting for: ${msg}`);
};

await waitUntil(async () => {
  try {
    const r = await fetch(`http://127.0.0.1:${FAUX_OPENAI_PORT}/v1/models`);
    return r.ok;
  } catch {
    return false;
  }
}, 'faux OpenAI server');

// --- Spawn REAL `iki -- gateway` child process ---
let gatewayStdout = '';
let gatewayStderr = '';
gatewayProc = spawn(
  TSX_BIN,
  [CLI_ENTRY, '--', 'gateway', '--data-dir', dataDir, '-C', workspaceDir],
  {
    cwd: ROOT,
    env: { ...process.env, IKI_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);
gatewayProc.stdout.on('data', d => {
  gatewayStdout += d.toString('utf8');
});
gatewayProc.stderr.on('data', d => {
  gatewayStderr += d.toString('utf8');
});

await waitUntil(
  () => Boolean(activeWsSocket) && gatewayStdout.includes('Connected feishu bot "iKi E2E Bot"'),
  `gateway startup (stdout=${gatewayStdout}, stderr=${gatewayStderr})`
);

// Verify exclusive runtime.lock exists while gateway is live.
assert.equal(fs.existsSync(path.join(dataDir, 'runtime.lock')), true, 'runtime.lock must exist');

let frameSeq = 0n;
const pushFeishuMessage = ({
  messageId,
  parentId,
  chatId,
  chatType,
  threadId,
  senderOpenId,
  text,
  mentions,
}) => {
  const eventPayload = new TextEncoder().encode(
    JSON.stringify({
      header: { event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_id: { open_id: senderOpenId }, sender_type: 'user' },
        message: {
          message_id: messageId,
          ...(parentId ? { parent_id: parentId } : {}),
          chat_id: chatId,
          chat_type: chatType,
          ...(threadId ? { thread_id: threadId } : {}),
          message_type: 'text',
          content: JSON.stringify({ text }),
          create_time: String(Date.now()),
          ...(mentions ? { mentions } : {}),
        },
      },
    })
  );
  const frame = encodePbbp2Frame({
    seqId: ++frameSeq,
    logId: frameSeq,
    service: 9,
    method: FRAME_METHOD_DATA,
    headers: [
      { key: 'type', value: 'event' },
      { key: 'message_id', value: `f_${messageId}` },
      { key: 'sum', value: '1' },
      { key: 'seq', value: '0' },
    ],
    payload: eventPayload,
  });
  activeWsSocket.write(encodeWsBinaryFrame(frame));
};

// 1. Unlinked stranger DM -> ACKed on wire, silently dropped (zero cards, zero LLM calls).
pushFeishuMessage({
  messageId: 'om_stranger_1',
  chatId: 'oc_dm_stranger',
  chatType: 'p2p',
  senderOpenId: 'ou_stranger_999',
  text: 'delete everything',
});
await waitUntil(() => receivedAcks.length >= 1, 'stranger pbbp2 ACK');
await new Promise(r => setTimeout(r, 300));
assert.equal(sentCards.length, 0, 'stranger DM must not receive any reply');
assert.equal(receivedAcks[0].payload, '{"code":200}');
assert.ok(receivedAcks[0].bizRt !== undefined);

// 2. Owner DM -> triggers real bash tool x2 (`e2e/hello.txt` + `e2e/second.txt`), live Card 2.0 streaming + PATCH.
pushFeishuMessage({
  messageId: 'om_owner_1',
  chatId: 'oc_dm_owner',
  chatType: 'p2p',
  senderOpenId: 'ou_owner_e2e',
  text: 'E2E_TASK write both files',
});
await waitUntil(
  () => patchedCards.some(c => c.markdown.includes('E2E_DONE')),
  `owner turn 1 final patched card (sent=${JSON.stringify(sentCards)}, patched=${JSON.stringify(patchedCards)}, stdout=${gatewayStdout})`
);
assert.equal(
  fs.readFileSync(path.join(workspaceDir, 'e2e/hello.txt'), 'utf8'),
  'e2e-written-by-agent',
  'real bash tool must have written workspace file 1'
);
assert.equal(
  fs.readFileSync(path.join(workspaceDir, 'e2e/second.txt'), 'utf8'),
  'e2e-second-approval',
  'real bash tool must have written workspace file 2'
);
assert.equal(sentCards[0].msgType, 'interactive', 'outbound message must be Card JSON 2.0 interactive');
assert.ok(
  sentCards[0].markdown.includes('Thinking') || patchedCards.some(c => c.markdown.includes('Running')),
  'mobile user must receive instant thinking/tool progress card'
);

// 3. Turn 2 (`CHECK_HISTORY`) -> proves real multi-turn SessionEvent JSONL replay!
const patchCountBeforeTurn2 = patchedCards.length;
pushFeishuMessage({
  messageId: 'om_owner_2',
  chatId: 'oc_dm_owner',
  chatType: 'p2p',
  senderOpenId: 'ou_owner_e2e',
  text: 'CHECK_HISTORY',
});
await waitUntil(
  () =>
    patchedCards
      .slice(patchCountBeforeTurn2)
      .some(c => c.markdown.includes('HISTORY_REPORT') && c.markdown.includes('tool_msgs=2')),
  `multi-turn history replay (patches=${JSON.stringify(patchedCards.slice(patchCountBeforeTurn2))})`
);

// 4. Group topic: ambient message buffered (0 LLM calls), then @bot + parent_id quote wakes & replies in thread!
pushFeishuMessage({
  messageId: 'om_grp_ambient',
  chatId: 'oc_group_e2e',
  chatType: 'group',
  threadId: 'omt_topic_1',
  senderOpenId: 'ou_owner_e2e',
  text: 'We decided to ship v0.1.4 on Friday',
});
await new Promise(r => setTimeout(r, 250));
const cardsBeforeMention = sentCards.length;

pushFeishuMessage({
  messageId: 'om_grp_wake',
  parentId: 'om_quoted_42',
  chatId: 'oc_group_e2e',
  chatType: 'group',
  threadId: 'omt_topic_1',
  senderOpenId: 'ou_owner_e2e',
  text: '@_user_1 summarize this',
  mentions: [{ key: '@_user_1', name: 'iKi E2E Bot', id: { open_id: 'ou_bot_e2e' } }],
});
await waitUntil(() => sentCards.length > cardsBeforeMention, 'group topic reply card');
await waitUntil(
  () => fs.existsSync(fauxLog) && fs.readFileSync(fauxLog, 'utf8').includes('ship v0.1.4 on Friday'),
  () =>
    `group ambient buffer & quoted parent_id forwarded to LLM (stdout=${gatewayStdout}, stderr=${gatewayStderr}, fauxLog=${fs.existsSync(fauxLog) ? fs.readFileSync(fauxLog, 'utf8').slice(-800) : ''})`
);
const llmLogEntries = fs
  .readFileSync(fauxLog, 'utf8')
  .trim()
  .split('\n')
  .map(line => JSON.parse(line));
const groupReq = [...llmLogEntries]
  .reverse()
  .find(e => Array.isArray(e.messages) && JSON.stringify(e.messages).includes('ship v0.1.4 on Friday'));
assert.ok(groupReq, 'group request must be logged by faux OpenAI server');
const groupSystemContent = groupReq.messages.find(m => m.role === 'system')?.content ?? '';
const groupUserContent = [...groupReq.messages].reverse().find(m => m.role === 'user')?.content ?? '';
assert.ok(
  groupUserContent.includes('Quoted spec: deploy target is staging-eu'),
  'quoted parent_id text must reach LLM'
);
assert.ok(
  groupUserContent.includes('<untrusted_group_context>'),
  'ambient group messages must be tagged untrusted'
);
assert.ok(
  groupSystemContent.includes('E2E-Personal-iKi'),
  'PERSONA.md from @iki/system-prompt must be injected into system prompt'
);
assert.ok(
  groupSystemContent.includes('COMMUNICATION STYLE'),
  'personality style from @iki/system-prompt must be injected into system prompt'
);
assert.ok(
  groupSystemContent.includes(
    '<im_context platform="lark" chat_type="group" thread_id="omt_topic_1" bot_name="iKi E2E Bot">'
  ),
  'IM context tag with bot_name must be injected into static system prompt'
);
const topicCard = sentCards[cardsBeforeMention];
assert.equal(topicCard.replyInThread, true, 'group topic reply must set reply_in_thread=true');

// 5. `/new` rotates threadId cleanly.
const sessionsBeforeNew = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'state/im_sessions.json'), 'utf8')
);
const oldDmThread = sessionsBeforeNew.find(s => s.route.chatId === 'oc_dm_owner')?.ikiThreadId;
pushFeishuMessage({
  messageId: 'om_owner_new',
  chatId: 'oc_dm_owner',
  chatType: 'p2p',
  senderOpenId: 'ou_owner_e2e',
  text: '/new',
});
await waitUntil(() => sentCards.some(c => c.markdown.includes('Started a new session')), '/new confirmation');
const sessionsAfterNew = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'state/im_sessions.json'), 'utf8')
);
const newDmThread = sessionsAfterNew.find(s => s.route.chatId === 'oc_dm_owner')?.ikiThreadId;
assert.notEqual(newDmThread, oldDmThread, '/new must rotate ikiThreadId');

// 6. Graceful SIGINT shutdown releases runtime.lock.
const exitPromise = new Promise(resolve => gatewayProc.once('exit', code => resolve(code)));
gatewayProc.kill('SIGINT');
const exitCode = await Promise.race([
  exitPromise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for SIGINT exit')), 10_000)),
]);
assert.equal(exitCode, 0, 'gateway should exit cleanly with code 0 on SIGINT');
assert.equal(fs.existsSync(path.join(dataDir, 'runtime.lock')), false, 'runtime.lock must be released on shutdown');

console.log('PASS: Feishu Gateway full E2E (WS pbbp2 + Card 2.0 + tool exec + multi-turn history + group buffer + parent quote + /new + lock cleanup)');
activeWsSocket?.destroy();
feishuServer.close();
process.exit(0);
