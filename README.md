# Bot Telegram Săn Tuyển Dụng IT — Nam Định (cũ) & Ninh Bình (mới)

Bot Telegram tự động quét, lọc và thông báo tin tuyển dụng **IT / Công nghệ thông tin** trên toàn địa bàn **Nam Định cũ** (kể cả địa danh mới thuộc **tỉnh Ninh Bình** sau sáp nhập), ưu tiên **bệnh viện, viên chức, cơ quan nhà nước**, đồng thời bao phủ **trường học, doanh nghiệp, KCN, sàn việc làm và tìm kiếm công khai**.

## Tính năng chính

- **Ưu tiên dữ liệu miễn phí**: API công khai / RSS / Atom → JSON-LD (`JobPosting`, `Article`) → HTML.
- **Vận hành Vercel ONLY (Vercel Hobby daily)**:
  - `vercel.json` cấu hình sẵn cron **Vercel Hobby daily** (`0 1 * * *` ~ 08:00 giờ Việt Nam) gọi `/api/cron` với `maxDuration: 60`.
  - `/api/cron` mặc định quét **toàn bộ nguồn hoạt động** (`SOURCES_PER_BATCH=0`, chạy song song từng nhóm 4 nguồn) trong 1 lần chạy daily, không bị bỏ sót do chia batch.
  - Endpoint Telegram Webhook `/api/webhook` (`maxDuration: 60`) xác thực `X-Telegram-Bot-Api-Secret-Token` dẫn xuất HMAC từ `CRON_SECRET`, chỉ cho phép chat riêng đúng `TELEGRAM_CHAT_ID`, chống trùng `update_id` bằng Redis.
  - Hỗ trợ đầy đủ menu 6 lệnh tiếng Việt: `/start`, `/scan` (có chống spam, báo đang quét, quét thật và tổng kết kể cả 0 tin), `/today` (danh sách việc hôm nay theo `Asia/Ho_Chi_Minh` từ cả cron và scan), `/status` (lần quét gần nhất), `/sources` (danh sách nguồn), `/test` (kiểm tra Redis và Telegram).
  - Endpoint kích hoạt một lần `/api/setup` (`maxDuration: 30`, bắt buộc xác thực `Authorization: Bearer <CRON_SECRET>` fail-closed trả `401` nếu thiếu/sai, chỉ chạy trên `VERCEL_ENV=production`, URL cố định, không tham số, khóa atomic Redis).
  - Endpoint kiểm tra tình trạng `/api/health`.
  - `.github/workflows/cron.yml` **không tự chạy theo lịch** (đã bỏ `schedule`), chỉ giữ `workflow_dispatch` để bấm chạy thủ công khi cần.
- **Lưu trạng thái bền vững & Chống chạy chồng**:
  - Hỗ trợ **Upstash Redis REST API** (free tier) hoặc **PostgreSQL** (`DATABASE_URL` — Neon / Supabase).
  - Có **khóa phân tán (distributed lock)** chống chạy chồng khi cron gọi sát nhau.
  - **Chống trùng** theo URL chuẩn hóa và **báo thay đổi quan trọng** (gia hạn/đổi hạn nộp, đổi mức lương, đổi tiêu đề, bổ sung tệp PDF đính kèm).
  - **Chống spam tin cũ**: chế độ `BOOTSTRAP_SILENT=true` ở lần chạy đầu tiên và lọc tuổi tin theo `MAX_JOB_AGE_DAYS`.
- **Link bài gốc chuẩn & Độ tin cậy nguồn**:
  - **Bắt buộc link trực tiếp bài gốc hợp lệ**; tuyệt đối không gửi link trang chủ, danh mục, phân trang hay trang gốc Facebook.
  - Tự động gắn **link ứng tuyển** (`applyUrl`) nếu trang gốc/JSON-LD có link thật (Google Form, mailto, nút ứng tuyển).
  - Hiển thị **độ tin cậy nguồn** (`Cao (Chính thức)`, `Trung bình`, `Thấp (Công khai / Mạng XH)`).
- **Đọc chi tiết & PDF tuyển dụng**:
  - Tự động đọc trang chi tiết bài đăng và trích xuất nội dung tệp `.pdf` đính kèm (tối đa 5MB/tệp).
