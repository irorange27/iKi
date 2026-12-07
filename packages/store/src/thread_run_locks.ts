/**
 * Cross-process thread run leases backed by atomic lockfiles.
 *
 * Each active thread turn holds `<storeRoot>/state/locks/<sanitized-threadId>.lock`
 * containing `{ pid, token, threadId, runId, startedAt, expiresAt }`.
 *
 * - Creation uses `O_CREAT | O_EXCL` (`wx`) so two processes can never both win.
 * - A heartbeat refreshes `expiresAt` atomically and aborts the holder via
 *   `onLeaseLost` if the lock was reclaimed.
 * - Stale locks (expired TTL or dead owner PID) are reclaimed safely without
 *   risking deletion of a freshly-acquired lock from another process.
 * - Release verifies the lock token so a stale holder never deletes another
 *   process's lock.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createLogger } from '@iki/core/logger';
import { getUserDataPath } from '@iki/core/platform';
import { createPrefixedId } from '@iki/core/utils/id';
import { storeRoot } from './collection';
import { atomicWriteFileSync, isPidAlive, sleepSync, withFileLockSync } from './file_lock';

const lockLogger = createLogger({ module: 'thread_run_locks' });

const LEASE_TTL_MS = 120_000;
const LEASE_REFRESH_INTERVAL_MS = 30_000;
const CORRUPT_GRACE_MS = 1_000;
const MAX_ACQUIRE_ATTEMPTS = 5;

export type ThreadRunLease = {
  pid: number;
  token: string;
  threadId: string;
  runId: string | null;
  startedAt: number;
  expiresAt: number;
};

export type ThreadRunLeaseCheckOptions = {
  /** Injectable PID liveness probe for deterministic tests. */
  isPidAlive?: (pid: number) => boolean;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
  /** Override store root directory (defaults to `storeRoot()`). */
  storeDir?: string;
};

export type AcquireThreadRunOptions = ThreadRunLeaseCheckOptions & {
  onLeaseLost?: () => void;
  refreshIntervalMs?: number;
  ttlMs?: number;
  runId?: string | null;
};

type ActiveLeaseHandle = {
  timer: ReturnType<typeof setInterval>;
  lockPath: string;
  token: string;
};

const activeHandles = new Set<ActiveLeaseHandle>();

const isErrno = (error: unknown, code: string): boolean =>
  Boolean(error && typeof error === 'object' && (error as NodeJS.ErrnoException).code === code);

const resolveStoreDir = (overrideDir?: string): string => {
  const candidate = (overrideDir && overrideDir.trim()) || storeRoot() || getUserDataPath();
  return path.isAbsolute(candidate) ? candidate : path.join(os.tmpdir(), '.iki');
};

const locksDirFor = (overrideDir?: string): string =>
  path.join(resolveStoreDir(overrideDir), 'state', 'locks');

const sanitizeThreadId = (threadId: string): string => {
  const safe = threadId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  if (safe === threadId && safe.length > 0) return safe;
  const hash = crypto.createHash('sha256').update(threadId).digest('hex').slice(0, 12);
  return `${safe || 'thread'}_${hash}`;
};

export const threadRunLockPath = (threadId: string, storeDir?: string): string =>
  path.join(locksDirFor(storeDir), `${sanitizeThreadId(threadId)}.lock`);

const parseLease = (raw: string): ThreadRunLease | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.pid !== 'number' ||
      typeof rec.token !== 'string' ||
      typeof rec.threadId !== 'string' ||
      typeof rec.startedAt !== 'number' ||
      typeof rec.expiresAt !== 'number'
    ) {
      return null;
    }
    const runId = typeof rec.runId === 'string' ? rec.runId : null;
    return {
      pid: rec.pid,
      token: rec.token,
      threadId: rec.threadId,
      runId,
      startedAt: rec.startedAt,
      expiresAt: rec.expiresAt,
    };
  } catch {
    return null;
  }
};

const readLeaseFile = (lockPath: string): { exists: boolean; lease: ThreadRunLease | null } => {
  let raw: string;
  try {
    raw = fs.readFileSync(lockPath, 'utf8');
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return { exists: false, lease: null };
    throw error;
  }
  return { exists: true, lease: parseLease(raw) };
};

/**
 * Read a lockfile, waiting briefly if it was just created (`wx`) and the writer
 * has not finished flushing the JSON bytes yet.
 */
const readLeaseFileStable = (
  lockPath: string
): { exists: boolean; lease: ThreadRunLease | null } => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = readLeaseFile(lockPath);
    if (!result.exists || result.lease) return result;
    try {
      const stat = fs.statSync(lockPath);
      if (Date.now() - stat.mtimeMs > CORRUPT_GRACE_MS) {
        return result;
      }
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return { exists: false, lease: null };
      return result;
    }
    sleepSync(10);
  }
  return readLeaseFile(lockPath);
};

const isLeaseLive = (
  lease: ThreadRunLease,
  nowMs: number,
  checkAlive: (pid: number) => boolean
): boolean => lease.expiresAt > nowMs && checkAlive(lease.pid);

export const hasLiveThreadRunLease = (
  threadId: string,
  options?: ThreadRunLeaseCheckOptions
): boolean => {
  const lockPath = threadRunLockPath(threadId, options?.storeDir);
  const { exists, lease } = readLeaseFileStable(lockPath);
  if (!exists || !lease) return false;
  const nowMs = (options?.now ?? Date.now)();
  const checkAlive = options?.isPidAlive ?? isPidAlive;
  return isLeaseLive(lease, nowMs, checkAlive);
};

