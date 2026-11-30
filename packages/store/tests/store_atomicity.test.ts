import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitRows, readRows, setStoreRoot, upsertRow } from '../src/collection';
import { acquireRuntimeLock } from '../src/runtime_lock';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-store-test-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  setStoreRoot('');
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@iki/store collection atomic writes', () => {
  it('commits rows atomically without leaving temp files behind', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    commitRows('items', [{ id: 'a', count: 1 }]);
    upsertRow('items', 'id', 'b', { id: 'b', count: 2 });

    expect(readRows<{ id: string; count: number }>('items')).toEqual([
      { id: 'a', count: 1 },
      { id: 'b', count: 2 },
    ]);

    const stateDir = path.join(dir, 'state');
    const files = fs.readdirSync(stateDir);
    expect(files).toEqual(['items.json']);
  });
});

describe('@iki/store runtime_lock', () => {
  it('acquires exclusively, rejects a second live holder, and releases cleanly', () => {
    const dir = makeTempDir();

    const first = acquireRuntimeLock({ owner: 'gateway', dir, isPidAlive: () => true });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = acquireRuntimeLock({ owner: 'cli', dir, isPidAlive: () => true });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.holder?.owner).toBe('gateway');
      expect(second.holder?.token).toBe(first.info.token);
    }

    first.release();
    expect(fs.existsSync(first.lockPath)).toBe(false);

    const third = acquireRuntimeLock({ owner: 'cli', dir, isPidAlive: () => true });
    expect(third.ok).toBe(true);
    if (third.ok) third.release();
  });

  it('reclaims a stale lock left behind by a dead PID', () => {
    const dir = makeTempDir();
    const lockPath = path.join(dir, 'runtime.lock');
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        token: 'rtlock_dead',
        pid: 999_999,
        owner: 'crashed-gateway',
        hostname: os.hostname(),
        acquiredAt: new Date().toISOString(),
      }),
      'utf8'
    );

    const acquired = acquireRuntimeLock({
      owner: 'new-gateway',
      dir,
      isPidAlive: pid => pid === process.pid,
    });
    expect(acquired.ok).toBe(true);
    if (acquired.ok) {
      expect(acquired.info.owner).toBe('new-gateway');
      acquired.release();
    }
  });
});
