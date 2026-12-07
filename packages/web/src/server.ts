import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createLogger } from '@iki/core/logger';
import { setPlatformInfo } from '@iki/core/platform';
import { wirePlatformContext } from '@iki/core/platform_wiring';
import { getErrorMessage } from '@iki/core/utils/errors';
import { getStorePath, initializeDatabase } from '@iki/store/database';
import { createAwaiterRunner } from '@iki/harness/awaiters/awaiter_runner';
import {
  bootstrapHarnessHost,
  type BootstrapHarnessHostResult,
} from '@iki/harness/runtimes/host_bootstrap';
import {
  createHarnessStateWatcher,
  type HarnessStateWatcher,
} from '@iki/harness/runtimes/state_watcher';
import {
  createChatService,
  type ChatService,
  type ChatStreamTarget,
} from '@iki/harness/thread_session';
import { createWebEventHub } from './events';
import { createWebRpcDispatcher } from './rpc';
import { createWebSecurityGuard, isLoopbackHost } from './security';

const serverLogger = createLogger({ module: 'web_server' });

const MAX_RPC_BODY_BYTES = 50 * 1024 * 1024;
const AWAITER_TICK_MS = 30_000;
const RUN_TTL_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

export interface StartWebServerOptions {
  readonly dataDir: string;
  readonly staticDir?: string;
  readonly host?: string;
  readonly port?: number;
  readonly trustedHosts?: readonly string[];
  readonly token?: string;
  readonly requireAuth?: boolean;
  readonly appVersion?: string;
  readonly chatService?: ChatService;
  readonly enableAwaiters?: boolean;
  readonly enableStateWatcher?: boolean;
}

export interface RunningWebServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly authUrl: string;
  readonly token: string;
  readonly requireAuth: boolean;
  readonly isLoopback: boolean;
  close(): Promise<void>;
}

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
};

