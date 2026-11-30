// Live-API End-to-End Feishu Gateway test:
// Runs the REAL `packages/cli/src/main.ts -- gateway` process against the live LLM
// endpoint (default: http://127.0.0.1:3425/v1, self-skips cleanly if unreachable)
// and a local RFC 6455 binary WebSocket Feishu test server speaking real `pbbp2.Frame`.
//
// Exercises real-world conversational bugs caught in dogfooding:
//   1. Default clean Personal Home (`<dataDir>/home`) without repo AGENTS.md pollution
//   2. Feishu `post` rich-text self-@mention (`@橙27的 PA`) stripped cleanly + `bot_name` awareness
//   3. Real live multi-turn memory recall across turns via SessionEvent JSONL
//   4. Withdrawn target message handled gracefully without retry spam or crash

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'smol-toml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BASE_URL = process.env.IKI_LIVE_BASE_URL || 'http://127.0.0.1:3425/v1';
const MODEL = process.env.IKI_LIVE_MODEL || 'workbuddy/hy4flash-free';
const PROVIDER_TYPE = process.env.IKI_LIVE_PROVIDER || 'openai-compatible';
const API_KEY = process.env.IKI_LIVE_API_KEY || 'local-gateway';
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const CLI_ENTRY = path.join(ROOT, 'packages/cli/src/main.ts');

