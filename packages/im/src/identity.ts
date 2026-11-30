import { randomBytes } from 'node:crypto';
import {
  formatExternalAccountKey,
  type MessageSender,
  type Principal,
} from '@iki/core/types/im';
import { readRows, upsertRow } from '@iki/store/collection';

export interface IdentityLinkRecord {
  readonly externalKey: string;
  readonly principalId: string;
  readonly isOwner: boolean;
  readonly displayName?: string;
  readonly linkedAt: string;
}

interface PendingPairCode {
  readonly code: string;
  readonly principalId: string;
  readonly isOwner: boolean;
  readonly expiresAt: number;
}

export interface IdentityStoreOptions {
  /**
   * Static owner account keys in `formatExternalAccountKey(instanceId, senderId)` form.
   * Useful for headless / config-file setups alongside interactive one-time pair codes.
   */
  staticOwnerAccounts?: ReadonlyArray<string>;
  /** Collection filename under `<storeRoot>/state/`. Defaults to `'im_identities'`. */
  collectionName?: string;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

export type RedeemPairCodeResult =
  | { readonly ok: true; readonly principal: Principal }
  | { readonly ok: false; readonly reason: 'invalid_code' | 'expired_code' };

const DEFAULT_PAIR_TTL_MS = 5 * 60_000;

export const createIdentityStore = (options?: IdentityStoreOptions) => {
  const collectionName = options?.collectionName ?? 'im_identities';
  const now = options?.now ?? (() => Date.now());
  const staticOwners = new Set(options?.staticOwnerAccounts ?? []);
  const pendingCodes = new Map<string, PendingPairCode>();

  const pruneExpiredCodes = (ts: number): void => {
    for (const [code, entry] of pendingCodes) {
      if (entry.expiresAt <= ts) pendingCodes.delete(code);
    }
  };

  const resolvePrincipal = (instanceId: string, sender: MessageSender): Principal => {
    const externalKey = formatExternalAccountKey(instanceId, sender.id);

    if (staticOwners.has(externalKey)) {
      return {
        id: 'owner',
        isOwner: true,
        ...(sender.displayName ? { displayName: sender.displayName } : {}),
      };
    }

    const rows = readRows<IdentityLinkRecord>(collectionName);
    const linked = rows.find(row => row.externalKey === externalKey);
    if (linked) {
      return {
        id: linked.principalId,
        isOwner: linked.isOwner,
        ...(sender.displayName || linked.displayName
          ? { displayName: sender.displayName ?? linked.displayName }
          : {}),
      };
    }

    // Unlinked external accounts get an isolated principal; never merge by display name.
    return {
      id: `ext:${externalKey}`,
      isOwner: false,
      ...(sender.displayName ? { displayName: sender.displayName } : {}),
    };
  };

  const linkAccount = (params: {
    instanceId: string;
    senderId: string;
    principalId: string;
    isOwner: boolean;
    displayName?: string;
  }): IdentityLinkRecord => {
    const externalKey = formatExternalAccountKey(params.instanceId, params.senderId);
    const record: IdentityLinkRecord = {
      externalKey,
      principalId: params.principalId,
      isOwner: params.isOwner,
      ...(params.displayName ? { displayName: params.displayName } : {}),
      linkedAt: new Date(now()).toISOString(),
    };
    upsertRow<IdentityLinkRecord>(collectionName, 'externalKey', externalKey, record);
    return record;
  };

  const createPairCode = (params: {
    principalId: string;
    isOwner: boolean;
    ttlMs?: number;
  }): { code: string; expiresAt: number } => {
    const ts = now();
    pruneExpiredCodes(ts);
    const raw = randomBytes(4).toString('hex').toUpperCase();
    const code = `IKI-${raw}`;
    const expiresAt = ts + (params.ttlMs ?? DEFAULT_PAIR_TTL_MS);
    pendingCodes.set(code, {
      code,
      principalId: params.principalId,
      isOwner: params.isOwner,
      expiresAt,
    });
    return { code, expiresAt };
  };

  const redeemPairCode = (
    rawCode: string,
    instanceId: string,
    sender: MessageSender
  ): RedeemPairCodeResult => {
    const normalized = rawCode.trim().toUpperCase();
    const entry = pendingCodes.get(normalized);
    if (!entry) {
      return { ok: false, reason: 'invalid_code' };
    }
    // Single-use: consume immediately regardless of expiry.
    pendingCodes.delete(normalized);
    if (entry.expiresAt <= now()) {
      return { ok: false, reason: 'expired_code' };
    }

    linkAccount({
      instanceId,
      senderId: sender.id,
      principalId: entry.principalId,
      isOwner: entry.isOwner,
      ...(sender.displayName ? { displayName: sender.displayName } : {}),
    });

    return {
      ok: true,
      principal: {
        id: entry.principalId,
        isOwner: entry.isOwner,
        ...(sender.displayName ? { displayName: sender.displayName } : {}),
      },
    };
  };

  const listLinkedAccounts = (principalId: string): string[] => {
    const linked = readRows<IdentityLinkRecord>(collectionName)
      .filter(row => row.principalId === principalId)
      .map(row => row.externalKey);
    if (principalId === 'owner') {
      return [...new Set([...staticOwners, ...linked])];
    }
    return linked;
  };

  return {
    resolvePrincipal,
    linkAccount,
    createPairCode,
    redeemPairCode,
    listLinkedAccounts,
  };
};

export type IdentityStore = ReturnType<typeof createIdentityStore>;
