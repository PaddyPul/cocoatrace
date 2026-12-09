import type { Request, Response } from 'express';
import { Client } from 'pg';
import { config } from '../../config/env';

const subscribers = new Map<string, Set<(frame?: string) => void>>();
let listener: Client | undefined;
let connecting: Promise<void> | undefined;
let stopped = false;
let open = 0;

function listenerReady() {
  if (stopped) return Promise.reject(new Error('Notification stream shutting down'));
  if (connecting) return connecting;
  const client = new Client({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl
      ? { rejectUnauthorized: config.databaseSslRejectUnauthorized }
      : undefined,
    connectionTimeoutMillis: 5000,
    keepAlive: true,
  });
  listener = client;
  const disconnected = () => {
    if (listener !== client) return;
    listener = undefined;
    connecting = undefined;
    for (const group of subscribers.values()) for (const send of group) send();
    void client.end().catch(() => {});
  };
  client.on('error', disconnected);
  client.on('end', disconnected);
  client.on('notification', ({ channel, payload }) => {
    if (channel !== 'workspace_activity' || !payload) return;
    for (const send of subscribers.get(payload) ?? []) send('event: changed\ndata: 1\n\n');
  });
  connecting = client
    .connect()
    .then(() => client.query('LISTEN workspace_activity'))
    .then(() => undefined)
    .catch((error: unknown) => {
      disconnected();
      throw error;
    });
  return connecting;
}

export async function notificationStream(req: Request, res: Response) {
  const actor = req.user!;
  const keys = [actor.organizationId, `${actor.organizationId}:${actor.id}`];
  if (open >= 1000 || (subscribers.get(keys[0])?.size ?? 0) >= 50) {
    res.sendStatus(503);
    return;
  }
  try {
    await listenerReady();
  } catch {
    res.sendStatus(503);
    return;
  }
  if (res.destroyed) return;
  if (stopped || !listener || open >= 1000 || (subscribers.get(keys[0])?.size ?? 0) >= 50) {
    res.sendStatus(503);
    return;
  }
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  open++;
  const send = (frame?: string) => {
    if (!res.writableEnded && (!frame || !res.write(frame))) res.end();
  };
  for (const key of keys) {
    const group = subscribers.get(key) ?? new Set();
    group.add(send);
    subscribers.set(key, group);
  }
  const heartbeat = setInterval(() => send(': keep-alive\n\n'), 20000);
  // Reconnect through requireAuth periodically. Frames never contain record data.
  const expiration = setTimeout(() => send(), 15 * 60000);
  res.once('close', () => {
    open--;
    clearInterval(heartbeat);
    clearTimeout(expiration);
    for (const key of keys) {
      const group = subscribers.get(key);
      group?.delete(send);
      if (!group?.size) subscribers.delete(key);
    }
  });
  send('event: ready\ndata: 1\n\n');
}

export async function stopNotificationStreams() {
  stopped = true;
  for (const group of subscribers.values()) for (const send of group) send();
  const client = listener;
  listener = undefined;
  connecting = undefined;
  await client?.end();
}
