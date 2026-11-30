/**
 * Feishu / Lark OAuth 2.0 Device Flow one-click PersonalAgent app registration.
 * Zero external dependencies — uses Node 24+ native fetch().
 */

export const DEFAULT_FEISHU_OPEN_DOMAIN = 'https://open.feishu.cn';
export const DEFAULT_LARK_OPEN_DOMAIN = 'https://open.larksuite.com';
const APP_REGISTRATION_PATH = '/oauth/v1/app/registration';

export interface FeishuRegistrationEndpoints {
  readonly accountsBase: string;
  readonly openBase: string;
  readonly registrationUrl: string;
}

export interface FeishuAppRegistrationBegin {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly verificationUriComplete: string;
  readonly expiresIn: number;
  readonly interval: number;
}

export type FeishuAppRegistrationPollResult =
  | {
      readonly status: 'created';
      readonly appId: string;
      readonly appSecret: string;
      readonly domain: string;
      readonly tenantBrand: string;
      readonly ownerOpenId?: string;
    }
  | { readonly status: 'pending' }
  | { readonly status: 'slow_down' }
  | { readonly status: 'denied'; readonly message: string }
  | { readonly status: 'expired'; readonly message: string }
  | { readonly status: 'error'; readonly message: string };

export const resolveFeishuRegistrationEndpoints = (
  domain = 'feishu'
): FeishuRegistrationEndpoints => {
  const normalized = (domain || DEFAULT_FEISHU_OPEN_DOMAIN).trim().replace(/\/+$/, '');
  if (normalized === 'feishu' || normalized === DEFAULT_FEISHU_OPEN_DOMAIN) {
    return {
      accountsBase: 'https://accounts.feishu.cn',
      openBase: DEFAULT_FEISHU_OPEN_DOMAIN,
      registrationUrl: `https://accounts.feishu.cn${APP_REGISTRATION_PATH}`,
    };
  }
  if (normalized === 'lark' || normalized === DEFAULT_LARK_OPEN_DOMAIN) {
    return {
      accountsBase: 'https://accounts.larksuite.com',
      openBase: DEFAULT_LARK_OPEN_DOMAIN,
      registrationUrl: `https://accounts.larksuite.com${APP_REGISTRATION_PATH}`,
    };
  }
  const accountsBase = normalized.replace('://open.', '://accounts.');
  return {
    accountsBase,
    openBase: normalized,
    registrationUrl: `${accountsBase}${APP_REGISTRATION_PATH}`,
  };
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const strField = (obj: Record<string, unknown>, key: string): string =>
  typeof obj[key] === 'string' ? obj[key] : '';

const intField = (obj: Record<string, unknown>, key: string, fallback: number): number => {
  const v = obj[key];
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;
};

const unwrapData = (raw: Record<string, unknown>): Record<string, unknown> =>
  raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : raw;

const postRegistrationForm = async (
  endpoint: string,
  form: Record<string, string>,
  fetchImpl: typeof fetch
): Promise<{ status: number; raw: Record<string, unknown> }> => {
  const body = new URLSearchParams(form).toString();
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const parsed: unknown = await res.json();
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Unexpected response format from Feishu app registration endpoint.');
  }
  return { status: res.status, raw: parsed as Record<string, unknown> };
};

export const beginFeishuAppRegistration = async (options?: {
  domain?: string;
  fetchImpl?: typeof fetch;
}): Promise<FeishuAppRegistrationBegin> => {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const endpoints = resolveFeishuRegistrationEndpoints(options?.domain);
  const { status, raw } = await postRegistrationForm(
    endpoints.registrationUrl,
    {
      action: 'begin',
      archetype: 'PersonalAgent',
      auth_method: 'client_secret',
      request_user_info: 'open_id tenant_brand',
    },
    fetchImpl
  );
  const data = unwrapData(raw);
  const err = strField(raw, 'error') || strField(data, 'error');
  if (status >= 400 || err) {
    const desc =
      strField(raw, 'error_description') ||
      strField(data, 'error_description') ||
      err ||
      'Failed to initiate Feishu QR app registration.';
    throw new Error(desc);
  }

  const userCode = strField(data, 'user_code');
  const verificationUri = strField(data, 'verification_uri');
  const verificationUriComplete =
    strField(data, 'verification_uri_complete') ||
    (userCode
      ? `${endpoints.openBase}/page/cli?${new URLSearchParams({ user_code: userCode }).toString()}`
      : verificationUri);

  return {
    deviceCode: strField(data, 'device_code'),
    userCode,
    verificationUri,
    verificationUriComplete,
    expiresIn: intField(data, 'expires_in', 300),
    interval: intField(data, 'interval', 5),
  };
};

const pollLarkSecret = async (deviceCode: string, fetchImpl: typeof fetch): Promise<string> => {
  const endpoints = resolveFeishuRegistrationEndpoints(DEFAULT_LARK_OPEN_DOMAIN);
  const { status, raw } = await postRegistrationForm(
    endpoints.registrationUrl,
    { action: 'poll', device_code: deviceCode },
    fetchImpl
  );
  if (status >= 400 || strField(raw, 'error')) return '';
  return strField(unwrapData(raw), 'client_secret');
};

export const pollFeishuAppRegistrationOnce = async (options: {
  domain?: string;
  deviceCode: string;
  fetchImpl?: typeof fetch;
}): Promise<FeishuAppRegistrationPollResult> => {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoints = resolveFeishuRegistrationEndpoints(options.domain);
  const { status, raw } = await postRegistrationForm(
    endpoints.registrationUrl,
    { action: 'poll', device_code: options.deviceCode },
    fetchImpl
  );
  const data = unwrapData(raw);
  const error = strField(raw, 'error') || strField(data, 'error');
  const clientId = strField(data, 'client_id');
  let clientSecret = strField(data, 'client_secret');
  const userInfo = asRecord(data.user_info);
  const tenantBrand = strField(userInfo, 'tenant_brand') || strField(data, 'tenant_brand');
  const ownerOpenId = strField(userInfo, 'open_id') || strField(data, 'open_id');

  if (status < 400 && !error && clientId) {
    if (!clientSecret && tenantBrand === 'lark') {
      clientSecret = await pollLarkSecret(options.deviceCode, fetchImpl);
    }
    if (!clientSecret) {
      return { status: 'error', message: 'App created, but client_secret was missing in response.' };
    }
    return {
      status: 'created',
      appId: clientId,
      appSecret: clientSecret,
      tenantBrand,
      domain: tenantBrand === 'lark' ? DEFAULT_LARK_OPEN_DOMAIN : DEFAULT_FEISHU_OPEN_DOMAIN,
      ...(ownerOpenId ? { ownerOpenId } : {}),
    };
  }

  if (error === 'authorization_pending') return { status: 'pending' };
  if (error === 'slow_down') return { status: 'slow_down' };
  if (error === 'access_denied') {
    return { status: 'denied', message: 'QR registration was cancelled on the phone.' };
  }
  if (error === 'expired_token' || error === 'invalid_grant') {
    return { status: 'expired', message: 'QR code expired. Please run connect again.' };
  }

  const message =
    strField(raw, 'error_description') ||
    strField(data, 'error_description') ||
    error ||
    'Failed to poll Feishu registration status.';
  return { status: 'error', message };
};
