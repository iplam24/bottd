import assert from 'node:assert/strict';
import test from 'node:test';
import { getTodayJobs, recordTodayJobs, runCrawlCycle } from '../src/engine/runner';
import {
  deriveTelegramWebhookSecret,
  FIXED_WEBHOOK_URL,
  safeCompareSecret,
  TELEGRAM_BOT_COMMANDS,
} from '../src/notify/telegram';
import { handleTelegramUpdate, runRemoteSetup } from '../src/notify/webhook';
import { MemoryStore, UpstashRedisStore } from '../src/storage/stateStore';
import { AnalyzedJob, RunSummary, SourceConfig, StoredJobRecord } from '../src/types';

function createMockFetch(handler: (url: string, body: Record<string, unknown>) => { status?: number; json: unknown }) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, body });
    const res = handler(url, body);
    const status = res.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => res.json,
      text: async () => JSON.stringify(res.json),
    } as unknown as Response;
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test('Webhook secret: dẫn xuất HMAC ổn định và so sánh timing-safe', () => {
  const s1 = deriveTelegramWebhookSecret('test-cron-secret-123');
  const s2 = deriveTelegramWebhookSecret('test-cron-secret-123');
  const s3 = deriveTelegramWebhookSecret('other-secret');
  assert.equal(s1.length, 64);
  assert.equal(safeCompareSecret(s1, s2), true);
  assert.equal(safeCompareSecret(s1, s3), false);
});

test('Webhook: chỉ nhận chat riêng đúng TELEGRAM_CHAT_ID và chống trùng update_id', async () => {
  const store = new MemoryStore();
  const { fetchImpl, calls } = createMockFetch(() => ({
    json: { ok: true, result: { message_id: 101 } },
  }));
  const env = {
    TELEGRAM_BOT_TOKEN: 'mock-token',
    TELEGRAM_CHAT_ID: '123456',
  };

  // Nhóm chat -> từ chối
  const groupRes = await handleTelegramUpdate(
    {
      update_id: 1,
      message: { text: '/start', chat: { id: 123456, type: 'group' }, from: { id: 123456 } },
    },
    { env, store, fetchImpl }
  );
  assert.equal(groupRes.handled, false);
  assert.equal(groupRes.reason, 'not_private_chat');

  // Sai user ID -> từ chối
  const wrongUserRes = await handleTelegramUpdate(
    {
      update_id: 2,
      message: { text: '/start', chat: { id: 999999, type: 'private' }, from: { id: 999999 } },
    },
    { env, store, fetchImpl }
  );
  assert.equal(wrongUserRes.handled, false);
  assert.equal(wrongUserRes.reason, 'unauthorized_user');

  // Hợp lệ -> xử lý /start
  const okRes = await handleTelegramUpdate(
    {
      update_id: 3,
      message: { text: '/start', chat: { id: 123456, type: 'private' }, from: { id: 123456 } },
    },
    { env, store, fetchImpl }
  );
  assert.equal(okRes.handled, true);
  assert.equal(okRes.command, '/start');
  assert.equal(calls.length, 1);

  // Trùng update_id -> bỏ qua
  const dupRes = await handleTelegramUpdate(
    {
      update_id: 3,
      message: { text: '/start', chat: { id: 123456, type: 'private' }, from: { id: 123456 } },
    },
    { env, store, fetchImpl }
  );
  assert.equal(dupRes.handled, false);
  assert.equal(dupRes.reason, 'duplicate_update');
  assert.equal(calls.length, 1);
});

