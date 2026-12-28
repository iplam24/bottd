import {
  formatVietnamDateTime,
  getTodayJobs,
  runCrawlCycle,
  RunOptions,
} from '../engine/runner';
import { getConfiguredSources } from '../sources/registry';
import { createStateStore, StateStore } from '../storage/stateStore';
import { LastRunStatus, RunSummary } from '../types';
import {
  callTelegramApi,
  deriveTelegramWebhookSecret,
  escapeHtml,
  FIXED_WEBHOOK_URL,
  sendTelegramText,
  TELEGRAM_BOT_COMMANDS,
} from './telegram';

export interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    chat?: {
      id?: number | string;
      type?: string;
    };
    from?: {
      id?: number | string;
      is_bot?: boolean;
    };
  };
}

export interface WebhookDeps {
  env?: NodeJS.ProcessEnv;
  store?: StateStore;
  fetchImpl?: typeof fetch;
  runCrawl?: (options: RunOptions) => Promise<RunSummary>;
  now?: () => Date;
}

export interface WebhookHandleResult {
  handled: boolean;
  reason?: string;
  command?: string;
}

function parseCommand(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const firstToken = trimmed.split(/\s+/)[0];
  const base = firstToken.split('@')[0].toLowerCase();
  return base;
}

function formatStartMessage(): string {
  const lines = [
    '<b>👋 Xin chào! Tôi là Bot Săn Tuyển Dụng IT</b>',
    'Khu vực: <b>Nam Định (cũ) &amp; Ninh Bình (mới)</b> (ưu tiên bệnh viện, viên chức, KCN).',
    '',
    '<b>Các lệnh hỗ trợ:</b>',
    '• /start — Giới thiệu bot và hướng dẫn lệnh',
    '• /scan — Quét ngay tất cả nguồn tuyển dụng IT',
    '• /today — Xem danh sách việc IT hôm nay',
    '• /status — Xem trạng thái lần quét gần nhất',
    '• /sources — Xem danh sách nguồn đang theo dõi',
    '• /test — Kiểm tra kết nối Redis và bot Telegram',
  ];
  return lines.join('\n');
}

function formatSourcesMessage(env: NodeJS.ProcessEnv): string {
  const sources = getConfiguredSources(env);
  const lines: string[] = [
    `<b>📚 DANH SÁCH NGUỒN ĐANG THEO DÕI (${sources.length} nguồn)</b>`,
    '━━━━━━━━━━━━━━━━━━━━',
  ];
  sources.forEach((s, idx) => {
    const prio = `P${s.priority}`;
    lines.push(`${idx + 1}. [${prio}] <a href="${escapeHtml(s.url)}">${escapeHtml(s.name)}</a>`);
  });
  return lines.join('\n');
}

function formatTodayMessage(dateKey: string, jobs: Awaited<ReturnType<typeof getTodayJobs>>['jobs']): string {
  const [y, m, d] = dateKey.split('-');
  const displayDate = `${d}/${m}/${y}`;
  if (jobs.length === 0) {
    return `<b>📅 VIỆC LÀM IT HÔM NAY (${displayDate})</b>\nChưa ghi nhận tin tuyển dụng IT mới/cập nhật nào trong hôm nay.`;
  }

  const lines: string[] = [
    `<b>📅 VIỆC LÀM IT HÔM NAY (${displayDate}) — ${jobs.length} tin</b>`,
    '━━━━━━━━━━━━━━━━━━━━',
  ];
  jobs.slice(0, 25).forEach((j, idx) => {
    const tag = j.type === 'new' ? '🆕' : '🔄';
    const parts = [
      `${idx + 1}. ${tag} <a href="${escapeHtml(j.url)}">${escapeHtml(j.title)}</a>`,
      `   • Nguồn: ${escapeHtml(j.sourceName)} | Địa bàn: ${escapeHtml(j.location)}`,
    ];
    if (j.deadline) parts.push(`   • Hạn nộp: <b>${escapeHtml(j.deadline)}</b>`);
    if (j.salary) parts.push(`   • Mức lương: ${escapeHtml(j.salary)}`);
    lines.push(parts.join('\n'));
  });
  if (jobs.length > 25) {
    lines.push(`\n<i>...và ${jobs.length - 25} tin khác.</i>`);
  }
  return lines.join('\n');
}

