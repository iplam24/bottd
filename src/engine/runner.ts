import { evaluateItJob } from '../filter/itFilter';
import {
  buildTelegramDeliveryBatches,
  sendTelegramDeliveryBatches,
} from '../notify/telegram';
import { getConfiguredSources, SOURCES } from '../sources/registry';
import {
  enrichCandidateDetail,
  parseHtmlList,
  parseRssFeed,
  parseTopCvHtml,
} from '../sources/scraper';
import { createStateStore, StateStore } from '../storage/stateStore';
import {
  AnalyzedJob,
  JobChangeEvent,
  LastRunStatus,
  RawJobCandidate,
  RunSummary,
  SourceConfig,
  SourceRunResult,
  StoredJobRecord,
  TodayJobEntry,
} from '../types';
import { fetchWithTimeout } from '../utils/http';
import { canonicalizeUrl, isValidDirectArticleUrl, parseDateSafe } from '../utils/text';
import { buildContentHash, buildJobId, detectJobChange } from './diff';

export interface RunOptions {
  dryRun?: boolean;
  trigger?: 'cron' | 'scan' | 'manual';
  batchIndex?: number;
  sourcesPerBatch?: number;
  maxDetailPerSource?: number;
  timeBudgetMs?: number;
  fetchTimeoutMs?: number;
  maxJobAgeDays?: number;
  bootstrapSilent?: boolean;
  lockTtlSeconds?: number;
  sources?: SourceConfig[];
  store?: StateStore;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function getVietnamDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function formatVietnamDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(dt);
}

export async function recordTodayJobs(
  store: StateStore,
  events: JobChangeEvent[],
  nowDate: Date = new Date()
): Promise<void> {
  const validEvents = events.filter((e) => isValidDirectArticleUrl(e.job.url));
  if (validEvents.length === 0) return;

  const dateKey = getVietnamDateKey(nowDate);
  const metaKey = `today_jobs:${dateKey}`;
  let existing: TodayJobEntry[] = [];
  const raw = await store.getMeta(metaKey);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        existing = parsed as TodayJobEntry[];
      }
    } catch {
      existing = [];
    }
  }

  const byId = new Map<string, TodayJobEntry>();
  for (const item of existing) {
    if (item && item.id) {
      byId.set(item.id, item);
    }
  }

  const seenAt = nowDate.toISOString();
  for (const ev of validEvents) {
    byId.set(ev.job.id, {
      id: ev.job.id,
      type: ev.type,
      title: ev.job.title,
      url: ev.job.url,
      sourceName: ev.job.sourceName,
      location: ev.job.location,
      deadline: ev.job.deadline,
      salary: ev.job.salary,
      seenAt,
    });
  }

  await store.setMeta(metaKey, JSON.stringify(Array.from(byId.values())));
}

export async function getTodayJobs(
  store: StateStore,
  nowDate: Date = new Date()
): Promise<{ dateKey: string; jobs: TodayJobEntry[] }> {
  const dateKey = getVietnamDateKey(nowDate);
  const metaKey = `today_jobs:${dateKey}`;
  const byId = new Map<string, TodayJobEntry>();

  const raw = await store.getMeta(metaKey);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed as TodayJobEntry[]) {
          if (item && item.id && typeof item.url === 'string' && isValidDirectArticleUrl(item.url)) {
            byId.set(item.id, item);
          }
        }
      }
    } catch {
      // ignore corrupted meta
    }
  }

  // Phục hồi các tin hợp lệ đã bị ghi nhầm vào td:job:* trong hôm nay (giờ VN) nhưng chưa có trong today_jobs
  let recoveredCount = 0;
  if (store.listJobs) {
    try {
      const storedJobs = await store.listJobs();
      const sourceNameById = new Map(SOURCES.map((s) => [s.id, s.name]));
      for (const rec of storedJobs) {
        if (!rec || !rec.id || byId.has(rec.id)) continue;
        if (!rec.canonicalUrl || !isValidDirectArticleUrl(rec.canonicalUrl)) continue;
        const firstDay = rec.firstSeenAt ? getVietnamDateKey(new Date(rec.firstSeenAt)) : '';
        const lastDay = rec.lastSeenAt ? getVietnamDateKey(new Date(rec.lastSeenAt)) : '';
        if (firstDay !== dateKey && lastDay !== dateKey) continue;

        byId.set(rec.id, {
          id: rec.id,
          type: firstDay === dateKey ? 'new' : 'updated',
          title: rec.title,
          url: rec.canonicalUrl,
          sourceName: rec.sourceName || sourceNameById.get(rec.sourceId) || rec.sourceId,
          location: rec.location || 'Nam Định (cũ) / Ninh Bình',
          deadline: rec.deadline,
          salary: rec.salary,
          seenAt: rec.lastSeenAt || rec.firstSeenAt || nowDate.toISOString(),
        });
        recoveredCount += 1;
      }
    } catch {
      // Không làm hỏng /today nếu listJobs gặp lỗi
    }
  }

  const jobs = Array.from(byId.values());
  if (recoveredCount > 0) {
    try {
      await store.setMeta(metaKey, JSON.stringify(jobs));
    } catch {
      // ignore persist error on recovery
    }
  }

  return { dateKey, jobs };
}

