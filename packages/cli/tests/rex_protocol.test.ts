import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProgramStatus } from '@earendil-works/pi-tui';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGatewayResumeArgv,
  captureProgramResumeController,
  createDirectProgramStatusController,
  createInteractiveRexSession,
  createTuiProgramStatusController,
  syncProgramStatusEnv,
} from '../src/rex_protocol';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const parseOsc7577 = (sequence: string) => {
  expect(sequence.startsWith('\x1b]7577;')).toBe(true);
  expect(sequence.endsWith('\x1b\\')).toBe(true);
  const inner = sequence.slice('\x1b]7577;'.length, -'\x1b\\'.length);
  const macIdx = inner.lastIndexOf(':mac=');
  expect(macIdx).toBeGreaterThan(0);
  const body = inner.slice(0, macIdx);
  const mac = inner.slice(macIdx + ':mac='.length);
  expect(mac).toMatch(/^[0-9a-f]{64}$/);
  const fields = Object.fromEntries(
    body.split(':').map(pair => {
      const idx = pair.indexOf('=');
      return [pair.slice(0, idx), pair.slice(idx + 1)];
    })
  );
  return { body, mac, fields };
};

describe('Rex OSC 7577 (Program Resume Protocol)', () => {
  it('captures and immediately strips OSC7577_TOKEN from env, then emits signed report and clear sequences', () => {
    const token = 'secret-pty-token-9f8e7d6c';
    const env: NodeJS.ProcessEnv = { OSC7577_TOKEN: token };
    const written: string[] = [];
    let clock = 1795543200;

    const controller = captureProgramResumeController({
      env,
      isTTY: true,
      pid: 74877,
      nowSeconds: () => clock,
      write: chunk => written.push(chunk),
    });

    // Security invariant: token must be removed from env before child processes spawn
    expect('OSC7577_TOKEN' in env).toBe(false);
    expect(controller.hasToken).toBe(true);
    expect(controller.enabled).toBe(true);

    const workspaceDir = '/Users/nina/项目/iki';
    const argv = ['iki', '--thread', 'cli_abc12345', '--workspace', workspaceDir];
    expect(controller.report({ argv, cwd: workspaceDir })).toBe(true);
    expect(written).toHaveLength(1);

    const { body, mac, fields } = parseOsc7577(written[0]!);
    expect(fields.pid).toBe('74877');
    expect(fields.time).toBe('1795543200');
    const decodedArgv = fields.argv!
      .split(',')
      .map(part => Buffer.from(part, 'base64').toString('utf8'));
    expect(decodedArgv).toEqual(argv);
    expect(Buffer.from(fields.cwd!, 'base64').toString('utf8')).toBe(workspaceDir);

    // Spec check: plain SHA-256 of `${body}:${token}`, lowercase hex
    const expectedMac = createHash('sha256').update(`${body}:${token}`, 'utf8').digest('hex');
    expect(mac).toBe(expectedMac);

    // Deduplicates identical payload
    clock += 5;
    expect(controller.report({ argv, cwd: workspaceDir })).toBe(false);
    expect(written).toHaveLength(1);

    // Updates when thread changes
    const updatedArgv = ['iki', '--thread', 'cli_def67890', '--workspace', workspaceDir];
    expect(controller.report({ argv: updatedArgv, cwd: workspaceDir })).toBe(true);
    expect(written).toHaveLength(2);

    // Clean exit sends clear=1 with valid MAC
    clock += 10;
    expect(controller.clear()).toBe(true);
    expect(written).toHaveLength(3);
    const cleared = parseOsc7577(written[2]!);
    expect(cleared.fields).toEqual({
      pid: '74877',
      time: '1795543215',
      clear: '1',
    });
    expect(cleared.mac).toBe(
      createHash('sha256').update(`${cleared.body}:${token}`, 'utf8').digest('hex')
    );

    // Second clear is a no-op
    expect(controller.clear()).toBe(false);
    expect(written).toHaveLength(3);
  });

  it('still strips OSC7577_TOKEN when disabled or non-TTY and emits nothing', () => {
    const disabledEnv: NodeJS.ProcessEnv = {
      OSC7577_TOKEN: 'tok-disabled',
      IKI_PROGRAM_RESUME: '0',
    };
    const written: string[] = [];
    const disabled = captureProgramResumeController({
      env: disabledEnv,
      isTTY: true,
      write: chunk => written.push(chunk),
    });
    expect('OSC7577_TOKEN' in disabledEnv).toBe(false);
    expect(disabled.hasToken).toBe(true);
    expect(disabled.enabled).toBe(false);
    expect(disabled.report({ argv: ['iki', '--thread', 't1'] })).toBe(false);
    expect(written).toHaveLength(0);

    const pipedEnv: NodeJS.ProcessEnv = { OSC7577_TOKEN: 'tok-piped' };
    const piped = captureProgramResumeController({
      env: pipedEnv,
      isTTY: false,
      write: chunk => written.push(chunk),
    });
    expect('OSC7577_TOKEN' in pipedEnv).toBe(false);
    expect(piped.enabled).toBe(false);
    expect(piped.report({ argv: ['iki', '--thread', 't1'] })).toBe(false);
    expect(written).toHaveLength(0);
  });

  it('rejects control characters, omits relative cwd, and respects 4096-byte sequence cap', () => {
    const env: NodeJS.ProcessEnv = { OSC7577_TOKEN: 'tok-valid' };
    const written: string[] = [];
    const controller = captureProgramResumeController({
      env,
      isTTY: true,
      pid: 1234,
      nowSeconds: () => 1700000000,
      write: chunk => written.push(chunk),
    });

    // Control characters in argv are rejected
    expect(controller.report({ argv: ['iki', 'bad\narg'] })).toBe(false);
    expect(written).toHaveLength(0);

    // Relative cwd is omitted instead of emitting an invalid cwd
    expect(controller.report({ argv: ['iki', '--thread', 't1'], cwd: 'relative/path' })).toBe(true);
    const parsed = parseOsc7577(written[0]!);
    expect(parsed.fields.cwd).toBeUndefined();

    // Oversized argv (>4096 bytes) is dropped safely
    expect(controller.report({ argv: ['iki', 'x'.repeat(4000)] })).toBe(false);
    expect(written).toHaveLength(1);
  });

  it('builds portable interactive & gateway resume argv (prefers PATH `iki` when matching realpath)', () => {
    const dir = makeTempDir('iki-rex-path-');
    const binDir = path.join(dir, 'bin');
    const distDir = path.join(dir, 'dist');
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });
    const entryFile = path.join(distDir, 'iki.mjs');
    fs.writeFileSync(entryFile, '#!/usr/bin/env node\n', { mode: 0o755 });
    const symlinkBin = path.join(binDir, 'iki');
    fs.symlinkSync(entryFile, symlinkBin);

    const defaultDataDir = path.join(dir, '.iki');
    const written: string[] = [];
    const emittedStatus: ProgramStatus[] = [];
    const resumeController = captureProgramResumeController({
      env: { OSC7577_TOKEN: 'tok-portable' },
      isTTY: true,
      pid: 4242,
      nowSeconds: () => 1795543200,
      write: chunk => written.push(chunk),
    });
    const session = createInteractiveRexSession({
      terminal: { setProgramStatus: status => emittedStatus.push(status) },
      state: {
        threadId: 'cli_12345678',
        dataDir: defaultDataDir,
        workspace: '/tmp/repo',
        providerType: 'anthropic',
        providerId: 'claude_main',
        model: 'claude-sonnet-4-6',
        tools: ['bash', 'job'],
        mcpServerIds: ['github'],
        skills: ['user:demo'],
        skillMode: 'manual',
        resumeController,
      },
      defaultDataDir,
      runtime: {
        execPath: '/usr/local/bin/node',
        execArgv: [],
        scriptPath: entryFile,
        envPath: binDir,
      },
      getIdleLabel: () => 'Fix auth bug',
    });
    session.start();
    expect(written).toHaveLength(1);
    const portableDecoded = parseOsc7577(written[0]!).fields.argv!
      .split(',')
      .map(part => Buffer.from(part, 'base64').toString('utf8'));
    expect(portableDecoded).toEqual([
      'iki',
      '--thread',
      'cli_12345678',
      '--workspace',
      '/tmp/repo',
      '--provider',
      'anthropic',
      '--provider-id',
      'claude_main',
      '--model',
      'claude-sonnet-4-6',
      '--tools',
      'bash,job',
      '--mcp',
      'github',
      '--skills',
      'user:demo',
      '--skill-mode',
      'manual',
    ]);
    session.onTurnStart('Run tests');
    session.onTurnChunk({ type: 'tool-input-available', toolName: 'bash' });
    session.onTurnFinish({ success: true });
    session.onCleanExit();
    expect(emittedStatus.map(s => `${s.state}:${s.message ?? ''}`)).toEqual([
      'idle:Fix auth bug',
      'working:Run tests',
      'working:Running bash',
      'done:Fix auth bug',
    ]);
    expect(parseOsc7577(written[1]!).fields.clear).toBe('1');

    // Source / dev mode falls back to execPath + execArgv + scriptPath and includes custom dataDir
    const devArgv = buildGatewayResumeArgv({
      dataDir: path.join(dir, 'custom-data'),
      defaultDataDir,
      workspace: '/tmp/home',
      providerType: 'openai',
      model: 'gpt-5',
      personality: 'concise',
      runtime: {
        execPath: '/opt/node/bin/node',
        execArgv: ['--import', 'tsx'],
        scriptPath: '/repo/packages/cli/src/main.ts',
        envPath: '',
      },
    });
    expect(devArgv).toEqual([
      '/opt/node/bin/node',
      '--import',
      'tsx',
      '/repo/packages/cli/src/main.ts',
      'gateway',
      '--data-dir',
      path.join(dir, 'custom-data'),
      '--workspace',
      '/tmp/home',
      '--provider',
      'openai',
      '--model',
      'gpt-5',
      '--personality',
      'concise',
    ]);
  });
});

