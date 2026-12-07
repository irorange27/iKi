import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import net from 'node:net';

const SESSION_COOKIE_NAME = 'iki_web_session';
const DEFAULT_SESSION_TTL_SEC = 30 * 24 * 60 * 60;

export interface WebSecurityConfig {
  readonly bindHost: string;
  readonly bindPort: number;
  readonly trustedHosts?: readonly string[];
  readonly token?: string;
  readonly requireAuth?: boolean;
  readonly sessionTtlSeconds?: number;
}

export interface WebSecurityGuard {
  readonly token: string;
  readonly requireAuth: boolean;
  validateOriginAndHost(req: IncomingMessage): { ok: true; authority: string } | { ok: false; status: number; reason: string };
  verifyToken(candidate: string | null | undefined): boolean;
  isAuthenticated(req: IncomingMessage, authority: string): boolean;
  createSessionCookieHeader(authority: string): string;
}

const stripZoneId = (host: string): string => {
  const idx = host.indexOf('%');
  return idx >= 0 ? host.slice(0, idx) : host;
};

const stripBrackets = (host: string): string =>
  host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

/**
 * Rejects unspecified/wildcard addresses (`0.0.0.0`, `::`, `::ffff:0.0.0.0`) so an agent
 * host with shell/filesystem tools cannot accidentally listen on every network interface.
 */
export const isWildcardHost = (rawHost: string): boolean => {
  const normalized = stripZoneId(stripBrackets(rawHost.trim().toLowerCase()));
  if (!normalized || normalized === '*') return true;
  if (normalized === '0.0.0.0' || normalized === '::' || normalized === '0:0:0:0:0:0:0:0') {
    return true;
  }
  if (normalized === '::ffff:0.0.0.0' || normalized === '::ffff:0:0') {
    return true;
  }
  return false;
};

export const isLoopbackHost = (rawHost: string): boolean => {
  const normalized = stripZoneId(stripBrackets(rawHost.trim().toLowerCase()));
  if (normalized === 'localhost' || normalized === '::1') return true;
  if (normalized.startsWith('127.') && net.isIPv4(normalized)) return true;
  if (normalized.startsWith('::ffff:127.')) return true;
  return false;
};

const parseHostHeader = (rawHost: string): { hostname: string; port: string } | null => {
  const trimmed = rawHost.trim();
  if (!trimmed || /[\s/\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(`http://${trimmed}`);
    return {
      hostname: stripBrackets(parsed.hostname.toLowerCase()),
      port: parsed.port || '80',
    };
  } catch {
    return null;
  }
};

const parseTrustedEntry = (entry: string): { hostname: string; port: string | null } | null => {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  const hasExplicitPort =
    (trimmed.startsWith('[') && /\]:\d+$/.test(trimmed)) ||
    (!trimmed.startsWith('[') && !trimmed.includes('::') && /:\d+$/.test(trimmed));
  try {
    const parsed = new URL(`http://${trimmed}`);
    return {
      hostname: stripBrackets(parsed.hostname.toLowerCase()),
      port: hasExplicitPort ? parsed.port || '80' : null,
    };
  } catch {
    return null;
  }
};

const safeStringEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
};

const parseCookies = (header?: string): Map<string, string> => {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
};

