import type { ServerResponse } from 'node:http';
import type { ChatStreamTarget } from '@iki/harness/thread_session';

const KEEPALIVE_INTERVAL_MS = 25_000;

interface SseClient {
  readonly id: number;
  readonly res: ServerResponse;
  closed: boolean;
}

export interface WebEventHub {
  attachClient(res: ServerResponse, onDisconnect?: (clientId: number) => void): number;
  getStreamTarget(clientId?: number): ChatStreamTarget;
  broadcast(channel: string, payload: unknown): void;
  closeAll(): void;
}

const writeSseEvent = (client: SseClient, eventName: string, data: unknown): void => {
  if (client.closed || client.res.writableEnded || client.res.destroyed) {
    client.closed = true;
    return;
  }
  try {
    client.res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    client.closed = true;
  }
};

export const createWebEventHub = (): WebEventHub => {
  let nextClientId = 1;
  const clients = new Map<number, SseClient>();

  const keepaliveTimer = setInterval(() => {
    for (const [id, client] of clients) {
      if (client.closed || client.res.writableEnded || client.res.destroyed) {
        clients.delete(id);
        continue;
      }
      try {
        client.res.write(': keepalive\n\n');
      } catch {
        client.closed = true;
        clients.delete(id);
      }
    }
  }, KEEPALIVE_INTERVAL_MS);
  keepaliveTimer.unref();

  const attachClient = (
    res: ServerResponse,
    onDisconnect?: (clientId: number) => void
  ): number => {
    const id = nextClientId++;
    res.setTimeout(0);
    res.socket?.setTimeout(0);
    res.socket?.setNoDelay(true);
    res.socket?.setKeepAlive(true, 15_000);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    const client: SseClient = { id, res, closed: false };
    clients.set(id, client);

    const cleanup = () => {
      if (client.closed) return;
      client.closed = true;
      clients.delete(id);
      onDisconnect?.(id);
    };
    res.on('close', cleanup);
    res.on('error', cleanup);

    try {
      res.write('retry: 1500\n\n');
    } catch {
      client.closed = true;
    }

    // DSH generation handshake: emit `ready` immediately after listener registration.
    writeSseEvent(client, 'ready', { clientId: id });
    return id;
  };

  const broadcast = (channel: string, payload: unknown): void => {
    for (const [id, client] of clients) {
      writeSseEvent(client, 'message', { channel, payload });
      if (client.closed) clients.delete(id);
    }
  };

  const getStreamTarget = (clientId?: number): ChatStreamTarget => {
    const resolvedId =
      typeof clientId === 'number' && Number.isInteger(clientId) && clientId > 0 ? clientId : 0;
    return {
      id: resolvedId,
      send: (channel: string, payload: unknown) => {
        const direct = resolvedId > 0 ? clients.get(resolvedId) : undefined;
        if (direct && !direct.closed) {
          writeSseEvent(direct, 'message', { channel, payload });
          if (direct.closed) clients.delete(resolvedId);
          return;
        }
        broadcast(channel, payload);
      },
    };
  };

  const closeAll = (): void => {
    clearInterval(keepaliveTimer);
    for (const client of clients.values()) {
      client.closed = true;
      try {
        client.res.end();
      } catch {
        /* ignore closed sockets */
      }
    }
    clients.clear();
  };

  return {
    attachClient,
    getStreamTarget,
    broadcast,
    closeAll,
  };
};
