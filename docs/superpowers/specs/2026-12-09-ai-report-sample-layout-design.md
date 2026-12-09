# Báo cáo AI: trình bày theo mẫu WC-STEEL, xem trước trước khi tải, hoạt ảnh quét dữ liệu

Ngày: 09/12/2026 · Repo: BE (`src/modules/reports/ai`) + FE (`components/dashboard/ai-reports`)

## 1. Ý định và lý do

Người dùng muốn 15 báo cáo AI (BC-01…BC-15) ở trang Tạo báo cáo:

1. **Trình bày giống hệt mẫu** `WC-STEEL-EU-CBAM-2026-INDUSTRY-STEEL-AUG-2026.pdf` (bản dựng từ ứng dụng
   Lovable của chính dự án): bìa, "Tóm tắt báo cáo & kiểm soát tài liệu", "Kiểm tra trước khi phát hành",
   các dải phần A–D, mục đánh số, phụ lục "Nguồn pháp lý / tiêu chuẩn", đầu/chân trang. **Logo là logo của
   dự án** (lá trắng trên ô bo góc `#0B6E52`, như `FE/app/icon.svg`) kèm chữ "WeaveCarbon".
2. **Giữ nguyên nội dung** của từng báo cáo hiện có (KPI, khối đặc thù, câu hỏi – trả lời có mã dẫn chứng,
   đề xuất, chất lượng dữ liệu, phạm vi, phiên bản).
3. **Xem trước** PDF và Excel trong ứng dụng trước khi tải.
4. **Hoạt ảnh "quét dữ liệu"** khi tạo báo cáo, cho thấy hệ thống đang làm gì, như trang Lovable.

## 2. Mục tiêu · không làm · phản mục tiêu

**Mục tiêu**
- PDF mới của cả 15 báo cáo theo bố cục và token thị giác của mẫu (mục 5).
- Một bộ "Kiểm tra trước khi phát hành" xác định (không do AI) dùng chung cho PDF, XLSX và FE.
- Hộp thoại xem trước: tab PDF (từng trang) và tab Excel (từng sheet), nút tải dùng chính tệp đang xem.
- Hộp thoại tạo báo cáo với 6 bước quét, tiến độ bám trạng thái thật của báo cáo.

**Không làm**
- Không đổi builder, câu hỏi, prompt, `guard.js`/`BANNER`/BANNED_PHRASES, công thức tính.
- Không làm luồng "báo cáo theo phạm vi" (ngành/đối tượng/kỳ/profile) của Lovable.
- Không đổi bố cục các sheet XLSX hiện có; chỉ thêm một sheet kiểm tra phát hành.

**Phản mục tiêu (dù chạy được vẫn là hỏng)**
- PDF dạng ảnh chụp (chữ không chọn/tìm được) như bản Lovable.
- Hoạt ảnh báo "xong" trước khi máy chủ xong, hoặc hiện số liệu không có thật.
- Xem trước một thứ, tải về một thứ khác.
- Số trong PDF không truy được về XLSX.

## 3. Ràng buộc

- Không nới `guard.js`; câu cảnh báo `BANNER` vẫn có trong PDF.
- Mọi số do builder/hàm xác định tính; PDF và XLSX khớp nhau.
- Font Be Vietnam Pro (đã có ở `BE/src/assets/fonts` và `FE/public/fonts`).
- Không sửa file đóng băng (không file nào trong phạm vi này nằm trong `protected-pages.snapshot.json`).
- Mỗi thay đổi có unit test; sinh lại mẫu demo (`FE/public/demo-assets/ai-reports`); không tự push.
- Thư viện mới ở FE phải tự host (không gọi CDN) để qua `network:check`.

## 4. Các cách đã cân nhắc

| Cách | Mô tả | Đánh đổi | Quyết định |
|---|---|---|---|
| **A** | Giữ pdfkit trên máy chủ, vẽ lại bố cục theo mẫu; FE xem trước chính tệp PDF/XLSX | Chữ thật, nhẹ, Guard vẫn kiểm được chữ trong tệp, không thêm hạ tầng; tốn công vẽ tọa độ | **Người dùng chọn** |
| B | Máy chủ dựng HTML rồi in PDF bằng Chromium headless | Xem trước = PDF tuyệt đối; thêm ~300 MB Chromium lên VPS, chậm, rủi ro triển khai | Loại |
| C | Như Lovable: html2canvas → jsPDF ở trình duyệt | Nhanh làm; PDF là ảnh, nặng, mất ý nghĩa Guard trên tệp | Loại |

