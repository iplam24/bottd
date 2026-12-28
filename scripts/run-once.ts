import { runCrawlCycle } from '../src/engine/runner';

/**
 * Chế độ chạy trực tiếp (ví dụ trên GitHub Actions không cần Vercel).
 * Dùng chung DB free tier (Upstash Redis REST hoặc PostgreSQL) nếu cấu hình biến môi trường.
 */
async function main(): Promise<void> {
  const dryRun = process.env.DRY_RUN === 'true';
  const timeBudgetMs = Number(process.env.RUN_TIME_BUDGET_MS || 180000);
  const sourcesPerBatch = Number(process.env.SOURCES_PER_BATCH ?? 0);

  const summary = await runCrawlCycle({
    dryRun,
    timeBudgetMs,
    sourcesPerBatch,
  });

  console.log(
    JSON.stringify(
      {
        startedAt: summary.startedAt,
        finishedAt: summary.finishedAt,
        durationMs: summary.durationMs,
        dryRun: summary.dryRun,
        bootstrapped: summary.bootstrapped,
        lockAcquired: summary.lockAcquired,
        storageBackend: summary.storageBackend,
        batchIndex: summary.batchIndex,
        totalBatches: summary.totalBatches,
        sourcesAttempted: summary.sourcesAttempted,
        sourcesSucceeded: summary.sourcesSucceeded,
        sourcesFailed: summary.sourcesFailed,
        newJobs: summary.newJobs,
        updatedJobs: summary.updatedJobs,
        telegramSent: summary.telegramSent,
        telegramChunks: summary.telegramChunks,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('Lỗi chạy trực tiếp:', err);
  process.exit(1);
});
