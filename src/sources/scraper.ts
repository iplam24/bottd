import * as cheerio from 'cheerio';
import { RawJobCandidate, SourceConfig } from '../types';
import { fetchWithTimeout } from '../utils/http';
import { fetchAndParsePdf } from '../utils/pdf';
import {
  canonicalizeUrl,
  cleanWhitespace,
  extractDeadline,
  extractSalary,
  isValidApplyUrl,
  isValidDirectArticleUrl,
  normalizeText,
} from '../utils/text';

const PREFILTER_LINK_HINTS = [
  'tuyen',
  'viec lam',
  'vien chuc',
  'cong chuc',
  'nhan su',
  'lao dong',
  'cntt',
  'cong nghe thong tin',
  'thong bao',
  'ho so',
  'ky su',
  'helpdesk',
  'phan mem',
  'it ',
  ' it',
];

const SHORT_IT_TITLE_REGEX = /(?:^|[^a-z0-9])(?:it|cntt|his|lis|pacs|emr|erp|sql|dba)(?:$|[^a-z0-9])/i;

function looksLikeCandidateLink(title: string, href: string, isRecruitmentSource?: boolean): boolean {
  const norm = normalizeText(`${title} ${href}`);
  const normTitle = normalizeText(title);
  if (SHORT_IT_TITLE_REGEX.test(normTitle)) {
    return true;
  }
  if (isRecruitmentSource && title.length >= 4) {
    return true;
  }
  if (title.length < 8) return false;
  return PREFILTER_LINK_HINTS.some((hint) => norm.includes(hint));
}

function extractApplyUrlFromHtml($: cheerio.CheerioAPI, pageUrl: string): string | undefined {
  const applyHints = /(?:ung tuyen|nop ho so|apply|dang ky ung tuyen|gui cv|nop cv)/i;
  let found: string | undefined;

  $('a[href]').each((_, el) => {
    if (found) return;
    const $a = $(el);
    const href = ($a.attr('href') ?? '').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

    const text = normalizeText($a.text() || $a.attr('title') || '');
    const cls = normalizeText($a.attr('class') || '');
    const isFormLink = /(?:forms\.gle|docs\.google\.com\/forms|airtable\.com\/shr)/i.test(href);
    const isMailApply = href.toLowerCase().startsWith('mailto:');

    if (isFormLink || (applyHints.test(`${text} ${cls}`) && (isMailApply || /^https?:|^\//i.test(href)))) {
      const resolved = isMailApply ? href : canonicalizeUrl(href, pageUrl);
      if (isValidApplyUrl(resolved, pageUrl)) {
        found = resolved;
      }
    }
  });

  return found;
}

/**
 * Ưu tiên trích xuất dữ liệu có cấu trúc JSON-LD (JobPosting, NewsArticle, Article, BlogPosting)
 * trước khi fallback sang parse HTML.
 */
export function parseJsonLdJobs(html: string, source: SourceConfig): RawJobCandidate[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const results: RawJobCandidate[] = [];

  const collectNodes = (node: unknown, out: Array<Record<string, unknown>>) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collectNodes(item, out);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      collectNodes(obj['@graph'], out);
    }
    if (obj['@type'] === 'ItemList' && Array.isArray(obj['itemListElement'])) {
      for (const el of obj['itemListElement']) {
        if (el && typeof el === 'object') {
          const item = (el as Record<string, unknown>).item ?? el;
          collectNodes(item, out);
        }
      }
    }
    out.push(obj);
  };

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      const nodes: Array<Record<string, unknown>> = [];
      collectNodes(parsed, nodes);

      for (const item of nodes) {
        const typeVal = Array.isArray(item['@type'])
          ? item['@type'].join(' ')
          : String(item['@type'] ?? '');
        if (!/(?:JobPosting|NewsArticle|Article|BlogPosting|Posting)/i.test(typeVal)) {
          continue;
        }

        const rawTitle = String(item.title ?? item.headline ?? item.name ?? '').trim();
        const rawUrl = String(
          item.url ??
            (typeof item.mainEntityOfPage === 'string'
              ? item.mainEntityOfPage
              : (item.mainEntityOfPage as Record<string, unknown> | undefined)?.['@id'] ?? '')
        ).trim();

        if (!rawTitle || !rawUrl) continue;
        const fullUrl = canonicalizeUrl(rawUrl, source.url);
        if (!isValidDirectArticleUrl(fullUrl, source.url)) continue;
        if (seen.has(fullUrl)) continue;
        seen.add(fullUrl);

        const desc = cleanWhitespace(
          cheerio.load(String(item.description ?? '')).text()
        ).slice(0, 400);

        let location: string | undefined;
        const jobLoc = item.jobLocation as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
        const firstLoc = Array.isArray(jobLoc) ? jobLoc[0] : jobLoc;
        const addr = firstLoc?.address as Record<string, unknown> | string | undefined;
        if (typeof addr === 'string') {
          location = cleanWhitespace(addr);
        } else if (addr && typeof addr === 'object') {
          location = cleanWhitespace(
            [addr.addressLocality, addr.addressRegion].filter(Boolean).join(', ')
          ) || undefined;
        }

        const rawApply = String(item.applyUrl ?? item.applicationUrl ?? '').trim();
        const applyUrl =
          rawApply && isValidApplyUrl(rawApply, fullUrl)
            ? canonicalizeUrl(rawApply, fullUrl)
            : undefined;

        results.push({
          sourceId: source.id,
          sourceName: source.name,
          category: source.category,
          priority: source.priority,
          reliability: source.reliability,
          localScope: source.localScope,
          isRecruitmentSource: source.isRecruitmentSource,
          title: cleanWhitespace(rawTitle),
          url: fullUrl,
          applyUrl,
          summary: desc || undefined,
          publishedAt: item.datePosted ? String(item.datePosted) : item.datePublished ? String(item.datePublished) : undefined,
          deadline: item.validThrough ? String(item.validThrough) : extractDeadline(`${rawTitle} ${desc}`),
          location,
          salary: extractSalary(`${rawTitle} ${desc}`),
        });
      }
    } catch {
      // Bỏ qua JSON-LD lỗi cú pháp
    }
  });

  return results.slice(0, 40);
}

