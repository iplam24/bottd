import crypto from 'crypto';
import { JobChangeEvent, SourceCategory, SourceReliability } from '../types';
import { isValidApplyUrl, isValidDirectArticleUrl } from '../utils/text';

export const FIXED_WEBHOOK_URL = 'https://bottd-olive.vercel.app/api/webhook';

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export const TELEGRAM_BOT_COMMANDS: TelegramBotCommand[] = [
  { command: 'start', description: 'Giới thiệu bot và hướng dẫn lệnh' },
  { command: 'scan', description: 'Quét ngay tất cả nguồn tuyển dụng IT' },
  { command: 'today', description: 'Xem danh sách việc IT hôm nay' },
  { command: 'status', description: 'Xem trạng thái lần quét gần nhất' },
  { command: 'sources', description: 'Xem danh sách nguồn đang theo dõi' },
  { command: 'test', description: 'Kiểm tra kết nối Redis và bot Telegram' },
];

export function deriveTelegramWebhookSecret(cronSecret: string): string {
  return crypto
    .createHmac('sha256', cronSecret)
    .update('telegram-webhook-secret-v1')
    .digest('hex');
}

export function safeCompareSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  httpStatus?: number;
  errorCode?: string;
}

export async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
  timeoutMs = 8000,
  fetchImpl: typeof fetch = fetch
): Promise<TelegramApiResponse<T>> {
  const endpoint = `https://api.telegram.org/bot${botToken}/${method}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal: controller.signal,
    });
    const httpStatus = res.status;
    let parsed: { ok?: boolean; result?: T; error_code?: number } | null = null;
    try {
      parsed = (await res.json()) as { ok?: boolean; result?: T; error_code?: number };
    } catch {
      parsed = null;
    }
    if (!res.ok || !parsed?.ok) {
      return {
        ok: false,
        httpStatus,
        errorCode: parsed?.error_code ? `TG_${parsed.error_code}` : `HTTP_${httpStatus}`,
      };
    }
    return { ok: true, result: parsed.result, httpStatus };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelegramText(
  botToken: string,
  chatId: string,
  text: string,
  timeoutMs = 8000,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; messageId?: number; errorCode?: string }> {
  const res = await callTelegramApi<{ message_id?: number }>(
    botToken,
    'sendMessage',
    {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    },
    timeoutMs,
    fetchImpl
  );
  if (!res.ok) {
    return { ok: false, errorCode: res.errorCode };
  }
  return { ok: true, messageId: res.result?.message_id };
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function categoryBadge(cat: SourceCategory): string {
  switch (cat) {
    case 'hospital':
      return '🏥 Bệnh viện';
    case 'public_sector':
      return '🏛️ Nhà nước / Viên chức';
    case 'education':
      return '🎓 Trường học';
    case 'enterprise_kcn':
      return '🏭 Doanh nghiệp / KCN';
    case 'job_board':
      return '💼 Sàn việc làm';
    case 'search_social':
      return '🔎 Tìm kiếm / Công khai';
  }
}

function reliabilityBadge(rel: SourceReliability): string {
  switch (rel) {
    case 'high':
      return '🟢 Cao (Chính thức)';
    case 'medium':
      return '🟡 Trung bình';
    case 'low':
      return '🟠 Thấp (Công khai / Mạng XH)';
  }
}

export function formatTelegramMessages(events: JobChangeEvent[], maxLength = 3900): string[] {
  // Tuyệt đối chỉ gửi tin có link trực tiếp bài gốc hợp lệ
  const validEvents = events.filter((e) => isValidDirectArticleUrl(e.job.url));
  if (validEvents.length === 0) return [];

  // Sắp xếp ưu tiên: Bệnh viện / Viên chức (priority 1) lên đầu, sau đó theo score giảm dần
  const sorted = [...validEvents].sort((a, b) => {
    if (a.job.priority !== b.job.priority) return a.job.priority - b.job.priority;
    return b.job.score - a.job.score;
  });

  const newCount = sorted.filter((e) => e.type === 'new').length;
  const updCount = sorted.filter((e) => e.type === 'updated').length;

  const header =
    `<b>📢 TUYỂN DỤNG IT NAM ĐỊNH (CŨ) / NINH BÌNH (MỚI)</b>\n` +
    `🆕 Mới: <b>${newCount}</b> | 🔄 Cập nhật: <b>${updCount}</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━\n`;

  const blocks = sorted.map((ev, idx) => {
    const j = ev.job;
    const tag = ev.type === 'new' ? '🆕 <b>[MỚI]</b>' : '🔄 <b>[CẬP NHẬT]</b>';
    const lines: string[] = [
      `${idx + 1}. ${tag} <a href="${escapeHtml(j.url)}">${escapeHtml(j.title)}</a>`,
      `   • Nguồn: ${escapeHtml(j.sourceName)} (${categoryBadge(j.category)})`,
      `   • Độ tin cậy: ${reliabilityBadge(j.reliability)}`,
      `   • Bài gốc: <a href="${escapeHtml(j.url)}">Xem chi tiết</a>`,
      `   • Địa bàn: ${escapeHtml(j.location)}`,
    ];
    if (j.applyUrl && isValidApplyUrl(j.applyUrl, j.url)) {
      lines.push(`   • Ứng tuyển: <a href="${escapeHtml(j.applyUrl)}">Link ứng tuyển</a>`);
    }
    if (j.deadline) {
      lines.push(`   • Hạn nộp: <b>${escapeHtml(j.deadline)}</b>`);
    }
    if (j.salary) {
      lines.push(`   • Mức lương: ${escapeHtml(j.salary)}`);
    }
    if (j.matchedKeywords.length > 0) {
      lines.push(`   • Từ khóa: <code>${escapeHtml(j.matchedKeywords.slice(0, 5).join(', '))}</code>`);
    }
    if (ev.changes && ev.changes.length > 0) {
      lines.push(`   • Thay đổi: ${escapeHtml(ev.changes.join('; '))}`);
    }
    if (j.pdfUrls.length > 0) {
      const pdfLinks = j.pdfUrls
        .map((u, i) => `<a href="${escapeHtml(u)}">PDF #${i + 1}</a>`)
        .join(' | ');
      lines.push(`   • Tệp đính kèm: ${pdfLinks}`);
    }
    return lines.join('\n');
  });

  const chunks: string[] = [];
  let current = header;

  for (const block of blocks) {
    const candidate = `${current}\n${block}\n`;
    if (candidate.length > maxLength && current.length > header.length) {
      chunks.push(current.trim());
      current = `<b>📢 TUYỂN DỤNG IT (tiếp theo)</b>\n━━━━━━━━━━━━━━━━━━━━\n\n${block}\n`;
    } else {
      current = candidate;
    }
  }
  if (current.trim().length > 0) {
    chunks.push(current.trim());
  }

  return chunks;
}

export async function sendTelegramMessages(
  messages: string[],
  config: { botToken?: string; chatId?: string; dryRun: boolean; timeoutMs?: number }
): Promise<{ sent: boolean; chunks: number; error?: string }> {
  if (messages.length === 0) {
    return { sent: false, chunks: 0 };
  }
  if (config.dryRun) {
    return { sent: false, chunks: messages.length };
  }
  if (!config.botToken || !config.chatId) {
    return {
      sent: false,
      chunks: 0,
      error: 'Thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID',
    };
  }

  const endpoint = `https://api.telegram.org/bot${config.botToken}/sendMessage`;
  const timeoutMs = config.timeoutMs ?? 8000;

  for (const text of messages) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: config.chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text();
        return {
          sent: false,
          chunks: 0,
          error: `Telegram API HTTP ${res.status}: ${body.slice(0, 200)}`,
        };
      }
    } catch (err) {
      return {
        sent: false,
        chunks: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { sent: true, chunks: messages.length };
}
