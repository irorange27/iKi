import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setPlatformInfo } from '@iki/core/platform';
import { wirePlatformContext } from '@iki/core/platform_wiring';
import { initializeDatabase } from '@iki/store/database';
import * as chatThreadDb from '@iki/store/chat_thread';
import {
  recordSessionEvents,
  turnFactsToEvents,
} from '@iki/harness/thread_session/session_log';
import { ensureWorkspaceForPath } from '@iki/harness/workspaces/thread_workspace';
import type { ChatService, ChatStreamTarget } from '@iki/harness/thread_session';
import { isWildcardHost, startWebServer, type RunningWebServer } from '../src';
import { runWebNetworkDiagnostics } from '../src/network_probe';

const tempDirs: string[] = [];
const activeServers: RunningWebServer[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const rawHttpRequest = (params: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: params.port,
        method: params.method ?? 'GET',
        path: params.path,
        headers: params.headers,
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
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
    if (params.body !== undefined) req.write(params.body);
    req.end();
  });

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@iki/web security, auth, RPC & SSE streaming', () => {
  it('rejects wildcard bind hosts (0.0.0.0, ::) to prevent unintended network exposure', async () => {
    expect(isWildcardHost('0.0.0.0')).toBe(true);
    expect(isWildcardHost('::')).toBe(true);
    expect(isWildcardHost('::ffff:0.0.0.0')).toBe(true);
    expect(isWildcardHost('127.0.0.1')).toBe(false);

    const dataDir = makeTempDir('iki-web-wild-');
    await expect(startWebServer({ dataDir, host: '0.0.0.0', port: 0 })).rejects.toThrow(
      /wildcard host/i
    );
  });

  it('enforces Host/Origin/Sec-Fetch-Site checks, token-to-cookie auth, RPC, directory browsing, and SSE streaming', async () => {
    const dataDir = makeTempDir('iki-web-data-');
    const staticDir = makeTempDir('iki-web-static-');
    const browseDir = makeTempDir('iki-web-browse-');
    fs.mkdirSync(path.join(browseDir, 'alpha-project'));
    fs.mkdirSync(path.join(browseDir, '.hidden-dir'));
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><div id="app">ok</div>');

    wirePlatformContext();
    setPlatformInfo({ userDataPath: dataDir });
    initializeDatabase();

    // Minimal fake ChatService that streams deterministic UI chunks to the SSE target
    const fakeChatService = {
      listThreads: () => [],
      getThread: () => null,
      createThread: (t: Record<string, unknown>) => ({ id: 't_web_1', ...t }),
      clearThread: () => null,
      updateThread: () => null,
      deleteThread: () => undefined,
      exportThreadMarkdown: async () => ({
        success: true,
        filePath: 't_web_1.md',
        download: { filename: 't_web_1.md', mimeType: 'text/markdown', content: '# Export' },
      }),
      compactThread: async (threadId: string) => ({
        compacted: true,
        omittedCount: 2,
        keptCount: 2,
        summary: `Compacted ${threadId}`,
      }),
      searchThreadContent: () => [],
      listMessages: () => [],
      updateMessage: () => true,
      truncateAfterMessage: () => ({ success: true, deletedIds: [] }),
      listRuns: () => [],
      getRunTrace: () => null,
      cancelRun: () => ({ success: true }),
      retryAndExecute: async () => ({ success: true }),
      resumeRun: async () => ({ success: true }),
      getModels: async () => [],
      isProviderConfigured: () => true,
      stopStream: () => ({ success: true }),
      stream: async (target: ChatStreamTarget) => {
        target.send('chat:ui-chunk', { type: 'start', messageId: 'm1' });
        target.send('chat:ui-chunk', { type: 'text-delta', delta: 'Hello from iKi Web!' });
        target.send('chat:ui-chunk', { type: 'finish' });
        return { success: true, text: 'Hello from iKi Web!' };
      },
      eval: {
        exportTrace: async () => ({ success: false, error: 'none' }),
        addLabel: () => ({ id: 'l1' }),
        listLabels: () => [],
        deleteLabel: () => ({ success: true }),
      },
      getUsageSummary: () => ({ period: '30d', totalTokens: 0 }),
    } as unknown as ChatService;

    const srv = await startWebServer({
      dataDir,
      staticDir,
      host: '127.0.0.1',
      port: 0,
      token: 'test-secret-token-123',
      chatService: fakeChatService,
      enableAwaiters: false,
    });
    activeServers.push(srv);

    // 1. DNS Rebinding / untrusted Host header is rejected with 403
    const badHost = await rawHttpRequest({
      port: srv.port,
      path: '/api/health',
      headers: { Host: 'evil.attacker.test' },
    });
    expect(badHost.status).toBe(403);

    // 2. Cross-site Sec-Fetch-Site is rejected with 403
    const crossSite = await rawHttpRequest({
      port: srv.port,
      path: '/api/rpc',
      method: 'POST',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(crossSite.status).toBe(403);

    // 3. Unauthenticated RPC gets 401; unauthenticated root gets login page
    const unauthRpc = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: { Host: `127.0.0.1:${srv.port}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'config:get', args: [] }),
    });
    expect(unauthRpc.status).toBe(401);

    const loginPage = await rawHttpRequest({
      port: srv.port,
      path: '/',
      headers: { Host: `127.0.0.1:${srv.port}` },
    });
    expect(loginPage.status).toBe(200);
    expect(loginPage.body).toContain('Access Token');

    // 4. Token exchange via /auth?token=... sets signed HttpOnly cookie & redirects to /
    const authRes = await rawHttpRequest({
      port: srv.port,
      path: '/auth?token=test-secret-token-123',
      headers: { Host: `127.0.0.1:${srv.port}` },
    });
    expect(authRes.status).toBe(302);
    expect(authRes.headers.location).toBe('/');
    const setCookie = String(authRes.headers['set-cookie']?.[0] ?? '');
    expect(setCookie).toContain('iki_web_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookiePair = setCookie.split(';')[0]!;

    // 5. Authenticated root serves SPA index.html
    const appHtml = await rawHttpRequest({
      port: srv.port,
      path: '/',
      headers: { Host: `127.0.0.1:${srv.port}`, Cookie: cookiePair },
    });
    expect(appHtml.status).toBe(200);
    expect(appHtml.body).toContain('<div id="app">ok</div>');

    // 6. Directory browsing & add-by-path workspace RPCs work cleanly
    const browseRes = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ method: 'workspaces:browse', args: [browseDir] }),
    });
    expect(browseRes.status).toBe(200);
    const browseJson = JSON.parse(browseRes.body) as {
      ok: boolean;
      result: { entries: Array<{ name: string; path: string }> };
    };
    expect(browseJson.ok).toBe(true);
    expect(browseJson.result.entries.map(e => e.name)).toEqual(['alpha-project']);

    const addWsRes = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        method: 'workspaces:add-by-path',
        args: [path.join(browseDir, 'alpha-project')],
      }),
    });
    expect(addWsRes.status).toBe(200);
    const addedWs = JSON.parse(addWsRes.body) as {
      ok: boolean;
      result: { id: string; name: string; path: string };
    };
    expect(addedWs.result.name).toBe('alpha-project');
    expect(addedWs.result.id).toMatch(/^workspace_/);

    // 6b. workspaces:getById, chat:threads:compact, and workspace-scoped skills:list / skills:roots
    const getByIdRes = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ method: 'workspaces:getById', args: [addedWs.result.id] }),
    });
    expect(getByIdRes.status).toBe(200);
    const getByIdJson = JSON.parse(getByIdRes.body) as { ok: boolean; result: { id: string } };
    expect(getByIdJson.result.id).toBe(addedWs.result.id);

    const compactRes = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ method: 'chat:threads:compact', args: ['t_web_1'] }),
    });
    expect(compactRes.status).toBe(200);
    expect(JSON.parse(compactRes.body)).toMatchObject({
      ok: true,
      result: { compacted: true, omittedCount: 2, keptCount: 2, summary: 'Compacted t_web_1' },
    });

    const wsSkillDir = path.join(addedWs.result.path, '.agents', 'skills', 'web-local-skill');
    fs.mkdirSync(wsSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(wsSkillDir, 'SKILL.md'),
      '---\nname: web-local-skill\ndescription: Local project skill\n---\nInstructions\n',
      'utf8'
    );

    const skillsListRes = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        method: 'skills:list',
        args: [{ workspacePath: addedWs.result.path }],
      }),
    });
    expect(skillsListRes.status).toBe(200);
    const skillsListJson = JSON.parse(skillsListRes.body) as {
      ok: boolean;
      result: Array<{ id: string }>;
    };
    expect(skillsListJson.result.some(s => s.id === 'agent:web-local-skill')).toBe(true);

    const skillsRootsRes = await rawHttpRequest({
      port: srv.port,
      method: 'POST',
      path: '/api/rpc',
      headers: {
        Host: `127.0.0.1:${srv.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        method: 'skills:roots',
        args: [{ workspacePath: addedWs.result.path }],
      }),
    });
    expect(skillsRootsRes.status).toBe(200);
    const skillsRootsJson = JSON.parse(skillsRootsRes.body) as {
      ok: boolean;
      result: Array<{ source: string; path: string }>;
    };
    expect(
      skillsRootsJson.result.some(r => r.path === path.join(addedWs.result.path, '.agents', 'skills'))
    ).toBe(true);

    // 7. SSE connection emits `ready` with clientId and receives live `chat:ui-chunk` events
    const sseChunks: Array<{ channel: string; payload: unknown }> = [];
    const sseFinished = new Promise<void>((resolve, reject) => {
      const sseReq = http.request(
        {
          hostname: '127.0.0.1',
          port: srv.port,
          method: 'GET',
          path: '/api/events',
          headers: { Host: `127.0.0.1:${srv.port}`, Cookie: cookiePair },
        },
        res => {
          expect(res.statusCode).toBe(200);
          let buffer = '';
          res.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8');
            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              const eventMatch = /^event:\s*(\S+)/m.exec(frame);
              const dataMatch = /^data:\s*(.+)$/m.exec(frame);
              if (!eventMatch || !dataMatch) continue;
              const eventName = eventMatch[1];
              const data = JSON.parse(dataMatch[1]!);
              if (eventName === 'ready') {
                const clientId = data.clientId as number;
                expect(clientId).toBeGreaterThan(0);
                // Trigger chat:stream bound to this SSE clientId
                void rawHttpRequest({
                  port: srv.port,
                  method: 'POST',
                  path: '/api/rpc',
                  headers: {
                    Host: `127.0.0.1:${srv.port}`,
                    Cookie: cookiePair,
                    'Content-Type': 'application/json',
                    'X-Iki-Client-Id': String(clientId),
                  },
                  body: JSON.stringify({ method: 'chat:stream', args: [{ threadId: 't_web_1' }] }),
                });
              } else if (eventName === 'message') {
                const msg = data as { channel: string; payload: unknown };
                if (msg.channel === 'chat:ui-chunk') {
                  sseChunks.push(msg);
                  if ((msg.payload as { type?: string })?.type === 'finish') {
                    sseReq.destroy();
                    resolve();
                  }
                }
              }
            }
          });
        }
      );
      sseReq.on('error', err => {
        if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(err);
      });
      sseReq.end();
    });

    await sseFinished;
    expect(sseChunks.map(c => (c.payload as { type?: string }).type)).toEqual([
      'start',
      'text-delta',
      'finish',
    ]);
    expect((sseChunks[1]!.payload as { delta?: string }).delta).toBe('Hello from iKi Web!');
  });

  it('routes Web network diagnostics through configured HTTP proxy and reports resolvedProxy', async () => {
    const dataDir = makeTempDir('iki-web-proxy-');
    wirePlatformContext();
    setPlatformInfo({ userDataPath: dataDir });
    initializeDatabase();

    const seenProxyUrls: string[] = [];
    const seenProxyAuth: string[] = [];
    const proxyServer = http.createServer((req, res) => {
      seenProxyUrls.push(req.url ?? '');
      if (req.headers['proxy-authorization']) {
        seenProxyAuth.push(String(req.headers['proxy-authorization']));
      }
      res.writeHead(204);
      res.end();
    });

    await new Promise<void>(resolve => proxyServer.listen(0, '127.0.0.1', resolve));
    const addr = proxyServer.address();
    const proxyPort = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const result = await runWebNetworkDiagnostics(
        {
          proxy: {
            enable: true,
            type: 'http',
            host: '127.0.0.1',
            port: proxyPort,
            username: 'alice',
            password: 'secret',
          },
          webSearch: { preferredEngine: 'google' },
          timeout: 3000,
          retryAttempts: 0,
          modelsDevTimeoutMs: 1200,
          modelDiscoveryTimeoutMs: 8000,
          defaultContextWindowTokens: 128000,
          npmRegistryUrl: 'https://registry.npmjs.org',
        },
        {
          targets: [{ key: 'internet', url: 'http://example.test/ping' }],
        }
      );

      expect(result.success).toBe(true);
      expect(result.effectiveProxy).toBe(`http://alice:***@127.0.0.1:${proxyPort}`);
      expect(result.results).toHaveLength(1);
      expect(result.results[0]?.resolvedProxy).toBe(`http://alice:***@127.0.0.1:${proxyPort}`);
      expect(result.results[0]?.statusCode).toBe(204);
      expect(seenProxyUrls).toEqual(['http://example.test/ping']);
      expect(seenProxyAuth[0]).toBe(`Basic ${Buffer.from('alice:secret').toString('base64')}`);
    } finally {
      await new Promise<void>(resolve => proxyServer.close(() => resolve()));
    }
  });

  it('broadcasts threads:updated, workspaces:updated, and thread:messages-updated over SSE on external disk updates', async () => {
    const dataDir = makeTempDir('iki-web-sse-sync-');
    const wsDir = makeTempDir('iki-web-sse-ws-');

    const srv = await startWebServer({
      dataDir,
      host: '127.0.0.1',
      port: 0,
      requireAuth: false,
      enableAwaiters: false,
    });
    activeServers.push(srv);

    const received: Array<{ channel: string; payload: unknown }> = [];
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        sseReq.destroy();
        reject(
          new Error(
            `Timed out waiting for SSE live-sync events. Received: ${JSON.stringify(received)}`
          )
        );
      }, 4000);

      const sseReq = http.request(
        {
          hostname: '127.0.0.1',
          port: srv.port,
          method: 'GET',
          path: '/api/events',
          headers: { Host: `127.0.0.1:${srv.port}` },
        },
        res => {
          expect(res.statusCode).toBe(200);
          let buffer = '';
          res.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8');
            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              const eventMatch = /^event:\s*(\S+)/m.exec(frame);
              const dataMatch = /^data:\s*(.+)$/m.exec(frame);
              if (!eventMatch || !dataMatch) continue;
              const eventName = eventMatch[1];
              const data = JSON.parse(dataMatch[1]!);
              if (eventName === 'ready') {
                ensureWorkspaceForPath(wsDir);
                chatThreadDb.addChatThread({ id: 'thread_ext_live_1', title: 'External Turn' });
                recordSessionEvents(
                  'thread_ext_live_1',
                  turnFactsToEvents({
                    input: {
                      messageId: 'msg_ext_1',
                      message: {
                        id: 'msg_ext_1',
                        role: 'user',
                        parts: [{ type: 'text', text: 'Synced from CLI' }],
                      },
                    },
                    started: { runId: 'run_ext_1', kind: 'chat-turn' },
                  })
                );
              } else if (eventName === 'message') {
                received.push(data as { channel: string; payload: unknown });
                const hasThreads = received.some(e => e.channel === 'threads:updated');
                const hasWorkspaces = received.some(e => e.channel === 'workspaces:updated');
                const hasMessages = received.some(
                  e =>
                    e.channel === 'thread:messages-updated' &&
                    (e.payload as { threadId?: string })?.threadId === 'thread_ext_live_1'
                );
                if (hasThreads && hasWorkspaces && hasMessages) {
                  clearTimeout(timeout);
                  sseReq.destroy();
                  resolve();
                }
              }
            }
          });
        }
      );
      sseReq.on('error', err => {
        if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') {
          clearTimeout(timeout);
          reject(err);
        }
      });
      sseReq.end();
    });

    expect(received.some(e => e.channel === 'threads:updated')).toBe(true);
    expect(received.some(e => e.channel === 'workspaces:updated')).toBe(true);
    expect(
      received.some(
        e =>
          e.channel === 'thread:messages-updated' &&
          (e.payload as { threadId?: string })?.threadId === 'thread_ext_live_1'
      )
    ).toBe(true);
  });
});
