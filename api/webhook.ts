import type { IncomingMessage, ServerResponse } from 'http';
import { deriveTelegramWebhookSecret, safeCompareSecret } from '../src/notify/telegram';
import { handleTelegramUpdate, TelegramUpdate } from '../src/notify/webhook';

async function readJsonBody(req: IncomingMessage): Promise<TelegramUpdate | null> {
  const existingBody = (req as IncomingMessage & { body?: unknown }).body;
  if (existingBody && typeof existingBody === 'object') {
    return existingBody as TelegramUpdate;
  }
  if (typeof existingBody === 'string') {
    try {
      return JSON.parse(existingBody) as TelegramUpdate;
    } catch {
      return null;
    }
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as TelegramUpdate;
  } catch {
    return null;
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
    return;
  }

  const cronSecret = process.env.CRON_SECRET;
  const headerToken = req.headers['x-telegram-bot-api-secret-token'];
  if (
    !cronSecret ||
    typeof headerToken !== 'string' ||
    !safeCompareSecret(headerToken.trim(), deriveTelegramWebhookSecret(cronSecret))
  ) {
    res.statusCode = 401;
    res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
    return;
  }

  const update = await readJsonBody(req);
  if (!update) {
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
    return;
  }

  try {
    const result = await handleTelegramUpdate(update);
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, handled: result.handled }));
  } catch {
    // Trả 200 để Telegram không retry vô hạn khi gặp lỗi nội bộ
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: false, error: 'INTERNAL_ERROR' }));
  }
}
