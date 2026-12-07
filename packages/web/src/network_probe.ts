import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type {
  AppConfig,
  NetworkDiagnosticProbeResult,
  NetworkDiagnosticResult,
  NetworkDiagnosticTargetKey,
} from '@iki/core/types/config';
import { getErrorMessage } from '@iki/core/utils/errors';
import { toIsoNow } from '@iki/core/utils/text';
import { getAppConfig } from '@iki/harness/config';
import { normalizeAppConfig } from '@iki/harness/config/normalize';
import { buildProxyUrl, getProxyCredentials } from '@iki/llm/network/proxy';

type ProxyConfig = AppConfig['network']['proxy'];

const validateNetworkConfig = (network: AppConfig['network']): string | null => {
  if (!network.proxy.enable) return null;
  const host = network.proxy.host.trim();
  if (!host) {
    return 'Proxy host is required when proxy is enabled.';
  }
  const port = network.proxy.port;
  if (typeof port !== 'number' || !Number.isFinite(port) || Math.trunc(port) < 1 || Math.trunc(port) > 65535) {
    return 'Proxy port must be between 1 and 65535.';
  }
  return null;
};

const buildBasicProxyAuthHeader = (
  credentials: { username: string; password: string } | null
): string | null => {
  if (!credentials) return null;
  const token = Buffer.from(`${credentials.username}:${credentials.password}`, 'utf8').toString('base64');
  return `Basic ${token}`;
};

const readExactBytes = (socket: net.Socket, count: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('Proxy connection closed unexpectedly'));
    };
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= count) {
        const merged = Buffer.concat(chunks, total);
        cleanup();
        if (merged.length > count) {
          socket.unshift(merged.subarray(count));
        }
        resolve(merged.subarray(0, count));
      }
    };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });

const openSocks5Tunnel = async (
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
  credentials: { username: string; password: string } | null
): Promise<net.Socket> => {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect({ host: proxy.host.trim(), port: Math.trunc(proxy.port!) });
    const timer = setTimeout(() => {
      s.destroy(new Error(`Proxy connection timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    s.once('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });

  try {
    const methods = credentials ? [0x00, 0x02] : [0x00];
    socket.write(Buffer.from([0x05, methods.length, ...methods]));
    const greeting = await readExactBytes(socket, 2);
    if (greeting[0] !== 0x05) throw new Error('Invalid SOCKS5 proxy response');
    const chosenMethod = greeting[1];
    if (chosenMethod === 0xff) throw new Error('SOCKS5 proxy rejected authentication methods');

    if (chosenMethod === 0x02) {
      if (!credentials) throw new Error('SOCKS5 proxy requires authentication');
      const userBuf = Buffer.from(credentials.username, 'utf8');
      const passBuf = Buffer.from(credentials.password, 'utf8');
      socket.write(Buffer.concat([Buffer.from([0x01, userBuf.length]), userBuf, Buffer.from([passBuf.length]), passBuf]));
      const authResp = await readExactBytes(socket, 2);
      if (authResp[1] !== 0x00) throw new Error('SOCKS5 proxy authentication failed');
    }

    const hostBuf = Buffer.from(targetHost, 'utf8');
    const reqBuf = Buffer.alloc(4 + 1 + hostBuf.length + 2);
    reqBuf[0] = 0x05;
    reqBuf[1] = 0x01; // CONNECT
    reqBuf[2] = 0x00;
    reqBuf[3] = 0x03; // DOMAINNAME
    reqBuf[4] = hostBuf.length;
    hostBuf.copy(reqBuf, 5);
    reqBuf.writeUInt16BE(targetPort, 5 + hostBuf.length);
    socket.write(reqBuf);

    const head = await readExactBytes(socket, 4);
    if (head[0] !== 0x05 || head[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT failed (code ${head[1]})`);
    }
    const atyp = head[3];
    if (atyp === 0x01) {
      await readExactBytes(socket, 4 + 2);
    } else if (atyp === 0x03) {
      const lenBuf = await readExactBytes(socket, 1);
      await readExactBytes(socket, (lenBuf[0] ?? 0) + 2);
    } else if (atyp === 0x04) {
      await readExactBytes(socket, 16 + 2);
    }
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
};

const openHttpConnectTunnel = (
  proxy: ProxyConfig,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
  authHeader: string | null
): Promise<net.Socket> =>
  new Promise((resolve, reject) => {
    const reqModule = proxy.type === 'https' ? https : http;
    const headers: Record<string, string> = {
      Host: `${targetHost}:${targetPort}`,
    };
    if (authHeader) {
      headers['Proxy-Authorization'] = authHeader;
    }

    const req = reqModule.request({
      host: proxy.host.trim(),
      port: Math.trunc(proxy.port!),
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers,
      timeout: timeoutMs,
    });

    req.once('connect', (res, socket) => {
      if ((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300) {
        resolve(socket);
        return;
      }
      socket.destroy();
      reject(new Error(`Proxy CONNECT failed with HTTP ${res.statusCode ?? 0}`));
    });
    req.once('timeout', () => {
      req.destroy(new Error(`Proxy CONNECT timed out after ${timeoutMs} ms`));
    });
    req.once('error', reject);
    req.end();
  });

const sendHeadOverTunnel = (
  tunnel: net.Socket,
  target: URL,
  timeoutMs: number
): Promise<number> =>
  new Promise((resolve, reject) => {
    const isHttps = target.protocol === 'https:';
    const requestSocket: net.Socket = isHttps
      ? tls.connect({ socket: tunnel, servername: target.hostname })
      : tunnel;

    const reqModule = isHttps ? https : http;
    const req = reqModule.request(
      {
        host: target.hostname,
        port: target.port ? Number(target.port) : isHttps ? 443 : 80,
        method: 'HEAD',
        path: `${target.pathname}${target.search}`,
        createConnection: () => requestSocket,
        timeout: timeoutMs,
      },
      res => {
        res.resume();
        res.once('end', () => {
          requestSocket.destroy();
          resolve(res.statusCode ?? 0);
        });
      }
    );

    req.once('timeout', () => {
      req.destroy(new Error(`Timed out after ${timeoutMs} ms`));
    });
    req.once('error', err => {
      requestSocket.destroy();
      reject(err);
    });
    req.end();
  });

const probeViaHttpProxy = async (
  target: URL,
  proxy: ProxyConfig,
  timeoutMs: number,
  credentials: { username: string; password: string } | null
): Promise<number> => {
  const authHeader = buildBasicProxyAuthHeader(credentials);

  if (target.protocol === 'http:') {
    return await new Promise<number>((resolve, reject) => {
      const reqModule = proxy.type === 'https' ? https : http;
      const headers: Record<string, string> = { Host: target.host };
      if (authHeader) headers['Proxy-Authorization'] = authHeader;

      const req = reqModule.request(
        {
          host: proxy.host.trim(),
          port: Math.trunc(proxy.port!),
          method: 'HEAD',
          path: target.toString(),
          headers,
          timeout: timeoutMs,
        },
        res => {
          res.resume();
          res.once('end', () => resolve(res.statusCode ?? 0));
        }
      );
      req.once('timeout', () => {
        req.destroy(new Error(`Timed out after ${timeoutMs} ms`));
      });
      req.once('error', reject);
      req.end();
    });
  }

  const targetPort = target.port ? Number(target.port) : 443;
  const tunnel = await openHttpConnectTunnel(proxy, target.hostname, targetPort, timeoutMs, authHeader);
  return await sendHeadOverTunnel(tunnel, target, timeoutMs);
};

const probeViaProxy = async (
  url: string,
  network: AppConfig['network'],
  timeoutMs: number
): Promise<number> => {
  const target = new URL(url);
  const credentials = getProxyCredentials(network);
  if (network.proxy.type === 'socks5') {
    const targetPort = target.port ? Number(target.port) : target.protocol === 'https:' ? 443 : 80;
    const tunnel = await openSocks5Tunnel(
      network.proxy,
      target.hostname,
      targetPort,
      timeoutMs,
      credentials
    );
    return await sendHeadOverTunnel(tunnel, target, timeoutMs);
  }
  return await probeViaHttpProxy(target, network.proxy, timeoutMs, credentials);
};

const probeUrl = async (
  key: NetworkDiagnosticTargetKey,
  url: string,
  network: AppConfig['network'],
  timeoutMs: number,
  effectiveProxy: string | null
): Promise<NetworkDiagnosticProbeResult> => {
  const startedAt = Date.now();
  const resolvedProxy = effectiveProxy ?? 'DIRECT';

  if (effectiveProxy) {
    try {
      const statusCode = await probeViaProxy(url, network, timeoutMs);
      const success = statusCode >= 200 && statusCode < 400;
      return {
        key,
        url,
        success,
        statusCode,
        durationMs: Date.now() - startedAt,
        resolvedProxy,
        error: success ? null : `HTTP ${statusCode}`,
      };
    } catch (error) {
      return {
        key,
        url,
        success: false,
        statusCode: null,
        durationMs: Date.now() - startedAt,
        resolvedProxy,
        error: getErrorMessage(error),
      };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    return {
      key,
      url,
      success: res.status >= 200 && res.status < 400,
      statusCode: res.status,
      durationMs: Date.now() - startedAt,
      resolvedProxy,
      error: res.status >= 400 ? `HTTP ${res.status}` : null,
    };
  } catch (error) {
    return {
      key,
      url,
      success: false,
      statusCode: null,
      durationMs: Date.now() - startedAt,
      resolvedProxy,
      error: getErrorMessage(error),
    };
  } finally {
    clearTimeout(timer);
  }
};

export const runWebNetworkDiagnostics = async (
  candidate: AppConfig['network'],
  options?: { targets?: Array<{ key: NetworkDiagnosticTargetKey; url: string }> }
): Promise<NetworkDiagnosticResult> => {
  const normalized = normalizeAppConfig({ network: candidate }, getAppConfig()).network;
  const testedAt = toIsoNow();
  const effectiveProxy = buildProxyUrl(normalized, { maskPassword: true });

  const validationError = validateNetworkConfig(normalized);
  if (validationError) {
    return {
      testedAt,
      success: false,
      effectiveProxy,
      error: validationError,
      results: [],
    };
  }

  const timeoutMs = Math.max(1500, Math.min(normalized.timeout || 8000, 15_000));
  const searchUrl =
    normalized.webSearch.preferredEngine === 'duckduckgo'
      ? 'https://html.duckduckgo.com/html/?q=ping'
      : normalized.webSearch.preferredEngine === 'bing'
        ? 'https://www.bing.com/search?format=rss&q=ping'
        : 'https://www.google.com/generate_204';

  const targets = options?.targets ?? [
    { key: 'internet' as const, url: 'https://example.com/' },
    { key: 'searchEngine' as const, url: searchUrl },
  ];

  const results = await Promise.all(
    targets.map(target => probeUrl(target.key, target.url, normalized, timeoutMs, effectiveProxy))
  );
  const allOk = results.length > 0 && results.every(p => p.success);
  return {
    testedAt,
    success: allOk,
    effectiveProxy,
    error: allOk ? null : results.find(p => !p.success)?.error ?? 'Network diagnostic failed',
    results,
  };
};