## 5. Thiết kế PDF (BE `pdf.js`)

### 5.1 Token thị giác (lấy từ CSS của mẫu)

Tỉ lệ quy đổi: mẫu dựng khối rộng 794 px rồi đặt vào 182 mm → **1 px ≈ 0,65 pt**. Lề trang 14 mm (bìa 10 mm).

| Token | Giá trị |
|---|---|
| Chữ chính | `#17260d`; đoạn văn `#465641`; phụ `#6b7665`, `#52644e` |
| Xanh thương hiệu | `#145233` (wordmark, vạch bìa, viền trái ghi chú, chữ đầu trang) |
| Tiêu đề mục (h2) | 21 px, `#163d27`; h3 13 px `#28452e`; eyebrow 9 px đậm, giãn chữ .14em, `#3a7859` |
| Tiêu đề bìa (h1) | 39 px, line-height 1.08 |
| Đoạn văn | 12,5 px; bảng 10,5 px; nhãn thẻ 9 px in hoa giãn .06em |
| Viền/đường kẻ | `#dce8d6`; kẻ phân mục `#e5ece1`; nền thẻ `#f8faf5`; nền th `#f6f8f2` |
| Nền bìa | gradient 145° `#f8faf5` → `#eef4e9` (58%) → `#e4eee0`; hình tròn trang trí góc phải trên `rgba(20,82,51,.08)` |
| Dải phần A–D | nền `#173d27`, chữ trắng 19 px, mô tả `#d7e5d5` 10,5 px, ô chữ cái `#8fb56f` chữ `#17260d` |
| Nhãn trạng thái | PASS `#dcfce7`/`#166534` · WARNING `#fef3c7`/`#92400e` · BLOCKER `#ffe4e6`/`#9f1239` · INFO `#dbeafe`/`#1e40af` |
| Ô tổng kiểm tra | pass `#ecfdf3`/viền `#b7e6c7` · warning `#fffbeb`/`#f3d78d` · blocker `#fff1f2`/`#f3b8c0` · info `#eff6ff`/`#b9d4f4` |
| Viên "chưa xác minh" | nền `#fef3c7`, chữ `#92400e` 11 px đậm |

Logo: ô bo góc `#0B6E52` có lá trắng (đường path `LEAF` hiện có + nét cuống) đặt trước chữ "WeaveCarbon"
31 px đậm `#145233`; dòng phụ "INDUSTRIAL CARBON & CLIMATE DATA INFRASTRUCTURE" 10 px giãn .14em `#5b6e58`.
Biểu đồ dùng dải xanh của mẫu: `#145233`, `#3a7859`, `#8fb56f`, `#5b8a4a`, `#b7d39a`, `#dce8d6`.

### 5.2 Trình tự trang (nội dung hiện có → vị trí mới)

1. **Bìa** (trang 1, không đầu/chân trang riêng ngoài chân trang chung)
   - vạch xanh, logo + wordmark + dòng phụ;
   - viên trạng thái: "AI — CHƯA XÁC MINH ĐỘC LẬP"; với `snapshot.meta.isSample`: "DỮ LIỆU MẪU — KHÔNG DÙNG ĐỂ NỘP";
   - tiêu đề = `definition.title`; phụ đề = `kỳ · đối tượng · công ty`;
   - lưới thẻ 2 cột: Mã báo cáo · Kỳ báo cáo · Nhóm báo cáo · Doanh nghiệp · Trạng thái phát hành ("Chờ người duyệt") · Thời điểm tạo;
   - 4 ô KPI: 4 KPI đầu của `snapshot.kpis` (ít hơn 4 thì bù bằng chỉ số chất lượng);
   - ô "Mục đích tài liệu" viền trái xanh: `definition.purpose` + câu `BANNER`.
2. **REPORT OVERVIEW · Tóm tắt báo cáo & kiểm soát tài liệu**
   - trái: tóm tắt của AI + bảng sự kiện (Đối tượng, Phạm vi, Kỳ, Nguồn dữ liệu);
   - phải: thẻ kiểm soát (Mã báo cáo, Báo cáo, Kỳ, Trạng thái, Phân loại "Báo cáo AI");
   - 4 ô PASS/WARNING/BLOCKER/INFO từ mục 5.3;
   - "Cấu trúc báo cáo": mục lục 2 cột, đánh số liên tục, **kèm số trang** bên phải.
