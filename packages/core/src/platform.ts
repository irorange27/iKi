import os from 'node:os';
import path from 'node:path';

type PlatformTheme = 'light' | 'dark';

type PlatformInfo = {
  userDataPath?: string;
  locale?: string;
  theme?: PlatformTheme;
  displayScale?: number;
};

let platformInfo: PlatformInfo = {};

const normalizeLocale = (value: string | undefined): string | undefined => {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.split('-')[0] || trimmed;
};

export const setPlatformInfo = (info: PlatformInfo) => {
  const next: PlatformInfo = { ...platformInfo };
  if (typeof info.userDataPath === 'string' && info.userDataPath.trim()) {
    next.userDataPath = info.userDataPath;
  }
  if (typeof info.locale === 'string' && info.locale.trim()) {
    next.locale = info.locale;
  }
  if (info.theme === 'light' || info.theme === 'dark') {
    next.theme = info.theme;
  }
  if (typeof info.displayScale === 'number' && Number.isFinite(info.displayScale)) {
    next.displayScale = info.displayScale;
  }
  platformInfo = next;
};

export const getUserDataPath = (): string => {
  if (platformInfo.userDataPath && platformInfo.userDataPath.trim()) {
    return platformInfo.userDataPath.trim();
  }
  const envDataDir = process.env.IKI_DATA_DIR;
  if (typeof envDataDir === 'string' && envDataDir.trim()) return envDataDir.trim();
  const envHome = process.env.IKI_HOME;
  if (typeof envHome === 'string' && envHome.trim()) return envHome.trim();
  const envPath = process.env.IKI_USER_DATA_PATH;
  if (typeof envPath === 'string' && envPath.trim()) return envPath.trim();
  return path.join(os.homedir(), '.iki');
};

export const getIkiHome = (): string => getUserDataPath();

export const getProfileDir = (profile: 'desktop' | 'cli'): string =>
  path.join(getIkiHome(), 'profiles', profile);

export const getLocale = (): string => {
  const fromInfo = normalizeLocale(platformInfo.locale);
  if (fromInfo) return fromInfo;
  const resolved = normalizeLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  if (resolved) return resolved;
  return 'en';
};

export const getTheme = (): PlatformTheme => {
  if (platformInfo.theme === 'dark' || platformInfo.theme === 'light') {
    return platformInfo.theme;
  }
  const envTheme = process.env.IKI_THEME;
  if (envTheme === 'dark') return 'dark';
  return 'light';
};

export const getDisplayScale = (): number => {
  if (typeof platformInfo.displayScale === 'number' && Number.isFinite(platformInfo.displayScale)) {
    return platformInfo.displayScale;
  }
  const envScale = Number(process.env.IKI_DISPLAY_SCALE);
  if (Number.isFinite(envScale) && envScale > 0) return envScale;
  return 1;
};

type HostFetch = (
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
) => Promise<Response | null>;

let hostFetch: HostFetch | null = null;

export const setHostFetch = (fetch: HostFetch | null) => {
  hostFetch = fetch;
};

export const getHostFetch = (): HostFetch | null => hostFetch;
