import type {
  EffectiveTurnPolicy,
  McpAccessScope,
  PolicyDecision,
  PolicyInput,
  PolicyResolver,
  SandboxMode,
  SessionRoute,
} from '@iki/core/types/im';

export interface McpServerAccessEntry {
  readonly id: string;
  /** Defaults to `'owner_only'` so private credentials never leak to non-owners or groups. */
  readonly scope?: McpAccessScope;
}

/**
 * Lightweight UMOP-style route profile: matches `instanceId:chatType:chatId` with `*` wildcards.
 * Profiles can customize model/workspace and further tighten capabilities, never elevate them.
 */
export interface RoutePolicyProfile {
  /** Pattern of the form `<instanceId>:<chatType>:<chatId>`, where `*` matches any segment. */
  readonly pattern: string;
  readonly allowMembers?: boolean;
  readonly allowedTools?: ReadonlyArray<string>;
  readonly allowedMcpServerIds?: ReadonlyArray<string>;
  readonly sandboxMode?: SandboxMode;
  readonly workspacePath?: string;
  readonly providerType?: string;
  readonly providerId?: string;
  readonly model?: string;
  readonly personality?: string;
  readonly extraSystemPrompt?: string;
}

export interface DefaultPolicyConfig {
  /** Built-in tools available to the owner in private chats (e.g. ['bash', 'job', 'ptc']). */
  readonly ownerTools: ReadonlyArray<string>;
  /** Built-in tools allowed for owner inside group chats (defaults to ownerTools narrowed by sandbox). */
  readonly ownerGroupTools?: ReadonlyArray<string>;
  /**
   * Built-in tools allowed for non-owner members in approved groups.
   * Defaults to `[]` until an isolated sandbox workspace is provisioned.
   */
  readonly memberTools?: ReadonlyArray<string>;
  /** Configured MCP servers with their access scope (defaults to 'owner_only'). */
  readonly mcpServers?: ReadonlyArray<McpServerAccessEntry>;
  /** Approved group/channel keys (`<instanceId>:<chatId>` or `*`). */
  readonly allowedGroups?: ReadonlyArray<string>;
  /** Non-owner principal IDs explicitly permitted to DM the agent. */
  readonly allowedPrivatePrincipals?: ReadonlyArray<string>;
  /** Allow owner to trigger the bot in any group even if not listed in allowedGroups. */
  readonly allowOwnerInAnyGroup?: boolean;
  /** Allow owner_only MCPs inside multi-user groups (default false to prevent ambient injection). */
  readonly allowOwnerMcpInGroups?: boolean;
  /** Optional isolated workspace path assigned to non-owner members when sandboxed tools are enabled. */
  readonly memberWorkspacePath?: string;
  /** Default workspace path for owner turns. */
  readonly ownerWorkspacePath?: string;
  /** Default personality style ('default' | 'concise' | 'friendly') passed to @iki/system-prompt. */
  readonly defaultPersonality?: string;
  /** Ordered route profiles (first match wins); applied via Deny-Wins narrowing. */
  readonly routeProfiles?: ReadonlyArray<RoutePolicyProfile>;
}

const SANDBOX_STRICTNESS: Record<SandboxMode, number> = {
  none: 0,
  'workspace-write': 1,
  'read-only': 2,
};

const strictestSandbox = (a: SandboxMode, b: SandboxMode): SandboxMode =>
  SANDBOX_STRICTNESS[a] >= SANDBOX_STRICTNESS[b] ? a : b;

const intersect = (
  base: ReadonlyArray<string>,
  ceiling: ReadonlyArray<string>
): string[] => {
  const allowed = new Set(ceiling);
  return base.filter(item => allowed.has(item));
};

/**
 * Deny-Wins policy combination: downstream layers may narrow capabilities or select
 * model/workspace overrides, but can never add tools, add MCP servers, or weaken sandboxing.
 */
export const narrowPolicy = (
  base: EffectiveTurnPolicy,
  overlay: Partial<EffectiveTurnPolicy>
): EffectiveTurnPolicy => ({
  allowedTools: overlay.allowedTools
    ? intersect(base.allowedTools, overlay.allowedTools)
    : [...base.allowedTools],
  allowedMcpServerIds: overlay.allowedMcpServerIds
    ? intersect(base.allowedMcpServerIds, overlay.allowedMcpServerIds)
    : [...base.allowedMcpServerIds],
  sandboxMode: overlay.sandboxMode
    ? strictestSandbox(base.sandboxMode, overlay.sandboxMode)
    : base.sandboxMode,
  ...(overlay.workspacePath ?? base.workspacePath
    ? { workspacePath: overlay.workspacePath ?? base.workspacePath }
    : {}),
  ...(overlay.providerType ?? base.providerType
    ? { providerType: overlay.providerType ?? base.providerType }
    : {}),
  ...(overlay.providerId ?? base.providerId
    ? { providerId: overlay.providerId ?? base.providerId }
    : {}),
  ...(overlay.model ?? base.model ? { model: overlay.model ?? base.model } : {}),
  ...(overlay.personality ?? base.personality
    ? { personality: overlay.personality ?? base.personality }
    : {}),
  ...(overlay.extraSystemPrompt ?? base.extraSystemPrompt
    ? { extraSystemPrompt: overlay.extraSystemPrompt ?? base.extraSystemPrompt }
    : {}),
});