function formatStatusMessage(rawStatus: string | null, backend: string): string {
  if (!rawStatus) {
    return (
      '<b>📊 TRẠNG THÁI BOT</b>\n' +
      `• Lưu trữ: <code>${escapeHtml(backend)}</code>\n` +
      '• Chưa có dữ liệu lần quét nào được ghi nhận.'
    );
  }
  try {
    const st = JSON.parse(rawStatus) as LastRunStatus;
    const triggerLabel =
      st.trigger === 'scan' ? 'Thủ công (/scan)' : st.trigger === 'cron' ? 'Tự động (Cron)' : 'Khác';
    const lines = [
      '<b>📊 TRẠNG THÁI LẦN QUÉT GẦN NHẤT</b>',
      `• Kiểu chạy: ${triggerLabel}`,
      `• Kết thúc: <b>${escapeHtml(formatVietnamDateTime(st.finishedAt))}</b> (VN)`,
      `• Thời gian: ${(st.durationMs / 1000).toFixed(1)}s`,
      `• Nguồn: <b>${st.sourcesSucceeded}/${st.sourcesAttempted}</b> thành công (lỗi: ${st.sourcesFailed})`,
      `• Đã gửi: 🆕 Mới: <b>${st.newJobs}</b> | 🔄 Cập nhật: <b>${st.updatedJobs}</b>`,
    ];
    if (st.failedDeliveryJobs && st.failedDeliveryJobs > 0) {
      lines.push(`• ⚠️ Gửi Telegram lỗi: <b>${st.failedDeliveryJobs}</b> tin${st.telegramError ? ` (${escapeHtml(st.telegramError)})` : ''}`);
    }
    if (st.filteredOutJobs && st.filteredOutJobs > 0) {
      lines.push(`• Link bị lọc (không phải bài gốc): <b>${st.filteredOutJobs}</b>`);
    }
    lines.push(`• Lưu trữ: <code>${escapeHtml(st.storageBackend)}</code>`);
    return lines.join('\n');
  } catch {
    return '<b>📊 TRẠNG THÁI BOT</b>\nKhông đọc được dữ liệu trạng thái gần nhất.';
  }
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  deps: WebhookDeps = {}
): Promise<WebhookHandleResult> {
  const env = deps.env ?? process.env;
  const botToken = env.TELEGRAM_BOT_TOKEN;
  const allowedChatId = env.TELEGRAM_CHAT_ID?.trim();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());

  if (!botToken || !allowedChatId) {
    return { handled: false, reason: 'missing_telegram_config' };
  }

  const msg = update.message;
  if (!msg || !msg.chat || !msg.from || typeof msg.text !== 'string') {
    return { handled: false, reason: 'ignored_update_type' };
  }

  // Chỉ cho phép chat riêng và đúng user ID TELEGRAM_CHAT_ID
  if (msg.chat.type !== 'private') {
    return { handled: false, reason: 'not_private_chat' };
  }
  if (String(msg.chat.id) !== allowedChatId || String(msg.from.id) !== allowedChatId) {
    return { handled: false, reason: 'unauthorized_user' };
  }

  const command = parseCommand(msg.text);
  if (!command) {
    return { handled: false, reason: 'not_a_command' };
  }

  const store = deps.store ?? createStateStore(env);
  const ownsStore = !deps.store;

  try {
    // Chống trùng update_id bằng Redis / StateStore
    if (typeof update.update_id === 'number') {
      const dedupeToken = await store.acquireLock(`tg-update:${update.update_id}`, 86400);
      if (!dedupeToken) {
        return { handled: false, reason: 'duplicate_update', command };
      }
    }

    const reply = (html: string) => sendTelegramText(botToken, allowedChatId, html, 8000, fetchImpl);

    switch (command) {
      case '/start': {
        await reply(formatStartMessage());
        return { handled: true, command };
      }

      case '/sources': {
        await reply(formatSourcesMessage(env));
        return { handled: true, command };
      }

      case '/today': {
        const { dateKey, jobs } = await getTodayJobs(store, now());
        await reply(formatTodayMessage(dateKey, jobs));
        return { handled: true, command };
      }

      case '/status': {
        const rawStatus = await store.getMeta('last_run_status');
        await reply(formatStatusMessage(rawStatus, store.backend));
        return { handled: true, command };
      }

      case '/test': {
        const startMs = Date.now();
        const probeVal = `ok:${now().toISOString()}`;
        let redisOk = false;
        try {
          await store.setMeta('tg_test_probe', probeVal);
          const readBack = await store.getMeta('tg_test_probe');
          redisOk = readBack === probeVal;
        } catch {
          redisOk = false;
        }
        const latencyMs = Date.now() - startMs;
        const testMsg = [
          '<b>✅ KIỂM TRA HỆ THỐNG</b>',
          `• Telegram Bot: <b>OK</b>`,
          `• Lưu trữ (<code>${escapeHtml(store.backend)}</code>): <b>${redisOk ? 'OK' : 'LỖI'}</b> (${latencyMs}ms)`,
          `• Giờ VN: ${escapeHtml(formatVietnamDateTime(now().toISOString()))}`,
        ].join('\n');
        await reply(testMsg);
        return { handled: true, command };
      }

      case '/scan': {
        const cooldownSeconds = Number(env.SCAN_COOLDOWN_SECONDS || 60);
        const cooldownToken = await store.acquireLock('tg-scan-cooldown', cooldownSeconds);
        if (!cooldownToken) {
          await reply(
            `⏳ Bạn vừa yêu cầu quét gần đây. Vui lòng đợi khoảng <b>${cooldownSeconds} giây</b> rồi thử lại.`
          );
          return { handled: true, command, reason: 'cooldown' };
        }

        await reply('⏳ Đang quét tất cả nguồn tuyển dụng IT Nam Định (cũ) / Ninh Bình (mới)...');

        const runCrawlFn = deps.runCrawl ?? runCrawlCycle;
        const summary = await runCrawlFn({
          dryRun: false,
          trigger: 'scan',
          bootstrapSilent: false,
          sourcesPerBatch: 0,
          timeBudgetMs: Number(env.SCAN_TIME_BUDGET_MS || 42000),
          store,
          env,
          fetchImpl,
          now,
        });

        if (!summary.lockAcquired) {
          await reply('⚠️ Hiện đang có một tiến trình quét khác chạy song song. Vui lòng thử lại sau ít phút.');
          return { handled: true, command, reason: 'crawl_locked' };
        }

        const deliveredCount = summary.deliveredJobs;
        const failedDeliveryCount = summary.failedDeliveryJobs;
        const filteredOutCount = summary.filteredOutJobs;

        const summaryLines = [
          '<b>✅ HOÀN TẤT QUÉT TUYỂN DỤNG IT</b>',
          `• Nguồn: <b>${summary.sourcesSucceeded}/${summary.sourcesAttempted}</b> thành công (lỗi: ${summary.sourcesFailed})`,
          `• Tin mới đã gửi: <b>${summary.newJobs}</b> | Cập nhật đã gửi: <b>${summary.updatedJobs}</b>`,
        ];

        if (deliveredCount > 0 && failedDeliveryCount === 0) {
          summaryLines.push('• Đã gửi chi tiết các tin tuyển dụng kèm link ở trên.');
        } else if (deliveredCount > 0 && failedDeliveryCount > 0) {
          summaryLines.push(
            `• ⚠️ Đã gửi <b>${deliveredCount}</b> tin, nhưng <b>${failedDeliveryCount}</b> tin gửi Telegram thất bại${summary.telegramError ? ` (${escapeHtml(summary.telegramError)})` : ''}. Tin lỗi đã lưu vào /today và sẽ thử gửi lại ở lần quét sau.`
          );
        } else if (failedDeliveryCount > 0) {
          summaryLines.push(
            `• ❌ Không gửi được <b>${failedDeliveryCount}</b> tin qua Telegram${summary.telegramError ? ` (${escapeHtml(summary.telegramError)})` : ''}. Tin đã lưu vào /today và chưa đánh dấu đã gửi.`
          );
        } else {
          summaryLines.push('• Chưa phát hiện tin tuyển dụng IT mới hoặc thay đổi nào.');
        }

        if (filteredOutCount > 0) {
          summaryLines.push(`• Link bị lọc (không phải bài gốc trực tiếp): <b>${filteredOutCount}</b>`);
        }

        summaryLines.push(`• Thời gian quét: ${(summary.durationMs / 1000).toFixed(1)}s`);
        await reply(summaryLines.join('\n'));
        return { handled: true, command };
      }

      default:
        return { handled: false, reason: 'unknown_command', command };
    }
  } finally {
    if (ownsStore && store.close) {
      await store.close();
    }
  }
}