test('Webhook commands: /scan (kể cả 0 tin + chống spam), /today, /status, /sources, /test', async () => {
  const store = new MemoryStore();
  const sentTexts: string[] = [];
  const { fetchImpl } = createMockFetch((_url, body) => {
    if (typeof body.text === 'string') sentTexts.push(body.text);
    return { json: { ok: true, result: { message_id: sentTexts.length } } };
  });
  const env = {
    TELEGRAM_BOT_TOKEN: 'mock-token',
    TELEGRAM_CHAT_ID: '123456',
    SCAN_COOLDOWN_SECONDS: '60',
  };
  const fixedNow = () => new Date('2026-05-10T02:00:00.000Z'); // 09:00 giờ VN ngày 10/05/2026

  // 1. /scan với 0 tin -> báo đang quét + tổng kết 0 tin
  const mockSummary: RunSummary = {
    startedAt: '2026-05-10T01:59:50.000Z',
    finishedAt: '2026-05-10T02:00:00.000Z',
    durationMs: 10000,
    dryRun: false,
    bootstrapped: false,
    lockAcquired: true,
    storageBackend: 'memory',
    batchIndex: 0,
    totalBatches: 1,
    sourcesAttempted: 10,
    sourcesSucceeded: 9,
    sourcesFailed: 1,
    newJobs: 0,
    updatedJobs: 0,
    deliveredJobs: 0,
    filteredOutJobs: 0,
    failedDeliveryJobs: 0,
    telegramSent: false,
    telegramChunks: 0,
    sourceResults: [],
    events: [],
  };
  await handleTelegramUpdate(
    {
      update_id: 10,
      message: { text: '/scan', chat: { id: 123456, type: 'private' }, from: { id: 123456 } },
    },
    {
      env,
      store,
      fetchImpl,
      now: fixedNow,
      runCrawl: async () => mockSummary,
    }
  );
  assert.equal(sentTexts.length, 2);
  assert.ok(sentTexts[0].includes('Đang quét'));
  assert.ok(sentTexts[1].includes('Tin mới đã gửi: <b>0</b>'));

  // 2. /scan lần 2 trong cooldown -> chặn spam
  const spamRes = await handleTelegramUpdate(
    {
      update_id: 11,
      message: { text: '/scan', chat: { id: 123456, type: 'private' }, from: { id: 123456 } },
    },
    { env, store, fetchImpl, now: fixedNow, runCrawl: async () => mockSummary }
  );
  assert.equal(spamRes.reason, 'cooldown');
  assert.ok(sentTexts[2].includes('Vui lòng đợi'));

  // 3. /today đọc danh sách việc hôm nay theo Asia/Ho_Chi_Minh có link trực tiếp
  const sampleJob: AnalyzedJob = {
    id: 'job-1',
    sourceId: 'bvdk-namdinh',
    sourceName: 'BV Đa khoa Nam Định',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    title: 'Tuyển dụng Kỹ sư CNTT',
    url: 'https://benhviendakhoanamdinh.vn/tuyen-dung-cntt-2026',
    canonicalUrl: 'https://benhviendakhoanamdinh.vn/tuyen-dung-cntt-2026',
    location: 'Nam Định',
    pdfUrls: [],
    matchedKeywords: ['CNTT'],
    matchedLocations: ['Nam Định'],
    score: 8,
    contentHash: 'hash1',
  };
  await recordTodayJobs(store, [{ type: 'new', job: sampleJob }], fixedNow());
  await handleTelegramUpdate(
    {
      update_id: 12,
      message: { text: '/today', chat: { id: 123456, type: 'private' }, from: { id: 123456 } },
    },
    { env, store, fetchImpl, now: fixedNow }
  );
  assert.ok(sentTexts[3].includes('10/05/2026'));
  assert.ok(sentTexts[3].includes('https://benhviendakhoanamdinh.vn/tuyen-dung-cntt-2026'));

  // 4. /status, /sources, /test
  await store.setMeta(
    'last_run_status',
    JSON.stringify({
      trigger: 'cron',
      startedAt: '2026-05-10T01:00:00.000Z',
      finishedAt: '2026-05-10T01:00:30.000Z',
      durationMs: 30000,
      storageBackend: 'memory',
      sourcesAttempted: 17,
      sourcesSucceeded: 16,
      sourcesFailed: 1,
      newJobs: 1,
      updatedJobs: 0,
      telegramSent: true,
    })
  );
  await handleTelegramUpdate(
    { update_id: 13, message: { text: '/status', chat: { id: 123456, type: 'private' }, from: { id: 123456 } } },
    { env, store, fetchImpl, now: fixedNow }
  );
  assert.ok(sentTexts[4].includes('16/17'));

  await handleTelegramUpdate(
    { update_id: 14, message: { text: '/sources', chat: { id: 123456, type: 'private' }, from: { id: 123456 } } },
    { env, store, fetchImpl, now: fixedNow }
  );
  assert.ok(sentTexts[5].includes('DANH SÁCH NGUỒN'));

  await handleTelegramUpdate(
    { update_id: 15, message: { text: '/test', chat: { id: 123456, type: 'private' }, from: { id: 123456 } } },
    { env, store, fetchImpl, now: fixedNow }
  );
  assert.ok(sentTexts[6].includes('KIỂM TRA HỆ THỐNG'));
  assert.ok(sentTexts[6].includes('OK'));
});

