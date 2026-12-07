import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createPrefixedId } from '@iki/core/utils/id';

type FileLockPayload = {
  pid: number;
  token: string;
  hostname: string;
  acquiredAt: number;
};

export type FileLockOptions = {
  /** Maximum time to wait for a contended lock before throwing. Defaults to 5000ms. */
  timeoutMs?: number;
  /** Age after which an un-released lockfile is treated as stale even if PID liveness is uncertain. Defaults to 15000ms. */
  staleMs?: number;
  /** Initial retry delay in ms. Defaults to 5ms. */
  retryMinMs?: number;
  /** Maximum retry delay in ms. Defaults to 50ms. */
  retryMaxMs?: number;
  /** Injectable PID liveness probe for deterministic tests. */
  isPidAlive?: (pid: number) => boolean;
};

let atomicWriteSeq = 0;

/** Track locks held synchronously on the current call stack to allow safe same-process re-entrancy. */
const heldLocks = new Map<string, number>();

let sleepCell: Int32Array | null = null;

const getSleepCell = (): Int32Array | null => {
  if (sleepCell) return sleepCell;
  if (typeof SharedArrayBuffer === 'undefined' || typeof Atomics === 'undefined') return null;
  try {
    sleepCell = new Int32Array(new SharedArrayBuffer(4));
    return sleepCell;
  } catch {
    return null;
  }
};

export const sleepSync = (ms: number): void => {
  if (ms <= 0) return;
  const cell = getSleepCell();
  if (cell) {
    try {
      Atomics.wait(cell, 0, 0, ms);
      return;
    } catch {
      // Fall back to short spin wait if Atomics.wait is unavailable in this runtime.
    }
  }
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // Busy-wait fallback only when SharedArrayBuffer / Atomics.wait is unavailable.
  }
};

export const isPidAlive = (pid: number): boolean => {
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

const isErrno = (error: unknown, code: string): boolean =>
  Boolean(error && typeof error === 'object' && (error as NodeJS.ErrnoException).code === code);

const readLockPayload = (lockPath: string): FileLockPayload | null => {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.pid !== 'number' ||
      typeof rec.token !== 'string' ||
      typeof rec.hostname !== 'string' ||
      typeof rec.acquiredAt !== 'number'
    ) {
      return null;
    }
    return {
      pid: rec.pid,
      token: rec.token,
      hostname: rec.hostname,
      acquiredAt: rec.acquiredAt,
    };
  } catch {
    return null;
  }
};

/**
 * Write a file atomically by writing to a unique temp file in the same directory
 * and replacing the target via `fs.renameSync`.
 */
export const atomicWriteFileSync = (
  filePath: string,
  data: string,
  options?: { mode?: number }
): void => {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = path.join(dir, `.${base}.${process.pid}.${++atomicWriteSeq}.tmp`);
  try {
    if (options?.mode !== undefined) {
      fs.writeFileSync(tmpFile, data, { encoding: 'utf8', mode: options.mode });
    } else {
      fs.writeFileSync(tmpFile, data, 'utf8');
    }
    fs.renameSync(tmpFile, filePath);
  } catch (error) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup failure; surface the original write error.
    }
    throw error;
  }
};

/**
 * Run a synchronous critical section while holding an exclusive cross-process
 * lockfile at `<targetPath>.lock` (`O_CREAT | O_EXCL` via `wx`).
 *
 * Safe for same-process re-entrancy (nested calls on the same target path share
 * the outermost lock). Automatically evicts stale locks whose owner PID is dead
 * on the same host or whose age exceeds `staleMs`.
 */
export const withFileLockSync = <T>(
  targetPath: string,
  fn: () => T,
  options?: FileLockOptions
): T => {
  const lockPath = `${path.resolve(targetPath)}.lock`;
  const existingDepth = heldLocks.get(lockPath) ?? 0;
  if (existingDepth > 0) {
    heldLocks.set(lockPath, existingDepth + 1);
    try {
      return fn();
    } finally {
      heldLocks.set(lockPath, existingDepth);
    }
  }

  const timeoutMs = options?.timeoutMs ?? 5_000;
  const staleMs = options?.staleMs ?? 15_000;
  const retryMinMs = Math.max(1, options?.retryMinMs ?? 5);
  const retryMaxMs = Math.max(retryMinMs, options?.retryMaxMs ?? 50);
  const checkAlive = options?.isPidAlive ?? isPidAlive;
  const hostname = os.hostname();
  const token = createPrefixedId('flock');
  const deadline = Date.now() + timeoutMs;

  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  let delayMs = retryMinMs;
  let acquired = false;

  while (!acquired) {
    let fd: number | null = null;
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600);
      const payload: FileLockPayload = {
        pid: process.pid,
        token,
        hostname,
        acquiredAt: Date.now(),
      };
      fs.writeFileSync(fd, JSON.stringify(payload), 'utf8');
      fs.closeSync(fd);
      fd = null;
      acquired = true;
      break;
    } catch (error) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close error.
        }
      }
      if (!isErrno(error, 'EEXIST')) throw error;

      const now = Date.now();
      const existing = readLockPayload(lockPath);
      if (existing) {
        const deadLocalOwner = existing.hostname === hostname && !checkAlive(existing.pid);
        const expired = now - existing.acquiredAt > staleMs;
        if (deadLocalOwner || expired) {
          try {
            fs.unlinkSync(lockPath);
          } catch (unlinkErr) {
            if (!isErrno(unlinkErr, 'ENOENT')) throw unlinkErr;
          }
          continue;
        }
      } else {
        // Corrupt or brand-new (mid-write) lockfile: only evict once old enough to rule out a fresh writer.
        try {
          const stat = fs.statSync(lockPath);
          if (now - stat.mtimeMs > Math.min(staleMs, 1_000)) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch (statErr) {
          if (isErrno(statErr, 'ENOENT')) continue;
        }
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for file lock: ${lockPath}`);
      }
      const jitter = Math.floor(Math.random() * 5);
      sleepSync(Math.min(remaining, delayMs + jitter));
      delayMs = Math.min(retryMaxMs, Math.ceil(delayMs * 1.5));
    }
  }

  heldLocks.set(lockPath, 1);
  try {
    return fn();
  } finally {
    heldLocks.delete(lockPath);
    const current = readLockPayload(lockPath);
    if (!current || current.token === token) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Ignore cleanup failure in finally so any error from fn() is never masked.
      }
    }
  }
};
