import {
  formatSessionRouteKey,
  type Principal,
  type SessionRoute,
} from '@iki/core/types/im';
import { createPrefixedId } from '@iki/core/utils/id';
import { readRows, upsertRow } from '@iki/store/collection';

export type SessionVisibility = 'owner_private' | 'group_shared';

export interface ImSessionRecord {
  readonly sessionId: string;
  readonly routeKey: string;
  readonly route: SessionRoute;
  readonly ikiThreadId: string;
  readonly ownerPrincipalId: string;
  readonly visibility: SessionVisibility;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SessionRouterOptions {
  readonly collectionName?: string;
  readonly now?: () => number;
}

/**
 * One-way information-flow rule for cross-session reads:
 * - Owners may read their own private sessions AND shared group sessions.
 * - Non-owners may only read their own private session or shared group sessions,
 *   never the owner's private/local sessions.
 */
export const canReadSession = (
  requester: Principal,
  target: ImSessionRecord
): boolean => {
  if (requester.isOwner) return true;
  if (target.visibility === 'group_shared') return true;
  return target.ownerPrincipalId === requester.id;
};

export const createSessionRouter = (options?: SessionRouterOptions) => {
  const collectionName = options?.collectionName ?? 'im_sessions';
  const now = options?.now ?? (() => Date.now());

  const findByRoute = (route: SessionRoute): ImSessionRecord | null => {
    const key = formatSessionRouteKey(route);
    return readRows<ImSessionRecord>(collectionName).find(row => row.routeKey === key) ?? null;
  };

  const findBySessionId = (sessionId: string): ImSessionRecord | null =>
    readRows<ImSessionRecord>(collectionName).find(row => row.sessionId === sessionId) ??
    null;

  const resolveOrCreate = (
    route: SessionRoute,
    principal: Principal
  ): ImSessionRecord => {
    const existing = findByRoute(route);
    if (existing) {
      const updated: ImSessionRecord = {
        ...existing,
        updatedAt: new Date(now()).toISOString(),
      };
      upsertRow<ImSessionRecord>(collectionName, 'routeKey', existing.routeKey, updated);
      return updated;
    }

    const ts = new Date(now()).toISOString();
    const record: ImSessionRecord = {
      sessionId: createPrefixedId('imsess'),
      routeKey: formatSessionRouteKey(route),
      route,
      ikiThreadId: createPrefixedId('thr'),
      ownerPrincipalId: principal.id,
      visibility: route.chatType === 'private' ? 'owner_private' : 'group_shared',
      createdAt: ts,
      updatedAt: ts,
    };
    upsertRow<ImSessionRecord>(collectionName, 'routeKey', record.routeKey, record);
    return record;
  };

  const rotateSession = (
    route: SessionRoute,
    principal: Principal
  ): ImSessionRecord => {
    const existing = findByRoute(route);
    const ts = new Date(now()).toISOString();
    const record: ImSessionRecord = {
      sessionId: existing?.sessionId ?? createPrefixedId('imsess'),
      routeKey: formatSessionRouteKey(route),
      route,
      ikiThreadId: createPrefixedId('thr'),
      ownerPrincipalId: existing?.ownerPrincipalId ?? principal.id,
      visibility: route.chatType === 'private' ? 'owner_private' : 'group_shared',
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    };
    upsertRow<ImSessionRecord>(collectionName, 'routeKey', record.routeKey, record);
    return record;
  };

  const listAccessibleSessions = (requester: Principal): ImSessionRecord[] =>
    readRows<ImSessionRecord>(collectionName).filter(record =>
      canReadSession(requester, record)
    );

  return {
    findByRoute,
    findBySessionId,
    resolveOrCreate,
    rotateSession,
    listAccessibleSessions,
  };
};

export type SessionRouter = ReturnType<typeof createSessionRouter>;