3. **ISSUE READINESS · Kiểm tra trước khi phát hành**: bảng Kiểm tra | Trạng thái | Chi tiết (mục 5.3).
4. **Dải A — Phạm vi, căn cứ & phương pháp**: Đối tượng, mục tiêu và phạm vi (khối phạm vi hiện có) ·
   Căn cứ & khung tham chiếu (`referencesFor`) · Phương pháp (dòng sheet PP).
5. **Dải B — Kết quả & nhận định**: Số liệu chính (trang tóm tắt hiện có) · khối đặc thù của từng BC ·
   Câu hỏi & trả lời (khối Q&A, giữ mã dẫn chứng).
6. **Dải C — Đề xuất, chất lượng dữ liệu & kết luận**: Đề xuất ưu tiên + ma trận · Chất lượng dữ liệu
   (thẻ, khoảng trống, câu chưa trả lời, ghi chú) · Kết luận (tóm tắt một đoạn của AI).
7. **Dải D — Phụ lục & truy vết**: Thông tin phiên bản (khối hiện có) · **AUTHORITATIVE BASIS · Nguồn pháp lý
   / tiêu chuẩn** (tên, vai trò, URL nếu có) · 2 thẻ ký: "Trạng thái hệ thống" / "Yêu cầu tiếp theo:
   Người duyệt rà soát trước khi dùng ra bên ngoài".

Mỗi mục có tiêu đề đánh số "n. …" (h2), ngăn bằng đường kẻ `#e5ece1`. Bảng: th nền `#f6f8f2`, viền `#dce8d6`.
**Đầu trang** (từ trang 2): "WEAVECARBON | BÁO CÁO CARBON AI" 7,5 pt đậm `#145233` + kẻ `#dce8d6`.
**Chân trang**: mã báo cáo bên trái, "Trang x/y" bên phải, 7 pt `#646e60`.

### 5.3 Kiểm tra trước khi phát hành (module mới `issueChecks.js`)

`issueChecks({ definition, snapshot, assessment, status, removedAnswers }) → [{ id, label, level, detail }]`,
`level ∈ pass | warning | blocker | info`. Thuần, xác định, dùng chung cho PDF, sheet XLSX mới và API.

| id | Kiểm tra | Quy tắc |
|---|---|---|
| scope | Đối tượng & kỳ báo cáo đã khóa | có `meta.periodLabel` và đối tượng → pass, thiếu → blocker |
| data | Dữ liệu đầu vào trong kỳ | tổng số dòng dữ liệu của snapshot > 0 → pass, = 0 → blocker |
| evidence | Liên kết chứng từ | `evidencePct` ≥ 80 pass · < 80 warning · null info |
| verified | Dữ liệu đã xác nhận/duyệt | `verifiedPct` ≥ 80 pass · < 80 warning · null info |
| level | Dữ liệu mức L3 trở lên | `l3PlusPct` ≥ 60 pass · < 60 warning · null info |
| gaps | Khoảng trống dữ liệu trọng yếu | có gap ảnh hưởng "Cao" → warning · chỉ gap thấp hơn → info · không gap → pass |
| answers | Câu trả lời AI đầy đủ | báo cáo `partial` → blocker · có `cannot_answer` → warning · còn lại pass |
| guard | Guard kiểm tra nội dung | `removedAnswers` > 0 → warning · 0 → pass |
| confidence | Độ tin cậy của đánh giá | high → pass · medium/low → warning |
| verification | Trạng thái xác minh | luôn info: "AI đánh giá, chưa xác minh độc lập" |

Chi tiết mỗi dòng nêu con số thật (ví dụ "62,5% số liệu có chứng từ, dưới ngưỡng 80%").
XLSX thêm sheet **"KT · Kiểm tra phát hành"** đúng các dòng này. `GET /ai-reports/:id` trả thêm
`checks: { pass, warning, blocker, info, items }` và `scan: { dataRows, sheets, evidencePct }` tính từ
snapshot đã lưu (không gọi AI).

## 6. Thiết kế FE (`/report-builder`)

### 6.1 Hộp thoại "Đang tạo báo cáo" (hoạt ảnh quét)

