import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  formatProgramStatus,
  type ProgramStatus,
  type Terminal,
} from '@earendil-works/pi-tui';

const REX_APP_NAME = 'iki';
const OSC_7577_PREFIX = '\x1b]7577;';
const OSC_ST = '\x1b\\';
const MAX_OSC_7577_BYTES = 4096;
const MAX_OSC_7577_ARGV = 64;

const isControlCode = (code: number): boolean =>
  (code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f);

const hasControlCharacters = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    if (isControlCode(value.charCodeAt(i))) return true;
  }
  return false;
};

const replaceControlCharsWithSpace = (value: string): string => {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    out += isControlCode(value.charCodeAt(i)) ? ' ' : value[i];
  }
  return out;
};

type ProgramStatusKind = NonNullable<ProgramStatus['kind']>;

export interface RexProgramStatusController {
  readonly active: boolean;
  report(status: Omit<ProgramStatus, 'app'>): void;
  idle(message?: string): void;
  working(message?: string): void;
  blocked(kind: ProgramStatusKind, message?: string): void;
  done(message?: string): void;
  error(message?: string): void;
  clear(): void;
}

export interface RexProgramResumeController {
  /** True if the host terminal injected `OSC7577_TOKEN` at startup. */
  readonly hasToken: boolean;
  /** True if OSC 7577 resume reports will be emitted to stdout. */
  readonly enabled: boolean;
  report(params: { argv: readonly string[]; cwd?: string }): boolean;
  clear(): boolean;
}

export interface ResumePrefixRuntime {
  execPath?: string;
  execArgv?: readonly string[];
  scriptPath?: string;
  envPath?: string;
}

interface InteractiveResumeParams {
  threadId: string;
  dataDir: string;
  workspace?: string;
  providerType: string;
  providerId?: string;
  model: string;
  tools?: string[];
  mcpServerIds?: string[];
  skills?: string[];
  skillMode?: 'manual' | 'auto';
  defaultDataDir?: string;
  commandPrefix?: readonly string[];
  runtime?: ResumePrefixRuntime;
}

export interface GatewayResumeParams {
  dataDir: string;
  workspace: string;
  providerType: string;
  providerId?: string;
  model: string;
  personality?: string;
  defaultDataDir?: string;
  commandPrefix?: readonly string[];
  runtime?: ResumePrefixRuntime;
}

export interface WebResumeParams {
  dataDir: string;
  host?: string;
  port?: number;
  trustedHosts?: readonly string[];
  noOpen?: boolean;
  defaultDataDir?: string;
  commandPrefix?: readonly string[];
  runtime?: ResumePrefixRuntime;
}

const sanitizeStatusMessage = (message?: string): string | undefined => {
  if (!message) return undefined;
  const firstLine = message
    .split(/\r?\n/)
    .map(line => replaceControlCharsWithSpace(line).replace(/\s+/g, ' ').trim())
    .find(Boolean);
  return firstLine || undefined;
};

const isProgramStatusDisabled = (env: NodeJS.ProcessEnv): boolean =>
  env.IKI_PROGRAM_STATUS === '0' ||
  (env.IKI_PROGRAM_STATUS !== '1' && env.PI_PROGRAM_STATUS === '0');

const isProgramStatusForceEnabled = (env: NodeJS.ProcessEnv): boolean =>
  env.IKI_PROGRAM_STATUS === '1' ||
  (env.IKI_PROGRAM_STATUS !== '0' && env.PI_PROGRAM_STATUS === '1');

const isRexEnvironment = (env: NodeJS.ProcessEnv): boolean =>
  Boolean(env.REX_BLOCK || env.REX_SESSION || env.REX_SERVER);

/**
 * Mirrors `IKI_PROGRAM_STATUS` (`0` | `1`) into `PI_PROGRAM_STATUS` before
 * `pi-tui`'s `ProcessTerminal` runs OSC 7501 capability negotiation.
 */
export const syncProgramStatusEnv = (env: NodeJS.ProcessEnv = process.env): void => {
  if (env.IKI_PROGRAM_STATUS === '0' || env.IKI_PROGRAM_STATUS === '1') {
    env.PI_PROGRAM_STATUS = env.IKI_PROGRAM_STATUS;
  }
};

