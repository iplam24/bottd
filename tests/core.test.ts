import assert from 'node:assert/strict';
import test from 'node:test';
import './webhook.test';
import { buildContentHash, buildJobId, detectJobChange } from '../src/engine/diff';
import { evaluateItJob } from '../src/filter/itFilter';
import { formatTelegramMessages } from '../src/notify/telegram';
import { parseHtmlList, parseJsonLdJobs, parseRssFeed, parseTopCvHtml } from '../src/sources/scraper';
import { MemoryStore } from '../src/storage/stateStore';
import { AnalyzedJob, SourceConfig, StoredJobRecord } from '../src/types';
import {
  canonicalizeUrl,
  extractDeadline,
  extractSalary,
  isValidDirectArticleUrl,
} from '../src/utils/text';

test('IT Filter: nhận diện đúng tuyển dụng IT bệnh viện (HIS/LIS/PACS, kỹ sư CNTT, không dấu)', () => {
  const res1 = evaluateItJob({
    title: 'Thông báo tuyển dụng viên chức Kỹ sư Công nghệ thông tin năm 2026',
    body: 'Bệnh viện Đa khoa tỉnh Nam Định tuyển dụng vận hành phần mềm HIS, LIS, PACS và quản trị mạng.',
    localScope: true,
  });
  assert.equal(res1.isMatch, true);
  assert.ok(res1.matchedKeywords.includes('kỹ sư công nghệ thông tin'));
  assert.ok(res1.matchedKeywords.includes('HIS'));
  assert.ok(res1.matchedKeywords.includes('PACS'));

  const res2 = evaluateItJob({
    title: 'Tuyen dung nhan vien IT Helpdesk KCN Hoa Xa - Ninh Binh',
    body: 'Ho tro mang LAN, ERP, phan mem noi bo.',
    localScope: false,
  });
  assert.equal(res2.isMatch, true);
  assert.ok(res2.matchedLocations.includes('Ninh Bình'));
});

test('IT Filter: tránh tin giả dương (đấu thầu, bác sĩ/điều dưỡng, từ chứa chuỗi it)', () => {
  // Tin đấu thầu mua sắm thiết bị CNTT không phải tuyển dụng
  const tender = evaluateItJob({
    title: 'Thông báo mời chào giá mua sắm thiết bị công nghệ thông tin và phần mềm HIS',
    body: 'Yêu cầu báo giá máy chủ cho bệnh viện.',
    localScope: true,
  });
  assert.equal(tender.isMatch, false);
  assert.equal(tender.isExcluded, true);

  // Tin tuyển bác sĩ, điều dưỡng không có IT
  const medicalOnly = evaluateItJob({
    title: 'Thông báo tuyển dụng Bác sĩ đa khoa và Điều dưỡng viên năm 2026',
    body: 'Bệnh viện tuyển dụng 10 bác sĩ, 15 điều dưỡng, làm việc tại TP. Nam Định.',
    localScope: true,
  });
  assert.equal(medicalOnly.isMatch, false);

  // Chuỗi chứa "it" nhưng không phải nguyên từ IT (unit, limit, thịt, chính trị)
  const substringFalsePositive = evaluateItJob({
    title: 'Tuyển dụng nhân viên kinh doanh thị trường và quản lý chất lượng (limit time)',
    body: 'Làm việc tại Nam Định, môi trường chuyên nghiệp with high salary.',
    localScope: true,
  });
  assert.equal(substringFalsePositive.isMatch, false);

  // Tin IT nhưng ngoài địa bàn Nam Định / Ninh Bình
  const wrongProvince = evaluateItJob({
    title: 'Tuyển dụng Kỹ sư Công nghệ thông tin (Backend Developer)',
    body: 'Làm việc tại Quận 1, TP. Hồ Chí Minh.',
    localScope: false,
    isJobBoard: true,
  });
  assert.equal(wrongProvince.isMatch, false);
});

test('Text utils: chuẩn hóa URL, trích xuất hạn nộp và mức lương', () => {
  const url = canonicalizeUrl('https://benhviendakhoanamdinh.vn/tin-tuc/tuyen-dung/?utm_source=fb&b=2&a=1#top');
  assert.equal(url, 'https://benhviendakhoanamdinh.vn/tin-tuc/tuyen-dung/?a=1&b=2');

  assert.equal(extractDeadline('Thời hạn nhận hồ sơ đến hết ngày 30/06/2026.'), '30/06/2026');
  assert.equal(extractSalary('Mức lương: 12 - 18 triệu đồng/tháng'), '12 - 18 triệu');
});