const readBodyText = (req: IncomingMessage, maxBytes: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new Error(`Request body exceeded ${maxBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total).toString('utf8'));
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });

const renderLoginPage = (errorMessage?: string): string => `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>iKi Web — Sign in</title>
  <style>
    :root {
      color-scheme: dark light;
      --bg: #111214;
      --card: #181a1e;
      --border: rgba(255,255,255,0.1);
      --text: #eceef2;
      --muted: #98a0ad;
      --accent: #7aa2f7;
      --danger: #f7768e;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #f6f7f9;
        --card: #ffffff;
        --border: rgba(15,23,42,0.1);
        --text: #14171f;
        --muted: #5c6573;
        --accent: #2e6be6;
        --danger: #d1344f;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
      background: var(--bg); color: var(--text);
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .card {
      width: min(400px, 100%); padding: 28px; border-radius: 16px;
      background: var(--card); border: 1px solid var(--border);
      box-shadow: 0 20px 50px rgba(0,0,0,0.22);
    }
    h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; letter-spacing: -0.01em; }
    p { margin: 0 0 20px; font-size: 13px; line-height: 1.55; color: var(--muted); }
    label { display: block; font-size: 12px; font-weight: 500; margin-bottom: 6px; color: var(--muted); }
    input {
      width: 100%; padding: 10px 12px; border-radius: 9px; border: 1px solid var(--border);
      background: transparent; color: var(--text); font: 13px/1.4 ui-monospace, Menlo, monospace;
      outline: none;
    }
    input:focus { border-color: var(--accent); }
    button {
      margin-top: 14px; width: 100%; padding: 10px 14px; border: 0; border-radius: 9px;
      background: var(--accent); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    button:hover { opacity: 0.92; }
    .err { margin-top: 12px; font-size: 12px; color: var(--danger); }
  </style>
</head>
<body>
  <form class="card" method="POST" action="/auth">
    <h1>iKi Web</h1>
    <p>Paste the access token printed by <code>iki web</code> to unlock this local session.</p>
    <label for="token">Access Token</label>
    <input id="token" name="token" type="password" autocomplete="current-password" required autofocus />
    <button type="submit">Continue</button>
    ${errorMessage ? `<div class="err">${errorMessage}</div>` : ''}
  </form>
</body>
</html>`;

const resolveStaticFile = (staticDir: string, pathname: string): string | null => {
  const root = path.resolve(staticDir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(root, rel || 'index.html');
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  try {
    const stat = fs.statSync(candidate);
    if (stat.isFile()) return candidate;
  } catch {
    /* fall through */
  }
  return null;
};

const serveStaticFile = (res: ServerResponse, filePath: string, isImmutable: boolean): void => {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const cacheControl = isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache';
  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.byteLength,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
};

export const startWebServer = async (
  options: StartWebServerOptions
): Promise<RunningWebServer> => {
  const host = options.host?.trim() || '127.0.0.1';
  const requestedPort = options.port ?? 3141;

  const security = createWebSecurityGuard({
    bindHost: host,
    bindPort: requestedPort,
    ...(options.trustedHosts ? { trustedHosts: options.trustedHosts } : {}),
    ...(options.token ? { token: options.token } : {}),
    ...(options.requireAuth !== undefined ? { requireAuth: options.requireAuth } : {}),
  });

  const eventHub = createWebEventHub();
  let hostBootstrap: BootstrapHarnessHostResult | null = null;
  const usingRealChatService = !options.chatService;

  if (usingRealChatService) {
    wirePlatformContext();
    setPlatformInfo({ userDataPath: options.dataDir });
    initializeDatabase();
  }

  const chatService =
    options.chatService ??
    createChatService({
      exportThreadMarkdown: async ({ threadId, title, content }) => {
        const safeTitle = (title || threadId)
          .replace(/[^a-zA-Z0-9\u4e00-\u9fff-_ ]+/g, '_')
          .slice(0, 60);
        const filename = `${safeTitle || 'thread'}.md`;
        return {
          success: true,
          filePath: filename,
          download: {
            filename,
            mimeType: 'text/markdown;charset=utf-8',
            content,
          },
        } as { success: boolean; filePath?: string; error?: string };
      },
    });

  if (usingRealChatService) {
    hostBootstrap = await bootstrapHarnessHost({
      swarm: { chatService },
      initializeMcp: true,
      bootstrapEnvProviders: true,
      recoverStuckRuns: true,
      runTtlCleanup: true,
      ttlCleanupIntervalMs: RUN_TTL_CLEANUP_INTERVAL_MS,
    });
  }

  const dispatchRpc = createWebRpcDispatcher({
    dataDir: options.dataDir,
    chatService,
    eventHub,
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
  });

  let stateWatcher: HarnessStateWatcher | null = null;
  if (options.enableStateWatcher !== false) {
    const watchedRoot = usingRealChatService ? (getStorePath() || options.dataDir) : options.dataDir;
    stateWatcher = createHarnessStateWatcher({
      storeRoot: watchedRoot,
      onChange: event => {
        if (event.kind === 'threads') {
          eventHub.broadcast('threads:updated', {});
        } else if (event.kind === 'workspaces') {
          eventHub.broadcast('workspaces:updated', {});
        } else if (event.kind === 'session') {
          eventHub.broadcast('thread:messages-updated', { threadId: event.threadId });
        }
      },
      onError: error => {
        serverLogger.warn('Cross-process state watcher error', error);
      },
    });
  }

  let awaiterTimer: NodeJS.Timeout | null = null;
  if (options.enableAwaiters !== false) {
    const silentTarget: ChatStreamTarget = { id: -1, send: () => undefined };
    const awaiterRunner = createAwaiterRunner({
      chat: {
        getThread: chatService.getThread,
        createMessage: chatService.createMessage,
        stream: streamOpts => chatService.stream(silentTarget, streamOpts),
      },
      host: {
        notify: () => undefined,
        pushAwaiterEvent: payload => eventHub.broadcast('awaiters:push', payload),
      },
    });
    awaiterTimer = setInterval(() => {
      void awaiterRunner.tick();
    }, AWAITER_TICK_MS);
    awaiterTimer.unref();
  }

  const staticDir = options.staticDir ? path.resolve(options.staticDir) : undefined;
  const indexHtmlPath = staticDir ? path.join(staticDir, 'index.html') : undefined;

  const server = http.createServer((req, res) => {
    void (async () => {
      const trust = security.validateOriginAndHost(req);
      if ('status' in trust) {
        sendJson(res, trust.status, { error: trust.reason });
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const pathname = url.pathname;

      // Token exchange: GET /auth?token=... or GET /?token=...
      if (method === 'GET' && (pathname === '/auth' || (pathname === '/' && url.searchParams.has('token')))) {
        const candidate = url.searchParams.get('token');
        if (security.verifyToken(candidate)) {
          res.writeHead(302, {
            Location: '/',
            'Set-Cookie': security.createSessionCookieHeader(trust.authority),
            'Cache-Control': 'no-store',
          });
          res.end();
          return;
        }
        res.writeHead(401, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(renderLoginPage('Invalid access token. Check the terminal running `iki web`.'));
        return;
      }

      // Login form submission: POST /auth
      if (method === 'POST' && pathname === '/auth') {
        const raw = await readBodyText(req, 4096);
        const contentType = String(req.headers['content-type'] ?? '');
        let candidate = '';
        if (contentType.includes('application/json')) {
          try {
            const parsed = JSON.parse(raw) as { token?: unknown };
            candidate = typeof parsed.token === 'string' ? parsed.token : '';
          } catch {
            candidate = '';
          }
        } else {
          const form = new URLSearchParams(raw);
          candidate = form.get('token') ?? '';
        }

        if (security.verifyToken(candidate)) {
          const cookie = security.createSessionCookieHeader(trust.authority);
          if (contentType.includes('application/json')) {
            res.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Set-Cookie': cookie,
              'Cache-Control': 'no-store',
            });
            res.end(JSON.stringify({ ok: true }));
          } else {
            res.writeHead(302, {
              Location: '/',
              'Set-Cookie': cookie,
              'Cache-Control': 'no-store',
            });
            res.end();
          }
          return;
        }

        if (contentType.includes('application/json')) {
          sendJson(res, 401, { error: 'Invalid access token' });
        } else {
          res.writeHead(401, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(renderLoginPage('Invalid access token. Please try again.'));
        }
        return;
      }

      // Health endpoint (authenticated if auth enabled, or minimal status)
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, mode: 'web' });
        return;
      }

      // Authenticated API routes
      if (pathname.startsWith('/api/')) {
        if (!security.isAuthenticated(req, trust.authority)) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }

        if (method === 'GET' && pathname === '/api/events') {
          req.setTimeout(0);
          eventHub.attachClient(res, clientId => {
            chatService.stopStream(clientId);
          });
          return;
        }

        if (method === 'POST' && pathname === '/api/rpc') {
          let parsed: { method?: unknown; args?: unknown };
          try {
            const raw = await readBodyText(req, MAX_RPC_BODY_BYTES);
            parsed = JSON.parse(raw) as { method?: unknown; args?: unknown };
          } catch (error) {
            sendJson(res, 400, { ok: false, error: getErrorMessage(error) });
            return;
          }

          if (typeof parsed.method !== 'string' || !parsed.method.trim()) {
            sendJson(res, 400, { ok: false, error: 'Missing RPC method' });
            return;
          }

          const rawClientId = req.headers['x-iki-client-id'];
          const parsedClientId =
            typeof rawClientId === 'string' && /^\d+$/.test(rawClientId)
              ? Number(rawClientId)
              : undefined;
          const args = Array.isArray(parsed.args) ? parsed.args : [];

          try {
            const result = await dispatchRpc(parsed.method, args, parsedClientId);
            sendJson(res, 200, { ok: true, result: result ?? null });
          } catch (error) {
            serverLogger.warn(`RPC "${parsed.method}" failed`, error);
            sendJson(res, 500, { ok: false, error: getErrorMessage(error) });
          }
          return;
        }

        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      // Static frontend assets (hashed /assets/* can load anonymously; HTML requires auth)
      if (method === 'GET' || method === 'HEAD') {
        if (staticDir && pathname.startsWith('/assets/')) {
          const assetPath = resolveStaticFile(staticDir, pathname);
          if (assetPath) {
            serveStaticFile(res, assetPath, true);
            return;
          }
        }

        if (!security.isAuthenticated(req, trust.authority)) {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(renderLoginPage());
          return;
        }

        if (staticDir) {
          const directFile = resolveStaticFile(staticDir, pathname);
          if (directFile) {
            serveStaticFile(res, directFile, pathname.startsWith('/assets/'));
            return;
          }
          if (indexHtmlPath && fs.existsSync(indexHtmlPath)) {
            serveStaticFile(res, indexHtmlPath, false);
            return;
          }
        }

        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('iKi Web frontend assets not found. Run `pnpm run web:build` first.');
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed' });
    })().catch(error => {
      serverLogger.error('Unhandled web request error', error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error' });
      }
    });
  });

  // Disable Node's default 5-minute request timeout so long-lived SSE `/api/events` streams stay open.
  server.requestTimeout = 0;

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  const addr = server.address() as AddressInfo;
  const boundPort = addr.port;
  const urlHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const baseUrl = `http://${urlHost}:${boundPort}`;
  const authUrl = security.requireAuth
    ? `${baseUrl}/auth?token=${encodeURIComponent(security.token)}`
    : baseUrl;

  const close = async (): Promise<void> => {
    if (awaiterTimer) {
      clearInterval(awaiterTimer);
      awaiterTimer = null;
    }
    stateWatcher?.dispose();
    stateWatcher = null;
    hostBootstrap?.dispose();
    hostBootstrap = null;
    eventHub.closeAll();
    await new Promise<void>(resolve => {
      server.close(() => resolve());
    });
  };

  return {
    host,
    port: boundPort,
    url: baseUrl,
    authUrl,
    token: security.token,
    requireAuth: security.requireAuth,
    isLoopback: isLoopbackHost(host),
    close,
  };
};