describe('Rex OSC 7501 (Program Status Protocol)', () => {
  it('mirrors IKI_PROGRAM_STATUS to PI_PROGRAM_STATUS and deduplicates TUI status updates', () => {
    const env: NodeJS.ProcessEnv = { IKI_PROGRAM_STATUS: '1' };
    syncProgramStatusEnv(env);
    expect(env.PI_PROGRAM_STATUS).toBe('1');

    const emitted: ProgramStatus[] = [];
    const controller = createTuiProgramStatusController(
      { setProgramStatus: status => emitted.push(status) },
      { env }
    );

    controller.idle('  Fix login bug\nsecond line  ');
    controller.idle('Fix login bug'); // duplicate after sanitization
    controller.working('Thinking...');
    controller.working('Thinking...'); // duplicate during streaming
    controller.blocked('auth', 'Enter API key');
    controller.done('Fix login bug');
    controller.clear();
    controller.clear(); // duplicate clear

    expect(emitted).toEqual([
      { state: 'idle', app: 'iki', message: 'Fix login bug' },
      { state: 'working', app: 'iki', message: 'Thinking...' },
      { state: 'blocked', app: 'iki', kind: 'auth', message: 'Enter API key' },
      { state: 'done', app: 'iki', message: 'Fix login bug' },
      { state: 'clear' },
    ]);
  });

  it('disables TUI and direct OSC 7501 output when IKI_PROGRAM_STATUS=0 or non-TTY', () => {
    const emitted: ProgramStatus[] = [];
    const tuiDisabled = createTuiProgramStatusController(
      { setProgramStatus: status => emitted.push(status) },
      { env: { IKI_PROGRAM_STATUS: '0', PI_PROGRAM_STATUS: '1' } }
    );
    tuiDisabled.working('Should not emit');
    expect(emitted).toEqual([]);

    const written: string[] = [];
    const pipedDirect = createDirectProgramStatusController({
      env: { REX_BLOCK: 'blk_123' },
      isTTY: false,
      write: chunk => written.push(chunk),
    });
    pipedDirect.working('Piped stdout must stay clean');
    expect(written).toEqual([]);

    const genericTerminal = createDirectProgramStatusController({
      env: {},
      isTTY: true,
      write: chunk => written.push(chunk),
    });
    genericTerminal.working('Generic terminal without Rex env');
    expect(written).toEqual([]);
  });

  it('emits valid OSC 7501 wire sequences directly in Rex TTY environments', () => {
    const written: string[] = [];
    const direct = createDirectProgramStatusController({
      env: { REX_BLOCK: 'blk_abc' },
      isTTY: true,
      write: chunk => written.push(chunk),
    });

    direct.working('Running bash');
    direct.blocked('permission', 'Approve command');
    direct.done();
    direct.clear();

    expect(written).toEqual([
      `\x1b]7501;state=working:app=iki:msg=${Buffer.from('Running bash', 'utf8').toString('base64')}\x1b\\`,
      `\x1b]7501;state=blocked:app=iki:kind=permission:msg=${Buffer.from('Approve command', 'utf8').toString('base64')}\x1b\\`,
      '\x1b]7501;state=done:app=iki\x1b\\',
      '\x1b]7501;state=clear\x1b\\',
    ]);
  });
});