test('Parser: đọc HTML list, TopCV HTML và RSS feed', () => {
  const htmlSource: SourceConfig = {
    id: 'test-bv',
    name: 'BV Test',
    url: 'https://benhviendakhoanamdinh.vn/',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
  };
  const html = `
    <div class="news-item">
      <a href="/thong-bao-tuyen-dung-cntt-2026">Thông báo tuyển dụng viên chức CNTT năm 2026</a>
      <span>Hạn nộp hồ sơ: 15/05/2026</span>
    </div>
  `;
  const list = parseHtmlList(html, htmlSource);
  assert.equal(list.length, 1);
  assert.equal(list[0].deadline, '15/05/2026');

  const topcvSource: SourceConfig = {
    id: 'test-topcv',
    name: 'TopCV',
    url: 'https://www.topcv.vn/',
    category: 'job_board',
    priority: 1,
    reliability: 'medium',
    localScope: false,
    isRecruitmentSource: true,
    parser: 'topcv',
  };
  const topcvHtml = `
    <div class="job-item-search-result">
      <h3><a href="/viec-lam/nhan-vien-it-support/123.html">Nhân viên IT Support</a></h3>
      <div class="company">Công ty TNHH KCN Bảo Minh</div>
      <div class="address">Nam Định</div>
      <div class="title-salary">10 - 15 triệu</div>
    </div>
  `;
  const topcvJobs = parseTopCvHtml(topcvHtml, topcvSource);
  assert.equal(topcvJobs.length, 1);
  assert.equal(topcvJobs[0].location, 'Nam Định');

  const rssSource: SourceConfig = {
    id: 'test-rss',
    name: 'RSS',
    url: 'https://news.google.com/rss',
    category: 'search_social',
    priority: 3,
    reliability: 'medium',
    localScope: false,
    parser: 'rss',
  };
  const rss = `
    <rss><channel><item>
      <title>Tuyển dụng nhân viên IT tại KCN Hòa Xá Nam Định</title>
      <link>https://example.com/job-it-nam-dinh</link>
      <description>Lương 12 - 16 triệu</description>
    </item></channel></rss>
  `;
  const rssJobs = parseRssFeed(rss, rssSource);
  assert.equal(rssJobs.length, 1);
  assert.equal(rssJobs[0].url, 'https://example.com/job-it-nam-dinh');
});

test('Diff & Lock: chống trùng, báo thay đổi quan trọng và khóa chống chạy chồng', async () => {
  const store = new MemoryStore();
  const token1 = await store.acquireLock('cron-main', 60);
  assert.ok(token1);
  const token2 = await store.acquireLock('cron-main', 60);
  assert.equal(token2, null);
  await store.releaseLock('cron-main', token1);
  const token3 = await store.acquireLock('cron-main', 60);
  assert.ok(token3);

  const canonicalUrl = 'https://benhviendakhoanamdinh.vn/tuyen-dung-cntt';
  const baseJob: AnalyzedJob = {
    id: buildJobId(canonicalUrl),
    sourceId: 'bvdk-namdinh',
    sourceName: 'BV Đa khoa Nam Định',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    title: 'Tuyển dụng Kỹ sư CNTT',
    url: canonicalUrl,
    canonicalUrl,
    applyUrl: 'https://forms.gle/exampleApplyForm',
    location: 'Nam Định',
    deadline: '15/05/2026',
    pdfUrls: [],
    matchedKeywords: ['kỹ sư công nghệ thông tin'],
    matchedLocations: ['Nam Định'],
    score: 7,
    contentHash: buildContentHash({
      title: 'Tuyển dụng Kỹ sư CNTT',
      deadline: '15/05/2026',
      location: 'Nam Định',
      pdfUrls: [],
    }),
  };

  const firstEvent = detectJobChange(null, baseJob);
  assert.equal(firstEvent?.type, 'new');

  const stored: StoredJobRecord = {
    id: baseJob.id,
    sourceId: baseJob.sourceId,
    title: baseJob.title,
    canonicalUrl: baseJob.canonicalUrl,
    location: baseJob.location,
    deadline: baseJob.deadline,
    pdfUrls: baseJob.pdfUrls,
    contentHash: baseJob.contentHash,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };

  // Trùng hoàn toàn -> null
  assert.equal(detectJobChange(stored, baseJob), null);

  // Thay đổi hạn nộp + thêm PDF -> updated
  const updatedJob: AnalyzedJob = {
    ...baseJob,
    deadline: '30/05/2026',
    pdfUrls: ['https://benhviendakhoanamdinh.vn/files/thong-bao.pdf'],
    contentHash: buildContentHash({
      title: baseJob.title,
      deadline: '30/05/2026',
      location: baseJob.location,
      pdfUrls: ['https://benhviendakhoanamdinh.vn/files/thong-bao.pdf'],
    }),
  };
  const secondEvent = detectJobChange(stored, updatedJob);
  assert.equal(secondEvent?.type, 'updated');
  assert.equal(secondEvent?.changes?.length, 2);

  // Format Telegram có link gốc, link ứng tuyển, độ tin cậy nguồn và chia chunk an toàn
  const messages = formatTelegramMessages([firstEvent!, secondEvent!]);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].includes('https://benhviendakhoanamdinh.vn/tuyen-dung-cntt'));
  assert.ok(messages[0].includes('https://forms.gle/exampleApplyForm'));
  assert.ok(messages[0].includes('Độ tin cậy:'));
  assert.ok(messages[0].includes('[MỚI]'));
  assert.ok(messages[0].includes('[CẬP NHẬT]'));
});

