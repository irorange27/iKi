import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setStoreRoot } from '../src/collection';
import { isPidAlive } from '../src/file_lock';
import {
  hasLiveThreadRunLease,
  listActiveThreadRunLeases,
  resetThreadRunLocksForTests,
  threadRunLockPath,
  tryAcquireCrossProcessThreadRun,
  type ThreadRunLease,
} from '../src/thread_run_locks';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-thread-lock-test-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  resetThreadRunLocksForTests();
  setStoreRoot('');
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@iki/store cross-process thread_run_locks', () => {
  it('writes atomic lockfile under state/locks with expected schema, rejects contention, and releases cleanly', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    const release = tryAcquireCrossProcessThreadRun('thread_abc', { runId: 'run_1' });
    expect(release).not.toBeNull();
    expect(hasLiveThreadRunLease('thread_abc')).toBe(true);

    const lockPath = threadRunLockPath('thread_abc');
    expect(lockPath).toBe(path.join(dir, 'state', 'locks', 'thread_abc.lock'));
    expect(fs.existsSync(lockPath)).toBe(true);

    const payload = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ThreadRunLease;
    expect(payload.pid).toBe(process.pid);
    expect(payload.threadId).toBe('thread_abc');
    expect(payload.runId).toBe('run_1');
    expect(typeof payload.token).toBe('string');
    expect(payload.expiresAt).toBeGreaterThan(payload.startedAt);

    // Second concurrent attempt must fail.
    expect(tryAcquireCrossProcessThreadRun('thread_abc')).toBeNull();

    const active = listActiveThreadRunLeases();
    expect(active).toHaveLength(1);
    expect(active[0]?.threadId).toBe('thread_abc');

    release!();
    expect(fs.existsSync(lockPath)).toBe(false);
    expect(hasLiveThreadRunLease('thread_abc')).toBe(false);
    expect(listActiveThreadRunLeases()).toEqual([]);

    // Re-acquiring succeeds after release.
    const second = tryAcquireCrossProcessThreadRun('thread_abc');
    expect(second).not.toBeNull();
    second!();
  });

  it('sanitizes unsafe threadIds without path traversal or collisions', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    const r1 = tryAcquireCrossProcessThreadRun('../a/b:c');
    const r2 = tryAcquireCrossProcessThreadRun('.._a_b_c');
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();

    const p1 = threadRunLockPath('../a/b:c');
    const p2 = threadRunLockPath('.._a_b_c');
    expect(path.dirname(p1)).toBe(path.join(dir, 'state', 'locks'));
    expect(p1).not.toBe(p2);

    r1!();
    r2!();
  });

  it('preserves a live lease held by another OS process and blocks contention across processes', async () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `
          import { setStoreRoot } from './packages/store/src/collection';
          import { tryAcquireCrossProcessThreadRun } from './packages/store/src/thread_run_locks';
          setStoreRoot(process.env.TEST_STORE_DIR);
          const release = tryAcquireCrossProcessThreadRun('shared-thread', { runId: 'child-run' });
          if (!release) process.exit(2);
          console.log('LOCKED:' + process.pid);
          process.stdin.resume();
          process.stdin.once('data', () => {
            release();
            process.exit(0);
          });
        `,
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, TEST_STORE_DIR: dir },
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );

    try {
      const childPid = await new Promise<number>((resolve, reject) => {
        let out = '';
        let err = '';
        child.stdout.on('data', chunk => {
          out += chunk.toString();
          const match = out.match(/LOCKED:(\d+)/);
          if (match) resolve(Number(match[1]));
        });
        child.stderr.on('data', chunk => {
          err += chunk.toString();
        });
        child.once('exit', code => {
          reject(new Error(`Child exited early (${code}): ${err}`));
        });
      });

      expect(childPid).not.toBe(process.pid);
      expect(hasLiveThreadRunLease('shared-thread')).toBe(true);
      expect(tryAcquireCrossProcessThreadRun('shared-thread')).toBeNull();

      const active = listActiveThreadRunLeases();
      expect(active).toHaveLength(1);
      expect(active[0]?.pid).toBe(childPid);
      expect(active[0]?.runId).toBe('child-run');

      // Tell child to release and exit cleanly.
      child.stdin.write('release\n');
      const exitCode = await new Promise<number | null>(resolve => child.once('exit', resolve));
      expect(exitCode).toBe(0);

      expect(hasLiveThreadRunLease('shared-thread')).toBe(false);
      const acquired = tryAcquireCrossProcessThreadRun('shared-thread');
      expect(acquired).not.toBeNull();
      acquired!();
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  });

  it('reclaims a stale lock left behind by a real dead PID (ESRCH)', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    // Spawn a short-lived child just to obtain a guaranteed dead PID.
    const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
    expect(exited.status).toBe(0);
    const deadPid = exited.pid;
    expect(deadPid).toBeGreaterThan(0);

    const lockPath = threadRunLockPath('dead-pid-thread');
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    const now = Date.now();
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: deadPid,
        token: 'runlease_dead',
        threadId: 'dead-pid-thread',
        runId: 'run_crashed',
        startedAt: now,
        expiresAt: now + 120_000,
      }),
      'utf8'
    );

    expect(hasLiveThreadRunLease('dead-pid-thread')).toBe(false);
    expect(listActiveThreadRunLeases()).toEqual([]);

    const release = tryAcquireCrossProcessThreadRun('dead-pid-thread', { runId: 'run_new' });
    expect(release).not.toBeNull();
    const updated = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ThreadRunLease;
    expect(updated.pid).toBe(process.pid);
    expect(updated.runId).toBe('run_new');
    release!();
  });

  it('treats EPERM from process.kill(pid, 0) as alive', () => {
    const spy = vi.spyOn(process, 'kill').mockImplementation(() => {
      const err = new Error('Operation not permitted') as NodeJS.ErrnoException;
      err.code = 'EPERM';
      throw err;
    });
    try {
      expect(isPidAlive(12345)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('reclaims an expired lock even when PID is alive, and token-checked release protects the new owner', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    let clock = 1_000_000;
    const now = () => clock;

    const releaseA = tryAcquireCrossProcessThreadRun('expiring-thread', {
      ttlMs: 1_000,
      refreshIntervalMs: 60_000,
      now,
      runId: 'run_a',
    });
    expect(releaseA).not.toBeNull();
    expect(hasLiveThreadRunLease('expiring-thread', { now })).toBe(true);

    // Advance clock past expiresAt.
    clock += 2_000;
    expect(hasLiveThreadRunLease('expiring-thread', { now })).toBe(false);

    const releaseB = tryAcquireCrossProcessThreadRun('expiring-thread', {
      ttlMs: 5_000,
      refreshIntervalMs: 60_000,
      now,
      runId: 'run_b',
    });
    expect(releaseB).not.toBeNull();

    // Holder A releasing late must NOT delete Holder B's lockfile.
    releaseA!();
    const lockPath = threadRunLockPath('expiring-thread');
    expect(fs.existsSync(lockPath)).toBe(true);
    const current = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ThreadRunLease;
    expect(current.runId).toBe('run_b');

    releaseB!();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('refreshes expiresAt on heartbeat and fires onLeaseLost if another holder replaces the lock', async () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    let lostCount = 0;
    const release = tryAcquireCrossProcessThreadRun('hb-thread', {
      ttlMs: 500,
      refreshIntervalMs: 40,
      runId: 'run_hb',
      onLeaseLost: () => {
        lostCount += 1;
      },
    });
    expect(release).not.toBeNull();

    const lockPath = threadRunLockPath('hb-thread');
    const initial = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ThreadRunLease;

    await new Promise(resolve => setTimeout(resolve, 100));
    const refreshed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ThreadRunLease;
    expect(refreshed.expiresAt).toBeGreaterThan(initial.expiresAt);
    expect(lostCount).toBe(0);

    // Simulate another process reclaiming the lock with a new token.
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        ...refreshed,
        token: 'runlease_other_holder',
        runId: 'run_other',
      }),
      'utf8'
    );

    await new Promise(resolve => setTimeout(resolve, 100));
    expect(lostCount).toBe(1);

    // Late release by original holder must leave the other holder's lock intact.
    release!();
    const afterRelease = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ThreadRunLease;
    expect(afterRelease.token).toBe('runlease_other_holder');
  });
});
