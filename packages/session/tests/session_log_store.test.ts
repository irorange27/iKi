import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createJsonlSessionLogStore } from '../src/session_log_store';

const tempDirs: string[] = [];

const makeStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iki-session-test-'));
  tempDirs.push(dir);
  return { dir, store: createJsonlSessionLogStore(dir) };
};

const runChildTs = (code: string, env: Record<string, string>): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '-e', code], {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });
    child.once('exit', codeNum => {
      if (codeNum === 0) resolve(stdout.trim());
      else reject(new Error(`Child exited with ${codeNum}: ${stderr}`));
    });
  });

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('JsonlSessionLogStore', () => {
  it('appends batches, enforces optimistic concurrency, and repairs torn tail lines', () => {
    const { dir, store } = makeStore();

    const rev1 = store.append('t1', 0, [
      { type: 'input_accepted', version: 1, payload: { runId: 'r1', text: 'hello' } },
      { type: 'turn_started', version: 1, payload: { runId: 'r1' } },
    ]);
    expect(rev1).toBe(2);
    expect(store.headRevision('t1')).toBe(2);

    // Stale expectedRevision must be rejected without mutating the stream
    const stale = store.append('t1', 1, [
      { type: 'turn_completed', version: 1, payload: { runId: 'r1' } },
    ]);
    expect(stale).toBeNull();
    expect(store.headRevision('t1')).toBe(2);

    // Simulate crash mid-write leaving a torn trailing line
    const file = path.join(dir, 't1.jsonl');
    fs.appendFileSync(file, '{"kind":"batch","firstRevision":3,"events":[', 'utf8');

    const rev2 = store.append('t1', 2, [
      { type: 'turn_completed', version: 1, payload: { runId: 'r1' } },
    ]);
    expect(rev2).toBe(3);

    const events = store.readThread('t1');
    expect(events.map(e => `${e.revision}:${e.type}`)).toEqual([
      '1:input_accepted',
      '2:turn_started',
      '3:turn_completed',
    ]);
  });

  it('forks a thread history prefix into a new independent thread', () => {
    const { store } = makeStore();

    store.append('src', 0, [
      { type: 'input_accepted', version: 1, payload: { runId: 'r1', text: 'first' } },
      { type: 'turn_started', version: 1, payload: { runId: 'r1' } },
      { type: 'turn_completed', version: 1, payload: { runId: 'r1' } },
    ]);

    const forkedRev = store.forkThread('src', 'child', 2);
    expect(forkedRev).toBe(2);
    expect(store.readThread('child').map(e => `${e.revision}:${e.type}`)).toEqual([
      '1:input_accepted',
      '2:turn_started',
    ]);

    // Subsequent appends on child do not affect source
    store.append('child', 2, [
      { type: 'input_accepted', version: 1, payload: { runId: 'r2', text: 'forked' } },
    ]);
    expect(store.headRevision('src')).toBe(3);
    expect(store.headRevision('child')).toBe(3);

    // Refuses overwriting a non-empty target thread
    expect(() => store.forkThread('src', 'child')).toThrow(/non-empty thread/);
  });

  it('evicts a stale dead-PID session lock and appends cleanly', () => {
    const { dir, store } = makeStore();
    const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
    const lockPath = path.join(dir, 'stale-thread.jsonl.lock');
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: exited.pid,
        token: 'flock_dead',
        hostname: os.hostname(),
        acquiredAt: Date.now(),
      }),
      'utf8'
    );

    const rev = store.append('stale-thread', 0, [
      { type: 'input_accepted', version: 1, payload: { runId: 'r1', text: 'ok' } },
    ]);
    expect(rev).toBe(1);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('serializes concurrent cross-process appends with strictly monotonic non-overlapping revisions', async () => {
    const { dir, store } = makeStore();

    const workerCount = 4;
    const batchesPerWorker = 8;
    const eventsPerBatch = 2;

    await Promise.all(
      Array.from({ length: workerCount }, (_, workerId) =>
        runChildTs(
          `
            import { createJsonlSessionLogStore } from './packages/session/src/session_log_store';
            const store = createJsonlSessionLogStore(process.env.TEST_SESSIONS_DIR);
            const w = Number(process.env.WORKER_ID);
            const batches = Number(process.env.BATCHES);
            for (let b = 0; b < batches; b++) {
              store.append('shared-t', null, [
                { type: 'input_accepted', version: 1, payload: { worker: w, batch: b, idx: 0 } },
                { type: 'turn_completed', version: 1, payload: { worker: w, batch: b, idx: 1 } },
              ]);
            }
          `,
          {
            TEST_SESSIONS_DIR: dir,
            WORKER_ID: String(workerId),
            BATCHES: String(batchesPerWorker),
          }
        )
      )
    );

    const totalExpected = workerCount * batchesPerWorker * eventsPerBatch;
    const events = store.readThread('shared-t');
    expect(events).toHaveLength(totalExpected);
    expect(events.map(e => e.revision)).toEqual(
      Array.from({ length: totalExpected }, (_, index) => index + 1)
    );
    expect(store.headRevision('shared-t')).toBe(totalExpected);

    // Verify single header line and strictly contiguous firstRevision values in raw JSONL.
    const rawLines = fs
      .readFileSync(path.join(dir, 'shared-t.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as { kind: string; firstRevision?: number; events?: unknown[] });
    const headers = rawLines.filter(l => l.kind === 'header');
    const batches = rawLines.filter(l => l.kind === 'batch');
    expect(headers).toHaveLength(1);
    expect(batches).toHaveLength(workerCount * batchesPerWorker);
    let expectedFirst = 1;
    for (const batch of batches) {
      expect(batch.firstRevision).toBe(expectedFirst);
      expectedFirst += batch.events!.length;
    }
    expect(fs.readdirSync(dir)).toEqual(['shared-t.jsonl']);
  });

  it('enforces optimistic concurrency across concurrent processes racing on the same expectedRevision', async () => {
    const { dir, store } = makeStore();

    const outputs = await Promise.all(
      Array.from({ length: 4 }, (_, workerId) =>
        runChildTs(
          `
            import { createJsonlSessionLogStore } from './packages/session/src/session_log_store';
            const store = createJsonlSessionLogStore(process.env.TEST_SESSIONS_DIR);
            const rev = store.append('race-t', 0, [
              { type: 'input_accepted', version: 1, payload: { winner: process.env.WORKER_ID } },
            ]);
            console.log(rev === null ? 'NULL' : String(rev));
          `,
          {
            TEST_SESSIONS_DIR: dir,
            WORKER_ID: String(workerId),
          }
        )
      )
    );

    expect(outputs.filter(out => out === '1')).toHaveLength(1);
    expect(outputs.filter(out => out === 'NULL')).toHaveLength(3);
    expect(store.readThread('race-t')).toHaveLength(1);
    expect(store.headRevision('race-t')).toBe(1);
  });
});
