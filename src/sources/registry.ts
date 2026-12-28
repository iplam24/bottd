import { SourceConfig } from '../types';

/**
 * Danh sách nguồn quét tuyển dụng IT toàn địa bàn Nam Định cũ và tỉnh Ninh Bình mới.
 * Ưu tiên dữ liệu miễn phí: API công khai / RSS / Atom -> JSON-LD -> HTML.
 * Ưu tiên 1: Bệnh viện, viên chức, cổng việc làm địa phương, TopCV.
 * Ưu tiên 2: Sở ban ngành, trường đại học/cao đẳng, cổng thông tin tỉnh.
 * Ưu tiên 3: Tìm kiếm bổ sung (Google News RSS) & Facebook công khai qua RSS/Atom cấu hình hợp pháp.
 */
export const SOURCES: SourceConfig[] = [
  // === ƯU TIÊN 1: NGUỒN TRỌNG ĐIỂM ===
  {
    id: 'bvdk-namdinh',
    name: 'Bệnh viện Đa khoa tỉnh Nam Định',
    url: 'https://benhviendakhoanamdinh.vn/',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Ưu tiên cao nhất - trang chủ & mục thông báo/tuyển dụng bệnh viện tuyến tỉnh',
  },
  {
    id: 'mathanoi-namdinh',
    name: 'Bệnh viện Mắt Hà Nội - Nam Định',
    url: 'https://www.mathanoinamdinh.vn/blogs/tuyen-dung',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    isRecruitmentSource: true,
    parser: 'html_list',
    linkSelectors: ['a[href*="/blogs/tuyen-dung/"]'],
    fetchDetails: true,
    notes: 'Chuyên mục tuyển dụng chính thức Bệnh viện Mắt Hà Nội - Nam Định',
  },
  {
    id: 'tuyendung-namdinh',
    name: 'Tuyển dụng Nam Định',
    url: 'https://tuyendungnamdinh.vn/viec-lam/',
    category: 'job_board',
    priority: 1,
    reliability: 'medium',
    localScope: true,
    isRecruitmentSource: true,
    parser: 'html_list',
    linkSelectors: ['a[href*="/viec-lam/"]'],
    fetchDetails: true,
    notes: 'Cổng việc làm địa phương Nam Định (doanh nghiệp, KCN, đơn vị tại tỉnh)',
  },
  {
    id: 'vieclam-namdinh',
    name: 'Trung tâm Dịch vụ việc làm Nam Định',
    url: 'https://vieclamnamdinh.gov.vn/',
    category: 'public_sector',
    priority: 1,
    reliability: 'high',
    localScope: true,
    isRecruitmentSource: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Cổng việc làm chính thức của tỉnh Nam Định cũ (doanh nghiệp, KCN, đơn vị địa phương)',
  },
  {
    id: 'topcv-namdinh-it',
    name: 'TopCV - IT Nam Định',
    url: 'https://www.topcv.vn/tim-viec-lam-cong-nghe-thong-tin-tai-nam-dinh-kl36',
    category: 'job_board',
    priority: 1,
    reliability: 'medium',
    localScope: false,
    isRecruitmentSource: true,
    parser: 'topcv',
    fetchDetails: false,
    notes: 'Sàn việc làm TopCV khu vực Nam Định (nhóm CNTT)',
  },
  {
    id: 'topcv-ninhbinh-it',
    name: 'TopCV - IT Ninh Bình',
    url: 'https://www.topcv.vn/tim-viec-lam-cong-nghe-thong-tin-tai-ninh-binh-kl38',
    category: 'job_board',
    priority: 1,
    reliability: 'medium',
    localScope: false,
    isRecruitmentSource: true,
    parser: 'topcv',
    fetchDetails: false,
    notes: 'Sàn việc làm TopCV khu vực Ninh Bình (bao gồm địa danh mới sau sáp nhập)',
  },

  // === ƯU TIÊN 1-2: BỆNH VIỆN & VIÊN CHỨC / NHÀ NƯỚC ===
  {
    id: 'bvnhi-namdinh',
    name: 'Bệnh viện Nhi tỉnh Nam Định',
    url: 'https://benhviennhinamdinh.vn/',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Bệnh viện chuyên khoa tuyến tỉnh - thường đăng tin tuyển viên chức/hợp đồng CNTT',
  },
  {
    id: 'bvps-namdinh',
    name: 'Bệnh viện Phụ sản tỉnh Nam Định',
    url: 'https://benhvienphusannamdinh.vn/',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Bệnh viện Phụ sản Nam Định',
  },
  {
    id: 'soyte-ninhbinh',
    name: 'Sở Y tế tỉnh Ninh Bình',
    url: 'https://soyte.ninhbinh.gov.vn/',
    category: 'hospital',
    priority: 1,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Thông báo tuyển dụng viên chức y tế & CNTT bệnh viện toàn tỉnh Ninh Bình mới',
  },
  {
    id: 'sonoivu-ninhbinh',
    name: 'Sở Nội vụ tỉnh Ninh Bình',
    url: 'https://sonoivu.ninhbinh.gov.vn/',
    category: 'public_sector',
    priority: 1,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Thông báo thi tuyển/xét tuyển công chức, viên chức cấp tỉnh',
  },
  {
    id: 'namdinh-gov',
    name: 'Cổng TTĐT Nam Định',
    url: 'https://namdinh.gov.vn/',
    category: 'public_sector',
    priority: 2,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Thông báo hành chính, tuyển dụng cơ quan nhà nước địa bàn Nam Định cũ',
  },
  {
    id: 'ninhbinh-gov',
    name: 'Cổng TTĐT tỉnh Ninh Bình',
    url: 'https://ninhbinh.gov.vn/',
    category: 'public_sector',
    priority: 2,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Cổng thông tin chính thức tỉnh Ninh Bình mới',
  },

  // === ƯU TIÊN 2: TRƯỜNG ĐẠI HỌC / CAO ĐẲNG ===
  {
    id: 'ndun-edu',
    name: 'ĐH Điều dưỡng Nam Định',
    url: 'https://ndun.edu.vn/',
    category: 'education',
    priority: 2,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Tuyển dụng viên chức/nhân sự CNTT khối trường đại học y dược tại Nam Định',
  },
  {
    id: 'nute-edu',
    name: 'ĐH Sư phạm Kỹ thuật Nam Định',
    url: 'https://nute.edu.vn/',
    category: 'education',
    priority: 2,
    reliability: 'high',
    localScope: true,
    parser: 'html_list',
    fetchDetails: true,
    notes: 'Tuyển dụng giảng viên, kỹ sư CNTT tại ĐH SPKT Nam Định',
  },

  // === ƯU TIÊN 3: TÌM KIẾM BỔ SUNG & FACEBOOK CÔNG KHAI QUA RSS HỢP PHÁP ===
  {
    id: 'gnews-it-namdinh',
    name: 'Google News RSS - Tuyển dụng IT Nam Định / KCN',
    url: 'https://news.google.com/rss/search?q=%22tuy%E1%BB%83n+d%E1%BB%A5ng%22+(IT+OR+CNTT+OR+%22c%C3%B4ng+ngh%E1%BB%87+th%C3%B4ng+tin%22)+%22Nam+%C4%90%E1%BB%8Bnh%22&hl=vi&gl=VN&ceid=VN:vi',
    category: 'search_social',
    priority: 3,
    reliability: 'medium',
    localScope: false,
    parser: 'rss',
    fetchDetails: false,
    notes: 'Tìm kiếm bổ sung tin tuyển dụng IT doanh nghiệp, KCN, bệnh viện tại Nam Định',
  },
  {
    id: 'gnews-it-ninhbinh',
    name: 'Google News RSS - Tuyển dụng IT Ninh Bình / Bệnh viện',
    url: 'https://news.google.com/rss/search?q=%22tuy%E1%BB%83n+d%E1%BB%A5ng%22+(IT+OR+CNTT+OR+%22c%C3%B4ng+ngh%E1%BB%87+th%C3%B4ng+tin%22+OR+HIS)+%22Ninh+B%C3%ACnh%22&hl=vi&gl=VN&ceid=VN:vi',
    category: 'search_social',
    priority: 3,
    reliability: 'medium',
    localScope: false,
    parser: 'rss',
    fetchDetails: false,
    notes: 'Tìm kiếm bổ sung tin tuyển dụng IT địa bàn Ninh Bình mới',
  },
  {
    id: 'gnews-fb-public-namdinh',
    name: 'Google News RSS - Bài đăng công khai Facebook (Nam Định / Ninh Bình)',
    url: 'https://news.google.com/rss/search?q=site%3Afacebook.com+%22tuy%E1%BB%83n+d%E1%BB%A5ng%22+(IT+OR+CNTT)+(%22Nam+%C4%90%E1%BB%8Bnh%22+OR+%22Ninh+B%C3%ACnh%22)&hl=vi&gl=VN&ceid=VN:vi',
    category: 'search_social',
    priority: 3,
    reliability: 'low',
    localScope: false,
    parser: 'rss',
    fetchDetails: false,
    notes: 'Chỉ đọc kết quả Facebook công khai đã được công cụ tìm kiếm index hợp pháp, không vượt đăng nhập',
  },
];

/**
 * Kết hợp danh sách nguồn mặc định với các feed RSS/Atom Facebook công khai
 * do người dùng cấu hình qua biến môi trường FB_PUBLIC_RSS_URLS (ngăn cách bởi dấu phẩy).
 */
export function getConfiguredSources(env: NodeJS.ProcessEnv = process.env): SourceConfig[] {
  const extraRaw = (env.FB_PUBLIC_RSS_URLS ?? '').trim();
  if (!extraRaw) return SOURCES;

  const extraUrls = extraRaw
    .split(/[\n,]+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));

  const extraSources: SourceConfig[] = extraUrls.map((url, idx) => ({
    id: `fb-public-rss-${idx + 1}`,
    name: `Facebook Công Khai RSS #${idx + 1}`,
    url,
    category: 'search_social',
    priority: 3,
    reliability: 'low',
    localScope: false,
    parser: 'rss',
    fetchDetails: false,
    notes: 'Feed RSS/Atom Facebook công khai do người dùng cấu hình (không đăng nhập/vượt quyền)',
  }));

  return [...SOURCES, ...extraSources];
}