test('Remote setup: chỉ production, chạy 1 lần, kiểm tra đầy đủ và không lộ token khi lỗi', async () => {
  const store = new MemoryStore();

  // Không phải production -> 403
  const nonProd = await runRemoteSetup({
    env: { VERCEL_ENV: 'preview', TELEGRAM_BOT_TOKEN: 'secret-tok', TELEGRAM_CHAT_ID: '123', CRON_SECRET: 'cron' },
    store,
  });
  assert.equal(nonProd.statusCode, 403);
  assert.equal(nonProd.body.ok, false);

  // Production thành công
  const { fetchImpl, calls } = createMockFetch((url) => {
    if (url.endsWith('/getWebhookInfo')) {
      return { json: { ok: true, result: { url: FIXED_WEBHOOK_URL } } };
    }
    if (url.endsWith('/getMyCommands')) {
      return { json: { ok: true, result: TELEGRAM_BOT_COMMANDS } };
    }
    if (url.endsWith('/getChatMenuButton')) {
      return { json: { ok: true, result: { type: 'commands' } } };
    }
    if (url.endsWith('/sendMessage')) {
      return { json: { ok: true, result: { message_id: 777 } } };
    }
    return { json: { ok: true, result: true } };
  });

  const prodEnv = {
    VERCEL_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'super-secret-bot-token',
    TELEGRAM_CHAT_ID: '123456',
    CRON_SECRET: 'super-secret-cron',
  };

  const okRes = await runRemoteSetup({ env: prodEnv, store, fetchImpl });
  assert.equal(okRes.statusCode, 200);
  assert.deepEqual(okRes.body, {
    ok: true,
    webhookSet: true,
    commandsSet: true,
    menuButtonSet: true,
    messageId: 777,
  });

  // Kiểm tra setWebhook dùng URL cố định và drop_pending_updates: false
  const setWhCall = calls.find((c) => c.url.endsWith('/setWebhook'));
  assert.ok(setWhCall);
  assert.equal(setWhCall.body.url, FIXED_WEBHOOK_URL);
  assert.equal(setWhCall.body.drop_pending_updates, false);
  assert.equal(setWhCall.body.secret_token, deriveTelegramWebhookSecret('super-secret-cron'));

  // Gọi lần 2 -> alreadyCompleted, không gọi Telegram nữa
  const callsBefore = calls.length;
  const secondRes = await runRemoteSetup({ env: prodEnv, store, fetchImpl });
  assert.equal(secondRes.statusCode, 200);
  assert.equal(secondRes.body.alreadyCompleted, true);
  assert.equal(calls.length, callsBefore);

  // Lỗi ở setWebhook -> không lộ token
  const errStore = new MemoryStore();
  const { fetchImpl: failFetch } = createMockFetch(() => ({
    status: 401,
    json: { ok: false, error_code: 401, description: 'Unauthorized' },
  }));
  const failRes = await runRemoteSetup({ env: prodEnv, store: errStore, fetchImpl: failFetch });
  assert.equal(failRes.statusCode, 502);
  assert.equal(failRes.body.step, 'setWebhook');
  assert.equal(JSON.stringify(failRes.body).includes('super-secret-bot-token'), false);
});