const wildcardMatches = (pattern: string, value: string): boolean => {
  if (pattern === '*' || pattern === '') return true;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(value);
};

const matchRouteProfile = (
  profiles: ReadonlyArray<RoutePolicyProfile>,
  route: SessionRoute
): RoutePolicyProfile | null => {
  for (const profile of profiles) {
    const parts = profile.pattern.split(':');
    if (parts.length !== 3) continue;
    const [instPat, typePat, chatPat] = parts;
    if (
      wildcardMatches(instPat, route.instanceId) &&
      wildcardMatches(typePat, route.chatType) &&
      wildcardMatches(chatPat, route.chatId)
    ) {
      return profile;
    }
  }
  return null;
};

const isGroupApproved = (
  allowedGroups: ReadonlyArray<string>,
  route: SessionRoute
): boolean => {
  const exact = `${route.instanceId}:${route.chatId}`;
  return allowedGroups.includes('*') || allowedGroups.includes(exact) || allowedGroups.includes(route.chatId);
};

/**
 * Default Fail-Closed PolicyResolver:
 * - Unlinked strangers in DM or unapproved groups are silently denied.
 * - Owner in 1v1 private chat gets full ownerTools + all MCPs.
 * - Owner in multi-user group is automatically downgraded (shared MCPs + workspace-write sandbox)
 *   to protect against ambient indirect prompt injection.
 * - Non-owner members never see `owner_only` MCPs and only receive `memberTools` + sandboxed scope.
 */
export const createDefaultPolicyResolver = (config: DefaultPolicyConfig): PolicyResolver => {
  const mcpServers = config.mcpServers ?? [];
  const allMcpIds = mcpServers.map(s => s.id);
  const sharedMcpIds = mcpServers.filter(s => s.scope === 'shared').map(s => s.id);
  const allowedGroups = config.allowedGroups ?? [];
  const allowedPrivatePrincipals = new Set(config.allowedPrivatePrincipals ?? []);
  const routeProfiles = config.routeProfiles ?? [];

  return (input: PolicyInput): PolicyDecision => {
    const { route, principal } = input;
    const profile = matchRouteProfile(routeProfiles, route);

    if (route.chatType === 'private') {
      if (!principal.isOwner && !allowedPrivatePrincipals.has(principal.id)) {
        return { allow: false, reason: 'untrusted_private_sender', silent: true };
      }

      const basePolicy: EffectiveTurnPolicy = principal.isOwner
        ? {
            allowedTools: [...config.ownerTools],
            allowedMcpServerIds: [...allMcpIds],
            sandboxMode: 'workspace-write',
            ...(config.ownerWorkspacePath ? { workspacePath: config.ownerWorkspacePath } : {}),
            ...(config.defaultPersonality ? { personality: config.defaultPersonality } : {}),
          }
        : {
            allowedTools: [...(config.memberTools ?? [])],
            allowedMcpServerIds: [...sharedMcpIds],
            sandboxMode: 'workspace-write',
            ...(config.memberWorkspacePath ? { workspacePath: config.memberWorkspacePath } : {}),
            ...(config.defaultPersonality ? { personality: config.defaultPersonality } : {}),
          };

      return {
        allow: true,
        policy: profile ? narrowPolicy(basePolicy, profile) : basePolicy,
      };
    }

    // Group or channel
    const approved = isGroupApproved(allowedGroups, route);
    if (!approved && !(principal.isOwner && config.allowOwnerInAnyGroup)) {
      return { allow: false, reason: 'unapproved_group', silent: true };
    }

    if (!principal.isOwner && profile?.allowMembers === false) {
      return { allow: false, reason: 'members_disabled_in_route', silent: false };
    }

    const basePolicy: EffectiveTurnPolicy = principal.isOwner
      ? {
          allowedTools: [...(config.ownerGroupTools ?? config.ownerTools)],
          allowedMcpServerIds: config.allowOwnerMcpInGroups ? [...allMcpIds] : [...sharedMcpIds],
          sandboxMode: 'workspace-write',
          ...(config.ownerWorkspacePath ? { workspacePath: config.ownerWorkspacePath } : {}),
          ...(config.defaultPersonality ? { personality: config.defaultPersonality } : {}),
        }
      : {
          allowedTools: [...(config.memberTools ?? [])],
          allowedMcpServerIds: [...sharedMcpIds],
          sandboxMode: 'workspace-write',
          ...(config.memberWorkspacePath ? { workspacePath: config.memberWorkspacePath } : {}),
          ...(config.defaultPersonality ? { personality: config.defaultPersonality } : {}),
        };

    return {
      allow: true,
      policy: profile ? narrowPolicy(basePolicy, profile) : basePolicy,
    };
  };
};
