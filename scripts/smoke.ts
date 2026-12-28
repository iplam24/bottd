import { runCrawlCycle } from '../src/engine/runner';
import { formatTelegramMessages } from '../src/notify/telegram';
import { getConfiguredSources } from '../src/sources/registry';
import { MemoryStore } from '../src/storage/stateStore';

async function main(): Promise<void> {
  const allSources = getConfiguredSources(process.env);
  // Kiểm chứng HTTP thật các nguồn trọng điểm (bao gồm Mắt HN-NĐ, Tuyển dụng NĐ, BVĐK NĐ, ...)
  const targetIds = new Set([
    'bvdk-namdinh',
    'mathanoi-namdinh',
    'tuyendung-namdinh',
    'vieclam-namdinh',
    'topcv-namdinh-it',
    'topcv-ninhbinh-it',
    'gnews-it-namdinh',
    'gnews-fb-public-namdinh',
  ]);
  const prioritySources = allSources.filter(
    (s) => targetIds.has(s.id) || s.id.startsWith('fb-public-rss-')
  );

  console.log('=== SMOKE TEST DRY-RUN (KHÔNG GỬI TELEGRAM) ===');
  console.log(`Số nguồn kiểm chứng: ${prioritySources.length}`);

  const summary = await runCrawlCycle({
    dryRun: true,
    bootstrapSilent: false,
    sources: prioritySources,
    sourcesPerBatch: prioritySources.length,
    maxDetailPerSource: 2,
    timeBudgetMs: 45000,
    fetchTimeoutMs: 8000,
    store: new MemoryStore(),
  });

  console.log('\n--- KẾT QUẢ KIỂM CHỨNG HTTP TỪNG NGUỒN ---');
  for (const r of summary.sourceResults) {
    const statusLabel = r.ok ? `OK (HTTP ${r.httpStatus})` : `LỖI (${r.error ?? r.httpStatus})`;
    console.log(
      `- [${r.sourceId}] ${r.sourceName} | ${statusLabel} | Link chi tiết hợp lệ: ${r.candidatesFound} | Khớp IT: ${r.itMatched} | PDF: ${r.pdfParsed} | ${r.durationMs}ms`
    );
  }

  console.log('\n--- TỔNG HỢP ---');
  console.log(`Thời gian chạy: ${summary.durationMs}ms`);
  console.log(`Nguồn thành công: ${summary.sourcesSucceeded}/${summary.sourcesAttempted}`);
  console.log(`Tin IT mới phát hiện (dry-run): ${summary.newJobs}`);
  console.log(`Đã gửi Telegram thật: ${summary.telegramSent} (bắt buộc false)`);

  if (summary.events.length > 0) {
    console.log('\n--- CHI TIẾT TIN KHỚP IT (TIÊU ĐỀ & URL THẬT) ---');
    for (const [idx, ev] of summary.events.entries()) {
      console.log(
        `${idx + 1}. [${ev.job.sourceId}] ${ev.job.title}\n   URL: ${ev.job.url}\n   Keywords: ${ev.job.matchedKeywords.join(', ')} | Location: ${ev.job.location}`
      );
    }
    const preview = formatTelegramMessages(summary.events);
    console.log('\n--- XEM TRƯỚC TIN NHẮN TELEGRAM (KHÔNG GỬI) ---');
    console.log(preview[0].slice(0, 1000));
  }

  if (summary.telegramSent) {
    console.error('LỖI: Smoke test dry-run không được gửi Telegram thật!');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Smoke test lỗi:', err);
  process.exit(1);
});