function createUpstashRestMock() {
  const kv = new Map<string, string>();
  const redisFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const args = JSON.parse(String(init?.body ?? '[]')) as Array<string | number>;
    const cmd = String(args[0] ?? '').toUpperCase();
    let result: unknown = null;

    if (cmd === 'SET') {
      const key = String(args[1]);
      const val = String(args[2]);
      const hasNx = args.some((a) => String(a).toUpperCase() === 'NX');
      if (hasNx && kv.has(key)) {
        result = null;
      } else {
        kv.set(key, val);
        result = 'OK';
      }
    } else if (cmd === 'GET') {
      const key = String(args[1]);
      result = kv.has(key) ? kv.get(key)! : null;
    } else if (cmd === 'DEL') {
      const key = String(args[1]);
      result = kv.delete(key) ? 1 : 0;
    } else if (cmd === 'SCAN') {
      const matchIdx = args.findIndex((a) => String(a).toUpperCase() === 'MATCH');
      const pattern = matchIdx >= 0 ? String(args[matchIdx + 1]) : '*';
      const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
      const matched = Array.from(kv.keys()).filter((k) => k.startsWith(prefix));
      result = ['0', matched];
    } else if (cmd === 'MGET') {
      const keys = args.slice(1).map(String);
      result = keys.map((k) => (kv.has(k) ? kv.get(k)! : null));
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({ result }),
      text: async () => JSON.stringify({ result }),
    } as unknown as Response;
  }) as typeof fetch;

  return { kv, redisFetch };
}

