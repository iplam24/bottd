export type SourceCategory =
  | 'hospital'
  | 'public_sector'
  | 'education'
  | 'job_board'
  | 'enterprise_kcn'
  | 'search_social';

export type SourcePriority = 1 | 2 | 3;

export type SourceReliability = 'high' | 'medium' | 'low';

export interface SourceConfig {
  id: string;
  name: string;
  url: string;
  category: SourceCategory;
  priority: SourcePriority;
  /** Độ tin cậy nguồn: high (chính thức), medium (cổng việc làm/RSS), low (mạng xã hội/tổng hợp) */
  reliability: SourceReliability;
  /** True nếu nguồn vốn đã thuộc địa bàn Nam Định cũ / Ninh Bình mới */
  localScope: boolean;
  /** True nếu trang nguồn là chuyên mục tuyển dụng/việc làm (tin cực ngắn chỉ có "IT" vẫn tính là tuyển dụng) */
  isRecruitmentSource?: boolean;
  /** Kiểu parser áp dụng */
  parser: 'html_list' | 'rss' | 'topcv' | 'json_api';
  /** Các selector CSS tùy chọn cho link bài viết */
  linkSelectors?: string[];
  /** Có cần đọc trang chi tiết và PDF hay không */
  fetchDetails?: boolean;
  /** Ghi chú hiển thị trong báo cáo */
  notes?: string;
}

export interface RawJobCandidate {
  sourceId: string;
  sourceName: string;
  category: SourceCategory;
  priority: SourcePriority;
  reliability: SourceReliability;
  localScope: boolean;
  isRecruitmentSource?: boolean;
  title: string;
  url: string;
  applyUrl?: string;
  summary?: string;
  publishedAt?: string;
  location?: string;
  salary?: string;
  deadline?: string;
  pdfUrls?: string[];
}

export interface AnalyzedJob {
  id: string;
  sourceId: string;
  sourceName: string;
  category: SourceCategory;
  priority: SourcePriority;
  reliability: SourceReliability;
  title: string;
  url: string;
  canonicalUrl: string;
  applyUrl?: string;
  location: string;
  salary?: string;
  deadline?: string;
  publishedAt?: string;
  pdfUrls: string[];
  matchedKeywords: string[];
  matchedLocations: string[];
  score: number;
  contentHash: string;
  snippet?: string;
}

export interface StoredJobRecord {
  id: string;
  sourceId: string;
  sourceName?: string;
  title: string;
  canonicalUrl: string;
  applyUrl?: string;
  location: string;
  salary?: string;
  deadline?: string;
  pdfUrls: string[];
  contentHash: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface JobChangeEvent {
  type: 'new' | 'updated';
  job: AnalyzedJob;
  changes?: string[];
}

export interface SourceRunResult {
  sourceId: string;
  sourceName: string;
  url: string;
  ok: boolean;
  httpStatus?: number;
  candidatesFound: number;
  itMatched: number;
  pdfParsed: number;
  durationMs: number;
  error?: string;
}

export interface RunSummary {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  dryRun: boolean;
  bootstrapped: boolean;
  lockAcquired: boolean;
  storageBackend: 'upstash-redis' | 'postgres' | 'memory';
  batchIndex: number;
  totalBatches: number;
  sourcesAttempted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  newJobs: number;
  updatedJobs: number;
  deliveredJobs: number;
  filteredOutJobs: number;
  failedDeliveryJobs: number;
  telegramSent: boolean;
  telegramChunks: number;
  telegramError?: string;
  sourceResults: SourceRunResult[];
  events: JobChangeEvent[];
}

export interface TodayJobEntry {
  id: string;
  type: 'new' | 'updated';
  title: string;
  url: string;
  sourceName: string;
  location: string;
  deadline?: string;
  salary?: string;
  seenAt: string;
}

export interface LastRunStatus {
  trigger: 'cron' | 'scan' | 'manual';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  storageBackend: 'upstash-redis' | 'postgres' | 'memory';
  sourcesAttempted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  newJobs: number;
  updatedJobs: number;
  deliveredJobs?: number;
  filteredOutJobs?: number;
  failedDeliveryJobs?: number;
  telegramSent: boolean;
  telegramError?: string;
}
