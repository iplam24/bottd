import { normalizeText } from '../utils/text';

export interface FilterEvaluation {
  isMatch: boolean;
  isRecruitment: boolean;
  isItRole: boolean;
  isTargetLocation: boolean;
  isExcluded: boolean;
  score: number;
  matchedKeywords: string[];
  matchedLocations: string[];
  rejectReason?: string;
}

/**
 * Tạo regex khớp nguyên từ (word boundary) cho chuỗi đã bỏ dấu, chữ thường.
 * Không dùng \b đơn thuần vì dễ dính gạch dưới; dùng ranh giới không phải chữ-số.
 */
function buildWholeWordRegex(phrase: string): RegExp {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
}

const IT_STRONG_PHRASES: Array<{ label: string; pattern: RegExp; weight: number }> = [
  { label: 'kỹ sư công nghệ thông tin', pattern: buildWholeWordRegex('ky su cong nghe thong tin'), weight: 5 },
  { label: 'công nghệ thông tin', pattern: buildWholeWordRegex('cong nghe thong tin'), weight: 4 },
  { label: 'CNTT', pattern: buildWholeWordRegex('cntt'), weight: 4 },
  { label: 'an toàn thông tin', pattern: buildWholeWordRegex('an toan thong tin'), weight: 4 },
  { label: 'quản trị mạng', pattern: buildWholeWordRegex('quan tri mang'), weight: 4 },
  { label: 'quản trị hệ thống', pattern: buildWholeWordRegex('quan tri he thong'), weight: 4 },
  { label: 'hệ thống thông tin', pattern: buildWholeWordRegex('he thong thong tin'), weight: 3 },
  { label: 'chuyển đổi số', pattern: buildWholeWordRegex('chuyen doi so'), weight: 3 },
  { label: 'bệnh án điện tử', pattern: buildWholeWordRegex('benh an dien tu'), weight: 3 },
  { label: 'HIS', pattern: buildWholeWordRegex('his'), weight: 3 },
  { label: 'LIS', pattern: buildWholeWordRegex('lis'), weight: 3 },
  { label: 'PACS', pattern: buildWholeWordRegex('pacs'), weight: 4 },
  { label: 'EMR', pattern: buildWholeWordRegex('emr'), weight: 3 },
  { label: 'ERP', pattern: buildWholeWordRegex('erp'), weight: 4 },
  { label: 'SAP', pattern: buildWholeWordRegex('sap'), weight: 3 },
  { label: 'Odoo', pattern: buildWholeWordRegex('odoo'), weight: 4 },
  { label: 'helpdesk', pattern: buildWholeWordRegex('helpdesk'), weight: 4 },
  { label: 'IT support', pattern: buildWholeWordRegex('it support'), weight: 5 },
  { label: 'IT helpdesk', pattern: buildWholeWordRegex('it helpdesk'), weight: 5 },
  { label: 'nhân viên IT', pattern: buildWholeWordRegex('nhan vien it'), weight: 5 },
  { label: 'chuyên viên IT', pattern: buildWholeWordRegex('chuyen vien it'), weight: 5 },
  { label: 'kỹ sư IT', pattern: buildWholeWordRegex('ky su it'), weight: 5 },
  { label: 'kỹ thuật viên IT', pattern: buildWholeWordRegex('ky thuat vien it'), weight: 5 },
  { label: 'quản trị IT', pattern: buildWholeWordRegex('quan tri it'), weight: 5 },
  { label: 'phòng IT', pattern: buildWholeWordRegex('phong it'), weight: 4 },
  { label: 'tổ IT', pattern: buildWholeWordRegex('to it'), weight: 4 },
  { label: 'lập trình viên', pattern: buildWholeWordRegex('lap trinh vien'), weight: 5 },
  { label: 'phần mềm', pattern: buildWholeWordRegex('phan mem'), weight: 3 },
  { label: 'kỹ sư phần mềm', pattern: buildWholeWordRegex('ky su phan mem'), weight: 5 },
  { label: 'phát triển phần mềm', pattern: buildWholeWordRegex('phat trien phan mem'), weight: 4 },
  { label: 'developer', pattern: buildWholeWordRegex('developer'), weight: 4 },
  { label: 'software engineer', pattern: buildWholeWordRegex('software engineer'), weight: 5 },
  { label: 'backend', pattern: buildWholeWordRegex('backend'), weight: 4 },
  { label: 'frontend', pattern: buildWholeWordRegex('frontend'), weight: 4 },
  { label: 'fullstack', pattern: buildWholeWordRegex('fullstack'), weight: 4 },
  { label: 'devops', pattern: buildWholeWordRegex('devops'), weight: 4 },
  { label: 'system admin', pattern: buildWholeWordRegex('system admin'), weight: 4 },
  { label: 'sysadmin', pattern: buildWholeWordRegex('sysadmin'), weight: 4 },
  { label: 'network engineer', pattern: buildWholeWordRegex('network engineer'), weight: 4 },
  { label: 'cơ sở dữ liệu', pattern: buildWholeWordRegex('co so du lieu'), weight: 3 },
  { label: 'SQL', pattern: buildWholeWordRegex('sql'), weight: 3 },
  { label: 'DBA', pattern: buildWholeWordRegex('dba'), weight: 4 },
  { label: 'kiểm thử phần mềm', pattern: buildWholeWordRegex('kiem thu phan mem'), weight: 4 },
  { label: 'tester', pattern: buildWholeWordRegex('tester'), weight: 3 },
  { label: 'hạ tầng mạng', pattern: buildWholeWordRegex('ha tang mang'), weight: 4 },
  { label: 'mạng máy tính', pattern: buildWholeWordRegex('mang may tinh'), weight: 4 },
  { label: 'kỹ thuật máy tính', pattern: buildWholeWordRegex('ky thuat may tinh'), weight: 3 },
  { label: 'hỗ trợ kỹ thuật máy tính', pattern: buildWholeWordRegex('ho tro ky thuat may tinh'), weight: 4 },
];