export const createWebSecurityGuard = (config: WebSecurityConfig): WebSecurityGuard => {
  if (isWildcardHost(config.bindHost)) {
    throw new Error(
      `Refusing to bind wildcard host "${config.bindHost}". Bind 127.0.0.1 (default) or a concrete interface IP address.`
    );
  }

  const boundHostname = stripZoneId(stripBrackets(config.bindHost.trim().toLowerCase()));
  const trustedEntries = (config.trustedHosts ?? []).map(entry => {
    const parsed = parseTrustedEntry(entry);
    if (!parsed) throw new Error(`Invalid trusted host entry: "${entry}"`);
    return parsed;
  });

  const requireAuth = config.requireAuth !== false;
  const token =
    typeof config.token === 'string' && config.token.trim().length > 0
      ? config.token.trim()
      : randomBytes(24).toString('base64url');
  const signingSecret = randomBytes(32);
  const ttlSec = Math.max(60, Math.floor(config.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SEC));

  const isHostAllowed = (parsed: { hostname: string; port: string }): boolean => {
    if (isLoopbackHost(parsed.hostname)) return true;
    if (parsed.hostname === boundHostname) return true;
    for (const trusted of trustedEntries) {
      if (trusted.hostname !== parsed.hostname) continue;
      if (trusted.port === null || trusted.port === parsed.port) return true;
    }
    return false;
  };

  const signCookiePayload = (authority: string, expiresAtSec: number): string => {
    const data = `${authority}|${expiresAtSec}`;
    const sig = createHmac('sha256', signingSecret).update(data, 'utf8').digest('base64url');
    return `${expiresAtSec}.${sig}`;
  };

  const verifyCookieValue = (raw: string, authority: string): boolean => {
    const dot = raw.indexOf('.');
    if (dot <= 0) return false;
    const expStr = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expiresAtSec = Number(expStr);
    if (!Number.isInteger(expiresAtSec) || expiresAtSec <= Math.floor(Date.now() / 1000)) {
      return false;
    }
    const expected = signCookiePayload(authority, expiresAtSec).slice(expStr.length + 1);
    return safeStringEqual(sig, expected);
  };

  const validateOriginAndHost: WebSecurityGuard['validateOriginAndHost'] = req => {
    const secFetchSite = req.headers['sec-fetch-site'];
    if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') {
      return { ok: false, status: 403, reason: 'Cross-site requests are rejected.' };
    }

    const hostHeader = req.headers.host;
    if (typeof hostHeader !== 'string' || !hostHeader.trim()) {
      return { ok: false, status: 403, reason: 'Missing Host header.' };
    }
    const parsedHost = parseHostHeader(hostHeader);
    if (!parsedHost || !isHostAllowed(parsedHost)) {
      return { ok: false, status: 403, reason: `Untrusted Host header "${hostHeader}".` };
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      try {
        const originUrl = new URL(originHeader);
        const originHost = stripBrackets(originUrl.hostname.toLowerCase());
        const originPort = originUrl.port || (originUrl.protocol === 'https:' ? '443' : '80');
        const effectiveHostPort =
          parsedHost.port === '80' && originUrl.protocol === 'https:' && !hostHeader.includes(':')
            ? '443'
            : parsedHost.port;
        if (originHost !== parsedHost.hostname || originPort !== effectiveHostPort) {
          return { ok: false, status: 403, reason: 'Origin does not match Host.' };
        }
      } catch {
        return { ok: false, status: 403, reason: 'Malformed Origin header.' };
      }
    }

    const authority = `${parsedHost.hostname}:${parsedHost.port}`;
    return { ok: true, authority };
  };

  const verifyToken = (candidate: string | null | undefined): boolean => {
    if (!requireAuth) return true;
    if (typeof candidate !== 'string' || !candidate) return false;
    return safeStringEqual(candidate, token);
  };

  const isAuthenticated = (req: IncomingMessage, authority: string): boolean => {
    if (!requireAuth) return true;

    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      if (verifyToken(authHeader.slice('Bearer '.length).trim())) {
        return true;
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieVal = cookies.get(SESSION_COOKIE_NAME);
    if (cookieVal && verifyCookieValue(cookieVal, authority)) {
      return true;
    }

    return false;
  };

  const createSessionCookieHeader = (authority: string): string => {
    const expiresAtSec = Math.floor(Date.now() / 1000) + ttlSec;
    const value = signCookiePayload(authority, expiresAtSec);
    return `${SESSION_COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttlSec}`;
  };

  return {
    token,
    requireAuth,
    validateOriginAndHost,
    verifyToken,
    isAuthenticated,
    createSessionCookieHeader,
  };
};
