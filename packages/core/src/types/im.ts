/**
 * Platform-agnostic messaging, routing, identity, and Capability-as-Data policy contracts.
 * Strictly leaf types & pure key helpers — zero runtime or IM SDK dependencies.
 */

export type PlatformKind =
  | 'lark'
  | 'telegram'
  | 'wechat'
  | 'wecom'
  | 'qq'
  | 'slack'
  | 'discord'
  | (string & {});

export type ChatType = 'private' | 'group' | 'channel';

/**
 * Canonical addressing path for an IM conversation.
 *
 * - Private chat: chatType='private', chatId=<peerId>
 * - Flat group chat: chatType='group', chatId=<groupId>
 * - Group topic / thread: chatType='group', chatId=<groupId>, threadId=<topicId>
 * - Per-user isolated context inside a group: add userScopeId=<senderId>
 */
export interface SessionRoute {
  readonly platform: PlatformKind;
  readonly instanceId: string;
  readonly chatType: ChatType;
  readonly chatId: string;
  readonly threadId?: string;
  readonly userScopeId?: string;
}

const escapeKeyPart = (value: string): string => encodeURIComponent(value);

/**
 * Build a collision-free canonical key for a SessionRoute.
 */
export const formatSessionRouteKey = (route: SessionRoute): string => {
  const segments = [
    escapeKeyPart(route.instanceId),
    route.chatType,
    escapeKeyPart(route.chatId),
  ];
  if (route.threadId) segments.push(`t=${escapeKeyPart(route.threadId)}`);
  if (route.userScopeId) segments.push(`u=${escapeKeyPart(route.userScopeId)}`);
  return segments.join(':');
};

/**
 * Build a collision-free key for an external platform account (never relies on display names).
 */
export const formatExternalAccountKey = (instanceId: string, senderId: string): string =>
  `${escapeKeyPart(instanceId)}:${escapeKeyPart(senderId)}`;

export interface MessageSender {
  /** Immutable, platform-authenticated user ID (never a mutable nickname). */
  readonly id: string;
  readonly displayName?: string;
  readonly username?: string;
  readonly isBot?: boolean;
}

export type ContentPart =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'mention'; readonly userId: string; readonly displayName?: string; readonly isSelf?: boolean }
  | { readonly type: 'image'; readonly ref: string; readonly mimeType?: string }
  | { readonly type: 'file'; readonly ref: string; readonly name?: string; readonly mimeType?: string; readonly bytes?: number }
  | { readonly type: 'audio'; readonly ref: string; readonly mimeType?: string; readonly durationSec?: number }
  | { readonly type: 'reply'; readonly messageId: string; readonly quotedText?: string };

export interface UnifiedMessage {
  readonly id: string;
  readonly route: SessionRoute;
  readonly sender: MessageSender;
  readonly parts: ReadonlyArray<ContentPart>;
  readonly plainText: string;
  readonly isMentioningSelf: boolean;
  readonly timestamp: number;
  readonly raw?: unknown;
}

export interface OutboundMessage {
  readonly text: string;
  readonly replyToMessageId?: string;
}

export interface ExternalMessageRef {
  readonly messageId: string;
  readonly route: SessionRoute;
}

export type PlatformEvent =
  | {
      readonly kind: 'message';
      readonly message: UnifiedMessage;
    }
  | {
      readonly kind: 'wakeup';
      readonly sessionId: string;
      readonly source: 'job' | 'awaiter' | 'cron';
      readonly prompt: string;
      readonly timestamp: number;
    };

export interface PlatformCapabilities {
  readonly streaming: 'edit_message' | 'final_only';
  readonly streamEditIntervalMs?: number;
  readonly proactiveSend: boolean;
  readonly threads: boolean;
  readonly typingIndicator: boolean;
  readonly maxMessageLength: number;
  readonly markdownDialect: 'standard' | 'lark_md' | 'telegram_html' | 'plain';
}

export type PlatformEventSink = (event: PlatformEvent) => Promise<void> | void;

export interface PlatformAdapter {
  readonly instanceId: string;
  readonly platform: PlatformKind;
  readonly capabilities: PlatformCapabilities;

  start(sink: PlatformEventSink): Promise<void>;
  stop(): Promise<void>;

  send(route: SessionRoute, message: OutboundMessage): Promise<ExternalMessageRef>;
  edit?(ref: ExternalMessageRef, message: OutboundMessage): Promise<void>;
  sendTyping?(route: SessionRoute): Promise<void>;
  getBotDisplayName?(): string;
}

/**
 * Normalized caller identity across platforms.
 * Linked accounts share one `id`; unlinked accounts get an isolated `ext:...` identity.
 */
export interface Principal {
  readonly id: string;
  readonly isOwner: boolean;
  readonly displayName?: string;
}

export type SandboxMode = 'none' | 'read-only' | 'workspace-write';

export type McpAccessScope = 'owner_only' | 'shared';

/**
 * Immutable Capability-as-Data grant resolved before a turn enters @iki/harness.
 * Core execution never inspects roles, groups, or tenants — only this grant.
 */
export interface EffectiveTurnPolicy {
  /** Explicit allowlist of built-in tool names (`[]` = pure chat, no built-in tools). */
  readonly allowedTools: ReadonlyArray<string>;
  /** Explicit allowlist of MCP server IDs visible in this turn. */
  readonly allowedMcpServerIds: ReadonlyArray<string>;
  readonly sandboxMode: SandboxMode;
  readonly workspacePath?: string;
  readonly providerType?: string;
  readonly providerId?: string;
  readonly model?: string;
  readonly personality?: string;
  readonly extraSystemPrompt?: string;
}

export interface PolicyInput {
  readonly route: SessionRoute;
  readonly sender: MessageSender;
  readonly principal: Principal;
  readonly message: UnifiedMessage;
}

export type PolicyDecision =
  | {
      readonly allow: true;
      readonly policy: EffectiveTurnPolicy;
    }
  | {
      readonly allow: false;
      readonly reason: string;
      /** When true, drop without sending a rejection reply (e.g. unapproved strangers). */
      readonly silent?: boolean;
    };

export type PolicyResolver = (input: PolicyInput) => Promise<PolicyDecision> | PolicyDecision;