/**
 * Từ khóa "IT" đứng độc lập: kiểm tra chặt chẽ để tránh tiếng Anh ("it is", "for it")
 * và tránh chữ thường trong chuỗi không rõ ngữ cảnh.
 */
const STANDALONE_IT_UPPER_REGEX = /(?:^|[^A-Za-z0-9À-ỹ])IT(?:$|[^A-Za-z0-9À-ỹ])/;
const STANDALONE_IT_VI_CONTEXT = buildWholeWordRegex(
  '(?:tuyen|vi tri|nganh|mang|phong|bo phan|nhan su|vien chuc|chuyen mon)\\s+it'
);

const RECRUITMENT_SIGNALS: RegExp[] = [
  buildWholeWordRegex('tuyen dung'),
  buildWholeWordRegex('tuyen vien chuc'),
  buildWholeWordRegex('xet tuyen'),
  buildWholeWordRegex('thi tuyen'),
  buildWholeWordRegex('thong bao tuyen'),
  buildWholeWordRegex('can tuyen'),
  buildWholeWordRegex('viec lam'),
  buildWholeWordRegex('hop dong lao dong'),
  buildWholeWordRegex('tiep nhan ho so'),
  buildWholeWordRegex('nop ho so'),
  buildWholeWordRegex('vi tri viec lam'),
  buildWholeWordRegex('chi tieu tuyen'),
  buildWholeWordRegex('ke hoach tuyen'),
  buildWholeWordRegex('tuyen lao dong'),
  buildWholeWordRegex('tuyen nhan su'),
];

/**
 * Các tín hiệu KHÔNG phải tuyển dụng (đấu thầu, mua sắm, mời chào giá...)
 * Nếu xuất hiện mà không có tín hiệu tuyển dụng rõ ràng => loại để tránh giả dương.
 */
const NON_RECRUITMENT_NOISE: RegExp[] = [
  buildWholeWordRegex('moi chao gia'),
  buildWholeWordRegex('yeu cau bao gia'),
  buildWholeWordRegex('thong bao moi thau'),
  buildWholeWordRegex('ket qua lua chon nha thau'),
  buildWholeWordRegex('dau thau'),
  buildWholeWordRegex('mua sam thiet bi'),
  buildWholeWordRegex('goi thau'),
  buildWholeWordRegex('lich kham benh'),
  buildWholeWordRegex('lich truc'),
  buildWholeWordRegex('hoi thao khoa hoc'),
];

/**
 * Địa bàn Nam Định cũ + địa danh mới tỉnh Ninh Bình sau sáp nhập.
 */
const TARGET_LOCATIONS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Nam Định', pattern: buildWholeWordRegex('nam dinh') },
  { label: 'Ninh Bình', pattern: buildWholeWordRegex('ninh binh') },
  { label: 'TP. Nam Định', pattern: buildWholeWordRegex('tp nam dinh') },
  { label: 'Mỹ Lộc', pattern: buildWholeWordRegex('my loc') },
  { label: 'Vụ Bản', pattern: buildWholeWordRegex('vu ban') },
  { label: 'Ý Yên', pattern: buildWholeWordRegex('y yen') },
  { label: 'Nam Trực', pattern: buildWholeWordRegex('nam truc') },
  { label: 'Trực Ninh', pattern: buildWholeWordRegex('truc ninh') },
  { label: 'Xuân Trường', pattern: buildWholeWordRegex('xuan truong') },
  { label: 'Giao Thủy', pattern: buildWholeWordRegex('giao thuy') },
  { label: 'Hải Hậu', pattern: buildWholeWordRegex('hai hau') },
  { label: 'Nghĩa Hưng', pattern: buildWholeWordRegex('nghia hung') },
  { label: 'KCN Hòa Xá', pattern: buildWholeWordRegex('hoa xa') },
  { label: 'KCN Bảo Minh', pattern: buildWholeWordRegex('bao minh') },
  { label: 'KCN Mỹ Trung', pattern: buildWholeWordRegex('my trung') },
  { label: 'KCN Mỹ Thuận', pattern: buildWholeWordRegex('my thuan') },
  { label: 'KCN Rạng Đông', pattern: buildWholeWordRegex('rang dong') },
  { label: 'KCN Trung Thành', pattern: buildWholeWordRegex('trung thanh') },
  { label: 'KCN Hồng Tiến', pattern: buildWholeWordRegex('hong tien') },
  { label: 'KCN Xuân Kiên', pattern: buildWholeWordRegex('xuan kien') },
  { label: 'Tam Điệp', pattern: buildWholeWordRegex('tam diep') },
  { label: 'Hoa Lư', pattern: buildWholeWordRegex('hoa lu') },
];