- **Bộ lọc IT chính xác, không bỏ sót tin ngắn ở nguồn địa phương**:
  - Chỉ cần nhắc `IT` nguyên từ, `CNTT`, `kỹ sư công nghệ thông tin`, `công nghệ thông tin` (kể cả không dấu), ngay cả **tin cực ngắn thiếu thông tin** trên các nguồn tuyển dụng địa phương vẫn báo.
  - Hỗ trợ thêm `HIS`, `LIS`, `PACS`, `EMR`, `ERP`, `helpdesk`, `quản trị mạng`, `phần mềm`, `lập trình viên`, `SQL`, `DBA`, v.v.
  - Tự động loại trừ tin đấu thầu, mời chào giá, mua sắm thiết bị, lịch khám bệnh và tin y tế thuần túy (chỉ tuyển bác sĩ/điều dưỡng).

---

## Cài đặt biến môi trường

Sao chép `.env.example` thành `.env` (khi chạy local) hoặc khai báo trong **Vercel Project Settings → Environment Variables**:

| Biến môi trường | Bắt buộc | Mô tả |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Có (khi gửi thật) | Token bot từ `@BotFather` |
| `TELEGRAM_CHAT_ID` | Có (khi gửi thật) | Chat ID người nhận / nhóm / kênh |
| `CRON_SECRET` | Có | Chuỗi bí mật dài dùng xác thực `/api/cron` |
| `UPSTASH_REDIS_REST_URL` | Khuyến nghị | URL REST của Upstash Redis |
| `UPSTASH_REDIS_REST_TOKEN` | Khuyến nghị | Token REST của Upstash Redis |
| `DATABASE_URL` | Thay thế Redis | Connection string PostgreSQL (Neon / Supabase / Vercel Postgres) |
| `BOOTSTRAP_SILENT` | Không (`true`) | `true`: lần chạy đầu chỉ lưu mốc, không spam tin cũ |
| `MAX_JOB_AGE_DAYS` | Không (`45`) | Bỏ qua tin cũ hơn số ngày này |
| `RUN_TIME_BUDGET_MS` | Không (`48000`) | Ngân sách thời gian mỗi lần chạy serverless (ms) |
| `FETCH_TIMEOUT_MS` | Không (`8000`) | Timeout mỗi HTTP request (ms) |
| `SOURCES_PER_BATCH` | Không (`6`) | Số nguồn quét mỗi lô xoay vòng |
| `MAX_DETAIL_PER_SOURCE` | Không (`4`) | Số trang chi tiết/PDF đọc sâu tối đa mỗi nguồn |
| `FB_PUBLIC_RSS_URLS` | Không | Danh sách URL RSS/Atom Facebook công khai (Google Alerts RSS / RSS công khai hợp pháp, ngăn cách bằng dấu phẩy) |

---

## Vận hành & Kiểm thử

```bash
# Cài đặt gói phụ thuộc
npm install --ignore-scripts

# Build TypeScript
npm run build

# Chạy bộ unit test tự động
npm test

# Chạy smoke test dry-run (kiểm chứng HTTP thực tế, KHÔNG gửi Telegram)
npm run smoke
```