const createProgramStatusController = (
  active: boolean,
  emit: (status: ProgramStatus) => void
): RexProgramStatusController => {
  let lastKey: string | null = null;

  const report = (status: Omit<ProgramStatus, 'app'>): void => {
    if (!active) return;
    if (status.state === 'clear') {
      if (lastKey === null) return;
      lastKey = null;
      emit({ state: 'clear' });
      return;
    }

    const message = sanitizeStatusMessage(status.message);
    const kind = status.state === 'blocked' ? status.kind : undefined;
    const key = `${status.state}\u0000${kind ?? ''}\u0000${message ?? ''}`;
    if (key === lastKey) return;
    lastKey = key;

    emit({
      state: status.state,
      app: REX_APP_NAME,
      ...(kind ? { kind } : {}),
      ...(message ? { message } : {}),
    });
  };

  return {
    active,
    report,
    idle: message => report({ state: 'idle', ...(message ? { message } : {}) }),
    working: message => report({ state: 'working', ...(message ? { message } : {}) }),
    blocked: (kind, message) =>
      report({ state: 'blocked', kind, ...(message ? { message } : {}) }),
    done: message => report({ state: 'done', ...(message ? { message } : {}) }),
    error: message => report({ state: 'error', ...(message ? { message } : {}) }),
    clear: () => report({ state: 'clear' }),
  };
};

/**
 * Creates a deduplicated OSC 7501 status reporter backed by `pi-tui`'s `ProcessTerminal`,
 * which handles capability probing (`OSC 7501 ; ? ST` + DA1 sentinel) and auto-clear on `stop()`.
 */
export const createTuiProgramStatusController = (
  terminal: Pick<Terminal, 'setProgramStatus'>,
  options?: { env?: NodeJS.ProcessEnv }
): RexProgramStatusController => {
  const env = options?.env ?? process.env;
  const disabled = isProgramStatusDisabled(env);
  return createProgramStatusController(!disabled, status => {
    terminal.setProgramStatus(status);
  });
};

/**
 * Creates a direct OSC 7501 status reporter for non-TUI TTY commands (`iki "prompt"`,
 * `iki connect`, `iki gateway`). Only emits when stdout is a TTY and either running
 * inside Rex or explicitly enabled via `IKI_PROGRAM_STATUS=1` / `PI_PROGRAM_STATUS=1`.
 */
export const createDirectProgramStatusController = (options?: {
  env?: NodeJS.ProcessEnv;
  isTTY?: boolean;
  rexDetected?: boolean;
  write?: (data: string) => void;
}): RexProgramStatusController => {
  const env = options?.env ?? process.env;
  const isTTY = options?.isTTY ?? Boolean(process.stdout.isTTY);
  const write = options?.write ?? ((data: string) => process.stdout.write(data));
  const enabled =
    isTTY &&
    !isProgramStatusDisabled(env) &&
    (isProgramStatusForceEnabled(env) || Boolean(options?.rexDetected) || isRexEnvironment(env));

  return createProgramStatusController(enabled, status => {
    write(formatProgramStatus(status));
  });
};

const computeOsc7577Mac = (body: string, token: string): string =>
  createHash('sha256').update(`${body}:${token}`, 'utf8').digest('hex');

const encodeBase64Utf8 = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64');

const buildOsc7577Sequence = (body: string, token: string): string =>
  `${OSC_7577_PREFIX}${body}:mac=${computeOsc7577Mac(body, token)}${OSC_ST}`;

/**
 * Captures `OSC7577_TOKEN` from the environment and immediately removes it from `env`
 * so spawned child processes (shell tools, background jobs, MCP servers) cannot spoof
 * terminal resume commands.
 */
