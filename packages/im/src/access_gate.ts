import type { UnifiedMessage } from '@iki/core/types/im';

export interface AccessGateConfig {
  /** Ignore messages sent by bots to prevent multi-agent ping-pong loops. Defaults to true. */
  readonly ignoreBots?: boolean;
  /** Require @self mention or wake prefix in group/channel chats. Defaults to true. */
  readonly requireMentionInGroups?: boolean;
  /** Optional command/wake prefixes that wake the bot in groups without @mention (e.g. ['/stop', '/new']). */
  readonly wakePrefixes?: ReadonlyArray<string>;
  /** Max unique message IDs kept for idempotency dedupe. Defaults to 2000. */
  readonly maxDedupeEntries?: number;
  /** Max allowed triggers per group within `cooldownWindowMs` before tripping cooldown. Defaults to 12. */
  readonly groupMaxTriggersPerWindow?: number;
  /** Sliding window length for group trigger counting. Defaults to 60_000 ms. */
  readonly groupWindowMs?: number;
  /** Cooldown silence duration after tripping the breaker. Defaults to 60_000 ms. */
  readonly groupCooldownMs?: number;
  /** Injectable clock for deterministic tests. */
  readonly now?: () => number;
}

export type AccessGateResult =
  | { readonly accept: true }
  | {
      readonly accept: false;
      readonly reason: 'duplicate' | 'bot_sender' | 'not_woken' | 'group_cooldown';
    };

export const createAccessGate = (config?: AccessGateConfig) => {
  const ignoreBots = config?.ignoreBots ?? true;
  const requireMentionInGroups = config?.requireMentionInGroups ?? true;
  const wakePrefixes = config?.wakePrefixes ?? ['/stop', '/new', '/pair'];
  const maxDedupeEntries = config?.maxDedupeEntries ?? 2000;
  const groupMaxTriggers = config?.groupMaxTriggersPerWindow ?? 12;
  const groupWindowMs = config?.groupWindowMs ?? 60_000;
  const groupCooldownMs = config?.groupCooldownMs ?? 60_000;
  const now = config?.now ?? (() => Date.now());

  const seenIds = new Set<string>();
  const groupTimestamps = new Map<string, number[]>();
  const groupCooldownUntil = new Map<string, number>();

  const recordMessageId = (key: string): boolean => {
    if (seenIds.has(key)) return false;
    seenIds.add(key);
    if (seenIds.size > maxDedupeEntries) {
      const oldest = seenIds.values().next().value;
      if (oldest !== undefined) seenIds.delete(oldest);
    }
    return true;
  };

  const matchesWakePrefix = (text: string): boolean => {
    const trimmed = text.trim();
    return wakePrefixes.some(prefix => trimmed === prefix || trimmed.startsWith(`${prefix} `));
  };

  const checkGroupBreaker = (groupKey: string, ts: number): boolean => {
    const until = groupCooldownUntil.get(groupKey);
    if (until !== undefined && ts < until) {
      return false;
    }
    if (until !== undefined && ts >= until) {
      groupCooldownUntil.delete(groupKey);
    }

    const cutoff = ts - groupWindowMs;
    const recent = (groupTimestamps.get(groupKey) ?? []).filter(t => t > cutoff);
    if (recent.length >= groupMaxTriggers) {
      groupCooldownUntil.set(groupKey, ts + groupCooldownMs);
      groupTimestamps.set(groupKey, []);
      return false;
    }

    recent.push(ts);
    groupTimestamps.set(groupKey, recent);
    return true;
  };

  const check = (message: UnifiedMessage): AccessGateResult => {
    const dedupeKey = `${message.route.instanceId}:${message.id}`;
    if (!recordMessageId(dedupeKey)) {
      return { accept: false, reason: 'duplicate' };
    }

    if (ignoreBots && message.sender.isBot === true) {
      return { accept: false, reason: 'bot_sender' };
    }

    if (message.route.chatType !== 'private') {
      if (
        requireMentionInGroups &&
        !message.isMentioningSelf &&
        !matchesWakePrefix(message.plainText)
      ) {
        return { accept: false, reason: 'not_woken' };
      }

      const groupKey = `${message.route.instanceId}:${message.route.chatId}`;
      if (!checkGroupBreaker(groupKey, now())) {
        return { accept: false, reason: 'group_cooldown' };
      }
    }

    return { accept: true };
  };

  return { check };
};

export type AccessGate = ReturnType<typeof createAccessGate>;
