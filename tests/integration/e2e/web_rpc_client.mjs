// Shared lightweight HTTP + Cookie + SSE client for driving real `@iki/web` servers
// in E2E suites without mocks or external dependencies.
import http from 'node:http';
import net from 'node:net';

export const getFreePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });

export const rawHttpRequest = ({ port, method = 'GET', path, headers = {}, body }) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...headers,
        },
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });

export const createWebClient = async ({ port, token }) => {
  const authRes = await rawHttpRequest({
    port,
    method: 'GET',
    path: `/auth?token=${encodeURIComponent(token)}`,
  });
  if (authRes.status !== 302) {
    throw new Error(`Web auth failed with HTTP ${authRes.status}: ${authRes.body}`);
  }
  const setCookie = String(authRes.headers['set-cookie']?.[0] ?? '');
  const cookie = setCookie.split(';')[0];
  if (!cookie || !cookie.startsWith('iki_web_session=')) {
    throw new Error(`Missing iki_web_session cookie in Set-Cookie: ${setCookie}`);
  }

  let clientId = null;
  let sseReq = null;
  const events = [];
  const waiters = [];

  const notifyWaiters = entry => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const waiter = waiters[i];
      if (waiter.predicate(entry)) {
        waiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(entry);
      }
    }
  };

  const connectSse = () =>
    new Promise((resolve, reject) => {
      let resolved = false;
      sseReq = http.request(
        {
          hostname: '127.0.0.1',
          port,
          method: 'GET',
          path: '/api/events',
          headers: {
            Host: `127.0.0.1:${port}`,
            Cookie: cookie,
          },
        },
        res => {
          if (res.statusCode !== 200) {
            reject(new Error(`SSE /api/events returned HTTP ${res.statusCode}`));
            return;
          }
          let buffer = '';
          res.on('data', chunk => {
            buffer += chunk.toString('utf8');
            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              const eventMatch = /^event:\s*(\S+)/m.exec(frame);
              const dataMatch = /^data:\s*(.+)$/m.exec(frame);
              if (!eventMatch || !dataMatch) continue;
              const eventName = eventMatch[1];
              const data = JSON.parse(dataMatch[1]);
              if (eventName === 'ready') {
                clientId = Number(data.clientId);
                if (!resolved) {
                  resolved = true;
                  resolve(clientId);
                }
              } else if (eventName === 'message') {
                const entry = {
                  seq: events.length,
                  channel: data.channel,
                  payload: data.payload,
                };
                events.push(entry);
                notifyWaiters(entry);
              }
            }
          });
        }
      );
      sseReq.on('error', err => {
        if (!resolved) {
          resolved = true;
          reject(err);
        }
      });
      sseReq.end();
    });

  await connectSse();

  const rpc = async (method, args = [], opts = {}) => {
    const res = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/json',
        ...(clientId && opts.includeClientId !== false ? { 'X-Iki-Client-Id': String(clientId) } : {}),
      },
      body: JSON.stringify({ method, args }),
    });
    const parsed = JSON.parse(res.body);
    if (res.status !== 200 || !parsed.ok) {
      throw new Error(`RPC ${method} failed (HTTP ${res.status}): ${parsed.error ?? res.body}`);
    }
    return parsed.result;
  };

  const waitForEvent = (predicate, label, timeoutMs = 15000, sinceIndex = 0) => {
    for (let i = sinceIndex; i < events.length; i++) {
      if (predicate(events[i])) return Promise.resolve(events[i]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex(w => w.timer === timer);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for SSE event: ${label}`));
      }, timeoutMs);
      waiters.push({ predicate, resolve, timer });
    });
  };

  const streamTurn = async options => {
    const startIdx = events.length;
    const result = await rpc('chat:stream', [options]);
    if (result && result.success !== false) {
      await waitForEvent(
        e =>
          e.channel === 'chat:ui-chunk' &&
          (e.payload?.type === 'finish' || e.payload?.type === 'error' || e.payload?.type === 'abort'),
        'chat:ui-chunk terminal event',
        5000,
        startIdx
      ).catch(() => undefined);
    }
    const chunks = events
      .slice(startIdx)
      .filter(e => e.channel === 'chat:ui-chunk')
      .map(e => e.payload);
    return { result, chunks };
  };

  const close = () => {
    for (const w of waiters.splice(0)) clearTimeout(w.timer);
    try {
      sseReq?.destroy();
    } catch {
      /* ignore */
    }
  };

  return {
    cookie,
    setCookieHeader: setCookie,
    clientId,
    events,
    rpc,
    streamTurn,
    waitForEvent,
    close,
  };
};