export const captureProgramResumeController = (options?: {
  env?: NodeJS.ProcessEnv;
  isTTY?: boolean;
  pid?: number;
  nowSeconds?: () => number;
  write?: (data: string) => void;
}): RexProgramResumeController => {
  const env = options?.env ?? process.env;
  const rawToken = env.OSC7577_TOKEN;
  // Always strip the secret token from the process environment at startup.
  if ('OSC7577_TOKEN' in env) {
    delete env.OSC7577_TOKEN;
  }

  const token =
    typeof rawToken === 'string' && rawToken.length > 0 && !hasControlCharacters(rawToken)
      ? rawToken
      : null;
  const hasToken = token !== null;
  const isTTY = options?.isTTY ?? Boolean(process.stdout.isTTY);
  const disabled = env.IKI_PROGRAM_RESUME === '0';
  const enabled = hasToken && isTTY && !disabled;
  const pid = options?.pid ?? process.pid;
  const nowSeconds = options?.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const write = options?.write ?? ((data: string) => process.stdout.write(data));

  let hasActiveRecord = false;
  let lastPayloadKey: string | null = null;

  const report = (params: { argv: readonly string[]; cwd?: string }): boolean => {
    if (!enabled || !token) return false;
    if (!Number.isInteger(pid) || pid <= 0) return false;
    if (params.argv.length === 0 || params.argv.length > MAX_OSC_7577_ARGV) return false;
    if (
      params.argv.some(arg => typeof arg !== 'string' || arg.length === 0 || hasControlCharacters(arg))
    ) {
      return false;
    }

    const validCwd =
      params.cwd && path.isAbsolute(params.cwd) && !hasControlCharacters(params.cwd)
        ? params.cwd
        : undefined;

    const encodedArgv = params.argv.map(encodeBase64Utf8).join(',');
    const encodedCwd = validCwd ? encodeBase64Utf8(validCwd) : undefined;
    const timestamp = Math.max(1, Math.floor(nowSeconds()));

    const bodyWithCwd = encodedCwd
      ? `pid=${pid}:time=${timestamp}:argv=${encodedArgv}:cwd=${encodedCwd}`
      : `pid=${pid}:time=${timestamp}:argv=${encodedArgv}`;
    let sequence = buildOsc7577Sequence(bodyWithCwd, token);
    let effectiveCwd = validCwd;

    if (Buffer.byteLength(sequence, 'utf8') > MAX_OSC_7577_BYTES && encodedCwd) {
      const bodyWithoutCwd = `pid=${pid}:time=${timestamp}:argv=${encodedArgv}`;
      sequence = buildOsc7577Sequence(bodyWithoutCwd, token);
      effectiveCwd = undefined;
    }
    if (Buffer.byteLength(sequence, 'utf8') > MAX_OSC_7577_BYTES) {
      return false;
    }

    const payloadKey = `${params.argv.join('\u0000')}\u0001${effectiveCwd ?? ''}`;
    if (hasActiveRecord && payloadKey === lastPayloadKey) {
      return false;
    }

    write(sequence);
    hasActiveRecord = true;
    lastPayloadKey = payloadKey;
    return true;
  };

  const clear = (): boolean => {
    if (!enabled || !token || !hasActiveRecord) return false;
    if (!Number.isInteger(pid) || pid <= 0) return false;

    const timestamp = Math.max(1, Math.floor(nowSeconds()));
    const body = `pid=${pid}:time=${timestamp}:clear=1`;
    write(buildOsc7577Sequence(body, token));
    hasActiveRecord = false;
    lastPayloadKey = null;
    return true;
  };

  return {
    hasToken,
    enabled,
    report,
    clear,
  };
};

const safeRealpath = (targetPath: string): string | null => {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return null;
  }
};

const findBinaryOnPath = (binaryName: string, envPath?: string): string | null => {
  if (!envPath) return null;
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  const candidates =
    process.platform === 'win32'
      ? [binaryName, `${binaryName}.cmd`, `${binaryName}.exe`]
      : [binaryName];
  for (const dir of dirs) {
    for (const candidate of candidates) {
      const fullPath = path.join(dir, candidate);
      try {
        fs.accessSync(fullPath, fs.constants.X_OK);
        return fullPath;
      } catch {
        // Keep scanning PATH entries.
      }
    }
  }
  return null;
};

/**
 * Resolves the portable command prefix for OSC 7577 resume commands.
 * Prefers `['iki']` whenever `iki` on `PATH` resolves to the current CLI entrypoint,
 * avoiding fragile absolute Node/nvm paths across upgrades.
 */