function isTooOld(publishedAt: string | undefined, maxAgeDays: number, nowMs: number): boolean {
  const dt = parseDateSafe(publishedAt);
  if (!dt) return false;
  const ageMs = nowMs - dt.getTime();
  return ageMs > maxAgeDays * 86400 * 1000;
}

async function scanSingleSource(
  source: SourceConfig,
  opts: {
    fetchTimeoutMs: number;
    maxDetailPerSource: number;
    maxJobAgeDays: number;
    deadlineMs: number;
  }
): Promise<{ result: SourceRunResult; jobs: AnalyzedJob[] }> {
  const start = Date.now();
  const res = await fetchWithTimeout(source.url, { timeoutMs: opts.fetchTimeoutMs });

  if (!res.ok || !res.text) {
    return {
      result: {
        sourceId: source.id,
        sourceName: source.name,
        url: source.url,
        ok: false,
        httpStatus: res.status,
        candidatesFound: 0,
        itMatched: 0,
        pdfParsed: 0,
        durationMs: Date.now() - start,
        error: res.error ?? `HTTP ${res.status}`,
      },
      jobs: [],
    };
  }

  let candidates: RawJobCandidate[] = [];
  if (source.parser === 'rss') {
    candidates = parseRssFeed(res.text, source);
  } else if (source.parser === 'topcv') {
    candidates = parseTopCvHtml(res.text, source);
  } else {
    candidates = parseHtmlList(res.text, source);
  }

  const jobs: AnalyzedJob[] = [];
  let detailFetched = 0;
  let pdfParsed = 0;
  const nowMs = Date.now();

  for (const cand of candidates) {
    if (Date.now() >= opts.deadlineMs) {
      break;
    }
    if (isTooOld(cand.publishedAt, opts.maxJobAgeDays, nowMs)) {
      continue;
    }
    if (!isValidDirectArticleUrl(cand.url, source.url)) {
      continue;
    }

    let bodyText = cand.summary ?? '';
    let pdfUrls = cand.pdfUrls ?? [];
    let deadline = cand.deadline;
    let salary = cand.salary;
    let applyUrl = cand.applyUrl;

    // Đánh giá sơ bộ trước khi tải trang chi tiết để tiết kiệm thời gian Vercel
    const initialEval = evaluateItJob({
      title: cand.title,
      body: bodyText,
      locationText: cand.location,
      localScope: cand.localScope,
      isJobBoard: cand.category === 'job_board',
      isRecruitmentSource: cand.isRecruitmentSource,
    });

    const shouldFetchDetail =
      source.fetchDetails &&
      detailFetched < opts.maxDetailPerSource &&
      Date.now() + 2500 < opts.deadlineMs &&
      (initialEval.isMatch || initialEval.isRecruitment);

    if (shouldFetchDetail) {
      detailFetched += 1;
      const detail = await enrichCandidateDetail(cand, Math.min(opts.fetchTimeoutMs, 6500));
      if (detail.bodyText) {
        bodyText = `${bodyText} ${detail.bodyText}`.trim();
      }
      if (detail.pdfUrls.length > 0) {
        pdfUrls = detail.pdfUrls;
      }
      pdfParsed += detail.pdfParsedCount;
      deadline = deadline ?? detail.deadline;
      salary = salary ?? detail.salary;
      applyUrl = applyUrl ?? detail.applyUrl;
    }

    const finalEval = evaluateItJob({
      title: cand.title,
      body: bodyText,
      locationText: cand.location,
      localScope: cand.localScope,
      isJobBoard: cand.category === 'job_board',
      isRecruitmentSource: cand.isRecruitmentSource,
    });

    if (!finalEval.isMatch) {
      continue;
    }

    const canonicalUrl = canonicalizeUrl(cand.url, source.url);
    const locationLabel =
      cand.location ||
      (finalEval.matchedLocations.length > 0
        ? finalEval.matchedLocations.slice(0, 3).join(', ')
        : 'Nam Định (cũ) / Ninh Bình');

    const contentHash = buildContentHash({
      title: cand.title,
      deadline,
      salary,
      location: locationLabel,
      pdfUrls,
    });

    jobs.push({
      id: buildJobId(canonicalUrl),
      sourceId: source.id,
      sourceName: source.name,
      category: source.category,
      priority: source.priority,
      reliability: source.reliability,
      title: cand.title,
      url: cand.url,
      canonicalUrl,
      applyUrl,
      location: locationLabel,
      salary,
      deadline,
      publishedAt: cand.publishedAt,
      pdfUrls,
      matchedKeywords: finalEval.matchedKeywords,
      matchedLocations: finalEval.matchedLocations,
      score: finalEval.score,
      contentHash,
      snippet: bodyText.slice(0, 220),
    });
  }

  return {
    result: {
      sourceId: source.id,
      sourceName: source.name,
      url: source.url,
      ok: true,
      httpStatus: res.status,
      candidatesFound: candidates.length,
      itMatched: jobs.length,
      pdfParsed,
      durationMs: Date.now() - start,
    },
    jobs,
  };
}

