import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isWildcardHost, startWebServer } from '@iki/web';
import {
  buildWebResumeArgv,
  type RexProgramResumeController,
  type RexProgramStatusController,
} from './rex_protocol';
import { resolveCliVersion } from './updater';

export interface RunWebCommandOptions {
  readonly dataDir: string;
  readonly host?: string;
  readonly port?: number;
  readonly trustedHosts?: readonly string[];
  readonly token?: string;
  readonly noAuth?: boolean;
  readonly noOpen?: boolean;
  readonly staticDir?: string;
  readonly resumeController?: RexProgramResumeController;
  readonly programStatus?: RexProgramStatusController;
}

const isSshSession = (env: NodeJS.ProcessEnv = process.env): boolean =>
  Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY);

const openUrlInBrowser = (url: string): void => {
  try {
    let command: string;
    let args: string[];
    if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else if (process.platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else {
      command = 'xdg-open';
      args = [url];
    }
    const child = spawn(command, args, {
      stdio: 'ignore',
      detached: true,
    });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* ignore headless / missing browser opener */
  }
};

const resolveWebStaticDir = (explicitDir?: string): string | undefined => {
  const candidates = [
    explicitDir,
    process.env.IKI_WEB_STATIC_DIR,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web-client'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist/client'),
    path.resolve(process.cwd(), 'packages/web/dist/client'),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return undefined;
};

export const runWebCommand = async (options: RunWebCommandOptions): Promise<number> => {
  const host = options.host?.trim() || '127.0.0.1';
  if (isWildcardHost(host)) {
    console.error(
      `[web] Refusing to bind wildcard address "${host}". Use 127.0.0.1 (default) or a specific interface IP address.`
    );
    return 1;
  }

  const staticDir = resolveWebStaticDir(options.staticDir);
  if (!staticDir) {
    console.error(
      '[web] Frontend assets not found. Run `pnpm run web:build` in the repo before launching `iki web`.'
    );
    return 1;
  }

  const server = await startWebServer({
    dataDir: options.dataDir,
    staticDir,
    host,
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.trustedHosts && options.trustedHosts.length > 0
      ? { trustedHosts: options.trustedHosts }
      : {}),
    ...(options.token ? { token: options.token } : {}),
    requireAuth: !options.noAuth,
    appVersion: resolveCliVersion(),
  });

  console.log('');
  console.log('=== iKi Web Workbench ===');
  console.log(`  URL:        ${server.url}`);
  if (server.requireAuth) {
    console.log(`  Sign-in:    ${server.authUrl}`);
    console.log(`  Token:      ${server.token}`);
  } else {
    console.log('  Auth:       disabled (--no-auth)');
  }
  console.log(`  Data dir:   ${options.dataDir}`);
  console.log('=========================');
  if (!server.isLoopback) {
    console.warn(
      '[web] Warning: listening on a non-loopback address over plain HTTP. Prefer SSH port forwarding, Tailscale, or a TLS reverse proxy.'
    );
  }
  console.log('[web] Press Ctrl+C to stop.');

  if (!options.noOpen && !isSshSession() && server.isLoopback) {
    openUrlInBrowser(server.authUrl);
  }

  options.resumeController?.report({
    argv: buildWebResumeArgv({
      dataDir: options.dataDir,
      host: server.host,
      port: server.port,
      ...(options.trustedHosts && options.trustedHosts.length > 0
        ? { trustedHosts: options.trustedHosts }
        : {}),
      noOpen: true,
    }),
    cwd: process.cwd(),
  });
  options.programStatus?.idle(`iKi Web (${server.url})`);

  let shutdownSignal: NodeJS.Signals = 'SIGINT';
  await new Promise<void>(resolve => {
    const shutdown = (signal: NodeJS.Signals) => {
      shutdownSignal = signal;
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      resolve();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

  if (shutdownSignal === 'SIGINT') {
    options.resumeController?.clear();
  }
  options.programStatus?.clear();
  console.log('\n[web] Shutting down...');
  await server.close();
  return 0;
};
