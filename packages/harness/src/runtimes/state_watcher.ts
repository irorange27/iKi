import fs from 'node:fs';
import path from 'node:path';

import { createLogger } from '@iki/core/logger';
import { getStorePath } from '@iki/store/database';

const watcherLogger = createLogger({ module: 'harness_state_watcher' });

export type HarnessStateChangeEvent =
  | { kind: 'threads' }
  | { kind: 'workspaces' }
  | { kind: 'session'; threadId: string };

export type HarnessStateWatcherOptions = {
  /** Store root directory to watch (defaults to `getStorePath()`). */
  storeRoot?: string;
  /** Debounce window in ms for coalescing bursts of filesystem events (default: 80). */
  debounceMs?: number;
  /**
   * Lightweight fallback poll interval in ms to catch writes dropped by OS watchers
   * (e.g. macOS FSEvents startup latency or coalesced lock/rename bursts).
   * Set to `0` to disable polling. Default: 400.
   */
  pollIntervalMs?: number;
  /** Listener invoked with each debounced state-change event. */
  onChange: (event: HarnessStateChangeEvent) => void;
  /** Optional error callback for watcher or listener failures. */
  onError?: (error: unknown) => void;
};

export type HarnessStateWatcher = {
  dispose: () => void;
};

const DEFAULT_DEBOUNCE_MS = 80;
const DEFAULT_POLL_INTERVAL_MS = 400;
const THREADS_FILENAME = 'chat_threads.json';
const WORKSPACES_FILENAME = 'workspaces.json';
const SESSION_EXT = '.jsonl';
const MISSING_SIG = 'MISSING';

