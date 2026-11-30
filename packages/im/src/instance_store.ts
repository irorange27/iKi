import fs from 'node:fs';
import path from 'node:path';
import type { PlatformKind } from '@iki/core/types/im';
import { storeRoot } from '@iki/store/collection';

/**
 * Unified persisted configuration for any connected IM platform instance.
 * Platform-specific credentials/options live under `settings` and are validated
 * exclusively by that platform's `PlatformProvider`.
 */
export interface PlatformInstanceConfig {
  readonly instanceId: string;
  readonly platform: PlatformKind;
  readonly enabled: boolean;
  readonly ownerExternalId?: string;
  readonly allowedGroups?: ReadonlyArray<string>;
  readonly settings: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface LegacyFeishuInstance {
  instanceId: string;
  appId: string;
  appSecret: string;
  domain: string;
  ownerOpenId?: string;
  allowedGroups?: ReadonlyArray<string>;
  createdAt?: string;
  updatedAt?: string;
}

const instancesFilePath = (): string => {
  const root = storeRoot();
  if (!root) {
    throw new Error('Cannot access IM instance store: storeRoot() is not initialized.');
  }
  return path.join(root, 'im-instances.json');
};

const legacyFeishuFilePath = (): string => path.join(storeRoot(), 'feishu-instances.json');

const writeAtomically0600 = (file: string, instances: ReadonlyArray<PlatformInstanceConfig>): void => {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.im-instances.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(instances, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // Ignore cleanup failure
    }
    throw error;
  }
};

const migrateLegacyFeishuIfNeeded = (): PlatformInstanceConfig[] => {
  const legacyFile = legacyFeishuFilePath();
  if (!fs.existsSync(legacyFile)) return [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    const nowIso = new Date().toISOString();
    const migrated: PlatformInstanceConfig[] = (parsed as LegacyFeishuInstance[])
      .filter(item => Boolean(item && item.instanceId && item.appId && item.appSecret))
      .map(item => ({
        instanceId: item.instanceId,
        platform: 'feishu',
        enabled: true,
        ...(item.ownerOpenId ? { ownerExternalId: item.ownerOpenId } : {}),
        ...(item.allowedGroups ? { allowedGroups: item.allowedGroups } : {}),
        settings: {
          appId: item.appId,
          appSecret: item.appSecret,
          domain: item.domain,
        },
        createdAt: item.createdAt ?? nowIso,
        updatedAt: item.updatedAt ?? nowIso,
      }));
    if (migrated.length > 0) {
      writeAtomically0600(instancesFilePath(), migrated);
    }
    return migrated;
  } catch {
    return [];
  }
};

export const listPlatformInstances = (): PlatformInstanceConfig[] => {
  const file = instancesFilePath();
  if (!fs.existsSync(file)) {
    return migrateLegacyFeishuIfNeeded();
  }
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? (parsed as PlatformInstanceConfig[]) : [];
  } catch {
    return [];
  }
};

export const savePlatformInstance = (
  instance: PlatformInstanceConfig
): PlatformInstanceConfig[] => {
  const file = instancesFilePath();
  const existing = listPlatformInstances();
  const idx = existing.findIndex(item => item.instanceId === instance.instanceId);
  if (idx >= 0) existing[idx] = instance;
  else existing.push(instance);
  writeAtomically0600(file, existing);
  return existing;
};
