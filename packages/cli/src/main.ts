import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setConsoleLoggingEnabled } from '@iki/core/logger';
import { getUserDataPath, setPlatformInfo } from '@iki/core/platform';
import { wirePlatformContext } from '@iki/core/platform_wiring';
import { initializeDatabase } from '@iki/store/database';
import { getProviders } from '@iki/store/providers';
import { getAppConfig } from '@iki/harness/config';
import { getMcpManager } from '@iki/harness/mcp';
import { bootstrapHarnessHost } from '@iki/harness/runtimes/host_bootstrap';
import { createChatService, type ChatStreamTarget } from '@iki/harness/thread_session';
import {
  bindThreadWorkspace,
  ensureWorkspaceForPath,
  resolveWorkspaceById,
} from '@iki/harness/workspaces/thread_workspace';
import {
  normalizeReasoningEffortInput,
  REASONING_EFFORT_LEVELS,
} from './commands';
import { runConnectPlatformCommand, runGatewayCommand } from './gateway_cli';
import { runInteractiveCli } from './interactive';
import {
  formatMissingProviderGuide,
  runCliOnboardingWizard,
} from './onboarding';
import {
  captureProgramResumeController,
  createDirectProgramStatusController,
  syncProgramStatusEnv,
} from './rex_protocol';
import {
  resolveCliVersion,
  runCliUpdateCommand,
  scheduleBackgroundUpdateCheck,
} from './updater';
import { runWebCommand } from './web_cli';

type CliArgs = {
  dataDir: string;
  setup: boolean;
  update: boolean;
  updateCheckOnly: boolean;
  connectPlatform?: string;
  connectOptions?: Record<string, string | boolean>;
  noStart: boolean;
  gateway: boolean;
  web: boolean;
  webHost?: string;
  webPort?: number;
  webTrustedHosts?: string[];
  webToken?: string;
  webNoAuth: boolean;
  webNoOpen: boolean;
  threadId?: string;
  continueLatest: boolean;
  providerType?: string;
  providerId?: string;
  model?: string;
  reasoningEffort?: string;
  personality?: string;
  workspace?: string;
  noWorkspace: boolean;
  tools?: string[];
  mcpServerIds?: string[];
  skills?: string[];
  skillMode?: 'manual' | 'auto';
  interactive?: boolean;
  printOnly: boolean;
  json: boolean;
  prompt: string;
};