export interface EvaluateJobInput {
  title: string;
  body?: string;
  locationText?: string;
  localScope: boolean;
  /** Nguồn là trang việc làm chuyên biệt thì mặc định đã là tin tuyển dụng */
  isJobBoard?: boolean;
  /** Nguồn là chuyên mục tuyển dụng/việc làm địa phương (tin cực ngắn chỉ nhắc IT vẫn báo) */
  isRecruitmentSource?: boolean;
}

export function evaluateItJob(input: EvaluateJobInput): FilterEvaluation {
  const rawCombined = [input.title, input.body ?? '', input.locationText ?? ''].join(' ');
  const normTitle = normalizeText(input.title);
  const normAll = normalizeText(rawCombined);

  const isRecruitment =
    Boolean(input.isJobBoard) ||
    Boolean(input.isRecruitmentSource) ||
    RECRUITMENT_SIGNALS.some((re) => re.test(normAll));

  const hasNoise = NON_RECRUITMENT_NOISE.some((re) => re.test(normTitle));
  const titleHasRecruitment = RECRUITMENT_SIGNALS.some((re) => re.test(normTitle));

  if (hasNoise && !titleHasRecruitment) {
    return {
      isMatch: false,
      isRecruitment: false,
      isItRole: false,
      isTargetLocation: input.localScope,
      isExcluded: true,
      score: 0,
      matchedKeywords: [],
      matchedLocations: [],
      rejectReason: 'Tin đấu thầu/mua sắm/thông báo hành chính, không phải tuyển dụng',
    };
  }

  // Khớp địa bàn
  const matchedLocations: string[] = [];
  for (const loc of TARGET_LOCATIONS) {
    if (loc.pattern.test(normAll)) {
      matchedLocations.push(loc.label);
    }
  }
  const isTargetLocation = input.localScope || matchedLocations.length > 0;

  // Khớp từ khóa IT
  const matchedKeywords: string[] = [];
  let score = 0;

  for (const kw of IT_STRONG_PHRASES) {
    if (kw.pattern.test(normAll)) {
      matchedKeywords.push(kw.label);
      score += kw.weight;
      if (kw.pattern.test(normTitle)) {
        score += 2;
      }
    }
  }

  // Kiểm tra "IT" viết hoa nguyên từ, theo ngữ cảnh tiếng Việt, hoặc tiêu đề cực ngắn chỉ ghi "IT"
  if (
    STANDALONE_IT_UPPER_REGEX.test(rawCombined) ||
    STANDALONE_IT_VI_CONTEXT.test(normAll) ||
    normTitle === 'it'
  ) {
    if (!matchedKeywords.includes('IT')) {
      matchedKeywords.push('IT');
      score += STANDALONE_IT_UPPER_REGEX.test(input.title) || normTitle === 'it' ? 5 : 3;
    }
  }

  // Ngăn giả dương với "HIS" tiếng Anh (chỉ tính HIS nếu có thêm ngữ cảnh y tế/bệnh viện/CNTT)
  if (matchedKeywords.length === 1 && matchedKeywords[0] === 'HIS') {
    const medicalOrItContext = /(benh vien|y te|phan mem|he thong|lis|pacs|emr|cntt|cong nghe thong tin)/i;
    if (!medicalOrItContext.test(normAll)) {
      matchedKeywords.length = 0;
      score = 0;
    }
  }

  const isItRole = matchedKeywords.length > 0 && score >= 3;

  if (!isRecruitment) {
    return {
      isMatch: false,
      isRecruitment: false,
      isItRole,
      isTargetLocation,
      isExcluded: false,
      score,
      matchedKeywords,
      matchedLocations,
      rejectReason: 'Không có tín hiệu tuyển dụng',
    };
  }

  if (!isTargetLocation) {
    return {
      isMatch: false,
      isRecruitment: true,
      isItRole,
      isTargetLocation: false,
      isExcluded: false,
      score,
      matchedKeywords,
      matchedLocations,
      rejectReason: 'Ngoài địa bàn Nam Định cũ / Ninh Bình mới',
    };
  }

  if (!isItRole) {
    return {
      isMatch: false,
      isRecruitment: true,
      isItRole: false,
      isTargetLocation: true,
      isExcluded: false,
      score,
      matchedKeywords,
      matchedLocations,
      rejectReason: 'Không khớp vị trí IT/CNTT',
    };
  }

  return {
    isMatch: true,
    isRecruitment: true,
    isItRole: true,
    isTargetLocation: true,
    isExcluded: false,
    score,
    matchedKeywords,
    matchedLocations,
  };
}