const resolveCliResumePrefix = (options?: {
  execPath?: string;
  execArgv?: readonly string[];
  scriptPath?: string;
  envPath?: string;
}): string[] => {
  const execPath = options?.execPath ?? process.execPath;
  const execArgv = options?.execArgv ?? process.execArgv;
  const scriptPath = options?.scriptPath ?? process.argv[1];
  const envPath = options?.envPath ?? process.env.PATH;

  if (!scriptPath) return [REX_APP_NAME];

  const resolvedScript = path.resolve(scriptPath);
  const scriptReal = safeRealpath(resolvedScript);
  const pathBin = findBinaryOnPath(REX_APP_NAME, envPath);
  if (pathBin && scriptReal) {
    const binReal = safeRealpath(pathBin);
    if (binReal && binReal === scriptReal) {
      return [REX_APP_NAME];
    }
  }

  return [execPath, ...execArgv, resolvedScript];
};

const getDefaultDataDir = (): string => path.join(os.homedir(), '.iki');

/**
 * Builds the OSC 7577 `argv` needed to resume an interactive `iki` session
 * with its active thread, model, workspace, and runtime overrides intact.
 */
const buildInteractiveResumeArgv = (params: InteractiveResumeParams): string[] => {
  const argv = [...(params.commandPrefix ?? resolveCliResumePrefix(params.runtime))];
  const defaultDataDir = params.defaultDataDir ?? getDefaultDataDir();

  argv.push('--thread', params.threadId);
  if (path.resolve(params.dataDir) !== path.resolve(defaultDataDir)) {
    argv.push('--data-dir', path.resolve(params.dataDir));
  }
  if (params.workspace) {
    argv.push('--workspace', path.resolve(params.workspace));
  }
  argv.push('--provider', params.providerType);
  if (params.providerId) {
    argv.push('--provider-id', params.providerId);
  }
  argv.push('--model', params.model);
  if (params.tools && params.tools.length > 0) {
    argv.push('--tools', params.tools.join(','));
  }
  if (params.mcpServerIds && params.mcpServerIds.length > 0) {
    argv.push('--mcp', params.mcpServerIds.join(','));
  }
  if (params.skills && params.skills.length > 0) {
    argv.push('--skills', params.skills.join(','));
  }
  if (params.skillMode && params.skillMode !== 'auto') {
    argv.push('--skill-mode', params.skillMode);
  }
  return argv;
};

/**
 * Builds the OSC 7577 `argv` needed to resume a long-running `iki gateway` session.
 */
export const buildGatewayResumeArgv = (params: GatewayResumeParams): string[] => {
  const argv = [...(params.commandPrefix ?? resolveCliResumePrefix(params.runtime)), 'gateway'];
  const defaultDataDir = params.defaultDataDir ?? getDefaultDataDir();

  if (path.resolve(params.dataDir) !== path.resolve(defaultDataDir)) {
    argv.push('--data-dir', path.resolve(params.dataDir));
  }
  argv.push('--workspace', path.resolve(params.workspace));
  argv.push('--provider', params.providerType);
  if (params.providerId) {
    argv.push('--provider-id', params.providerId);
  }
  argv.push('--model', params.model);
  if (params.personality) {
    argv.push('--personality', params.personality);
  }
  return argv;
};

/**
 * Builds the OSC 7577 `argv` needed to resume a local `iki web` workbench server.
 */
export const buildWebResumeArgv = (params: WebResumeParams): string[] => {
  const argv = [...(params.commandPrefix ?? resolveCliResumePrefix(params.runtime)), 'web'];
  const defaultDataDir = params.defaultDataDir ?? getDefaultDataDir();

  if (path.resolve(params.dataDir) !== path.resolve(defaultDataDir)) {
    argv.push('--data-dir', path.resolve(params.dataDir));
  }
  if (params.host && params.host !== '127.0.0.1') {
    argv.push('--host', params.host);
  }
  if (params.port !== undefined) {
    argv.push('--port', String(params.port));
  }
  if (params.trustedHosts && params.trustedHosts.length > 0) {
    argv.push('--trusted-host', params.trustedHosts.join(','));
  }
  if (params.noOpen) {
    argv.push('--no-open');
  }
  return argv;
};

export interface InteractiveRexSession {
  readonly status: RexProgramStatusController;
  start(): void;
  syncResume(): void;
  onTurnStart(prompt: string): void;
  onTurnChunk(chunk: Record<string, unknown>): void;
  onTurnFinish(outcome: { aborted?: boolean; success: boolean; error?: string }): void;
  onSwarmActivity(activeTurn: boolean, hasWorkingMembers: boolean): void;
  onThreadIdle(): void;
  onCompactStart(): void;
  onCompactFinish(firstLine?: string): void;
  onCleanExit(): void;
}