const parseArgs = (rawArgv: string[]): CliArgs => {
  const argv = rawArgv[0] === '--' ? rawArgv.slice(1) : rawArgv;
  let dataDir = getUserDataPath();
  let setup = false;
  let update = false;
  let updateCheckOnly = false;
  let connectPlatform: string | undefined;
  let connectOptions: Record<string, string | boolean> | undefined;
  let noStart = false;
  let gateway = false;
  let web = false;
  let webHost: string | undefined;
  let webPort: number | undefined;
  let webTrustedHosts: string[] | undefined;
  let webToken: string | undefined;
  let webNoAuth = false;
  let webNoOpen = false;
  let threadId: string | undefined;
  let continueLatest = false;
  let providerType: string | undefined;
  let providerId: string | undefined;
  let model: string | undefined;
  let reasoningEffort: string | undefined;
  let personality: string | undefined;
  let workspace: string | undefined;
  let noWorkspace = false;
  let tools: string[] | undefined;
  let mcpServerIds: string[] | undefined;
  let skills: string[] | undefined;
  let skillMode: 'manual' | 'auto' | undefined;
  let interactive: boolean | undefined;
  let printOnly = false;
  let json = false;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = path.resolve(argv[++i]);
    } else if (arg === '--thread' && argv[i + 1]) {
      threadId = argv[++i];
    } else if (arg === '-c' || arg === '--continue') {
      continueLatest = true;
    } else if (arg === '--provider' && argv[i + 1]) {
      providerType = argv[++i];
    } else if (arg === '--provider-id' && argv[i + 1]) {
      providerId = argv[++i];
    } else if (arg === '--model' && argv[i + 1]) {
      model = argv[++i];
    } else if ((arg === '--effort' || arg === '--reasoning-effort') && argv[i + 1]) {
      const rawEffort = argv[++i];
      const parsed = normalizeReasoningEffortInput(rawEffort);
      if (!parsed.valid) {
        console.error(
          `Error: invalid --effort "${rawEffort}". Allowed values: default, ${REASONING_EFFORT_LEVELS.join(', ')}`
        );
        process.exit(1);
      }
      reasoningEffort = parsed.value ?? '';
    } else if (arg === '--personality' && argv[i + 1]) {
      personality = argv[++i];
    } else if ((arg === '--workspace' || arg === '-C') && argv[i + 1]) {
      workspace = path.resolve(argv[++i]);
      noWorkspace = false;
    } else if (arg === '--no-workspace') {
      noWorkspace = true;
      workspace = undefined;
    } else if (arg === '--tools' && argv[i + 1]) {
      tools = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg === '--mcp' && argv[i + 1]) {
      mcpServerIds = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg === '--skills' && argv[i + 1]) {
      skills = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg === '--skill-mode' && argv[i + 1]) {
      const mode = argv[++i];
      if (mode === 'manual' || mode === 'auto') skillMode = mode;
    } else if (arg === '-i' || arg === '--interactive') {
      interactive = true;
    } else if (arg === '-p' || arg === '--print') {
      printOnly = true;
    } else if (arg === '--json') {
      json = true;
      printOnly = true;
    } else if (arg === '--setup' || (positional.length === 0 && (arg === 'setup' || arg === 'init'))) {
      setup = true;
    } else if (arg === '--update' || (positional.length === 0 && (arg === 'update' || arg === 'upgrade'))) {
      update = true;
    } else if (arg === '--check' && update) {
      updateCheckOnly = true;
    } else if (positional.length === 0 && arg === 'connect') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        connectPlatform = next.toLowerCase();
        i++;
      } else {
        connectPlatform = 'feishu';
      }
    } else if (arg === '--lark' && connectPlatform) {
      connectOptions = { ...(connectOptions ?? {}), lark: true };
    } else if (arg === '--no-start' && connectPlatform) {
      noStart = true;
    } else if (positional.length === 0 && arg === 'gateway') {
      gateway = true;
    } else if (positional.length === 0 && arg === 'web') {
      web = true;
    } else if (arg === '--host' && web && argv[i + 1]) {
      webHost = argv[++i];
    } else if (arg === '--port' && web && argv[i + 1]) {
      const parsedPort = Number(argv[++i]);
      if (Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535) {
        webPort = parsedPort;
      }
    } else if (arg === '--trusted-host' && web && argv[i + 1]) {
      const nextHosts = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
      webTrustedHosts = [...(webTrustedHosts ?? []), ...nextHosts];
    } else if (arg === '--token' && web && argv[i + 1]) {
      webToken = argv[++i];
    } else if (arg === '--no-auth' && web) {
      webNoAuth = true;
    } else if (arg === '--no-open' && web) {
      webNoOpen = true;
    } else if (arg === '-v' || arg === '--version') {
      console.log(`iki v${resolveCliVersion()}`);
      process.exit(0);
    } else if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: iki [options] [prompt]\n' +
          '       iki setup                  Interactive first-run provider setup wizard\n' +
          '       iki web [--port <n>]       Launch local Web Workbench UI in your browser\n' +
          '       iki connect feishu [--lark] One-click QR setup to create & link a Feishu/Lark bot\n' +
          '       iki gateway                Start the local IM messaging gateway\n' +
          '       iki update [--check]       Check for or install the latest CLI version from npm\n' +
          '  Run with no prompt in a terminal to start interactive mode.\n\n' +
          '  -i, --interactive        Start interactive REPL mode\n' +
          '  -p, --print              Run single turn and exit (auto-enabled with <prompt> or --json)\n' +
          '  -c, --continue           Resume most recent saved thread\n' +
          '  --setup                  Run interactive provider configuration wizard\n' +
          '  --update                 Check for and install CLI updates (add --check to only check)\n' +
          '  --data-dir <dir>         User data directory (default ~/.iki)\n' +
          '  --thread <id>            Existing or new thread id\n' +
          '  --provider <type>        Provider type (e.g. openai, anthropic, deepseek)\n' +
          '  --provider-id <id>       Provider id from models.toml\n' +
          '  --model <id>             Model id\n' +
          '  --effort <level>         Reasoning effort: default|none|minimal|low|medium|high|xhigh\n' +
          '  --personality <style>    Response personality (e.g. default, concise, friendly)\n' +
          '  -C, --workspace <path>   Workspace directory (defaults to thread workspace or cwd)\n' +
          '  --no-workspace           Disable default workspace binding (chat-only mode)\n' +
          '  --tools <a,b>            Comma-separated tool names\n' +
          '  --mcp <id1,id2>          Comma-separated MCP server ids/names to connect\n' +
          '  --skills <a,b>           Comma-separated skill ids\n' +
          '  --skill-mode <mode>      Skill mode: manual | auto\n' +
          '  --json                   Output structured JSON summary\n' +
          '  -v, --version            Show CLI version\n\n' +
          'Environment variables (auto-detected across 40+ pi-ai providers when models.toml is empty):\n' +
          '  ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, DEEPSEEK_API_KEY, IKI_BASE_URL, etc.'
      );
      process.exit(0);
    } else {
      positional.push(arg);
    }
  }

  return {
    dataDir,
    setup,
    update,
    updateCheckOnly,
    ...(connectPlatform ? { connectPlatform } : {}),
    ...(connectOptions ? { connectOptions } : {}),
    noStart,
    gateway,
    web,
    ...(webHost ? { webHost } : {}),
    ...(webPort !== undefined ? { webPort } : {}),
    ...(webTrustedHosts ? { webTrustedHosts } : {}),
    ...(webToken ? { webToken } : {}),
    webNoAuth,
    webNoOpen,
    ...(threadId ? { threadId } : {}),
    continueLatest,
    ...(providerType ? { providerType } : {}),
    ...(providerId ? { providerId } : {}),
    ...(model ? { model } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    ...(personality ? { personality } : {}),
    ...(workspace ? { workspace } : {}),
    noWorkspace,
    ...(tools ? { tools } : {}),
    ...(mcpServerIds ? { mcpServerIds } : {}),
    ...(skills ? { skills } : {}),
    ...(skillMode ? { skillMode } : {}),
    ...(interactive !== undefined ? { interactive } : {}),
    printOnly,
    json,
    prompt: positional.join(' ').trim(),
  };
};

