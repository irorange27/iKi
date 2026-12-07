import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setPlatformInfo } from '@iki/core/platform';
import { wirePlatformContext } from '@iki/core/platform_wiring';
import { closeDatabase, initializeDatabase } from '@iki/store/database';
import * as workspaceDb from '@iki/store/workspaces';
import { createChatService } from '../src/thread_session/service';
import {
  bindThreadWorkspace,
  ensureWorkspaceForPath,
  resolveWorkspaceById,
} from '../src/workspaces/thread_workspace';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const setupStore = (): string => {
  const dataDir = makeTempDir('iki-ws-binding-data-');
  wirePlatformContext();
  setPlatformInfo({ userDataPath: dataDir });
  initializeDatabase({ dbPath: path.join(dataDir, 'iki.db') });
  return dataDir;
};

afterEach(() => {
  closeDatabase();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Single-owner workspace resolver & thread workspace binding', () => {
  it('canonicalizes symlinks, dedupes existing workspaces, creates real workspace_<id> rows, and reveals hidden workspaces on demand', () => {
    setupStore();
    const realDir = fs.realpathSync(makeTempDir('iki-ws-real-'));
    const linkParent = makeTempDir('iki-ws-link-');
    const symlinkDir = path.join(linkParent, 'project-link');
    fs.symlinkSync(realDir, symlinkDir);

    // Create hidden initially
    const first = ensureWorkspaceForPath(symlinkDir, { showInList: false });
    expect(first.id).toMatch(/^workspace_/);
    expect(first.path).toBe(realDir);
    expect(first.is_temporary).toBe(false);
    expect(first.show_in_list).toBe(false);
    expect(resolveWorkspaceById(first.id)?.path).toBe(realDir);
    expect(resolveWorkspaceById('nonexistent_ws')).toBeNull();

    // Calling again via real path with showInList: true dedupes and reveals
    const revealed = ensureWorkspaceForPath(realDir, { showInList: true });
    expect(revealed.id).toBe(first.id);
    expect(revealed.show_in_list).toBe(true);
    expect(workspaceDb.getWorkspaces().filter(w => w.path === realDir)).toHaveLength(1);

    // Non-existent path falls back to path.resolve cleanly unless requireDirectory is set
    const futureDir = path.join(linkParent, 'not-yet-created');
    const futureWs = ensureWorkspaceForPath(futureDir);
    expect(futureWs.path).toBe(path.resolve(futureDir));
    expect(() => ensureWorkspaceForPath(path.join(linkParent, 'missing'), { requireDirectory: true })).toThrow();

    // Reject regular file paths
    const filePath = path.join(realDir, 'file.txt');
    fs.writeFileSync(filePath, 'hello', 'utf8');
    expect(() => ensureWorkspaceForPath(filePath)).toThrow(/Not a directory/);
  });

  it('binds a thread to a real persisted workspace with work_mode = "work"', () => {
    setupStore();
    const wsDir = fs.realpathSync(makeTempDir('iki-ws-bind-'));
    const chat = createChatService();

    const thread = chat.createThread({ id: 'thread_cli_1', title: 'CLI Thread' });
    expect(thread?.workspace_id).toBeUndefined();

    const selection = bindThreadWorkspace('thread_cli_1', wsDir);
    expect(selection.threadId).toBe('thread_cli_1');
    expect(selection.workspaceId).toMatch(/^workspace_/);
    expect(selection.workspace?.path).toBe(wsDir);

    const updated = chat.getThread('thread_cli_1');
    expect(updated?.workspace_id).toBe(selection.workspaceId);
    expect(updated?.work_mode).toBe('work');
  });

  it('allows one-time initial workspace binding on a thread with existing messages, but refuses switching away once bound', () => {
    setupStore();
    const wsA = ensureWorkspaceForPath(makeTempDir('iki-ws-a-'));
    const wsB = ensureWorkspaceForPath(makeTempDir('iki-ws-b-'));
    const chat = createChatService();

    // Legacy / chat-mode thread with messages already persisted and workspace_id unset
    chat.createThread({ id: 'thread_legacy', title: 'Legacy', work_mode: 'chat' });
    chat.createMessage({
      id: 'u1',
      thread_id: 'thread_legacy',
      message: { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
    });
    expect(chat.listMessages('thread_legacy')).toHaveLength(1);

    // One-time initial binding MUST succeed even when messageCount > 0 and promote work_mode to 'work'
    const bound = chat.updateThread('thread_legacy', { workspace_id: wsA.id });
    expect(bound?.workspace_id).toBe(wsA.id);
    expect(bound?.work_mode).toBe('work');

    // Switching away to wsB after messages exist MUST be refused
    const switchAttempt = chat.updateThread('thread_legacy', { workspace_id: wsB.id });
    expect(switchAttempt).toBeNull();
    expect(chat.getThread('thread_legacy')?.workspace_id).toBe(wsA.id);

    // Clearing workspace_id back to undefined/null after messages exist MUST also be refused
    const clearAttempt = chat.updateThread('thread_legacy', { workspace_id: undefined, title: 'Renamed' });
    expect(clearAttempt?.title).toBe('Renamed');
    expect(chat.getThread('thread_legacy')?.workspace_id).toBe(wsA.id);

    // On a thread with 0 messages, switching workspaces remains allowed
    chat.createThread({ id: 'thread_empty', title: 'Empty', workspace_id: wsA.id, work_mode: 'work' });
    const switchedEmpty = chat.updateThread('thread_empty', { workspace_id: wsB.id });
    expect(switchedEmpty?.workspace_id).toBe(wsB.id);
  });
});