export interface SetupResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export async function runRemoteSetup(deps: WebhookDeps = {}): Promise<SetupResult> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;

  if (env.VERCEL_ENV !== 'production') {
    return {
      statusCode: 403,
      body: { ok: false, step: 'env_check', error: 'production_only' },
    };
  }

  const botToken = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  const cronSecret = env.CRON_SECRET;

  if (!botToken || !chatId || !cronSecret) {
    return {
      statusCode: 500,
      body: { ok: false, step: 'config_check', error: 'missing_required_env' },
    };
  }

  const store = deps.store ?? createStateStore(env);
  const ownsStore = !deps.store;
  const lockKey = 'setup-once-v1';
  let lockToken: string | null = null;

  try {
    const alreadyDone = await store.getMeta('setup_completed_v1');
    if (alreadyDone === '1') {
      return {
        statusCode: 200,
        body: { ok: true, alreadyCompleted: true },
      };
    }

    lockToken = await store.acquireLock(lockKey, 300);
    if (!lockToken) {
      return {
        statusCode: 409,
        body: { ok: false, step: 'lock', error: 'setup_in_progress' },
      };
    }

    // Re-check sau khi giữ khóa
    if ((await store.getMeta('setup_completed_v1')) === '1') {
      return {
        statusCode: 200,
        body: { ok: true, alreadyCompleted: true },
      };
    }

    const secretToken = deriveTelegramWebhookSecret(cronSecret);

    // 1. setWebhook (cố định URL, không drop pending updates)
    const setWh = await callTelegramApi(
      botToken,
      'setWebhook',
      {
        url: FIXED_WEBHOOK_URL,
        secret_token: secretToken,
        drop_pending_updates: false,
      },
      8000,
      fetchImpl
    );
    if (!setWh.ok) {
      return {
        statusCode: 502,
        body: { ok: false, step: 'setWebhook', error: setWh.errorCode ?? 'FAILED' },
      };
    }

    // 2. setMyCommands (6 lệnh tiếng Việt)
    const setCmd = await callTelegramApi(
      botToken,
      'setMyCommands',
      { commands: TELEGRAM_BOT_COMMANDS },
      8000,
      fetchImpl
    );
    if (!setCmd.ok) {
      return {
        statusCode: 502,
        body: { ok: false, step: 'setMyCommands', error: setCmd.errorCode ?? 'FAILED' },
      };
    }

    // 3. setChatMenuButton (type: commands cho chat cấu hình sẵn)
    const setMenu = await callTelegramApi(
      botToken,
      'setChatMenuButton',
      {
        chat_id: chatId,
        menu_button: { type: 'commands' },
      },
      8000,
      fetchImpl
    );
    if (!setMenu.ok) {
      return {
        statusCode: 502,
        body: { ok: false, step: 'setChatMenuButton', error: setMenu.errorCode ?? 'FAILED' },
      };
    }

    // 4. Kiểm tra getWebhookInfo
    const whInfo = await callTelegramApi<{ url?: string }>(
      botToken,
      'getWebhookInfo',
      {},
      8000,
      fetchImpl
    );
    if (!whInfo.ok || whInfo.result?.url !== FIXED_WEBHOOK_URL) {
      return {
        statusCode: 502,
        body: {
          ok: false,
          step: 'getWebhookInfo',
          error: whInfo.ok ? 'WEBHOOK_URL_MISMATCH' : (whInfo.errorCode ?? 'FAILED'),
        },
      };
    }

    // 5. Kiểm tra getMyCommands
    const myCmds = await callTelegramApi<Array<{ command: string }>>(
      botToken,
      'getMyCommands',
      {},
      8000,
      fetchImpl
    );
    if (!myCmds.ok || !Array.isArray(myCmds.result) || myCmds.result.length < TELEGRAM_BOT_COMMANDS.length) {
      return {
        statusCode: 502,
        body: {
          ok: false,
          step: 'getMyCommands',
          error: myCmds.ok ? 'COMMANDS_MISMATCH' : (myCmds.errorCode ?? 'FAILED'),
        },
      };
    }

    // 6. Kiểm tra getChatMenuButton
    const menuInfo = await callTelegramApi<{ type?: string }>(
      botToken,
      'getChatMenuButton',
      { chat_id: chatId },
      8000,
      fetchImpl
    );
    if (!menuInfo.ok || menuInfo.result?.type !== 'commands') {
      return {
        statusCode: 502,
        body: {
          ok: false,
          step: 'getChatMenuButton',
          error: menuInfo.ok ? 'MENU_BUTTON_MISMATCH' : (menuInfo.errorCode ?? 'FAILED'),
        },
      };
    }

    // 7. Gửi đúng 1 tin test tới TELEGRAM_CHAT_ID cấu hình sẵn
    const sendRes = await sendTelegramText(
      botToken,
      chatId,
      '✅ Bot Tuyển Dụng IT đã kích hoạt webhook và menu 6 lệnh thành công. Bấm nút Menu hoặc gửi /start để bắt đầu.',
      8000,
      fetchImpl
    );
    if (!sendRes.ok || typeof sendRes.messageId !== 'number') {
      return {
        statusCode: 502,
        body: { ok: false, step: 'sendTestMessage', error: sendRes.errorCode ?? 'FAILED' },
      };
    }

    // 8. Đánh dấu hoàn tất bền vững
    await store.setMeta('setup_completed_v1', '1');

    return {
      statusCode: 200,
      body: {
        ok: true,
        webhookSet: true,
        commandsSet: true,
        menuButtonSet: true,
        messageId: sendRes.messageId,
      },
    };
  } catch {
    return {
      statusCode: 500,
      body: { ok: false, step: 'internal', error: 'INTERNAL_ERROR' },
    };
  } finally {
    if (lockToken) {
      try {
        await store.releaseLock(lockKey, lockToken);
      } catch {
        // ignore release error
      }
    }
    if (ownsStore && store.close) {
      await store.close();
    }
  }
}