const decodeSessionThreadId = (filename: string): string | null => {
  if (!filename.endsWith(SESSION_EXT) || filename.startsWith('.')) return null;
  const encoded = filename.slice(0, -SESSION_EXT.length);
  if (!encoded) return null;
  try {
    const decoded = decodeURIComponent(encoded).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    const trimmed = encoded.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
};

const statSignature = (filePath: string): string => {
  try {
    const st = fs.statSync(filePath, { bigint: true });
    return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
  } catch {
    return MISSING_SIG;
  }
};

const isErrno = (error: unknown, code: string): boolean =>
  Boolean(error && typeof error === 'object' && (error as NodeJS.ErrnoException).code === code);

/**
 * Watches `<storeRoot>/state/` (`chat_threads.json`, `workspaces.json`) and
 * `<storeRoot>/sessions/` (`*.jsonl`) for cross-process updates with per-target
 * trailing-edge debouncing.
 *
 * Uses stat-signature verification (`ino:size:mtimeNs:ctimeNs`) triggered by ANY
 * directory event (including `.lock`/`.tmp` bursts from atomic writes on macOS
 * FSEvents) plus a lightweight unref'd fallback poll so atomic lock+rename writes
 * are never dropped and lock/temp-only touches never emit spurious events.
 */
export const createHarnessStateWatcher = (
  options: HarnessStateWatcherOptions
): HarnessStateWatcher => {
  const root =
    typeof options.storeRoot === 'string' && options.storeRoot.trim()
      ? options.storeRoot.trim()
      : getStorePath();
  const debounceMs =
    typeof options.debounceMs === 'number' && Number.isFinite(options.debounceMs) && options.debounceMs >= 0
      ? Math.trunc(options.debounceMs)
      : DEFAULT_DEBOUNCE_MS;
  const pollIntervalMs =
    typeof options.pollIntervalMs === 'number' &&
    Number.isFinite(options.pollIntervalMs) &&
    options.pollIntervalMs >= 0
      ? Math.trunc(options.pollIntervalMs)
      : DEFAULT_POLL_INTERVAL_MS;

  const watchers: fs.FSWatcher[] = [];
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const stateSigs = new Map<'threads' | 'workspaces', string>();
  const sessionSigs = new Map<string, string>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const reportError = (error: unknown) => {
    if (options.onError) {
      try {
        options.onError(error);
      } catch {
        // Ignore secondary failures in caller-supplied error handler.
      }
      return;
    }
    watcherLogger.event({
      level: 'warn',
      event: 'state_watcher.error',
      outcome: 'degraded',
      error,
      message: 'Cross-process state watcher encountered an error.',
    });
  };

  const scheduleEmit = (key: string, event: HarnessStateChangeEvent) => {
    if (disposed) return;
    const existing = pending.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      pending.delete(key);
      if (disposed) return;
      try {
        options.onChange(event);
      } catch (error) {
        reportError(error);
      }
    }, debounceMs);
    timer.unref?.();
    pending.set(key, timer);
  };

  const stateDir = root ? path.join(root, 'state') : '';
  const sessionsDir = root ? path.join(root, 'sessions') : '';
  const threadsPath = stateDir ? path.join(stateDir, THREADS_FILENAME) : '';
  const workspacesPath = stateDir ? path.join(stateDir, WORKSPACES_FILENAME) : '';

  const scanStateDir = (emit: boolean) => {
    if (!stateDir || disposed) return;
    const nextThreadsSig = statSignature(threadsPath);
    if (emit && stateSigs.get('threads') !== nextThreadsSig) {
      scheduleEmit('threads', { kind: 'threads' });
    }
    stateSigs.set('threads', nextThreadsSig);

    const nextWorkspacesSig = statSignature(workspacesPath);
    if (emit && stateSigs.get('workspaces') !== nextWorkspacesSig) {
      scheduleEmit('workspaces', { kind: 'workspaces' });
    }
    stateSigs.set('workspaces', nextWorkspacesSig);
  };

  const scanSessionsDir = (emit: boolean) => {
    if (!sessionsDir || disposed) return;
    let entries: string[];
    try {
      entries = fs.readdirSync(sessionsDir);
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return;
      reportError(error);
      return;
    }

    const seen = new Set<string>();
    for (const name of entries) {
      const threadId = decodeSessionThreadId(name);
      if (!threadId) continue;
      seen.add(threadId);
      const nextSig = statSignature(path.join(sessionsDir, name));
      if (emit && sessionSigs.get(threadId) !== nextSig) {
        scheduleEmit(`session:${threadId}`, { kind: 'session', threadId });
      }
      sessionSigs.set(threadId, nextSig);
    }

    for (const existingThreadId of [...sessionSigs.keys()]) {
      if (!seen.has(existingThreadId)) {
        sessionSigs.delete(existingThreadId);
        if (emit) {
          scheduleEmit(`session:${existingThreadId}`, {
            kind: 'session',
            threadId: existingThreadId,
          });
        }
      }
    }
  };

  const watchDir = (dirPath: string, onActivity: () => void) => {
    if (!dirPath) return;
    try {
      fs.mkdirSync(dirPath, { recursive: true });
    } catch {
      // Directory may be read-only or unavailable; check existence below.
    }
    if (!fs.existsSync(dirPath)) return;

    let watchTarget = dirPath;
    try {
      watchTarget = fs.realpathSync(dirPath);
    } catch {
      watchTarget = dirPath;
    }

    try {
      const watcher = fs.watch(watchTarget, { persistent: false }, () => {
        if (disposed) return;
        onActivity();
      });
      watcher.on('error', reportError);
      watchers.push(watcher);
    } catch (error) {
      reportError(error);
    }
  };

  if (root) {
    // Seed initial file signatures before watching so only subsequent mutations emit.
    scanStateDir(false);
    scanSessionsDir(false);

    watchDir(stateDir, () => scanStateDir(true));
    watchDir(sessionsDir, () => scanSessionsDir(true));

    if (pollIntervalMs > 0) {
      pollTimer = setInterval(() => {
        if (disposed) return;
        scanStateDir(true);
        scanSessionsDir(true);
      }, pollIntervalMs);
      pollTimer.unref?.();
    }
  }

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      for (const timer of pending.values()) {
        clearTimeout(timer);
      }
      pending.clear();
      while (watchers.length > 0) {
        const watcher = watchers.pop();
        if (!watcher) continue;
        try {
          watcher.close();
        } catch {
          // Ignore close errors during disposal.
        }
      }
    },
  };
};