export interface InteractiveRexStateView {
  readonly threadId: string;
  readonly dataDir: string;
  readonly workspace?: string;
  readonly providerType: string;
  readonly providerId?: string;
  readonly model: string;
  readonly tools?: string[];
  readonly mcpServerIds?: string[];
  readonly mcpManager?: { getConnectedServerIds(): string[] };
  readonly skills?: string[];
  readonly skillMode: 'manual' | 'auto';
  readonly resumeController?: RexProgramResumeController;
}

/**
 * Cohesive Rex OSC 7501 + OSC 7577 lifecycle coordinator for the interactive TUI.
 */
export const createInteractiveRexSession = (deps: {
  terminal: Pick<Terminal, 'setProgramStatus'>;
  state: InteractiveRexStateView;
  getIdleLabel: () => string | undefined;
  defaultDataDir?: string;
  runtime?: ResumePrefixRuntime;
  env?: NodeJS.ProcessEnv;
}): InteractiveRexSession => {
  const status = createTuiProgramStatusController(deps.terminal, {
    ...(deps.env ? { env: deps.env } : {}),
  });
  let swarmWorkingReported = false;

  const syncResume = () => {
    const controller = deps.state.resumeController;
    if (!controller?.enabled) return;
    const mcpServerIds =
      deps.state.mcpServerIds ?? deps.state.mcpManager?.getConnectedServerIds() ?? [];
    controller.report({
      argv: buildInteractiveResumeArgv({
        threadId: deps.state.threadId,
        dataDir: deps.state.dataDir,
        providerType: deps.state.providerType,
        model: deps.state.model,
        skillMode: deps.state.skillMode,
        ...(deps.state.workspace ? { workspace: deps.state.workspace } : {}),
        ...(deps.state.providerId ? { providerId: deps.state.providerId } : {}),
        ...(deps.state.tools ? { tools: deps.state.tools } : {}),
        ...(mcpServerIds.length > 0 ? { mcpServerIds } : {}),
        ...(deps.state.skills ? { skills: deps.state.skills } : {}),
        ...(deps.defaultDataDir ? { defaultDataDir: deps.defaultDataDir } : {}),
        ...(deps.runtime ? { runtime: deps.runtime } : {}),
      }),
      cwd: deps.state.workspace ?? process.cwd(),
    });
  };

  return {
    status,
    start: () => {
      status.idle(deps.getIdleLabel());
      syncResume();
    },
    syncResume,
    onTurnStart: prompt => {
      swarmWorkingReported = false;
      status.working(prompt.slice(0, 80));
    },
    onTurnChunk: chunk => {
      if (chunk.type === 'reasoning-delta' && typeof chunk.delta === 'string') {
        status.working('Thinking...');
      } else if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') {
        status.working('Responding...');
      } else if (chunk.type === 'tool-input-available' && typeof chunk.toolName === 'string') {
        status.working(`Running ${chunk.toolName}`);
      } else if (chunk.type === 'tool-output-available' || chunk.type === 'tool-output-error') {
        status.working('Working...');
      }
    },
    onTurnFinish: outcome => {
      if (outcome.aborted) status.idle(deps.getIdleLabel());
      else if (!outcome.success) status.error(outcome.error ?? 'Turn failed');
      else status.done(deps.getIdleLabel());
      syncResume();
    },
    onSwarmActivity: (activeTurn, hasWorkingMembers) => {
      if (activeTurn) return;
      if (hasWorkingMembers) {
        swarmWorkingReported = true;
        status.working('Swarm working');
      } else if (swarmWorkingReported) {
        swarmWorkingReported = false;
        status.done('Swarm finished');
      }
    },
    onThreadIdle: () => {
      status.idle(deps.getIdleLabel());
      syncResume();
    },
    onCompactStart: () => status.working('Compacting conversation...'),
    onCompactFinish: firstLine => {
      if (firstLine?.startsWith('Compaction failed:')) status.error(firstLine);
      else status.idle(deps.getIdleLabel());
    },
    onCleanExit: () => {
      deps.state.resumeController?.clear();
    },
  };
};