test('Regression: /scan 4 tin qua Upstash Redis REST thật -> Telegram mock -> /today request độc lập & xử lý gửi thất bại', async () => {
  const { kv, redisFetch } = createUpstashRestMock();
  const fixedNow = () => new Date('2026-05-10T02:00:00.000Z'); // 09:00 giờ VN ngày 10/05/2026

  const fakeSource: SourceConfig = {
    id: 'bvdk-namdinh',
    name: 'Bệnh viện Đa khoa tỉnh Nam Định',
    url: 'https://benhviendakhoanamdinh.vn/',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    isRecruitmentSource: true,
    parser: 'html_list',
    fetchDetails: false,
  };

  const fakeHtml = `
    <ul>
      <li><a href="/tuyen-dung-ky-su-cntt-1">Tuyển dụng Kỹ sư Công nghệ thông tin HIS #1</a></li>
      <li><a href="/tuyen-dung-it-helpdesk-2">Tuyển dụng Nhân viên IT Helpdesk Bệnh viện #2</a></li>
      <li><a href="/tuyen-dung-quan-tri-mang-3">Tuyển dụng Chuyên viên Quản trị mạng LAN #3</a></li>
      <li><a href="/tuyen-dung-lap-trinh-vien-4">Tuyển dụng Lập trình viên phần mềm y tế #4</a></li>
    </ul>
  `;

  // Mock global fetch cho nguồn HTML trong runCrawlCycle
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://benhviendakhoanamdinh.vn/')) {
      return {
        ok: true,
        status: 200,
        url,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        text: async () => fakeHtml,
      } as unknown as Response;
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;

  try {
    const env = {
      TELEGRAM_BOT_TOKEN: 'mock-token',
      TELEGRAM_CHAT_ID: '123456',
      SCAN_COOLDOWN_SECONDS: '60',
    };

    // --- Kịch bản 1: Gửi Telegram THẤT BẠI (HTTP 500) ---
    // Yêu cầu: không đánh dấu seen (td:job:*), báo lỗi rõ, nhưng VẪN lưu /today (VN)
    const failSentTexts: string[] = [];
    const failTgFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      const text = body.text ?? '';
      // Chỉ cho tin trạng thái (/scan đang quét & tổng kết) đi qua, còn tin danh sách bài (📢) thì lỗi 500
      if (text.includes('📢 TUYỂN DỤNG IT')) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ ok: false, error_code: 500 }),
          text: async () => '{"ok":false,"error_code":500}',
        } as unknown as Response;
      }
      failSentTexts.push(text);
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: failSentTexts.length } }),
        text: async () => '{"ok":true}',
      } as unknown as Response;
    }) as typeof fetch;

    const storeReq1 = new UpstashRedisStore('https://mock-upstash.local', 'tok', { fetchImpl: redisFetch });
    await handleTelegramUpdate(
      { update_id: 1001, message: { text: '/scan', chat: { id: 123456, type: 'private' }, from: { id: 123456 } } },
      {
        env,
        store: storeReq1,
        fetchImpl: failTgFetch,
        now: fixedNow,
        runCrawl: (opts) => runCrawlCycle({ ...opts, sources: [fakeSource] }),
      }
    );

    // Không có td:job:* nào bị đánh dấu seen khi gửi lỗi
    const seenKeysAfterFail = Array.from(kv.keys()).filter((k) => k.startsWith('td:job:'));
    assert.equal(seenKeysAfterFail.length, 0);
    // Tin tổng kết báo rõ gửi lỗi 4 tin, KHÔNG nói "Đã gửi chi tiết"
    const failSummaryMsg = failSentTexts[failSentTexts.length - 1];
    assert.ok(failSummaryMsg.includes('Tin mới đã gửi: <b>0</b>'));
    assert.ok(failSummaryMsg.includes('Không gửi được <b>4</b> tin'));
    assert.equal(failSummaryMsg.includes('Đã gửi chi tiết'), false);

    // /today ở request độc lập VẪN đọc đủ 4 tin đã lưu bền vững
    const storeReq2 = new UpstashRedisStore('https://mock-upstash.local', 'tok', { fetchImpl: redisFetch });
    const todayAfterFail = await getTodayJobs(storeReq2, fixedNow());
    assert.equal(todayAfterFail.jobs.length, 4);

    // --- Kịch bản 2: Gửi Telegram THÀNH CÔNG ở lần /scan tiếp theo (bỏ cooldown) ---
    kv.delete('td:lock:tg-scan-cooldown');
    const okSentTexts: string[] = [];
    const okTgFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      if (body.text) okSentTexts.push(body.text);
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: okSentTexts.length } }),
        text: async () => '{"ok":true}',
      } as unknown as Response;
    }) as typeof fetch;

    const storeReq3 = new UpstashRedisStore('https://mock-upstash.local', 'tok', { fetchImpl: redisFetch });
    await handleTelegramUpdate(
      { update_id: 1002, message: { text: '/scan', chat: { id: 123456, type: 'private' }, from: { id: 123456 } } },
      {
        env,
        store: storeReq3,
        fetchImpl: okTgFetch,
        now: fixedNow,
        runCrawl: (opts) => runCrawlCycle({ ...opts, sources: [fakeSource] }),
      }
    );

    // Đã gửi: [0] Đang quét, [1] Chi tiết 4 tin kèm link, [2] Tổng kết
    assert.equal(okSentTexts.length, 3);
    assert.ok(okSentTexts[1].includes('https://benhviendakhoanamdinh.vn/tuyen-dung-ky-su-cntt-1'));
    assert.ok(okSentTexts[1].includes('https://benhviendakhoanamdinh.vn/tuyen-dung-lap-trinh-vien-4'));
    assert.ok(okSentTexts[2].includes('Tin mới đã gửi: <b>4</b>'));
    assert.ok(okSentTexts[2].includes('Đã gửi chi tiết'));

    // Đã đánh dấu seen đủ 4 tin trong Redis
    const seenKeysAfterOk = Array.from(kv.keys()).filter((k) => k.startsWith('td:job:'));
    assert.equal(seenKeysAfterOk.length, 4);

    // --- Kịch bản 3: /today request độc lập khi today_jobs bị trống nhưng td:job:* đã ghi nhầm hôm nay ---
    kv.delete('td:meta:today_jobs:2026-05-10');
    const todaySentTexts: string[] = [];
    const todayTgFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      if (body.text) todaySentTexts.push(body.text);
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 99 } }),
        text: async () => '{"ok":true}',
      } as unknown as Response;
    }) as typeof fetch;

    const storeReq4 = new UpstashRedisStore('https://mock-upstash.local', 'tok', { fetchImpl: redisFetch });
    await handleTelegramUpdate(
      { update_id: 1003, message: { text: '/today', chat: { id: 123456, type: 'private' }, from: { id: 123456 } } },
      { env, store: storeReq4, fetchImpl: todayTgFetch, now: fixedNow }
    );

    assert.equal(todaySentTexts.length, 1);
    assert.ok(todaySentTexts[0].includes('10/05/2026'));
    assert.ok(todaySentTexts[0].includes('4 tin'));
    assert.ok(todaySentTexts[0].includes('https://benhviendakhoanamdinh.vn/tuyen-dung-ky-su-cntt-1'));
    // Đã lưu lại today_jobs:2026-05-10 sau khi phục hồi
    assert.ok(kv.has('td:meta:today_jobs:2026-05-10'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
