import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { runCrawlCycle } from '../src/engine/runner';

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(req: IncomingMessage): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (safeCompare(token, secret)) return true;
  }

  const customHeader = req.headers['x-cron-secret'];
  if (typeof customHeader === 'string' && safeCompare(customHeader.trim(), secret)) {
    return true;
  }

  return false;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
    return;
  }

  if (!isAuthorized(req)) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Unauthorized: sai hoặc thiếu CRON_SECRET' }));
    return;
  }

  try {
    const url = new URL(req.url ?? '/api/cron', 'http://localhost');
    const dryRunParam = url.searchParams.get('dryRun');
    const batchParam = url.searchParams.get('batch');

    const summary = await runCrawlCycle({
      dryRun: dryRunParam === '1' || dryRunParam === 'true' ? true : undefined,
      batchIndex: batchParam !== null ? Number(batchParam) : undefined,
      // Mặc định quét hết toàn bộ nguồn trong 1 lần chạy Vercel Hobby daily (0 = không cắt batch)
      sourcesPerBatch: process.env.SOURCES_PER_BATCH ? Number(process.env.SOURCES_PER_BATCH) : 0,
      timeBudgetMs: Number(process.env.RUN_TIME_BUDGET_MS || 52000),
    });

    res.statusCode = summary.lockAcquired ? 200 : 409;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify(
        {
          ok: summary.lockAcquired,
          ...summary,
          // Tránh trả payload quá lớn trong response cron
          events: summary.events.map((e) => ({
            type: e.type,
            title: e.job.title,
            sourceId: e.job.sourceId,
            url: e.job.url,
            changes: e.changes,
          })),
        },
        null,
        2
      )
    );
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
    );
  }
}