export function parseHtmlList(html: string, source: SourceConfig): RawJobCandidate[] {
  const jsonLdResults = parseJsonLdJobs(html, source);
  const $ = cheerio.load(html);
  const seen = new Set<string>(jsonLdResults.map((r) => r.url));
  const results: RawJobCandidate[] = [...jsonLdResults];

  const selector =
    source.linkSelectors && source.linkSelectors.length > 0
      ? source.linkSelectors.join(', ')
      : 'a[href]';

  $(selector).each((_, el) => {
    const $a = $(el);
    const href = ($a.attr('href') ?? '').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) {
      return;
    }

    const title = cleanWhitespace($a.attr('title') || $a.text());
    if (!looksLikeCandidateLink(title, href, source.isRecruitmentSource)) {
      return;
    }

    const fullUrl = canonicalizeUrl(href, source.url);
    if (!isValidDirectArticleUrl(fullUrl, source.url)) return;
    if (seen.has(fullUrl)) return;
    seen.add(fullUrl);

    const parentText = cleanWhitespace($a.closest('article, li, tr, .item, .post, .news-item, div').text());
    const summary = parentText.length > title.length ? parentText.slice(0, 400) : undefined;

    results.push({
      sourceId: source.id,
      sourceName: source.name,
      category: source.category,
      priority: source.priority,
      reliability: source.reliability,
      localScope: source.localScope,
      isRecruitmentSource: source.isRecruitmentSource,
      title,
      url: fullUrl,
      summary,
      deadline: extractDeadline(parentText),
      salary: extractSalary(parentText),
    });
  });

  return results.slice(0, 40);
}

export function parseTopCvHtml(html: string, source: SourceConfig): RawJobCandidate[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const results: RawJobCandidate[] = [];

  // TopCV job cards thường dùng .job-item-search-result hoặc a[href*="/viec-lam/"]
  const cards = $('.job-item-search-result, .job-item-2, .job-item');
  if (cards.length > 0) {
    cards.each((_, card) => {
      const $card = $(card);
      const $link = $card.find('h3 a[href], a.title[href], a[href*="/viec-lam/"]').first();
      const href = ($link.attr('href') ?? '').trim();
      const title = cleanWhitespace($link.text());
      if (!href || title.length < 5) return;

      const fullUrl = canonicalizeUrl(href, source.url);
      if (!isValidDirectArticleUrl(fullUrl, source.url)) return;
      if (seen.has(fullUrl)) return;
      seen.add(fullUrl);

      const company = cleanWhitespace($card.find('.company, .company-name').first().text());
      const salary = cleanWhitespace($card.find('.title-salary, .salary').first().text()) || undefined;
      const location = cleanWhitespace($card.find('.address, .location').first().text()) || undefined;
      const summary = [company, location, salary].filter(Boolean).join(' | ');

      results.push({
        sourceId: source.id,
        sourceName: source.name,
        category: source.category,
        priority: source.priority,
        reliability: source.reliability,
        localScope: source.localScope,
        isRecruitmentSource: true,
        title: company ? `${title} - ${company}` : title,
        url: fullUrl,
        summary,
        location,
        salary,
      });
    });
  }

  // Fallback nếu cấu trúc DOM TopCV thay đổi
  if (results.length === 0) {
    $('a[href*="/viec-lam/"]').each((_, el) => {
      const $a = $(el);
      const href = ($a.attr('href') ?? '').trim();
      const title = cleanWhitespace($a.text());
      if (!href || title.length < 4) return;
      const fullUrl = canonicalizeUrl(href, source.url);
      if (!isValidDirectArticleUrl(fullUrl, source.url)) return;
      if (seen.has(fullUrl)) return;
      seen.add(fullUrl);

      results.push({
        sourceId: source.id,
        sourceName: source.name,
        category: source.category,
        priority: source.priority,
        reliability: source.reliability,
        localScope: source.localScope,
        isRecruitmentSource: true,
        title,
        url: fullUrl,
      });
    });
  }

  return results.slice(0, 30);
}