### Vận hành trên Vercel Hobby (Daily — mặc định)
1. Import repo lên **Vercel** (gói Hobby miễn phí).
2. Khai báo các biến môi trường bắt buộc trong **Vercel Project Settings → Environment Variables**:
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_CHAT_ID`
   - `CRON_SECRET`
   - Lưu trạng thái (chọn 1 trong 2): `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` **hoặc** `DATABASE_URL`
   - (Tùy chọn) `FB_PUBLIC_RSS_URLS` cho RSS/Atom Facebook công khai.
3. Vercel tự động chạy `/api/cron` lúc `0 1 * * *` (08:00 sáng giờ VN) với `maxDuration: 60`, quét hết toàn bộ nguồn trong 1 lần chạy (`SOURCES_PER_BATCH=0`).
4. Khi cần chạy thử/chạy thủ công từ GitHub Actions (`.github/workflows/cron.yml`), vào tab **Actions → Run workflow** (`workflow_dispatch`, không có lịch tự chạy).

---

## Danh sách nguồn quét & Giới hạn

### Nguồn ưu tiên 1 (Bệnh viện, Cổng việc làm địa phương, Sàn việc làm)
1. `https://benhviendakhoanamdinh.vn/` — Bệnh viện Đa khoa tỉnh Nam Định *(Độ tin cậy: Cao)*
2. `https://www.mathanoinamdinh.vn/blogs/tuyen-dung` — Bệnh viện Mắt Hà Nội - Nam Định *(Độ tin cậy: Cao)*
3. `https://tuyendungnamdinh.vn/viec-lam/` — Tuyển dụng Nam Định *(Độ tin cậy: Trung bình)*
4. `https://vieclamnamdinh.gov.vn/` — Trung tâm Dịch vụ việc làm Nam Định *(Độ tin cậy: Cao)*
5. `https://www.topcv.vn/tim-viec-lam-cong-nghe-thong-tin-tai-nam-dinh-kl36` — TopCV IT Nam Định *(Độ tin cậy: Trung bình)*
6. `https://www.topcv.vn/tim-viec-lam-cong-nghe-thong-tin-tai-ninh-binh-kl38` — TopCV IT Ninh Bình *(Độ tin cậy: Trung bình)*
7. `https://benhviennhinamdinh.vn/` — Bệnh viện Nhi tỉnh Nam Định *(Độ tin cậy: Cao)*
8. `https://benhvienphusannamdinh.vn/` — Bệnh viện Phụ sản tỉnh Nam Định *(Độ tin cậy: Cao)*
9. `https://soyte.ninhbinh.gov.vn/` — Sở Y tế tỉnh Ninh Bình *(Độ tin cậy: Cao)*
10. `https://sonoivu.ninhbinh.gov.vn/` — Sở Nội vụ tỉnh Ninh Bình *(Độ tin cậy: Cao)*

### Nguồn ưu tiên 2 (Cổng thông tin & Trường đại học)
9. `https://namdinh.gov.vn/` — Cổng TTĐT Nam Định
10. `https://ninhbinh.gov.vn/` — Cổng TTĐT tỉnh Ninh Bình
11. `https://ndun.edu.vn/` — ĐH Điều dưỡng Nam Định
12. `https://nute.edu.vn/` — ĐH Sư phạm Kỹ thuật Nam Định

### Nguồn ưu tiên 3 (Tìm kiếm bổ sung & Facebook công khai hợp pháp)
13. Google News RSS — Tuyển dụng IT Nam Định / KCN
14. Google News RSS — Tuyển dụng IT Ninh Bình / Bệnh viện
15. Google News RSS (`site:facebook.com`) — Bài đăng công khai đã được index hợp pháp

### Giới hạn cần lưu ý
- **Facebook công khai**: Bot **không** đăng nhập, không vượt tường xác thực, không vượt quyền hay CAPTCHA. Chỉ hỗ trợ đọc bài đăng công khai thông qua RSS/Atom cấu hình (`FB_PUBLIC_RSS_URLS`, ví dụ Google Alerts RSS) hoặc Google News RSS (`site:facebook.com`) có **link thực tới từng bài đăng** (`/posts/`, `/permalink/`, `story_fbid=`, v.v.); các nhóm kín hoặc bài yêu cầu đăng nhập sẽ không thể truy cập.
- **Website nhà nước / bệnh viện địa phương**: Một số trang có thể phản hồi chậm, đổi cấu trúc HTML, dùng chứng chỉ SSL đặc thù hoặc đăng thông báo tuyển dụng dưới dạng ảnh scan (PDF scan không có lớp text sẽ không trích xuất được chữ nếu không dùng OCR).
- **TopCV / Sàn việc làm**: Có thể áp dụng chống bot/rate-limit (HTTP 403/429) từ IP datacenter của Vercel; khi gặp lỗi nguồn, bot tự cô lập lỗi và tiếp tục các nguồn khác.
- **Vercel Hobby**: Giới hạn cron native 1 lần/ngày; để quét liên tục và xoay vòng đủ các lô nguồn, nên bật GitHub Actions 15 phút kèm Upstash Redis hoặc Postgres.

# bottd