export const listActiveThreadRunLeases = (
  options?: ThreadRunLeaseCheckOptions
): ThreadRunLease[] => {
  const dir = locksDirFor(options?.storeDir);
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return [];
    throw error;
  }
  const nowMs = (options?.now ?? Date.now)();
  const checkAlive = options?.isPidAlive ?? isPidAlive;
  const active: ThreadRunLease[] = [];
  for (const name of entries) {
    if (!name.endsWith('.lock') || name.endsWith('.lock.lock')) continue;
    const { exists, lease } = readLeaseFileStable(path.join(dir, name));
    if (exists && lease && isLeaseLive(lease, nowMs, checkAlive)) {
      active.push(lease);
    }
  }
  return active;
};

export const tryAcquireCrossProcessThreadRun = (
  threadId: string,
  options?: AcquireThreadRunOptions
): (() => void) | null => {
  const dir = locksDirFor(options?.storeDir);
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = threadRunLockPath(threadId, options?.storeDir);
  const nowFn = options?.now ?? Date.now;
  const checkAlive = options?.isPidAlive ?? isPidAlive;
  const ttlMs = options?.ttlMs ?? LEASE_TTL_MS;
  const token = createPrefixedId('runlease');

  let acquired = false;

  for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt++) {
    const startedAt = nowFn();
    const lease: ThreadRunLease = {
      pid: process.pid,
      token,
      threadId,
      runId: options?.runId ?? null,
      startedAt,
      expiresAt: startedAt + ttlMs,
    };

    let fd: number | null = null;
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify(lease), 'utf8');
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

      const { exists, lease: existing } = readLeaseFileStable(lockPath);
      if (!exists) continue;
      if (existing && isLeaseLive(existing, nowFn(), checkAlive)) {
        return null;
      }

      // Existing lock is expired, owned by a dead PID, or corrupt past grace period.
      // Serialize stale reclamation so two contenders can never unlink each other's fresh lock.
      const reclaimed = withFileLockSync(
        lockPath,
        () => {
          const current = readLeaseFile(lockPath);
          if (!current.exists) return true;
          if (current.lease && isLeaseLive(current.lease, nowFn(), checkAlive)) {
            return false;
          }
          if (!current.lease) {
            try {
              const stat = fs.statSync(lockPath);
              if (Date.now() - stat.mtimeMs <= CORRUPT_GRACE_MS) {
                return false;
              }
            } catch (statErr) {
              if (isErrno(statErr, 'ENOENT')) return true;
              return false;
            }
          }
          try {
            fs.unlinkSync(lockPath);
          } catch (unlinkErr) {
            if (!isErrno(unlinkErr, 'ENOENT')) throw unlinkErr;
          }
          return true;
        },
        { isPidAlive: checkAlive }
      );

      if (!reclaimed) return null;
    }
  }

  if (!acquired) return null;

  let leaseLost = false;
  let released = false;

  const heartbeat = setInterval(() => {
    if (leaseLost || released) return;
    let stillHeld = false;
    try {
      stillHeld = withFileLockSync(
        lockPath,
        () => {
          const current = readLeaseFile(lockPath);
          if (!current.exists || !current.lease || current.lease.token !== token) {
            return false;
          }
          const refreshed: ThreadRunLease = {
            ...current.lease,
            expiresAt: nowFn() + ttlMs,
          };
          atomicWriteFileSync(lockPath, JSON.stringify(refreshed), { mode: 0o600 });
          return true;
        },
        { isPidAlive: checkAlive }
      );
    } catch {
      stillHeld = false;
    }

    if (!stillHeld) {
      leaseLost = true;
      clearInterval(heartbeat);
      activeHandles.delete(handle);
      lockLogger.event({
        level: 'warn',
        event: 'thread_run_lock.heartbeat',
        outcome: 'failed',
        entity: { thread_id: threadId },
        message: 'Thread run lease was reclaimed; aborting holder.',
      });
      options?.onLeaseLost?.();
    }
  }, options?.refreshIntervalMs ?? LEASE_REFRESH_INTERVAL_MS);
  heartbeat.unref?.();

  const handle: ActiveLeaseHandle = { timer: heartbeat, lockPath, token };
  activeHandles.add(handle);

  return () => {
    if (released) return;
    released = true;
    clearInterval(heartbeat);
    activeHandles.delete(handle);
    if (!fs.existsSync(path.dirname(lockPath))) return;
    try {
      withFileLockSync(
        lockPath,
        () => {
          const current = readLeaseFile(lockPath);
          if (current.exists && current.lease && current.lease.token === token) {
            try {
              fs.unlinkSync(lockPath);
            } catch (error) {
              if (!isErrno(error, 'ENOENT')) throw error;
            }
          }
        },
        { isPidAlive: checkAlive }
      );
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error;
    }
  };
};

/** Test hook: clear all active heartbeats and remove lockfiles for the current store. */
export const resetThreadRunLocksForTests = (storeDir?: string): void => {
  for (const handle of activeHandles) {
    clearInterval(handle.timer);
    if (fs.existsSync(handle.lockPath)) {
      try {
        const current = readLeaseFile(handle.lockPath);
        if (!current.lease || current.lease.token === handle.token) {
          fs.unlinkSync(handle.lockPath);
        }
      } catch {
        // Ignore cleanup errors during test teardown.
      }
    }
  }
  activeHandles.clear();

  const targetRoot = (storeDir && storeDir.trim()) || storeRoot();
  if (!targetRoot) return;
  const dir = path.join(targetRoot, 'state', 'locks');
  try {
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith('.lock')) {
        try {
          fs.unlinkSync(path.join(dir, entry));
        } catch {
          // Ignore cleanup errors during test teardown.
        }
      }
    }
  } catch {
    // Directory does not exist.
  }
};