const readPipedStdin = (): string => {
  try {
    return fs.readFileSync(0, 'utf8').trim();
  } catch {
    return '';
  }
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  syncProgramStatusEnv();
  const resumeController = captureProgramResumeController();
  const isSubcommand = Boolean(args.setup || args.update || args.connectPlatform || args.gateway || args.web);
  const useInteractive =
    !isSubcommand &&
    (args.interactive === true || (!args.printOnly && !args.prompt && Boolean(process.stdin.isTTY)));
  const prompt =
    args.prompt ||
    (!isSubcommand && !useInteractive && !process.stdin.isTTY ? readPipedStdin() : '');

  if (!isSubcommand && !useInteractive && !prompt) {
    console.error('Error: prompt is required in non-interactive mode. Run with --help, --interactive, or `iki setup`.');
    process.exit(1);
  }

  if (args.update) {
    let registryUrl: string | undefined;
    try {
      setConsoleLoggingEnabled(false);
      wirePlatformContext();
      setPlatformInfo({ userDataPath: args.dataDir });
      initializeDatabase();
      registryUrl = getAppConfig().network.npmRegistryUrl;
    } catch {
      /* ignore config errors during explicit self-update */
    }
    const code = await runCliUpdateCommand({
      dataDir: args.dataDir,
      checkOnly: args.updateCheckOnly,
      ...(registryUrl ? { registryUrl } : {}),
    });
    process.exit(code);
  }

  setConsoleLoggingEnabled(false);
  wirePlatformContext();
  setPlatformInfo({ userDataPath: args.dataDir });
  initializeDatabase();

  if (useInteractive) {
    const appCfg = getAppConfig();
    void scheduleBackgroundUpdateCheck({
      dataDir: args.dataDir,
      enabled: appCfg.general.autoUpdate !== false,
      ...(appCfg.network.npmRegistryUrl ? { registryUrl: appCfg.network.npmRegistryUrl } : {}),
    });
  }

  const chatService = createChatService();

  const discoverWizardModels = async (params: {
    providerType: string;
    baseUrl: string;
    apiKey?: string;
  }): Promise<string[]> => {
    const descriptors = await chatService.getModels(params.providerType, undefined, {
      baseUrl: params.baseUrl,
      ...(params.apiKey ? { apiKey: params.apiKey } : {}),
    });
    return descriptors.map(d => d.id).filter(Boolean);
  };

  if (args.setup) {
    const saved = await runCliOnboardingWizard({
      dataDir: args.dataDir,
      discoverModels: discoverWizardModels,
    });
    process.exit(saved ? 0 : 1);
  }

  let welcomeInstanceId: string | undefined;
  if (args.connectPlatform) {
    const connectStatus = createDirectProgramStatusController({
      rexDetected: resumeController.hasToken,
    });
    const created = await runConnectPlatformCommand({
      platform: args.connectPlatform,
      ...(args.connectOptions ? { options: args.connectOptions } : {}),
      programStatus: connectStatus,
    });
    if (!created) process.exit(1);
    if (args.noStart) process.exit(0);
    welcomeInstanceId = created.instanceId;
  }

  if (args.web) {
    const webStatus = createDirectProgramStatusController({
      rexDetected: resumeController.hasToken,
    });
    try {
      const code = await runWebCommand({
        dataDir: args.dataDir,
        ...(args.webHost ? { host: args.webHost } : {}),
        ...(args.webPort !== undefined ? { port: args.webPort } : {}),
        ...(args.webTrustedHosts ? { trustedHosts: args.webTrustedHosts } : {}),
        ...(args.webToken ? { token: args.webToken } : {}),
        noAuth: args.webNoAuth,
        noOpen: args.webNoOpen,
        resumeController,
        programStatus: webStatus,
      });
      process.exit(code);
    } finally {
      await getMcpManager().disconnectAll();
    }
  }

  const hostBootstrap = await bootstrapHarnessHost({
    swarm: { chatService },
    initializeMcp: false,
    bootstrapEnvProviders: true,
    recoverStuckRuns: true,
    runTtlCleanup: true,
  });
  if (hostBootstrap.bootstrappedProviders.length > 0) {
    const summary = hostBootstrap.bootstrappedProviders
      .map(b => `${b.provider.id} (${b.sourceEnv})`)
      .join(', ');
    process.stderr.write(`[iki] Auto-configured provider from env: ${summary}\n`);
  }

  let providers = getProviders().filter(p => p.enabled);
  if (providers.length === 0 && !args.providerType && process.stdin.isTTY && process.stdout.isTTY) {
    const saved = await runCliOnboardingWizard({
      dataDir: args.dataDir,
      discoverModels: discoverWizardModels,
    });
    if (saved) {
      providers = getProviders().filter(p => p.enabled);
    }
  }

  const resumedThread = args.threadId
    ? chatService.getThread(args.threadId)
    : args.continueLatest
      ? chatService.listThreads()[0]
      : undefined;
  const threadId = args.threadId ?? resumedThread?.id ?? `cli_${randomUUID().slice(0, 8)}`;

  const appConfig = getAppConfig();
  const preferredProviderId = appConfig.chat.composer.preferredProviderId?.trim() || undefined;
  const preferredModel = appConfig.chat.composer.preferredModel?.trim() || undefined;
  const explicitProviderOverride = Boolean(args.providerId || args.providerType);

  const selectedProvider =
    (args.providerId ? providers.find(p => p.id === args.providerId) : undefined) ??
    (args.providerType ? providers.find(p => p.type === args.providerType) : undefined) ??
    (!explicitProviderOverride && resumedThread?.provider_id
      ? providers.find(p => p.id === resumedThread.provider_id)
      : undefined) ??
    (!explicitProviderOverride && resumedThread?.provider_type
      ? providers.find(p => p.type === resumedThread.provider_type)
      : undefined) ??
    (!explicitProviderOverride && preferredProviderId
      ? providers.find(p => p.id === preferredProviderId)
      : undefined) ??
    providers[0];

  const providerType =
    args.providerType ??
    (args.providerId ? selectedProvider?.type : undefined) ??
    resumedThread?.provider_type?.trim() ??
    selectedProvider?.type;
  const providerId =
    args.providerId ??
    (args.providerType ? selectedProvider?.id : undefined) ??
    resumedThread?.provider_id?.trim() ??
    selectedProvider?.id;
  const canUseResumedModel = !explicitProviderOverride && Boolean(resumedThread?.model?.trim());
  const canUsePreferredModel =
    !explicitProviderOverride &&
    !canUseResumedModel &&
    Boolean(preferredModel) &&
    (!preferredProviderId || selectedProvider?.id === preferredProviderId);
  let model =
    args.model ??
    (canUseResumedModel ? resumedThread?.model?.trim() : undefined) ??
    (canUsePreferredModel ? preferredModel : undefined) ??
    selectedProvider?.models?.[0];
  if (!model && providerType && selectedProvider) {
    const discovered = await chatService.getModels(providerType, providerId, {
      id: selectedProvider.id,
      ...(selectedProvider.baseUrl ? { baseUrl: selectedProvider.baseUrl } : {}),
      ...(selectedProvider.apiKey ? { apiKey: selectedProvider.apiKey } : {}),
    });
    model = discovered[0]?.id;
  }
  if (!providerType || !model) {
    hostBootstrap.dispose();
    console.error(formatMissingProviderGuide(args.dataDir));
    process.exit(1);
  }

  const swarmManager = hostBootstrap.swarmManager ?? undefined;
  await bootstrapHarnessHost({
    registerTools: false,
    bootstrapEnvProviders: false,
    initializeMcp: true,
    recoverStuckRuns: false,
    runTtlCleanup: false,
  });
  const mcpManager = getMcpManager();
  if (args.mcpServerIds && args.mcpServerIds.length > 0) {
    const configured = mcpManager.listServers();
    for (const ref of args.mcpServerIds) {
      const target =
        configured.find(s => s.id === ref) ??
        configured.find(s => s.name.toLowerCase() === ref.toLowerCase());
      if (target) {
        try {
          await mcpManager.connectServer(target.id);
        } catch {
          /* surfaced via /mcp status */
        }
      }
    }
  }

  const resumedWorkspacePath = resumedThread?.workspace_id
    ? resolveWorkspaceById(resumedThread.workspace_id)?.path
    : undefined;
  const effectiveWorkspace = args.noWorkspace
    ? undefined
    : (args.workspace ?? resumedWorkspacePath ?? process.cwd());
  const effectiveReasoningEffort =
    args.reasoningEffort !== undefined
      ? args.reasoningEffort || undefined
      : resumedThread?.reasoning_effort?.trim() || undefined;
  const effectivePersonality =
    args.personality !== undefined
      ? args.personality.trim() || undefined
      : resumedThread?.personality?.trim() || undefined;

  try {
    if (args.gateway || args.connectPlatform) {
      // Personal Agent gateway defaults to a clean Personal Home (`~/.iki/home`) rather than
      // `process.cwd()` so IM chats are never polluted by whichever git repo launched the command.
      const gatewayWorkspace = args.workspace ?? path.join(args.dataDir, 'home');
      fs.mkdirSync(gatewayWorkspace, { recursive: true });
      const gatewayStatus = createDirectProgramStatusController({
        rexDetected: resumeController.hasToken,
      });
      const code = await runGatewayCommand({
        chat: chatService,
        dataDir: args.dataDir,
        providerType,
        ...(providerId ? { providerId } : {}),
        model,
        workspace: gatewayWorkspace,
        ...(effectivePersonality ? { personality: effectivePersonality } : {}),
        ...(welcomeInstanceId ? { welcomeInstanceId } : {}),
        resumeController,
        programStatus: gatewayStatus,
      });
      await mcpManager.disconnectAll();
      hostBootstrap.dispose();
      process.exit(code);
    }

    if (useInteractive) {
      await runInteractiveCli({
        chatService,
        ...(swarmManager ? { swarmManager } : {}),
        mcpManager,
        resumeController,
        dataDir: args.dataDir,
        threadId,
        providerType,
        ...(providerId ? { providerId } : {}),
        model,
        ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
        ...(effectivePersonality ? { personality: effectivePersonality } : {}),
        ...(effectiveWorkspace ? { workspace: effectiveWorkspace } : {}),
        ...(args.tools ? { tools: args.tools } : {}),
        ...(args.mcpServerIds ? { mcpServerIds: args.mcpServerIds } : {}),
        ...(args.skills ? { skills: args.skills } : {}),
        skillMode: args.skillMode ?? 'auto',
        ...(prompt ? { initialPrompt: prompt } : {}),
      });
      return;
    }

    if (!chatService.getThread(threadId)) {
      const workspaceRow = effectiveWorkspace ? ensureWorkspaceForPath(effectiveWorkspace) : null;
      chatService.createThread({
        id: threadId,
        title: prompt.slice(0, 48),
        provider_type: providerType,
        ...(providerId ? { provider_id: providerId } : {}),
        model,
        ...(workspaceRow ? { workspace_id: workspaceRow.id, work_mode: 'work' as const } : {}),
        ...(effectiveReasoningEffort ? { reasoning_effort: effectiveReasoningEffort } : {}),
        ...(effectivePersonality ? { personality: effectivePersonality } : {}),
      });
    }

    let capturedUsage: Record<string, unknown> | undefined;
    let streamedText = '';
    const printStatus = args.json
      ? null
      : createDirectProgramStatusController({ rexDetected: resumeController.hasToken });
    printStatus?.working(prompt.slice(0, 80));

    const target: ChatStreamTarget = {
      id: 1,
      send: (channel: string, payload: unknown) => {
        if (channel !== 'chat:ui-chunk' || !payload || typeof payload !== 'object') return;
        const chunk = payload as Record<string, unknown>;
        if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') {
          streamedText += chunk.delta;
          if (!args.json) process.stdout.write(chunk.delta);
        } else if (chunk.type === 'data-token-usage' && chunk.data && typeof chunk.data === 'object') {
          capturedUsage = chunk.data as Record<string, unknown>;
        } else if (!args.json && chunk.type === 'tool-input-available' && typeof chunk.toolName === 'string') {
          printStatus?.working(`Running ${chunk.toolName}`);
          process.stderr.write(`\n[tool] ${chunk.toolName}\n`);
        }
      },
    };

    const history = chatService.listMessages(threadId);
    const userMessage = {
      id: `msg_${randomUUID()}`,
      role: 'user' as const,
      parts: [{ type: 'text' as const, text: prompt }],
    };
    const activeMcpIds = args.mcpServerIds ?? mcpManager.getConnectedServerIds();
    const workspaceSelection = effectiveWorkspace
      ? bindThreadWorkspace(threadId, effectiveWorkspace)
      : undefined;

    const result = await chatService.stream(target, {
      threadId,
      providerType,
      ...(providerId ? { providerId } : {}),
      model,
      ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
      ...(effectivePersonality ? { personality: effectivePersonality } : {}),
      ...(args.tools ? { tools: args.tools } : {}),
      ...(activeMcpIds.length > 0 ? { mcpServerIds: activeMcpIds } : {}),
      ...(args.skills ? { skillIds: args.skills } : {}),
      ...(args.skillMode ? { skillMode: args.skillMode } : {}),
      ...(workspaceSelection ? { workspaceSelection } : {}),
      messages: [...history, userMessage],
    });

    const runId = 'runId' in result ? result.runId : undefined;
    const finalText = ('text' in result && typeof result.text === 'string' ? result.text : undefined) ?? streamedText;
    const errorText = 'error' in result && typeof result.error === 'string' ? result.error : undefined;

    if (args.json) {
      console.log(
        JSON.stringify(
          {
            success: result.success,
            threadId,
            ...(runId ? { runId } : {}),
            text: finalText,
            usage: capturedUsage ?? null,
            ...(errorText ? { error: errorText } : {}),
          },
          null,
          2
        )
      );
    } else {
      process.stdout.write('\n');
      if (result.success) {
        printStatus?.done();
      } else {
        printStatus?.error(errorText ?? 'Turn failed');
      }
    }

    if (!result.success) {
      process.exit(1);
    }
  } finally {
    hostBootstrap.dispose();
    await mcpManager.disconnectAll();
  }
};

void main().catch(err => {
  console.error(err);
  process.exit(1);
});
