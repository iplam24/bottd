import { AnalyzedJob, JobChangeEvent, StoredJobRecord } from '../types';
import { normalizeText, sha256Short } from '../utils/text';

export function buildJobId(canonicalUrl: string): string {
  return sha256Short(canonicalUrl, 20);
}

export function buildContentHash(job: {
  title: string;
  deadline?: string;
  salary?: string;
  location: string;
  pdfUrls: string[];
}): string {
  const payload = JSON.stringify({
    t: normalizeText(job.title),
    d: normalizeText(job.deadline ?? ''),
    s: normalizeText(job.salary ?? ''),
    l: normalizeText(job.location),
    p: [...job.pdfUrls].sort(),
  });
  return sha256Short(payload, 20);
}

/**
 * So sánh bản ghi mới và bản ghi đã lưu để chống trùng & phát hiện thay đổi quan trọng.
 */
export function detectJobChange(
  previous: StoredJobRecord | null,
  current: AnalyzedJob
): JobChangeEvent | null {
  if (!previous) {
    return { type: 'new', job: current };
  }

  if (previous.contentHash === current.contentHash) {
    return null;
  }

  const changes: string[] = [];

  if (normalizeText(previous.title) !== normalizeText(current.title)) {
    changes.push(`Đổi tiêu đề: "${previous.title}" -> "${current.title}"`);
  }
  if (
    current.deadline &&
    normalizeText(previous.deadline ?? '') !== normalizeText(current.deadline)
  ) {
    changes.push(`Đổi hạn nộp: ${previous.deadline ?? 'Chưa rõ'} -> ${current.deadline}`);
  }
  if (
    current.salary &&
    normalizeText(previous.salary ?? '') !== normalizeText(current.salary)
  ) {
    changes.push(`Đổi mức lương: ${previous.salary ?? 'Chưa rõ'} -> ${current.salary}`);
  }
  const prevPdfs = new Set(previous.pdfUrls);
  const addedPdfs = current.pdfUrls.filter((u) => !prevPdfs.has(u));
  if (addedPdfs.length > 0) {
    changes.push(`Bổ sung ${addedPdfs.length} tệp PDF đính kèm`);
  }

  if (changes.length === 0) {
    return null;
  }

  return {
    type: 'updated',
    job: current,
    changes,
  };
}
