import type { IncomingMessage, ServerResponse } from 'http';
import { SOURCES } from '../src/sources/registry';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  const storageConfigured = Boolean(
    (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) ||
      process.env.DATABASE_URL
  );
  const telegramConfigured = Boolean(
    process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
  );
  const cronSecretConfigured = Boolean(process.env.CRON_SECRET);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      ok: true,
      service: 'tuyendung-it-namdinh-ninhbinh-bot',
      sourcesCount: SOURCES.length,
      storageConfigured,
      telegramConfigured,
      cronSecretConfigured,
      timestamp: new Date().toISOString(),
    })
  );
}