test('Tin cực ngắn chỉ có "IT" + link ở nguồn tuyển dụng địa phương, JSON-LD, chống link danh mục và chống trùng', () => {
  // 1. Tin cực ngắn chỉ có "IT" và link ở nguồn tuyển dụng địa phương vẫn khớp
  const shortSource: SourceConfig = {
    id: 'tuyendung-namdinh',
    name: 'Tuyển dụng Nam Định',
    url: 'https://tuyendungnamdinh.vn/viec-lam/',
    category: 'job_board',
    priority: 1,
    reliability: 'medium',
    localScope: true,
    isRecruitmentSource: true,
    parser: 'html_list',
  };
  const shortHtml = `
    <ul>
      <li><a href="/viec-lam/">Danh mục việc làm</a></li>
      <li><a href="/viec-lam/tuyen-it-12345">IT</a></li>
    </ul>
  `;
  const parsed = parseHtmlList(shortHtml, shortSource);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'IT');
  assert.equal(parsed[0].url, 'https://tuyendungnamdinh.vn/viec-lam/tuyen-it-12345');

  const evalShort = evaluateItJob({
    title: parsed[0].title,
    body: '',
    localScope: true,
    isRecruitmentSource: true,
  });
  assert.equal(evalShort.isMatch, true);
  assert.ok(evalShort.matchedKeywords.includes('IT'));

  // 2. Tuyệt đối không nhận link danh mục hoặc trang Facebook gốc
  assert.equal(
    isValidDirectArticleUrl('https://www.mathanoinamdinh.vn/blogs/tuyen-dung', 'https://www.mathanoinamdinh.vn/blogs/tuyen-dung'),
    false
  );
  assert.equal(
    isValidDirectArticleUrl('https://tuyendungnamdinh.vn/viec-lam/?page=2', 'https://tuyendungnamdinh.vn/viec-lam/'),
    false
  );
  assert.equal(
    isValidDirectArticleUrl('https://www.facebook.com/tuyendungnamdinh'),
    false
  );
  assert.equal(
    isValidDirectArticleUrl('https://www.facebook.com/tuyendungnamdinh/posts/1234567890'),
    true
  );

  // 3. JSON-LD JobPosting có link bài gốc & link ứng tuyển thật
  const jsonLdHtml = `
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": "Ky su cong nghe thong tin",
        "url": "https://www.mathanoinamdinh.vn/blogs/tuyen-dung/ky-su-cntt-2026",
        "applyUrl": "https://docs.google.com/forms/d/e/1FAIpQLSfTest/viewform",
        "description": "Tuyen dung CNTT tai Nam Dinh"
      }
    </script>
  `;
  const ldJobs = parseJsonLdJobs(jsonLdHtml, shortSource);
  assert.equal(ldJobs.length, 1);
  assert.equal(ldJobs[0].applyUrl, 'https://docs.google.com/forms/d/e/1FAIpQLSfTest/viewform');

  // 4. Chống trùng theo URL chuẩn hóa (khác utm_source vẫn ra cùng jobId)
  const id1 = buildJobId(canonicalizeUrl('https://tuyendungnamdinh.vn/viec-lam/tuyen-it-12345?utm_source=fb'));
  const id2 = buildJobId(canonicalizeUrl('https://tuyendungnamdinh.vn/viec-lam/tuyen-it-12345/'));
  assert.equal(id1, id2);
});
