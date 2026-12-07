import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitRows, readRows, setStoreRoot, upsertRow } from '../src/collection';
import { getConfig, setConfig } from '../src/database';
import { addProvider, deleteProvider, getProviders, updateProvider } from '../src/providers';
import { acquireRuntimeLock } from '../src/runtime_lock';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-store-test-'));
  tempDirs.push(dir);
  return dir;
};

const runChildTs = (code: string, env: Record<string, string>): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '-e', code], {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });
    child.once('exit', codeNum => {
      if (codeNum === 0) resolve();
      else reject(new Error(`Child exited with ${codeNum}: ${stderr}`));
    });
  });

afterEach(() => {
  setStoreRoot('');
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@iki/store collection atomic writes', () => {
  it('commits rows atomically without leaving temp or lock files behind', () => {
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

  it('evicts a stale dead-PID collection lock before writing', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
    const stateDir = path.join(dir, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(stateDir, 'items.json.lock'),
      JSON.stringify({
        pid: exited.pid,
        token: 'flock_stale',
        hostname: os.hostname(),
        acquiredAt: Date.now(),
      }),
      'utf8'
    );

    upsertRow('items', 'id', 'recovered', { id: 'recovered', ok: true });
    expect(readRows<{ id: string; ok: boolean }>('items')).toEqual([{ id: 'recovered', ok: true }]);
    expect(fs.readdirSync(stateDir)).toEqual(['items.json']);
  });

  it('preserves all rows under concurrent cross-process upsertRow writes', async () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    const workerCount = 4;
    const rowsPerWorker = 10;
    await Promise.all(
      Array.from({ length: workerCount }, (_, workerId) =>
        runChildTs(
          `
            import { setStoreRoot, upsertRow } from './packages/store/src/collection';
            setStoreRoot(process.env.TEST_STORE_DIR);
            const w = Number(process.env.WORKER_ID);
            const count = Number(process.env.ROW_COUNT);
            for (let i = 0; i < count; i++) {
              const id = 'w' + w + '_r' + i;
              upsertRow('concurrent_items', 'id', id, { id, worker: w, seq: i });
            }
          `,
          {
            TEST_STORE_DIR: dir,
            WORKER_ID: String(workerId),
            ROW_COUNT: String(rowsPerWorker),
          }
        )
      )
    );

    const rows = readRows<{ id: string; worker: number; seq: number }>('concurrent_items');
    expect(rows).toHaveLength(workerCount * rowsPerWorker);
    expect(new Set(rows.map(r => r.id)).size).toBe(workerCount * rowsPerWorker);
    expect(fs.readdirSync(path.join(dir, 'state'))).toEqual(['concurrent_items.json']);
  });
});

describe('@iki/store atomic TOML writes', () => {
  it('writes settings.toml and models.toml atomically without leaving temp/lock artifacts', () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    setConfig('app_config', {
      general: { language: 'en', theme: 'dark' },
      ignored: null,
    });
    expect(getConfig('app_config')).toEqual({
      general: { language: 'en', theme: 'dark' },
    });

    addProvider({
      id: 'local',
      name: 'Local Gateway',
      type: 'openai-compatible',
      apiKey: 'secret-key',
      baseUrl: 'http://127.0.0.1:3425/v1',
      models: ['m1'],
      availableModels: ['m1'],
      enabled: true,
    });
    updateProvider('local', { name: 'Updated Gateway' });
    expect(getProviders().map(p => `${p.id}:${p.name}`)).toEqual(['local:Updated Gateway']);

    deleteProvider('local');
    expect(getProviders()).toEqual([]);

    const rootEntries = fs.readdirSync(dir).sort();
    expect(rootEntries).toEqual(['models.toml', 'settings.toml']);
  });

  it('preserves all providers under concurrent cross-process models.toml writes', async () => {
    const dir = makeTempDir();
    setStoreRoot(dir);

    const workerCount = 4;
    await Promise.all(
      Array.from({ length: workerCount }, (_, workerId) =>
        runChildTs(
          `
            import { setStoreRoot } from './packages/store/src/collection';
            import { addProvider } from './packages/store/src/providers';
            setStoreRoot(process.env.TEST_STORE_DIR);
            const w = process.env.WORKER_ID;
            for (let i = 0; i < 4; i++) {
              addProvider({
                id: 'prov_' + w + '_' + i,
                name: 'Provider ' + w + '-' + i,
                type: 'openai-compatible',
                apiKey: 'k_' + w + '_' + i,
                baseUrl: 'http://127.0.0.1:8080/v1',
                models: ['m1'],
                availableModels: ['m1'],
                enabled: true,
              });
            }
          `,
          { TEST_STORE_DIR: dir, WORKER_ID: String(workerId) }
        )
      )
    );

    const providers = getProviders();
    expect(providers).toHaveLength(workerCount * 4);
    expect(fs.readdirSync(dir)).toEqual(['models.toml']);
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