Mở khi bấm "Tạo báo cáo". 6 bước, mỗi bước có vòng xoay → dấu tích (lỗi: dấu × đỏ):
1. Xác định đối tượng & kỳ báo cáo
2. Thu thập dữ liệu trong phạm vi — sau khi xong ghi số thật: "{dataRows} dòng dữ liệu · {sheets} bảng"
3. Đối chiếu độ đầy đủ, chứng từ & khoảng trống
4. Khóa hệ số, GWP & phương pháp
5. AI viết nhận định (Gemini)
6. Guard kiểm tra & dựng PDF/Excel — xong ghi "{pass} đạt · {warning} cần rà soát · {blocker} chặn"

Quy tắc tiến độ (trung thực): bước 1–4 chạy nối nhau mỗi ~350 ms **sau khi POST trả về** (máy chủ đã nhận
yêu cầu); bước 5 quay cho tới khi trạng thái rời `running`; `completed`/`partial` → bước 5, 6 tích và mở
xem trước; `failed` → bước đang chạy hiện ×, nêu lỗi, nút "Thử lại". Đóng hộp thoại không hủy việc tạo;
dòng trong "Báo cáo đã tạo" vẫn cập nhật như cũ. `prefers-reduced-motion`: không xoay/trượt, chỉ đổi trạng thái.
Hoạt ảnh dùng thư viện `motion` đã có.

### 6.2 Hộp thoại "Xem trước báo cáo"

- Mở tự động khi tạo xong (nếu hộp thoại tạo còn mở) và từ nút **"Xem trước"** mới ở mỗi báo cáo đã hoàn tất
  (bảng desktop và thẻ mobile), đặt trước "Tải XLSX/PDF".
- Tab **PDF**: `pdfjs-dist` nạp động, worker tự host (chép vào `public/` như `copy-maplibre-worker.mjs`),
  vẽ từng trang vừa bề rộng, nạp lười khi cuộn, hiển thị "Trang x/y".
- Tab **Excel**: `exceljs` (đã có) nạp động, đọc đúng tệp XLSX, thanh chọn sheet, bảng tối đa 200 dòng/sheet,
  hàng tiêu đề dính.
- Thanh dưới: **Tải PDF** · **Tải Excel** — dùng lại blob đã tải để xem (xem gì tải nấy).
- Đầu hộp thoại: mã · tên báo cáo + 4 ô PASS/WARNING/BLOCKER/INFO.
- Mobile < 768 px: toàn màn hình. Chế độ demo dùng tệp mẫu trong `public/demo-assets/ai-reports`.

## 7. Kiểm thử

- BE: unit cho `issueChecks` (mọi ngưỡng, null, partial); PDF: trích chữ có các nhãn bìa, 4 dải A–D, đầu/chân
  trang, mục lục trỏ đúng trang, `BANNER` còn; XLSX có sheet KT khớp `issueChecks`; test guard/review cũ vẫn xanh;
  dựng 15 PDF mẫu và chụp ảnh so với mẫu; sinh lại mẫu demo; `verify:full`.
- FE: hộp thoại tạo (đồng hồ giả: bước 5 không tích khi còn `running`; `failed`; reduced motion); xem trước
  (mock pdfjs/exceljs: tab, chuyển sheet, nút tải dùng cùng blob); `npm run check`, Vitest, kiểm tra đóng băng, gitleaks.

## 8. Quyết định của người viết (người dùng có thể đổi)

- Đầu trang "WEAVECARBON | BÁO CÁO CARBON AI" thay vì "… INDUSTRIAL CARBON REPORT", vì báo cáo không chỉ về công nghiệp.
- Chân trang "Trang x/y" (mẫu là "Page x/y") cho thống nhất tiếng Việt.
- Viên bìa "AI — CHƯA XÁC MINH ĐỘC LẬP" thay "DEMO - NOT FOR FILING" (dữ liệu mẫu dùng dòng riêng).
- Mục lục có số trang (mẫu không có).
- Tỉ lệ chữ đúng như mẫu (≈0,65 pt/px), nên chữ thân bài khoảng 8 pt như bản Lovable.
- Ngưỡng 80% (chứng từ, đã duyệt) và 60% (L3+).

## 9. Để lại cho người dựng

Khoảng cách chi tiết, cách ngắt trang trong từng khối đặc thù, màu từng cột biểu đồ trong dải xanh, cách
thu gọn bảng dài trong xem trước Excel.
