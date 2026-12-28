import type { IncomingMessage, ServerResponse } from 'http';
import { runRemoteSetup } from '../src/notify/webhook';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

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
