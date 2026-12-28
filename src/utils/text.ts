import crypto from 'crypto';

/**
 * Bỏ dấu tiếng Việt và chuẩn hóa khoảng trắng về chữ thường.
 */
export function removeVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function normalizeText(input: string): string {
  return removeVietnameseDiacritics(input)
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanWhitespace(input: string): string {
  return input.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Chuẩn hóa URL để chống trùng (bỏ utm_*, fbclid, hash, trailing slash).
 */
export function canonicalizeUrl(rawUrl: string, baseUrl?: string): string {
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    parsed.hash = '';
    const dropParams = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'fbclid',
      'gclid',
      'ref',
      'ta_source',
    ];
    for (const p of dropParams) {
      parsed.searchParams.delete(p);
    }
    parsed.searchParams.sort();
    let href = parsed.toString();
    if (href.endsWith('/') && parsed.pathname !== '/') {
      href = href.slice(0, -1);
    }
    return href;
  } catch {
    return rawUrl.trim();
  }
}

export function sha256Short(input: string, length = 16): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, length);
}

const GENERIC_LISTING_PATHS = new Set([
  '',
  '/',
  '/viec-lam',
  '/tuyen-dung',
  '/tin-tuc',
  '/thong-bao',
  '/blogs',
  '/blogs/tuyen-dung',
  '/blogs/news',
  '/tin-tuyen-dung',
  '/tim-viec-lam',
  '/jobs',
  '/careers',
  '/dich-vu',
  '/cam-nang',
  '/gioi-thieu',
  '/lien-he',
]);

const ARTICLE_QUERY_KEYS = ['id', 'p', 'post', 'post_id', 'newsid', 'article', 'story_fbid', 'fbid', 'job_id'];

/**
 * Kiểm tra URL có phải link trực tiếp tới bài viết/tin tuyển dụng hợp lệ hay không.
 * Tuyệt đối loại bỏ link trang chủ, danh mục, phân trang hoặc trùng link danh sách nguồn.
 */
export function isValidDirectArticleUrl(rawUrl: string, sourceUrl?: string): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = sourceUrl ? new URL(rawUrl, sourceUrl) : new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const canonical = canonicalizeUrl(parsed.toString());
  if (sourceUrl) {
    const canonicalSource = canonicalizeUrl(sourceUrl);
    if (canonical === canonicalSource) {
      return false;
    }
    try {
      const srcParsed = new URL(canonicalSource);
      const normPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
      const srcPath = srcParsed.pathname.replace(/\/+$/, '').toLowerCase();
      // Trùng path danh mục nguồn và chỉ khác query phân trang / lọc
      if (parsed.hostname === srcParsed.hostname && normPath === srcPath) {
        const hasArticleId = ARTICLE_QUERY_KEYS.some((k) => parsed.searchParams.has(k));
        if (!hasArticleId) return false;
      }
    } catch {
      // ignore
    }
  }

  const normPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
  const hasArticleQuery = ARTICLE_QUERY_KEYS.some((k) => parsed.searchParams.has(k));

  if (GENERIC_LISTING_PATHS.has(normPath) && !hasArticleQuery) {
    return false;
  }

  // Loại các đường dẫn danh mục, thẻ, phân trang rõ ràng
  if (
    /\/(?:category|chuyen-muc|danh-muc|tag|tags|author|page\/\d+|search|tim-kiem)(?:\/|$)/i.test(
      normPath
    ) &&
    !hasArticleQuery
  ) {
    return false;
  }

  // Với Facebook: bắt buộc là link tới bài đăng cụ thể, không phải trang/nhóm gốc
  const host = parsed.hostname.toLowerCase();
  if (host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.com') {
    const isRealFbPost =
      /\/(?:posts|permalink|videos|reel|photo|share\/p)\b/i.test(normPath) ||
      normPath.includes('permalink.php') ||
      parsed.searchParams.has('story_fbid') ||
      parsed.searchParams.has('fbid');
    if (!isRealFbPost) {
      return false;
    }
  }

  return true;
}

/**
 * Kiểm tra link ứng tuyển hợp lệ (http/https hoặc mailto, không trùng link bài gốc).
 */
export function isValidApplyUrl(rawUrl: string, articleUrl?: string): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('mailto:') && trimmed.includes('@')) {
    return true;
  }
  try {
    const parsed = articleUrl ? new URL(trimmed, articleUrl) : new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (articleUrl && canonicalizeUrl(parsed.toString()) === canonicalizeUrl(articleUrl)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Trích xuất hạn nộp hồ sơ từ văn bản tiếng Việt.
 */
export function extractDeadline(text: string): string | undefined {
  const cleaned = cleanWhitespace(text);
  const patterns = [
    /(?:hạn\s*nộp(?:\s*hồ\s*sơ)?|thời\s*hạn\s*(?:nhận|nộp)(?:\s*hồ\s*sơ)?|nhận\s*hồ\s*sơ\s*đến(?:\s*hết)?(?:\s*ngày)?|hết\s*hạn(?:\s*ngày)?)\s*[:\-]?\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4})/i,
    /(?:đến\s*hết\s*ngày|từ\s*ngày\s*\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}\s*đến\s*(?:hết\s*)?ngày)\s*(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4})/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m?.[1]) {
      return m[1].replace(/\./g, '/');
    }
  }
  return undefined;
}

/**
 * Trích xuất mức lương từ văn bản tiếng Việt.
 */
export function extractSalary(text: string): string | undefined {
  const cleaned = cleanWhitespace(text);
  const patterns = [
    /(?:mức\s*lương|lương|thu\s*nhập)\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:-|–|đến|tới)\s*[0-9]+(?:[.,][0-9]+)?\s*(?:triệu|tr|vnđ|vnd|usd|\$))/i,
    /(?:mức\s*lương|lương|thu\s*nhập)\s*[:\-]?\s*((?:từ|lên\s*đến|tới|trên)\s*[0-9]+(?:[.,][0-9]+)?\s*(?:triệu|tr|vnđ|vnd|usd|\$))/i,
    /(?:mức\s*lương|lương|thu\s*nhập)\s*[:\-]?\s*(thỏa\s*thuận|cạnh\s*tranh|theo\s*quy\s*định\s*nhà\s*nước)/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m?.[1]) {
      return cleanWhitespace(m[1]);
    }
  }
  return undefined;
}

/**
 * Thử phân tích ngày đăng dạng dd/mm/yyyy hoặc ISO yyyy-mm-dd.
 */
export function parseDateSafe(input?: string): Date | undefined {
  if (!input) return undefined;
  const trimmed = input.trim();
  const dmy = trimmed.match(/(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (year >= 2020 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(dt.getTime())) return dt;
    }
  }
  const iso = new Date(trimmed);
  if (!Number.isNaN(iso.getTime()) && iso.getUTCFullYear() >= 2020) {
    return iso;
  }
  return undefined;
}
