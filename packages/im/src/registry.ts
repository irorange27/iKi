import type { PlatformAdapter, PlatformKind } from '@iki/core/types/im';
import type { PlatformInstanceConfig } from './instance_store';
import { feishuPlatformProvider } from './platforms/feishu/provider';

export interface PlatformConnectContext {
  /** Platform sub-variant or alias invoked by user (e.g. 'feishu' vs 'lark'). */
  readonly requestedName: string;
  /** Optional explicit instance ID override. */
  readonly instanceId?: string;
  /** Optional extra flags (e.g. `{ domain: 'lark' }`). */
  readonly options?: Record<string, string | boolean>;
  /** Output sink for user-facing interactive setup messages (QR codes, prompts, status). */
  readonly print: (line: string) => void;
  readonly printError: (line: string) => void;
  /** Cancellation signal (e.g. Ctrl+C). */
  readonly signal?: AbortSignal;
}

export interface PlatformAdapterHooks {
  readonly onConnected?: (info: {
    instanceId: string;
    platform: PlatformKind;
    botName?: string;
    botId?: string;
  }) => void;
}

/**
 * Self-contained plugin contract for an IM platform (Feishu, Telegram, WeChat, Slack, Discord, ...).
 * Adding a new IM platform only requires implementing this interface and registering it —
 * gateway orchestration, identity linking, policy enforcement, and CLI commands stay untouched.
 */
export interface PlatformProvider {
  readonly kind: PlatformKind;
  readonly displayName: string;
  readonly aliases?: ReadonlyArray<string>;
  readonly supportsOneClickSetup: boolean;

  /** Run interactive or automated onboarding and return the persisted instance config (or null on cancel). */
  connect(ctx: PlatformConnectContext): Promise<PlatformInstanceConfig | null>;

  /** Instantiate a live runtime `PlatformAdapter` from a stored `PlatformInstanceConfig`. */
  createAdapter(
    instance: PlatformInstanceConfig,
    hooks?: PlatformAdapterHooks
  ): PlatformAdapter;
}

export const createPlatformRegistry = () => {
  const providersByKind = new Map<string, PlatformProvider>();
  const aliasToKind = new Map<string, string>();

  const register = (provider: PlatformProvider): void => {
    const key = provider.kind.toLowerCase();
    providersByKind.set(key, provider);
    aliasToKind.set(key, key);
    for (const alias of provider.aliases ?? []) {
      aliasToKind.set(alias.toLowerCase(), key);
    }
  };

  const resolve = (name: string): PlatformProvider | null => {
    const canonical = aliasToKind.get(name.trim().toLowerCase());
    return canonical ? (providersByKind.get(canonical) ?? null) : null;
  };

  const list = (): PlatformProvider[] => [...providersByKind.values()];

  return { register, resolve, list };
};

export type PlatformRegistry = ReturnType<typeof createPlatformRegistry>;

export const createDefaultPlatformRegistry = (): PlatformRegistry => {
  const registry = createPlatformRegistry();
  registry.register(feishuPlatformProvider);
  return registry;
};
