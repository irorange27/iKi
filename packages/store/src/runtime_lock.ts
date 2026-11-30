import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPrefixedId } from '@iki/core/utils/id';
import { storeRoot } from './collection';

export type RuntimeLockInfo = {
  token: string;
  pid: number;
  owner: string;
  hostname: string;
  acquiredAt: string;
};

export type AcquireRuntimeLockOptions = {
  /** Human-readable process label such as 'gateway', 'cli', or 'desktop'. */
  owner: string;
  /** Override lock directory (defaults to storeRoot()). */
  dir?: string;
  /** Override lock filename (defaults to 'runtime.lock'). */
  filename?: string;
  /** Injectable liveness probe for deterministic tests. */
  isPidAlive?: (pid: number) => boolean;
};

export type AcquireRuntimeLockResult =
  | {
      ok: true;
      lockPath: string;
      info: RuntimeLockInfo;
      release: () => void;
    }
  | {
      ok: false;
      lockPath: string;
      holder: RuntimeLockInfo | null;
    };

const defaultIsPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    // EPERM means the process exists under another UID; ESRCH means it does not exist.
    return code === 'EPERM';
  }
};

const readLockFile = (lockPath: string): RuntimeLockInfo | null => {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.token !== 'string' ||
      typeof rec.pid !== 'number' ||
      typeof rec.owner !== 'string' ||
      typeof rec.hostname !== 'string' ||
      typeof rec.acquiredAt !== 'string'
    ) {
      return null;
    }
    return {
      token: rec.token,
      pid: rec.pid,
      owner: rec.owner,
      hostname: rec.hostname,
      acquiredAt: rec.acquiredAt,
    };
  } catch {
    return null;
  }
};

const isErrno = (error: unknown, code: string): boolean =>
  Boolean(error && typeof error === 'object' && (error as NodeJS.ErrnoException).code === code);

/**
 * Acquire an exclusive cross-process runtime lock using O_CREAT | O_EXCL.
 * Automatically reclaims stale locks left behind by dead PIDs on the same host.
 */
export const acquireRuntimeLock = (
  options: AcquireRuntimeLockOptions
): AcquireRuntimeLockResult => {
  const dir = options.dir ?? storeRoot();
  if (!dir) {
    throw new Error('Cannot acquire runtime lock: storeRoot() is not initialized.');
  }
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = path.join(dir, options.filename ?? 'runtime.lock');
  const checkAlive = options.isPidAlive ?? defaultIsPidAlive;
  const hostname = os.hostname();

  const info: RuntimeLockInfo = {
    token: createPrefixedId('rtlock'),
    pid: process.pid,
    owner: options.owner,
    hostname,
    acquiredAt: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    let fd: number | null = null;
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify(info), 'utf8');
      fs.closeSync(fd);
      fd = null;

      let released = false;
      const release = (): void => {
        if (released) return;
        released = true;
        const current = readLockFile(lockPath);
        if (current && current.token !== info.token) return;
        try {
          fs.unlinkSync(lockPath);
        } catch (error) {
          if (!isErrno(error, 'ENOENT')) throw error;
        }
      };

      return { ok: true, lockPath, info, release };
    } catch (error) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close error.
        }
      }
      if (!isErrno(error, 'EEXIST')) throw error;

      const existing = readLockFile(lockPath);
      if (existing && existing.hostname === hostname && !checkAlive(existing.pid)) {
        try {
          fs.unlinkSync(lockPath);
        } catch (unlinkErr) {
          if (!isErrno(unlinkErr, 'ENOENT')) throw unlinkErr;
        }
        continue;
      }

      if (!existing) {
        // Reclaim empty/corrupt lock files older than 1s (avoids racing a brand-new writer).
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > 1_000) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch (statErr) {
          if (isErrno(statErr, 'ENOENT')) continue;
        }
      }

      return { ok: false, lockPath, holder: existing };
    }
  }

  return { ok: false, lockPath, holder: readLockFile(lockPath) };
};
