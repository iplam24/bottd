import type { IncomingMessage, ServerResponse } from 'http';
import { safeCompareSecret } from '../src/notify/telegram';
import { runRemoteSetup } from '../src/notify/webhook';

function isAuthorized(req: IncomingMessage): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (safeCompareSecret(token, secret)) return true;
  }

  return false;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (!isAuthorized(req)) {
    res.statusCode = 401;
    res.end(JSON.stringify({ ok: false, step: 'auth_check', error: 'UNAUTHORIZED' }));
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, step: 'method_check', error: 'METHOD_NOT_ALLOWED' }));
    return;
  }

  const parsedUrl = new URL(req.url ?? '/api/setup', 'http://localhost');
  if (parsedUrl.searchParams.toString().length > 0) {
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, step: 'request_check', error: 'NO_PARAMS_ALLOWED' }));
    return;
  }

  const result = await runRemoteSetup();
  res.statusCode = result.statusCode;
  res.end(JSON.stringify(result.body));
}