export function parseRssFeed(xml: string, source: SourceConfig): RawJobCandidate[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const seen = new Set<string>();
  const results: RawJobCandidate[] = [];

  $('item, entry').each((_, item) => {
    const $item = $(item);
    const title = cleanWhitespace($item.find('title').first().text());
    const altLink = ($item.find('link[rel="alternate"]').first().attr('href') ?? '').trim();
    const link =
      altLink ||
      cleanWhitespace($item.find('link').first().text()) ||
      ($item.find('link').first().attr('href') ?? '').trim();
    const description = cleanWhitespace(
      cheerio.load($item.find('description, summary, content').first().text()).text()
    );
    const pubDate = cleanWhitespace($item.find('pubDate, published, updated').first().text()) || undefined;

    if (!title || !link) return;
    const fullUrl = canonicalizeUrl(link, source.url);
    if (!isValidDirectArticleUrl(fullUrl, source.url)) return;
    if (seen.has(fullUrl)) return;
    seen.add(fullUrl);

    results.push({
      sourceId: source.id,
      sourceName: source.name,
      category: source.category,
      priority: source.priority,
      reliability: source.reliability,
      localScope: source.localScope,
      isRecruitmentSource: source.isRecruitmentSource,
      title,
      url: fullUrl,
      summary: description.slice(0, 400),
      publishedAt: pubDate,
      deadline: extractDeadline(`${title} ${description}`),
      salary: extractSalary(`${title} ${description}`),
    });
  });

  return results.slice(0, 25);
}

export interface DetailEnrichment {
  bodyText: string;
  pdfUrls: string[];
  pdfParsedCount: number;
  applyUrl?: string;
  deadline?: string;
  salary?: string;
}

export async function enrichCandidateDetail(
  candidate: RawJobCandidate,
  timeoutMs = 8000
): Promise<DetailEnrichment> {
  // Nếu chính URL đã là file PDF
  if (/\.pdf(?:$|\?)/i.test(candidate.url)) {
    const pdfRes = await fetchAndParsePdf(candidate.url, timeoutMs);
    return {
      bodyText: pdfRes.text.slice(0, 12000),
      pdfUrls: [candidate.url],
      pdfParsedCount: pdfRes.ok && pdfRes.text.length > 0 ? 1 : 0,
      deadline: extractDeadline(pdfRes.text),
      salary: extractSalary(pdfRes.text),
    };
  }

  const page = await fetchWithTimeout(candidate.url, { timeoutMs });
  if (!page.ok || !page.text) {
    return { bodyText: '', pdfUrls: [], pdfParsedCount: 0 };
  }

  const $ = cheerio.load(page.text);
  const applyUrl = extractApplyUrlFromHtml($, page.url);
  $(
    'script, style, nav, footer, header, aside, select, option, form, .sidebar, .related, .related-jobs, .job-related, .widget, .menu, .breadcrumb'
  ).remove();
  const pageText = cleanWhitespace($('main, article, .content, .post-content, #content, body').first().text());

  const pdfSet = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (/\.pdf(?:$|\?)/i.test(href)) {
      pdfSet.add(canonicalizeUrl(href, page.url));
    }
  });
  $('iframe[src], embed[src]').each((_, el) => {
    const src = ($(el).attr('src') ?? '').trim();
    if (/\.pdf(?:$|\?)/i.test(src)) {
      pdfSet.add(canonicalizeUrl(src, page.url));
    }
  });

  const pdfUrls = Array.from(pdfSet).slice(0, 2);
  let pdfTexts = '';
  let pdfParsedCount = 0;

  for (const pdfUrl of pdfUrls) {
    const pdfRes = await fetchAndParsePdf(pdfUrl, timeoutMs);
    if (pdfRes.ok && pdfRes.text.length > 0) {
      pdfParsedCount += 1;
      pdfTexts += ` ${pdfRes.text.slice(0, 8000)}`;
    }
  }

  const combined = cleanWhitespace(`${pageText.slice(0, 8000)} ${pdfTexts}`);
  return {
    bodyText: combined,
    pdfUrls,
    pdfParsedCount,
    applyUrl,
    deadline: extractDeadline(combined),
    salary: extractSalary(combined),
  };
}
