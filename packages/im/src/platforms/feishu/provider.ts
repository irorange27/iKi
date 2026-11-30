import type { PlatformAdapter } from '@iki/core/types/im';
import type { PlatformInstanceConfig } from '../../instance_store';
import { renderQrToTerminal } from '../../qr';
import type {
  PlatformAdapterHooks,
  PlatformConnectContext,
  PlatformProvider,
} from '../../registry';
import { createFeishuAdapter } from './adapter';
import {
  beginFeishuAppRegistration,
  DEFAULT_FEISHU_OPEN_DOMAIN,
  pollFeishuAppRegistrationOnce,
} from './registration';

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const readStringSetting = (settings: Record<string, unknown>, key: string): string =>
  typeof settings[key] === 'string' ? settings[key] : '';

export const feishuPlatformProvider: PlatformProvider = {
  kind: 'feishu',
  displayName: 'Feishu / Lark (飞书)',
  aliases: ['lark'],
  supportsOneClickSetup: true,

  async connect(ctx: PlatformConnectContext): Promise<PlatformInstanceConfig | null> {
    const useLark =
      ctx.requestedName.toLowerCase() === 'lark' || ctx.options?.lark === true;
    const domain = useLark ? 'lark' : 'feishu';
    const instanceId = ctx.instanceId ?? (useLark ? 'lark-main' : 'feishu-main');
    const brandLabel = useLark ? 'Lark' : 'Feishu (飞书)';

    ctx.print(`\nStarting ${brandLabel} one-click PersonalAgent setup...`);
    const reg = await beginFeishuAppRegistration({ domain });

    ctx.print(
      `\nScan this QR code with your ${brandLabel} mobile app to create & connect your bot:\n`
    );
    ctx.print(renderQrToTerminal(reg.verificationUriComplete));
    ctx.print(`\nFallback URL: ${reg.verificationUriComplete}`);
    if (reg.userCode) {
      ctx.print(`Code: ${reg.userCode}  (expires in ${reg.expiresIn}s)`);
    }
    ctx.print('Waiting for confirmation on your phone... (Ctrl+C to cancel)\n');

    let intervalMs = Math.max(2, reg.interval) * 1000;
    const deadline = Date.now() + reg.expiresIn * 1000;

    while (!ctx.signal?.aborted && Date.now() < deadline) {
      await sleep(intervalMs, ctx.signal);
      if (ctx.signal?.aborted) break;

      const polled = await pollFeishuAppRegistrationOnce({
        domain,
        deviceCode: reg.deviceCode,
      });

      if (polled.status === 'pending') continue;
      if (polled.status === 'slow_down') {
        intervalMs += 3000;
        continue;
      }
      if (polled.status === 'created') {
        const nowIso = new Date().toISOString();
        ctx.print(`Connected ${brandLabel} bot successfully!`);
        ctx.print(`  Instance: ${instanceId}`);
        ctx.print(`  App ID:   ${polled.appId}`);
        ctx.print(`  Domain:   ${polled.domain}`);
        if (polled.ownerOpenId) {
          ctx.print(`  Owner:    ${polled.ownerOpenId} (auto-linked)`);
        }
        return {
          instanceId,
          platform: 'feishu',
          enabled: true,
          ...(polled.ownerOpenId ? { ownerExternalId: polled.ownerOpenId } : {}),
          settings: {
            appId: polled.appId,
            appSecret: polled.appSecret,
            domain: polled.domain,
          },
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      const failMessage = 'message' in polled ? polled.message : 'Registration failed.';
      ctx.printError(`Error: ${failMessage}`);
      return null;
    }

    if (ctx.signal?.aborted) {
      ctx.print('\nCancelled.');
      return null;
    }
    ctx.printError('Error: QR code expired before confirmation. Run `iki connect feishu` again.');
    return null;
  },

  createAdapter(
    instance: PlatformInstanceConfig,
    hooks?: PlatformAdapterHooks
  ): PlatformAdapter {
    const appId = readStringSetting(instance.settings, 'appId');
    const appSecret = readStringSetting(instance.settings, 'appSecret');
    const domain = readStringSetting(instance.settings, 'domain') || DEFAULT_FEISHU_OPEN_DOMAIN;
    if (!appId || !appSecret) {
      throw new Error(
        `Invalid Feishu instance "${instance.instanceId}": missing appId or appSecret.`
      );
    }
    return createFeishuAdapter({
      instanceId: instance.instanceId,
      appId,
      appSecret,
      domain,
      onConnected: ({ botName, botOpenId }) => {
        hooks?.onConnected?.({
          instanceId: instance.instanceId,
          platform: 'feishu',
          botName,
          botId: botOpenId,
        });
      },
    });
  },
};
