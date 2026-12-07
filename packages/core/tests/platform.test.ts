import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ENV_KEYS = ['IKI_DATA_DIR', 'IKI_HOME', 'IKI_USER_DATA_PATH'] as const;

describe('@iki/core platform data-dir resolution', () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeEach(() => {
    vi.resetModules();
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('resolves IKI_DATA_DIR, IKI_HOME, and IKI_USER_DATA_PATH consistently', async () => {
    const platform = await import('../src/platform');

    expect(platform.getUserDataPath()).toBe(path.join(os.homedir(), '.iki'));
    expect(platform.getIkiHome()).toBe(path.join(os.homedir(), '.iki'));

    process.env.IKI_USER_DATA_PATH = '  /tmp/iki-user-data  ';
    expect(platform.getUserDataPath()).toBe('/tmp/iki-user-data');

    process.env.IKI_HOME = '/tmp/iki-home';
    expect(platform.getUserDataPath()).toBe('/tmp/iki-home');

    process.env.IKI_DATA_DIR = '/tmp/iki-data-dir';
    expect(platform.getUserDataPath()).toBe('/tmp/iki-data-dir');
    expect(platform.getIkiHome()).toBe('/tmp/iki-data-dir');
  });

  it('prefers explicit setPlatformInfo userDataPath over env vars', async () => {
    process.env.IKI_DATA_DIR = '/tmp/iki-data-dir';
    const platform = await import('../src/platform');

    platform.setPlatformInfo({ userDataPath: '/tmp/explicit-dir' });
    expect(platform.getUserDataPath()).toBe('/tmp/explicit-dir');
  });
});
