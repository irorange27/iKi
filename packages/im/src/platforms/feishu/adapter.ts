/**
 * Node 24+ zero-dependency Feishu / Lark PlatformAdapter.
 * Uses native fetch() for OpenAPI + WS endpoint negotiation, native WebSocket for long-connection
 * event streaming, and our minimal `pbbp2` protobuf codec for binary frame framing & ACKs.
 */

import { createLogger } from '@iki/core/logger';
import type {
  ContentPart,
  ExternalMessageRef,
  OutboundMessage,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformEventSink,
  SessionRoute,
  UnifiedMessage,
} from '@iki/core/types/im';
import {
  decodePbbp2Frame,
  encodePbbp2Frame,
  FRAME_METHOD_CONTROL,
  FRAME_METHOD_DATA,
  getFrameHeader,
  type Pbbp2Frame,
} from './pbbp2';
import { DEFAULT_FEISHU_OPEN_DOMAIN } from './registration';

const logger = createLogger({ module: 'feishu_adapter' });
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface MinimalWebSocket {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array | ArrayBuffer | string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface FeishuAdapterConfig {
  readonly instanceId: string;
  readonly appId: string;
  readonly appSecret: string;
  readonly domain?: string;
  readonly autoReconnect?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly webSocketFactory?: (url: string) => MinimalWebSocket;
  readonly onConnected?: (info: { botOpenId: string; botName: string }) => void;
}

interface FeishuClientConfig {
  ReconnectCount?: number;
  ReconnectInterval?: number;
  ReconnectNonce?: number;
  PingInterval?: number;
}

interface ChunkAssembly {
  readonly parts: Array<Uint8Array | null>;
  readonly expiresAt: number;
}

interface FeishuMention {
  readonly key?: string;
  readonly name?: string;
  readonly id?: { readonly open_id?: string };
}

interface FeishuIncomingEvent {
  readonly header?: {
    readonly event_type?: string;
  };
  readonly event?: {
    readonly sender?: {
      readonly sender_id?: { readonly open_id?: string };
      readonly sender_type?: string;
    };
    readonly message?: {
      readonly message_id?: string;
      readonly parent_id?: string;
      readonly chat_id?: string;
      readonly chat_type?: string;
      readonly thread_id?: string;
      readonly message_type?: string;
      readonly content?: string;
      readonly create_time?: string;
      readonly mentions?: ReadonlyArray<FeishuMention>;
    };
  };
}

const WS_OPEN_STATE = 1;

const normalizeDomain = (domain?: string): string =>
  (domain || DEFAULT_FEISHU_OPEN_DOMAIN).trim().replace(/\/+$/, '');

const extractPostText = (
  contentObj: Record<string, unknown>,
  selfIdentity?: { botOpenId: string; botName: string }
): { text: string; mentionedSelf: boolean } => {
  const blocks = contentObj.content;
  if (!Array.isArray(blocks)) return { text: '', mentionedSelf: false };
  const lines: string[] = [];
  let mentionedSelf = false;
  for (const row of blocks) {
    if (!Array.isArray(row)) continue;
    let line = '';
    for (const elem of row) {
      if (!elem || typeof elem !== 'object') continue;
      const item = elem as Record<string, unknown>;
      if (item.tag === 'text' && typeof item.text === 'string') {
        line += item.text;
      } else if (item.tag === 'a' && typeof item.text === 'string') {
        line += item.text;
      } else if (item.tag === 'at') {
        const userId = typeof item.user_id === 'string' ? item.user_id : '';
        const userName = typeof item.user_name === 'string' ? item.user_name : '';
        const isSelf = Boolean(
          selfIdentity &&
            ((selfIdentity.botOpenId && userId === selfIdentity.botOpenId) ||
              (selfIdentity.botName && userName === selfIdentity.botName))
        );
        if (isSelf) {
          mentionedSelf = true;
        } else if (userName) {
          line += `@${userName}`;
        }
      }
    }
    if (line.trim()) lines.push(line.trim());
  }
  const title = typeof contentObj.title === 'string' ? contentObj.title.trim() : '';
  return {
    text: title ? `${title}\n${lines.join('\n')}` : lines.join('\n'),
    mentionedSelf,
  };
};

const buildMarkdownCardContent = (markdown: string): string =>
  JSON.stringify({
    schema: '2.0',
    config: { wide_screen_mode: true },
    body: {
      elements: [{ tag: 'markdown', content: markdown }],
    },
  });

const extractCardText = (contentObj: Record<string, unknown>): string => {
  const body = contentObj.body;
  if (body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>).elements)) {
    const texts: string[] = [];
    for (const el of (body as { elements: unknown[] }).elements) {
      if (el && typeof el === 'object' && typeof (el as Record<string, unknown>).content === 'string') {
        texts.push((el as { content: string }).content);
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  return '[interactive card]';
};

const stripSelfMentions = (
  text: string,
  selfMentionKeys: ReadonlySet<string>,
  botName?: string
): string => {
  let out = text;
  for (const key of selfMentionKeys) {
    out = out.split(key).join('');
  }
  if (botName) {
    out = out.split(`@${botName}`).join('');
  }
  return out.replace(/\s+/g, ' ').trim();
};

const parseMessageText = (
  messageType: string,
  rawContent: string,
  selfMentionKeys: ReadonlySet<string>,
  selfIdentity?: { botOpenId: string; botName: string }
): { text: string; mentionedSelf: boolean } => {
  try {
    const parsed: unknown = JSON.parse(rawContent);
    if (!parsed || typeof parsed !== 'object') {
      return { text: rawContent.trim(), mentionedSelf: false };
    }
    const obj = parsed as Record<string, unknown>;
    if (messageType === 'text' && typeof obj.text === 'string') {
      return {
        text: stripSelfMentions(obj.text, selfMentionKeys, selfIdentity?.botName),
        mentionedSelf: Boolean(
          selfIdentity?.botName && obj.text.includes(`@${selfIdentity.botName}`)
        ),
      };
    }
    if (messageType === 'post') {
      const post = extractPostText(obj, selfIdentity);
      return {
        text: stripSelfMentions(post.text, selfMentionKeys, selfIdentity?.botName),
        mentionedSelf: post.mentionedSelf,
      };
    }
    if (messageType === 'interactive') {
      return { text: extractCardText(obj), mentionedSelf: false };
    }
    return { text: `[${messageType}]`, mentionedSelf: false };
  } catch {
    return { text: rawContent.trim(), mentionedSelf: false };
  }
};

export const createFeishuAdapter = (config: FeishuAdapterConfig): PlatformAdapter => {
  const domain = normalizeDomain(config.domain);
  const fetchImpl = config.fetchImpl ?? fetch;
  const webSocketFactory =
    config.webSocketFactory ?? ((url: string) => new WebSocket(url) as unknown as MinimalWebSocket);
  const autoReconnect = config.autoReconnect ?? true;

  let tokenCache: { token: string; expiresAt: number } | null = null;
  let botOpenId = '';
  let botName = '';
  let sink: PlatformEventSink | null = null;
  let ws: MinimalWebSocket | null = null;
  let serviceId = 0;
  let pingIntervalSec = 120;
  let reconnectIntervalSec = 15;
  let reconnectNonceSec = 5;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = true;
  const chunkCache = new Map<string, ChunkAssembly>();

  const capabilities: PlatformCapabilities = {
    streaming: 'edit_message',
    streamEditIntervalMs: 900,
    proactiveSend: true,
    threads: true,
    typingIndicator: false,
    maxMessageLength: 4000,
    markdownDialect: 'lark_md',
  };

  const getTenantAccessToken = async (): Promise<string> => {
    if (tokenCache && Date.now() < tokenCache.expiresAt - 5 * 60_000) {
      return tokenCache.token;
    }
    const res = await fetchImpl(`${domain}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as {
      code?: number;
      msg?: string;
      tenant_access_token?: string;
      expire?: number;
    };
    if (data.code !== 0 || !data.tenant_access_token) {
      throw new Error(`Feishu auth failed: ${data.msg ?? `code ${data.code ?? res.status}`}`);
    }
    tokenCache = {
      token: data.tenant_access_token,
      expiresAt: Date.now() + (data.expire ?? 7200) * 1000,
    };
    return tokenCache.token;
  };

  const fetchBotInfo = async (): Promise<{ botOpenId: string; botName: string }> => {
    const token = await getTenantAccessToken();
    const res = await fetchImpl(`${domain}/open-apis/bot/v3/info`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as {
      code?: number;
      msg?: string;
      bot?: { open_id?: string; app_name?: string };
    };
    if (data.code !== 0 || !data.bot) {
      throw new Error(`Feishu bot info failed: ${data.msg ?? `code ${data.code ?? res.status}`}`);
    }
    return {
      botOpenId: data.bot.open_id ?? '',
      botName: data.bot.app_name ?? '',
    };
  };

  const applyClientConfig = (conf?: FeishuClientConfig): void => {
    if (!conf) return;
    if (typeof conf.PingInterval === 'number' && conf.PingInterval >= 10) {
      pingIntervalSec = conf.PingInterval;
    }
    if (typeof conf.ReconnectInterval === 'number' && conf.ReconnectInterval >= 1) {
      reconnectIntervalSec = conf.ReconnectInterval;
    }
    if (typeof conf.ReconnectNonce === 'number' && conf.ReconnectNonce >= 0) {
      reconnectNonceSec = conf.ReconnectNonce;
    }
  };

  const fetchWsEndpoint = async (): Promise<{ url: string; serviceId: number }> => {
    const res = await fetchImpl(`${domain}/callback/ws/endpoint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', locale: 'zh' },
      body: JSON.stringify({ AppID: config.appId, AppSecret: config.appSecret }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as {
      code?: number;
      msg?: string;
      data?: { URL?: string; ClientConfig?: FeishuClientConfig };
    };
    if (data.code !== 0 || !data.data?.URL) {
      throw new Error(`Feishu WS endpoint failed: ${data.msg ?? `code ${data.code ?? res.status}`}`);
    }
    applyClientConfig(data.data.ClientConfig);
    const parsedUrl = new URL(data.data.URL);
    const parsedServiceId = Number.parseInt(parsedUrl.searchParams.get('service_id') ?? '0', 10);
    return {
      url: data.data.URL,
      serviceId: Number.isFinite(parsedServiceId) ? parsedServiceId : 0,
    };
  };

  const combineChunks = (
    msgId: string,
    sum: number,
    seq: number,
    payload: Uint8Array
  ): Uint8Array | null => {
    const nowTs = Date.now();
    for (const [key, entry] of chunkCache) {
      if (entry.expiresAt <= nowTs) chunkCache.delete(key);
    }
    let entry = chunkCache.get(msgId);
    if (!entry) {
      entry = {
        parts: Array.from({ length: sum }, (): Uint8Array | null => null),
        expiresAt: nowTs + 10_000,
      };
      chunkCache.set(msgId, entry);
    }
    if (seq >= 0 && seq < entry.parts.length) {
      entry.parts[seq] = payload;
    }
    if (entry.parts.some(p => p === null)) return null;
    chunkCache.delete(msgId);
    const totalLen = entry.parts.reduce((acc, p) => acc + (p?.length ?? 0), 0);
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const part of entry.parts) {
      if (!part) continue;
      merged.set(part, offset);
      offset += part.length;
    }
    return merged;
  };

  const fetchQuotedMessageText = async (parentId: string): Promise<string | null> => {
    try {
      const token = await getTenantAccessToken();
      const res = await fetchImpl(
        `${domain}/open-apis/im/v1/messages/${encodeURIComponent(parentId)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8_000),
        }
      );
      const data = (await res.json()) as {
        code?: number;
        data?: {
          items?: ReadonlyArray<{
            msg_type?: string;
            body?: { content?: string };
          }>;
        };
      };
      const item = data.code === 0 ? data.data?.items?.[0] : undefined;
      if (!item?.body?.content) return null;
      return parseMessageText(
        item.msg_type ?? 'text',
        item.body.content,
        new Set(),
        { botOpenId, botName }
      ).text;
    } catch (error) {
      logger.warn('Failed to fetch Feishu quoted parent message', { parentId, error });
      return null;
    }
  };

  const dispatchFeishuEvent = async (payloadBytes: Uint8Array): Promise<void> => {
    if (!sink) return;
    let parsed: FeishuIncomingEvent;
    try {
      parsed = JSON.parse(textDecoder.decode(payloadBytes)) as FeishuIncomingEvent;
    } catch (error) {
      logger.warn('Failed to parse Feishu event JSON', { error });
      return;
    }

    if (parsed.header?.event_type !== 'im.message.receive_v1') return;
    const msg = parsed.event?.message;
    const sender = parsed.event?.sender;
    const senderOpenId = sender?.sender_id?.open_id;
    if (!msg?.message_id || !msg.chat_id || !senderOpenId) return;

    const mentions = msg.mentions ?? [];
    const selfMentionKeys = new Set<string>();
    const parts: ContentPart[] = [];
    let isMentioningSelf = false;

    for (const m of mentions) {
      const mOpenId = m.id?.open_id ?? '';
      const isSelf =
        (Boolean(botOpenId) && mOpenId === botOpenId) ||
        (Boolean(botName) && m.name === botName);
      if (isSelf) {
        isMentioningSelf = true;
        if (m.key) selfMentionKeys.add(m.key);
      }
      parts.push({
        type: 'mention',
        userId: mOpenId,
        ...(m.name ? { displayName: m.name } : {}),
        isSelf,
      });
    }

    const parsedBody = parseMessageText(
      msg.message_type ?? 'text',
      msg.content ?? '',
      selfMentionKeys,
      { botOpenId, botName }
    );
    if (parsedBody.mentionedSelf) isMentioningSelf = true;
    let plainText = parsedBody.text;
    if (msg.parent_id) {
      const quoted = await fetchQuotedMessageText(msg.parent_id);
      if (quoted) {
        parts.unshift({ type: 'reply', messageId: msg.parent_id, quotedText: quoted });
        plainText = `[Quoted message]\n${quoted}\n\n${plainText}`;
      }
    }
    parts.unshift({ type: 'text', text: plainText });

    const route: SessionRoute = {
      platform: 'lark',
      instanceId: config.instanceId,
      chatType: msg.chat_type === 'group' ? 'group' : 'private',
      chatId: msg.chat_id,
      ...(msg.thread_id ? { threadId: msg.thread_id } : {}),
    };

    const unified: UnifiedMessage = {
      id: msg.message_id,
      route,
      sender: {
        id: senderOpenId,
        isBot: sender?.sender_type !== 'user',
      },
      parts,
      plainText,
      isMentioningSelf,
      timestamp: msg.create_time ? Number.parseInt(msg.create_time, 10) : Date.now(),
      raw: parsed,
    };

    try {
      await sink({ kind: 'message', message: unified });
    } catch (error) {
      logger.warn('Feishu sink handler failed', { messageId: msg.message_id, error });
    }
  };

  const handleFrameBytes = (bytes: Uint8Array): void => {
    let frame: Pbbp2Frame;
    try {
      frame = decodePbbp2Frame(bytes);
    } catch (error) {
      logger.warn('Failed to decode Feishu pbbp2 frame', { error });
      return;
    }

    if (frame.method === FRAME_METHOD_CONTROL) {
      const msgType = getFrameHeader(frame.headers, 'type');
      if (msgType === 'pong' && frame.payload && frame.payload.length > 0) {
        try {
          const conf = JSON.parse(textDecoder.decode(frame.payload)) as FeishuClientConfig;
          applyClientConfig(conf);
        } catch {
          // Ignore malformed pong config
        }
      }
      return;
    }

    if (frame.method !== FRAME_METHOD_DATA) return;

    const msgId = getFrameHeader(frame.headers, 'message_id') ?? '';
    const sum = Number.parseInt(getFrameHeader(frame.headers, 'sum') ?? '1', 10);
    const seq = Number.parseInt(getFrameHeader(frame.headers, 'seq') ?? '0', 10);
    const msgType = getFrameHeader(frame.headers, 'type') ?? '';
    let payload = frame.payload ?? new Uint8Array(0);

    if (sum > 1 && msgId) {
      const combined = combineChunks(msgId, sum, seq, payload);
      if (!combined) return;
      payload = combined;
    }

    const startMs = Date.now();
    if (msgType === 'event') {
      void dispatchFeishuEvent(payload);
    }

    // Immediately ACK so Feishu does not time out and retry while the agent turn runs.
    if (ws && ws.readyState === WS_OPEN_STATE) {
      const ackFrame: Pbbp2Frame = {
        ...frame,
        headers: [...frame.headers, { key: 'biz_rt', value: String(Date.now() - startMs) }],
        payload: textEncoder.encode(JSON.stringify({ code: 200 })),
      };
      ws.send(encodePbbp2Frame(ackFrame));
    }
  };

  const clearTimers = (): void => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const scheduleReconnect = (): void => {
    if (stopped || !autoReconnect || reconnectTimer) return;
    const jitterMs = Math.floor(Math.random() * reconnectNonceSec * 1000);
    const delayMs = reconnectIntervalSec * 1000 + jitterMs;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectWs().catch(error => {
        logger.warn('Feishu reconnect failed; retrying', { error });
        scheduleReconnect();
      });
    }, delayMs);
    reconnectTimer.unref?.();
  };

  const connectWs = async (): Promise<void> => {
    clearTimers();
    const endpoint = await fetchWsEndpoint();
    serviceId = endpoint.serviceId;

    await new Promise<void>((resolve, reject) => {
      const socket = webSocketFactory(endpoint.url);
      socket.binaryType = 'arraybuffer';
      ws = socket;
      let opened = false;

      socket.addEventListener('open', () => {
        opened = true;
        pingTimer = setInterval(() => {
          if (!ws || ws.readyState !== WS_OPEN_STATE) return;
          const pingFrame = encodePbbp2Frame({
            seqId: 0n,
            logId: 0n,
            service: serviceId,
            method: FRAME_METHOD_CONTROL,
            headers: [{ key: 'type', value: 'ping' }],
          });
          ws.send(pingFrame);
        }, pingIntervalSec * 1000);
        pingTimer.unref?.();
        resolve();
      });

      socket.addEventListener('message', (evt: unknown) => {
        const data = (evt as { data?: unknown })?.data;
        if (data instanceof ArrayBuffer) {
          handleFrameBytes(new Uint8Array(data));
        } else if (ArrayBuffer.isView(data)) {
          handleFrameBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        }
      });

      socket.addEventListener('error', (err: unknown) => {
        if (!opened) {
          reject(err instanceof Error ? err : new Error('Feishu WebSocket connection failed.'));
        }
      });

      socket.addEventListener('close', () => {
        if (ws === socket) ws = null;
        clearTimers();
        if (!stopped) scheduleReconnect();
      });
    });
  };

  const start = async (eventSink: PlatformEventSink): Promise<void> => {
    sink = eventSink;
    stopped = false;
    const info = await fetchBotInfo();
    botOpenId = info.botOpenId;
    botName = info.botName;
    await connectWs();
    config.onConnected?.(info);
  };

  const stop = async (): Promise<void> => {
    stopped = true;
    clearTimers();
    if (ws) {
      try {
        ws.close(1000, 'shutdown');
      } catch {
        // Ignore close error
      }
      ws = null;
    }
    sink = null;
  };

  const send = async (
    route: SessionRoute,
    message: OutboundMessage
  ): Promise<ExternalMessageRef> => {
    const token = await getTenantAccessToken();
    const content = buildMarkdownCardContent(message.text);
    let url: string;
    let body: Record<string, unknown>;

    if (message.replyToMessageId) {
      url = `${domain}/open-apis/im/v1/messages/${encodeURIComponent(message.replyToMessageId)}/reply`;
      body = {
        msg_type: 'interactive',
        content,
        ...(route.threadId ? { reply_in_thread: true } : {}),
      };
    } else {
      const receiveIdType = route.chatId.startsWith('ou_') ? 'open_id' : 'chat_id';
      url = `${domain}/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`;
      body = {
        receive_id: route.chatId,
        msg_type: 'interactive',
        content,
      };
    }

    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as {
      code?: number;
      msg?: string;
      data?: { message_id?: string };
    };
    if (data.code !== 0 || !data.data?.message_id) {
      throw new Error(`Feishu send failed: ${data.msg ?? `code ${data.code ?? res.status}`}`);
    }
    return { messageId: data.data.message_id, route };
  };

  const edit = async (ref: ExternalMessageRef, message: OutboundMessage): Promise<void> => {
    const token = await getTenantAccessToken();
    const res = await fetchImpl(
      `${domain}/open-apis/im/v1/messages/${encodeURIComponent(ref.messageId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: buildMarkdownCardContent(message.text),
        }),
        signal: AbortSignal.timeout(15_000),
      }
    );
    const data = (await res.json()) as { code?: number; msg?: string };
    if (data.code !== 0) {
      logger.warn('Feishu patch card failed', {
        messageId: ref.messageId,
        code: data.code,
        msg: data.msg,
      });
    }
  };

  return {
    instanceId: config.instanceId,
    platform: 'lark',
    capabilities,
    start,
    stop,
    send,
    edit,
    getBotDisplayName: () => botName,
  };
};
