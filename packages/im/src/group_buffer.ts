/**
 * Bounded in-memory ring buffer for ambient (non-woken) group/topic messages.
 * Never triggers the LLM and never pollutes SessionEvent JSONL until the bot is woken,
 * at which point unread messages are drained and wrapped as untrusted data in the user message.
 */

import { formatSessionRouteKey, type SessionRoute } from '@iki/core/types/im';

export interface AmbientGroupMessage {
  readonly senderName: string;
  readonly text: string;
  readonly timestamp: number;
}

export interface GroupHistoryBufferOptions {
  readonly maxPerRoute?: number;
}

export const createGroupHistoryBuffer = (options?: GroupHistoryBufferOptions) => {
  const maxPerRoute = options?.maxPerRoute ?? 20;
  const buckets = new Map<string, AmbientGroupMessage[]>();

  const push = (route: SessionRoute, entry: AmbientGroupMessage): void => {
    if (route.chatType === 'private') return;
    const text = entry.text.trim();
    if (!text) return;
    const key = formatSessionRouteKey(route);
    const list = buckets.get(key) ?? [];
    list.push({ ...entry, text });
    if (list.length > maxPerRoute) {
      list.splice(0, list.length - maxPerRoute);
    }
    buckets.set(key, list);
  };

  const drain = (route: SessionRoute): AmbientGroupMessage[] => {
    if (route.chatType === 'private') return [];
    const key = formatSessionRouteKey(route);
    const list = buckets.get(key);
    if (!list || list.length === 0) return [];
    buckets.delete(key);
    return list;
  };

  return { push, drain };
};

export type GroupHistoryBuffer = ReturnType<typeof createGroupHistoryBuffer>;