const isLiveLlmReachable = async () => {
  try {
    const res = await fetch(`${BASE_URL.replace(/\/+$/, '')}/models`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
};

if (!(await isLiveLlmReachable())) {
  console.log(`[gateway-live-e2e] SKIP — live LLM endpoint unreachable at ${BASE_URL}`);
  process.exit(0);
}

const { encodePbbp2Frame, decodePbbp2Frame, FRAME_METHOD_DATA } = await import(
  path.join(ROOT, 'packages/im/src/platforms/feishu/pbbp2.ts')
);

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-gateway-live-e2e-'));
const dataDir = path.join(workDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });

fs.writeFileSync(
  path.join(dataDir, 'models.toml'),
  stringify({
    providers: {
      live_gw: {
        type: PROVIDER_TYPE,
        name: 'Live Gateway LLM',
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

const encodeWsBinaryFrame = payload => {
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x82, len]);
  else if (len < 65536) {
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
    if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
    if (opcode === 0x02) onBinary(new Uint8Array(data));
    offset = pos + payloadLen;
  }
  return buffer.subarray(offset);
};

const cardsById = new Map();
const repliesByParent = new Map();
let withdrawnReplyAttempts = 0;
let activeWs = null;
let outSeq = 0;

const extractCardMd = contentStr => JSON.parse(contentStr).body?.elements?.[0]?.content ?? '';

const feishuServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  const body = raw ? JSON.parse(raw) : {};
  const json = (obj, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  if (req.url === '/open-apis/auth/v3/tenant_access_token/internal') {
    return json({ code: 0, tenant_access_token: 't-live-token', expire: 7200 });
  }
  if (req.url === '/open-apis/bot/v3/info') {
    return json({ code: 0, bot: { open_id: 'ou_bot_live', app_name: '橙27的 PA' } });
  }
  if (req.url === '/callback/ws/endpoint') {
    const addr = feishuServer.address();
    return json({
      code: 0,
      data: {
        URL: `ws://127.0.0.1:${addr.port}/ws?device_id=live_dev&service_id=12`,
        ClientConfig: { PingInterval: 60, ReconnectInterval: 5, ReconnectNonce: 0 },
      },
    });
  }
  if (req.method === 'POST' && req.url?.includes('/om_withdrawn_1/reply')) {
    withdrawnReplyAttempts += 1;
    return json({ code: 230011, msg: 'The message was withdrawn.' });
  }
  if (req.method === 'POST' && req.url?.includes('/open-apis/im/v1/messages/') && req.url.endsWith('/reply')) {
    const parentId = req.url.split('/')[5];
    const messageId = `om_live_card_${++outSeq}`;
    const md = extractCardMd(body.content);
    cardsById.set(messageId, md);
    repliesByParent.set(parentId, messageId);
    return json({ code: 0, data: { message_id: messageId } });
  }
  if (req.method === 'PATCH' && req.url?.startsWith('/open-apis/im/v1/messages/')) {
    const messageId = req.url.split('/').pop();
    cardsById.set(messageId, extractCardMd(body.content));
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
  activeWs = socket;
  let recvBuf = Buffer.alloc(0);
  socket.on('data', chunk => {
    recvBuf = parseWsFrames(Buffer.concat([recvBuf, chunk]), bytes => {
      decodePbbp2Frame(bytes);
    });
  });
});

await new Promise(resolve => feishuServer.listen(0, '127.0.0.1', resolve));
const feishuPort = feishuServer.address().port;

fs.writeFileSync(
  path.join(dataDir, 'feishu-instances.json'),
  JSON.stringify([
    {
      instanceId: 'feishu-live',
      appId: 'cli_live_app',
      appSecret: 'sec_live_secret',
      domain: `http://127.0.0.1:${feishuPort}`,
      ownerOpenId: 'ou_owner_live',
      allowedGroups: ['oc_live_group'],
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
    },
  ]),
  { mode: 0o600 }
);

let gatewayStdout = '';
let gatewayStderr = '';
// Deliberately run with NO `-C` flag from ROOT (`iki` repo) to prove default workspace is clean `<dataDir>/home`!
const gatewayProc = spawn(TSX_BIN, [CLI_ENTRY, '--', 'gateway', '--data-dir', dataDir], {
  cwd: ROOT,
  env: { ...process.env, IKI_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
gatewayProc.stdout.on('data', d => {
  const chunk = d.toString('utf8');
  gatewayStdout += chunk;
  process.stdout.write(chunk);
});
gatewayProc.stderr.on('data', d => {
  const chunk = d.toString('utf8');
  gatewayStderr += chunk;
  process.stderr.write(chunk);
});

const cleanup = () => {
  try {
    gatewayProc.kill('SIGKILL');
  } catch {}
  try {
    activeWs?.destroy();
    feishuServer.close();
  } catch {}
  fs.rmSync(workDir, { recursive: true, force: true });
};
process.on('exit', cleanup);

const waitUntil = async (fn, label, timeoutMs = 45_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for: ${label}\nstdout:\n${gatewayStdout}\nstderr:\n${gatewayStderr}`);
};

await waitUntil(
  () => Boolean(activeWs) && gatewayStdout.includes('Connected feishu bot "橙27的 PA"'),
  'live gateway boot'
);
assert.ok(
  gatewayStdout.includes(`workspace: ${path.join(dataDir, 'home')}`),
  'gateway must default to clean Personal Home instead of cwd repo'
);

let seq = 0n;
const pushEvent = message => {
  const payload = new TextEncoder().encode(
    JSON.stringify({
      header: { event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_id: { open_id: 'ou_owner_live' }, sender_type: 'user' },
        message,
      },
    })
  );
  const frame = encodePbbp2Frame({
    seqId: ++seq,
    logId: seq,
    service: 12,
    method: FRAME_METHOD_DATA,
    headers: [
      { key: 'type', value: 'event' },
      { key: 'message_id', value: `f_${message.message_id}` },
      { key: 'sum', value: '1' },
      { key: 'seq', value: '0' },
    ],
    payload,
  });
  activeWs.write(encodeWsBinaryFrame(frame));
};

const settledCount = () => (gatewayStdout.match(/-> replied /g) ?? []).length;

// 1. Live reproduction of `@橙27的 PA 咋说呢` in Feishu `post` rich-text group topic!
pushEvent({
  message_id: 'om_live_post_1',
  chat_id: 'oc_live_group',
  chat_type: 'group',
  thread_id: 'omt_live_1',
  message_type: 'post',
  content: JSON.stringify({
    title: '',
    content: [
      [
        { tag: 'at', user_id: 'ou_bot_live', user_name: '橙27的 PA' },
        { tag: 'text', text: ' 咋说呢，简单打个招呼' },
      ],
    ],
  }),
  create_time: String(Date.now()),
});
await waitUntil(() => settledCount() >= 1, 'live post reply settled');
const postReply = cardsById.get(repliesByParent.get('om_live_post_1')) ?? '';
assert.ok(postReply.length > 0 && !postReply.includes('Thinking'), `expected real reply, got: ${postReply}`);
assert.ok(
  !postReply.includes('Pi Adapter') && !postReply.includes('没有“橙27”'),
  `bot must not confuse its own @mention for a repo symbol! got: ${postReply}`
);

// 2. Live multi-turn memory recall in owner DM.
pushEvent({
  message_id: 'om_live_dm_1',
  chat_id: 'oc_live_dm',
  chat_type: 'p2p',
  message_type: 'text',
  content: JSON.stringify({ text: '记住一个暗号：香蕉火箭42。收到请只回复 OK。' }),
  create_time: String(Date.now()),
});
await waitUntil(() => settledCount() >= 2, 'live DM turn 1 settled');

pushEvent({
  message_id: 'om_live_dm_2',
  chat_id: 'oc_live_dm',
  chat_type: 'p2p',
  message_type: 'text',
  content: JSON.stringify({ text: '我刚才让你记住的暗号是什么？只回答暗号本身。' }),
  create_time: String(Date.now()),
});
await waitUntil(() => settledCount() >= 3, 'live DM turn 2 settled');
const recallReply = cardsById.get(repliesByParent.get('om_live_dm_2')) ?? '';
assert.ok(
  recallReply.includes('香蕉火箭42'),
  `real live LLM must recall turn 1 secret via SessionEvent replay; got: ${recallReply}`
);

// 3. Withdrawn message resilience: stops retrying immediately and stays healthy.
pushEvent({
  message_id: 'om_withdrawn_1',
  chat_id: 'oc_live_dm',
  chat_type: 'p2p',
  message_type: 'text',
  content: JSON.stringify({ text: '这条马上撤回' }),
  create_time: String(Date.now()),
});
await waitUntil(() => settledCount() >= 4, 'withdrawn turn settled');
assert.equal(withdrawnReplyAttempts, 1, 'must abort immediately on withdrawn error instead of spamming retries');
assert.ok(gatewayStdout.includes('original message withdrawn'), 'should log clean withdrawn skip');

// Clean SIGINT exit.
const exitPromise = new Promise(resolve => gatewayProc.once('exit', code => resolve(code)));
gatewayProc.kill('SIGINT');
const exitCode = await Promise.race([
  exitPromise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('SIGINT timeout')), 10_000)),
]);
assert.equal(exitCode, 0);

console.log(`PASS: Feishu Gateway LIVE LLM E2E (postReply=${JSON.stringify(postReply.slice(0, 60))}, recall=${JSON.stringify(recallReply.trim())})`);
activeWs?.destroy();
feishuServer.close();
process.exit(0);
