import { describe, expect, it } from 'vitest';
import {
  formatExternalAccountKey,
  formatSessionRouteKey,
  type SessionRoute,
} from '../src/types/im';

describe('@iki/core im contracts', () => {
  it('distinguishes private, flat group, group topic, and per-user group routes without key collisions', () => {
    const baseGroup: SessionRoute = {
      platform: 'lark',
      instanceId: 'lark-work',
      chatType: 'group',
      chatId: 'oc_123',
    };
    const topicRoute: SessionRoute = { ...baseGroup, threadId: 'omt_456' };
    const perUserRoute: SessionRoute = { ...baseGroup, userScopeId: 'ou_alice' };
    const colonChat: SessionRoute = {
      platform: 'lark',
      instanceId: 'lark-work',
      chatType: 'group',
      chatId: 'oc_123:t=omt_456',
    };

    const keys = new Set([
      formatSessionRouteKey(baseGroup),
      formatSessionRouteKey(topicRoute),
      formatSessionRouteKey(perUserRoute),
      formatSessionRouteKey(colonChat),
    ]);

    expect(keys.size).toBe(4);
    expect(formatSessionRouteKey(topicRoute)).toContain('t=omt_456');
    expect(formatSessionRouteKey(perUserRoute)).toContain('u=ou_alice');
  });

  it('escapes colons in external account keys', () => {
    expect(formatExternalAccountKey('lark:a', 'ou:1')).not.toBe(
      formatExternalAccountKey('lark', 'a:ou:1')
    );
  });
});