export async function runCrawlCycle(options: RunOptions = {}): Promise<RunSummary> {
  const nowFn = options.now ?? (() => new Date());
  const startedAtDate = nowFn();
  const startMs = Date.now();
  const env = options.env ?? process.env;
  const trigger = options.trigger ?? 'cron';

  const dryRun = options.dryRun ?? env.DRY_RUN === 'true';
  const timeBudgetMs = options.timeBudgetMs ?? Number(env.RUN_TIME_BUDGET_MS || 52000);
  const fetchTimeoutMs = options.fetchTimeoutMs ?? Number(env.FETCH_TIMEOUT_MS || 8000);
  const sourcesPerBatch =
    options.sourcesPerBatch ?? (env.SOURCES_PER_BATCH !== undefined ? Number(env.SOURCES_PER_BATCH) : 0);
  const maxDetailPerSource = options.maxDetailPerSource ?? Number(env.MAX_DETAIL_PER_SOURCE || 4);
  const maxJobAgeDays = options.maxJobAgeDays ?? Number(env.MAX_JOB_AGE_DAYS || 45);
  const bootstrapSilent =
    options.bootstrapSilent ?? (trigger === 'scan' ? false : env.BOOTSTRAP_SILENT !== 'false');
  const lockTtlSeconds = options.lockTtlSeconds ?? Number(env.LOCK_TTL_SECONDS || 120);
  const allSources = options.sources ?? getConfiguredSources(env);

  const store = options.store ?? createStateStore(env);
  const lockKey = 'cron-main';
  const lockToken = await store.acquireLock(lockKey, lockTtlSeconds);

  if (!lockToken) {
    const finishedAt = nowFn().toISOString();
    return {
      startedAt: startedAtDate.toISOString(),
      finishedAt,
      durationMs: Date.now() - startMs,
      dryRun,
      bootstrapped: false,
      lockAcquired: false,
      storageBackend: store.backend,
      batchIndex: 0,
      totalBatches: 1,
      sourcesAttempted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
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
  }

  try {
    // Chia lô nguồn phù hợp Vercel Serverless
    const effectiveBatchSize =
      sourcesPerBatch > 0 ? Math.min(sourcesPerBatch, allSources.length) : allSources.length;
    const totalBatches = Math.max(1, Math.ceil(allSources.length / effectiveBatchSize));

    let batchIndex = options.batchIndex ?? -1;
    if (batchIndex < 0 || batchIndex >= totalBatches) {
      const savedCursor = Number((await store.getMeta('batch_cursor')) ?? '0');
      batchIndex = Number.isFinite(savedCursor) ? savedCursor % totalBatches : 0;
    }

    const sliceStart = batchIndex * effectiveBatchSize;
    const batchSources = allSources.slice(sliceStart, sliceStart + effectiveBatchSize);

    const isBootstrapped = (await store.getMeta('bootstrapped')) === '1';
    const deadlineMs = startMs + timeBudgetMs;

    const sourceResults: SourceRunResult[] = [];
    const collectedJobs = new Map<string, AnalyzedJob>();

    // Quét song song từng nhóm 4 nguồn để quét hết toàn bộ nguồn trong 1 lần Vercel Hobby daily (maxDuration 60s)
    const CONCURRENCY = 4;
    for (let i = 0; i < batchSources.length; i += CONCURRENCY) {
      const chunk = batchSources.slice(i, i + CONCURRENCY);
      const chunkResults = await Promise.all(
        chunk.map(async (source) => {
          if (Date.now() >= deadlineMs) {
            return {
              result: {
                sourceId: source.id,
                sourceName: source.name,
                url: source.url,
                ok: false,
                candidatesFound: 0,
                itMatched: 0,
                pdfParsed: 0,
                durationMs: 0,
                error: 'Bỏ qua do hết ngân sách thời gian Vercel',
              },
              jobs: [] as AnalyzedJob[],
            };
          }
          try {
            return await scanSingleSource(source, {
              fetchTimeoutMs,
              maxDetailPerSource,
              maxJobAgeDays,
              deadlineMs,
            });
          } catch (err) {
            return {
              result: {
                sourceId: source.id,
                sourceName: source.name,
                url: source.url,
                ok: false,
                candidatesFound: 0,
                itMatched: 0,
                pdfParsed: 0,
                durationMs: 0,
                error: err instanceof Error ? err.message : String(err),
              },
              jobs: [] as AnalyzedJob[],
            };
          }
        })
      );

      for (const { result, jobs } of chunkResults) {
        sourceResults.push(result);
        for (const job of jobs) {
          const existing = collectedJobs.get(job.id);
          if (!existing || job.score > existing.score) {
            collectedJobs.set(job.id, job);
          }
        }
      }
    }

    // Chống trùng & phát hiện thay đổi quan trọng (KHÔNG đánh dấu seen trước khi gửi Telegram thành công)
    const events: JobChangeEvent[] = [];
    const previousById = new Map<string, StoredJobRecord | null>();
    const nowIso = nowFn().toISOString();

    for (const job of collectedJobs.values()) {
      const previous = await store.getJob(job.id);
      previousById.set(job.id, previous);
      const change = detectJobChange(previous, job);
      if (change) {
        events.push(change);
      }
    }

    // Cập nhật con trỏ lô cho lần chạy tiếp theo
    if (!dryRun) {
      await store.setMeta('batch_cursor', String((batchIndex + 1) % totalBatches));
    }

    const { batches, deliverableEvents, filteredOutEvents } = buildTelegramDeliveryBatches(events);
    const filteredOutJobs = filteredOutEvents.length;

    // Chống spam tin cũ trong lần khởi tạo đầu tiên CHỈ áp dụng cho cron tự động, KHÔNG áp dụng cho /scan
    const suppressTelegramForBootstrap = !isBootstrapped && bootstrapSilent && trigger !== 'scan';

    const buildRecord = (job: AnalyzedJob): StoredJobRecord => {
      const previous = previousById.get(job.id) ?? null;
      return {
        id: job.id,
        sourceId: job.sourceId,
        sourceName: job.sourceName,
        title: job.title,
        canonicalUrl: job.canonicalUrl,
        applyUrl: job.applyUrl,
        location: job.location,
        salary: job.salary,
        deadline: job.deadline,
        pdfUrls: job.pdfUrls,
        contentHash: job.contentHash,
        firstSeenAt: previous?.firstSeenAt ?? nowIso,
        lastSeenAt: nowIso,
      };
    };

    const finishedAtDate = nowFn();

    // Lưu lịch sử hôm nay theo giờ VN bền vững kể cả khi gửi Telegram lỗi
    if (!dryRun && deliverableEvents.length > 0) {
      await recordTodayJobs(store, deliverableEvents, finishedAtDate);
    }

    let telegramSent = false;
    let telegramChunks = 0;
    let telegramError: string | undefined;
    let deliveredEvents: JobChangeEvent[] = [];
    let failedEvents: JobChangeEvent[] = [];

    if (dryRun) {
      telegramChunks = batches.length;
    } else if (suppressTelegramForBootstrap) {
      for (const ev of deliverableEvents) {
        await store.saveJob(buildRecord(ev.job));
      }
      await store.setMeta('bootstrapped', '1');
    } else {
      const tg = await sendTelegramDeliveryBatches(batches, {
        botToken: env.TELEGRAM_BOT_TOKEN,
        chatId: env.TELEGRAM_CHAT_ID,
        dryRun: false,
        timeoutMs: fetchTimeoutMs,
        fetchImpl: options.fetchImpl,
      });
      telegramSent = tg.sent;
      telegramChunks = tg.chunks;
      telegramError = tg.error;
      deliveredEvents = tg.deliveredEvents;
      failedEvents = tg.failedEvents;

      // Chỉ đánh dấu đã gửi (saveJob) cho các tin đã gửi Telegram thành công
      for (const ev of deliveredEvents) {
        await store.saveJob(buildRecord(ev.job));
      }

      if (!isBootstrapped && failedEvents.length === 0) {
        await store.setMeta('bootstrapped', '1');
      }
    }

    const succeeded = sourceResults.filter((r) => r.ok).length;
    const failed = sourceResults.length - succeeded;
    const finishedAt = finishedAtDate.toISOString();
    const durationMs = Date.now() - startMs;

    // Chỉ đếm tin thực tế đã gửi kèm link (hoặc deliverable trong dryRun)
    const countedEvents = dryRun ? deliverableEvents : deliveredEvents;
    const newJobsCount = countedEvents.filter((e) => e.type === 'new').length;
    const updatedJobsCount = countedEvents.filter((e) => e.type === 'updated').length;
    const deliveredJobsCount = deliveredEvents.length;
    const failedDeliveryJobsCount = failedEvents.length;

    if (!dryRun) {
      const lastStatus: LastRunStatus = {
        trigger,
        startedAt: startedAtDate.toISOString(),
        finishedAt,
        durationMs,
        storageBackend: store.backend,
        sourcesAttempted: sourceResults.length,
        sourcesSucceeded: succeeded,
        sourcesFailed: failed,
        newJobs: newJobsCount,
        updatedJobs: updatedJobsCount,
        deliveredJobs: deliveredJobsCount,
        filteredOutJobs,
        failedDeliveryJobs: failedDeliveryJobsCount,
        telegramSent,
        telegramError,
      };
      await store.setMeta('last_run_status', JSON.stringify(lastStatus));
    }

    return {
      startedAt: startedAtDate.toISOString(),
      finishedAt,
      durationMs,
      dryRun,
      bootstrapped: suppressTelegramForBootstrap,
      lockAcquired: true,
      storageBackend: store.backend,
      batchIndex,
      totalBatches,
      sourcesAttempted: sourceResults.length,
      sourcesSucceeded: succeeded,
      sourcesFailed: failed,
      newJobs: newJobsCount,
      updatedJobs: updatedJobsCount,
      deliveredJobs: deliveredJobsCount,
      filteredOutJobs,
      failedDeliveryJobs: failedDeliveryJobsCount,
      telegramSent,
      telegramChunks,
      telegramError,
      sourceResults,
      events: countedEvents,
    };
  } finally {
    await store.releaseLock(lockKey, lockToken);
    if (!options.store && store.close) {
      await store.close();
    }
  }
}
