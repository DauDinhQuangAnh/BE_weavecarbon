# Báo cáo AI theo mẫu WC-STEEL, xem trước và hoạt ảnh quét — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 15 báo cáo AI xuất PDF theo đúng giao diện mẫu WC-STEEL (logo dự án), có bảng kiểm tra trước phát hành xác định, FE có hộp thoại quét bám trạng thái thật và hộp thoại xem trước PDF/Excel trước khi tải.

**Architecture:** BE thêm module thuần `issueChecks.js` dùng chung cho PDF, sheet XLSX và API; `pdf.js` được vẽ lại theo token của mẫu nhưng giữ nguyên các khối nội dung. FE thêm hai hộp thoại (quét, xem trước) dùng `motion`, `pdfjs-dist` (worker tự host) và `exceljs` (đã có), nạp động.

**Tech Stack:** BE Node 22, pdfkit 0.19, exceljs, Jest, pdf-parse (test). FE Next.js (bản riêng — đọc `node_modules/next/dist/docs/` trước khi viết code Next), Vitest + Testing Library, `motion`, `pdfjs-dist`.

**Spec:** `docs/superpowers/specs/2026-12-09-ai-report-sample-layout-design.md`

## Global Constraints

- Không sửa `guard.js`, BANNED_PHRASES, prompt, builder, câu hỏi; câu `BANNER` ('Đánh giá do AI tạo — chưa được xác minh độc lập') vẫn in trong PDF.
- Mọi số trong PDF do builder/hàm xác định tính; PDF và XLSX khớp số.
- Font Be Vietnam Pro (`BE/src/assets/fonts`).
- Không sửa file trong `FE/docs/protected-pages.snapshot.json`; `node scripts/check-protected-pages.mjs --frontend-only` phải sạch.
- Không gọi CDN ở FE; worker pdf.js chép vào `public/vendor/pdfjs/` (gitignore như maplibre).
- Mỗi task có unit test viết trước; không `git push`; commit kèm 2 dòng attribution của phiên.
- Token thị giác và tỉ lệ 1 px ≈ 0,65 pt: theo bảng mục 5.1 của spec, không tự chọn màu khác.
- Ngưỡng kiểm tra: chứng từ ≥ 80, đã duyệt ≥ 80, L3+ ≥ 60 (pass), dưới ngưỡng warning, null info.

## Review Focus

1. Báo cáo `partial` (AI lỗi/Guard loại): PDF vẫn dựng được, kiểm tra "answers" là BLOCKER, ô BLOCKER trên bìa/tổng quan = 1.
2. Snapshot thiếu chất lượng (`evidencePct`/`verifiedPct`/`l3PlusPct` = null): các dòng là INFO "chưa đánh giá", không hiện "null%"/"NaN".
3. Tiêu đề/tên công ty rất dài (tiếng Việt có dấu): bìa không tràn khung, mục lục không đè số trang.
4. Hộp thoại quét khi báo cáo `failed` ngay pha `computing` (thiếu dữ liệu): bước 2 hiện ×, thông báo lỗi của máy chủ, không mở xem trước.
5. Xem trước trên mobile 390 px và trong chế độ demo (tệp tĩnh), và khi tải tệp lỗi mạng: hiện lỗi + nút thử lại, không treo vòng xoay.

---

## Ruling trước khi làm (lệch so với spec, đã quyết)

- **R1 — tiến độ quét bám pha thật của máy chủ** thay cho "bước 1–4 chạy theo giờ": `queued`→bước 1 đang chạy; `computing`→bước 2 đang chạy; `data_ready`→bước 1–4 xong; `assessing`→bước 5 đang chạy; `completed`/`partial`→bước 5–6 xong; `failed`→bước đang chạy ×. Mỗi bước hiện tối thiểu 300 ms để mắt theo kịp, nhưng không bao giờ vượt trạng thái thật. Lý do: máy chủ đã có các pha này, trung thực hơn.
- **R2 — sheet XLSX "KT" chỉ chứa 6 kiểm tra dữ liệu** (scope, data, evidence, verified, level, gaps), vì XLSX được dựng ở pha `computing` trước khi AI chạy. Sheet ghi chú "4 kiểm tra về nhận định AI (answers, guard, confidence, verification) xem trong PDF". PDF in đủ 10 dòng; 6 dòng dữ liệu trùng khớp từng chữ với XLSX.
- **R3 — kiểm tra "confidence"** (assessment không có độ tin cậy tổng): có câu trả lời `confidence: 'low'` → warning; còn lại pass. Chi tiết: "x cao · y trung bình · z thấp".

---

### Task 1: Module `issueChecks`

**Files:** Create `src/modules/reports/ai/issueChecks.js`; Test `tests/modules/reports/ai/issueChecks.test.js`

**Interfaces — Produces:**
- `dataChecks(snapshot) → Check[]` (6 dòng, thứ tự: scope, data, evidence, verified, level, gaps)
- `issueChecks({ snapshot, assessment = null, status = null, removedAnswers = 0 }) → Check[]` (10 dòng: 6 dữ liệu + answers, guard, confidence, verification)
- `countChecks(items) → { pass, warning, blocker, info }`
- `dataRowCount(snapshot) → number` (tổng `rows.length` mọi phần tử `snapshot.sheets`)
- `Check = { id: string, label: string, level: 'pass'|'warning'|'blocker'|'info', detail: string }`
- `LEVEL_LABEL = { pass: 'PASS', warning: 'WARNING', blocker: 'BLOCKER', info: 'INFO' }`

- [ ] **Step 1: Viết test hỏng** — các ca (dùng snapshot mẫu BC-03 từ `buildSnapshot('BC-03', getSampleSource('BC-03', {}), {})`):
  - `dataChecks` BC-03 mẫu: `evidence` pass ("90% số liệu có chứng từ"), `verified` warning (chi tiết chứa "62,5%" và "80%"), `level` pass ("66,7%"), `gaps` warning (có gap "Cao"), `data` pass (chi tiết chứa `${dataRowCount(snapshot)} dòng dữ liệu`).
  - `quality.evidencePct = null` → `evidence.level === 'info'`, detail không chứa "null"/"NaN".
  - `sheets` rỗng → `data` blocker; thiếu `meta.periodLabel` → `scope` blocker.
  - `issueChecks({..., status: 'partial'})` → `answers` blocker; `cannot_answer` có 1 phần tử → warning; `removedAnswers: 2` → `guard` warning, detail chứa "2"; một answer `confidence:'low'` → `confidence` warning; `verification` luôn info.
  - `countChecks` cộng đúng; `issueChecks(...).slice(0, 6)` deep-equal `dataChecks(snapshot)`.
- [ ] **Step 2:** `JWT_SECRET=x JWT_REFRESH_SECRET=y npx jest tests/modules/reports/ai/issueChecks.test.js` — Expected: FAIL "Cannot find module".
- [ ] **Step 3:** Cài đặt theo bảng 5.3 của spec + R3. Số định dạng kiểu Việt (dấu phẩy thập phân, 1 chữ số) qua hàm `fmt` dùng chung — tách `fmt` từ `pdf.js` sang `src/modules/reports/ai/format.js` nếu chưa có hàm tương đương, và `pdf.js` import lại.
- [ ] **Step 4:** chạy lại test — Expected: PASS; chạy `tests/modules/reports/ai` — PASS.
- [ ] **Step 5:** Commit `feat(ai-reports): bộ kiểm tra trước phát hành xác định`.

### Task 2: Sheet XLSX "KT · Kiểm tra phát hành"

**Files:** Modify `src/modules/reports/ai/xlsx.js`; Test `tests/modules/reports/ai/xlsx.test.js`

**Interfaces — Consumes:** `dataChecks(snapshot)`, `LEVEL_LABEL`.

- [ ] **Step 1: Test hỏng** — workbook BC-03 mẫu có sheet tên bắt đầu "KT", cột Kiểm tra | Trạng thái | Chi tiết, 6 dòng đúng `dataChecks(snapshot)` (so label/LEVEL_LABEL/detail), dòng ghi chú R2; tên sheet không trùng sheet cũ ở cả 15 BC (lặp `PARAMS` như `pdf.test.js`).
- [ ] **Step 2:** chạy test — Expected FAIL (không có sheet KT).
- [ ] **Step 3:** thêm sheet theo quy ước tên/mã sheet hiện có (key ≤ 9 ký tự), đặt ngay sau sheet tóm tắt.
- [ ] **Step 4:** chạy `xlsx.test.js`, `pdfXlsxNumbers.test.js` — PASS.
- [ ] **Step 5:** Commit.

### Task 3: API `GET /ai-reports/:id` trả `checks` và `scan`

**Files:** Modify `src/modules/reports/ai/service.js` (`getReport`); Test `tests/modules/reports/ai/service.test.js`, `routes.test.js`

**Interfaces — Produces:** report chi tiết có thêm
`checks: { pass, warning, blocker, info, items: Check[] } | null` và `scan: { dataRows, sheets, evidencePct } | null`; `null` khi row chưa có snapshot. `list` (publicReport) không đổi.

- [ ] **Step 1: Test hỏng** — row `completed` có snapshot BC-03 + assessment mẫu + `guard_result.removed=[{}]` → `checks.items.length === 10`, `checks.warning` khớp `countChecks`, `scan.sheets === snapshot.sheets.length`; row `computing` không snapshot → `checks === null`.
- [ ] **Step 2:** FAIL. **Step 3:** cài đặt trong `getReport` (không gọi AI, không đổi repository nếu `findById` đã trả snapshot/assessment; nếu không, dùng phương thức repository sẵn có đọc đủ cột). **Step 4:** PASS + `routes.test.js`. **Step 5:** Commit.

### Task 4: Nền thị giác PDF (token, logo dự án, đầu/chân trang, dải phần, tiêu đề mục, bảng, nhãn)

**Files:** Modify `src/modules/reports/ai/pdf.js`; Test `tests/modules/reports/ai/pdfSample.test.js` (mới)

**Interfaces — Produces (trong `Layout`):** `sectionTitle(number, text)`, `eyebrow(text)`, `partBand(letter, title, subtitle)`, `statusPill(level, x, y)`, `checkTiles(counts)`, `factTable(rows)` (2 cột, th `#f6f8f2`), `card(x, y, w, h)`; hằng `T` (token spec 5.1), `PX = 0.65`.

- [ ] **Step 1: Test hỏng** (pdf-parse trích chữ, BC-01 mẫu): mọi trang ≥ 2 có "WEAVECARBON | BÁO CÁO CARBON AI"; mọi trang có `Trang ${i}/${n}` và mã báo cáo ở chân; có đủ chuỗi "Phạm vi, căn cứ & phương pháp", "Kết quả & nhận định", "Đề xuất, chất lượng dữ liệu & kết luận", "Phụ lục & truy vết" theo đúng thứ tự A→D; không còn chữ "Page ".
- [ ] **Step 2:** FAIL. **Step 3:** thay bảng màu `C` bằng `T`; logo = ô bo góc `#0B6E52` + lá trắng (`LEAF`) + nét cuống (path thứ hai của `FE/app/icon.svg`, stroke `#0B6E52`); `footers()` vẽ đầu/chân trang mới; biểu đồ dùng dải xanh spec. **Step 4:** PASS (các test khác có thể đỏ do tiêu đề cũ — xử lý ở Task 6). **Step 5:** Commit.

### Task 5: Trang bìa theo mẫu

**Files:** Modify `pdf.js` (`cover`); Test `pdfSample.test.js`

- [ ] **Step 1: Test hỏng** — trang 1 chứa: "WeaveCarbon", "INDUSTRIAL CARBON & CLIMATE DATA INFRASTRUCTURE", viên "AI — CHƯA XÁC MINH ĐỘC LẬP" (snapshot thật) / "DỮ LIỆU MẪU — KHÔNG DÙNG ĐỂ NỘP" (`isSample`), `definition.title`, các nhãn thẻ "MÃ BÁO CÁO", "KỲ BÁO CÁO", "NHÓM BÁO CÁO", "DOANH NGHIỆP", "TRẠNG THÁI PHÁT HÀNH", "THỜI ĐIỂM TẠO", "Chờ người duyệt" (chưa review) / tên người duyệt (đã review), label của 4 KPI đầu, "Mục đích tài liệu", `definition.purpose`, câu `BANNER`. Ca tiêu đề + tên công ty 120 ký tự: mọi chữ trang 1 nằm trong khung (x < 595,28 − 28, y < 841,89 − 28).
- [ ] **Step 2:** FAIL. **Step 3:** cài đặt. "Nhóm báo cáo" lấy từ trường mới `group` trong `definitions.js` (giá trị giống `FE/lib/aiReportGroups.ts`: Định kỳ / Kiểm kê KNK / Sản phẩm & lô hàng / Thị trường & CBAM / Chuỗi cung ứng / Đo lường & dữ liệu) — thêm test ở `definitions.test.js` rằng 15 mã đều có group thuộc 6 giá trị. **Step 4:** PASS. **Step 5:** Commit.

### Task 6: Tổng quan + Kiểm tra trước phát hành + sắp các khối vào dải A–D

**Files:** Modify `pdf.js` (`renderPdf`, `summaryPage`, `scopeBlock`, `versionBlock`, `drawToc`, mới `overviewPage`, `readinessPage`, `referencesAnnex`); Test `pdfSample.test.js`, cập nhật `pdf.test.js`/`pdfLayout.test.js`/`review34.test.js`

**Interfaces — Consumes:** `issueChecks`, `countChecks`, primitives Task 4; `renderPdf` meta thêm `status`, `removedAnswers` (service truyền vào từ `renderAndStore`).

- [ ] **Step 1: Test hỏng** — trang 2 có "REPORT OVERVIEW", "Tóm tắt báo cáo & kiểm soát tài liệu", 4 nhãn PASS/WARNING/BLOCKER/INFO với số = `countChecks(issueChecks(...))`, "Cấu trúc báo cáo" và mỗi mục lục kèm số trang trỏ đúng trang có tiêu đề đó; trang 3 có "ISSUE READINESS", "Kiểm tra trước khi phát hành" và 10 label của `issueChecks`; phần D có "AUTHORITATIVE BASIS", "Nguồn pháp lý / tiêu chuẩn", "TRẠNG THÁI HỆ THỐNG", "YÊU CẦU TIẾP THEO"; tiêu đề mục đánh số liên tục "1. … n."; báo cáo `partial` → ô BLOCKER = 1.
- [ ] **Step 2:** FAIL. **Step 3:** sắp lại `renderPdf`: bìa → tổng quan → kiểm tra → A (phạm vi, căn cứ, phương pháp) → B (số liệu chính, khối đặc thù, Q&A) → C (đề xuất + ma trận, chất lượng, kết luận = câu tóm tắt đầu của AI) → D (phiên bản, nguồn, thẻ ký). Nội dung từng khối giữ nguyên. Service truyền `status`, `removedAnswers` vào meta.
- [ ] **Step 4:** cập nhật các test cũ chỉ ở chỗ dùng tên tiêu đề cũ làm mốc tách (vd. `'Phạm vi & phương pháp'`) sang tiêu đề mới tương ứng, giữ nguyên điều được kiểm; chạy toàn bộ `tests/modules/reports/ai` — PASS.
- [ ] **Step 5:** Commit.

### Task 7: Sinh lại mẫu demo và so trực quan với mẫu

**Files:** chạy `scripts/generate-ai-report-samples.js`; Modify `FE/public/demo-assets/ai-reports/*` (+ manifest có thêm `checks`, `scan` cho từng mẫu nếu demo adapter đọc manifest)

- [ ] **Step 1:** dựng 15 PDF mẫu, `pdftoppm -r 60` trang 1–3 của BC-03 và BC-08, xem ảnh cạnh mẫu WC-STEEL: bìa, thẻ, ô KPI, ô kiểm tra, bảng, dải A–D cùng màu/khoảng cách. Ghi khác biệt còn lại vào ledger.
- [ ] **Step 2:** chép sang FE demo assets (ghi đè cùng tên, không dùng `rm` glob). **Step 3:** BE `npm run verify:full` xanh. **Step 4:** Commit BE + FE.

### Task 8: FE — pdfjs-dist tự host

**Files:** `package.json` (+`pdfjs-dist`), Create `scripts/copy-pdfjs-worker.mjs`, Modify `predev`/`prebuild` (chạy cả hai script), `.gitignore` (+`/public/vendor/pdfjs/`); Test `scripts/copy-pdfjs-worker.node-test.mjs` nếu repo có quy ước node-test, ngược lại kiểm bằng lệnh.

- [ ] **Step 1:** `npm i pdfjs-dist@^5` ; script chép `build/pdf.worker.min.mjs` → `public/vendor/pdfjs/`. **Step 2:** `npm run network:check` và `npm run typecheck` xanh. **Step 3:** Commit.

### Task 9: FE — kiểu dữ liệu và demo

**Files:** Modify `lib/aiReportsApi.ts` (`AiReport.checks?`, `AiReport.scan?`, type `AiReportCheck`), `lib/demo/aiReportsDemo.ts`; Test `lib/demo/aiReportsDemo.test.ts`

**Interfaces — Produces:** `AiReportCheckLevel = 'pass'|'warning'|'blocker'|'info'`; `AiReportCheck { id; label; level; detail }`; `AiReport.checks?: { pass; warning; blocker; info; items: AiReportCheck[] } | null`; `AiReport.scan?: { dataRows: number; sheets: number; evidencePct: number | null } | null`.

- [ ] Test hỏng: demo `get(id)` của báo cáo mẫu hoàn tất trả `checks.items.length === 10` và `scan.dataRows > 0`. → cài đặt → PASS → Commit.

### Task 10: FE — logic bước quét thuần

**Files:** Create `lib/aiReportScan.ts`; Test `lib/aiReportScan.test.ts`

**Interfaces — Produces:**
`SCAN_STEPS: { id: 'scope'|'collect'|'reconcile'|'factors'|'ai'|'guard'; label: string }[]` (nhãn spec 6.1);
`scanTarget(status: AiReportStatus | 'submitting') → { done: number; running: number | null; failed: boolean }`;
`nextVisibleStep(prev: {done; running}, target, elapsedMs: number, minStepMs = 300) → {done; running}` — tiến tối đa 1 bước mỗi `minStepMs`, không vượt `target`.

- [ ] Test hỏng (bảng R1): (running là chỉ số 0-based) `queued`→{done 0, running 0}; `computing`→{done 1, running 1}; `data_ready`→{done 4, running 4}; `assessing`→{done 4, running 4 (bước "ai")}; `completed`/`partial`→{done 6, running null}; `failed` ở `computing` → failed=true, bước đang chạy giữ chỉ số 1; `nextVisibleStep` từ {0} tới target {6} với elapsed 299 ms không tiến, 300 ms tiến 1, không bao giờ vượt target. → cài đặt → PASS → Commit.

### Task 11: FE — `AiReportScanDialog`

**Files:** Create `components/dashboard/ai-reports/AiReportScanDialog.tsx`; Test `AiReportScanDialog.test.tsx`

**Interfaces — Consumes:** `SCAN_STEPS`, `scanTarget`, `nextVisibleStep`; props `{ open; report: AiReport | null; definitionTitle: string; onOpenChange(open); onRetry(); onPreview(report) }`.

- [ ] Test hỏng (vi.useFakeTimers): `assessing` → 4 tích, bước "AI viết nhận định" có `aria-busy="true"`, chưa có nút xem trước; chuyển `completed` + `scan`/`checks` → sau 600 ms đủ 6 tích, bước 2 hiện "{dataRows} dòng dữ liệu · {sheets} bảng", bước 6 hiện "{pass} đạt · {warning} cần rà soát · {blocker} chặn", gọi `onPreview` một lần; `failed` ở `computing` → bước 2 có nhãn lỗi + `errorMessage` + nút "Thử lại" gọi `onRetry`; `matchMedia('(prefers-reduced-motion: reduce)')` → không có phần tử `.animate-spin`. → cài đặt (Dialog UI sẵn có của dự án, `motion` cho tích/trượt) → PASS → Commit.

### Task 12: FE — `AiReportPreviewDialog`

**Files:** Create `components/dashboard/ai-reports/AiReportPreviewDialog.tsx`, `PdfPagesPreview.tsx`, `XlsxSheetsPreview.tsx`, `lib/aiReportPreviewFiles.ts`; Test `AiReportPreviewDialog.test.tsx`

**Interfaces — Produces:** `loadPreviewFiles(id) → Promise<{ pdf: Blob; xlsx: Blob }>` (gọi `aiReportsApi.download` mỗi loại 1 lần, cache theo id); `saveBlob(blob, filename)` dùng `aiReportFileName`. Props dialog `{ open; report: AiReport | null; onOpenChange(open) }`.

- [ ] Test hỏng (mock `pdfjs-dist` trả 3 trang, mock `exceljs` trả 2 sheet): mặc định tab PDF hiện "Trang 1/3"; tab Excel hiện tên 2 sheet, đổi sheet đổi bảng; "Tải PDF" gọi `saveBlob` với **chính blob** đã dùng để xem và `download` chỉ được gọi 1 lần/loại; đầu dialog có 4 ô PASS/WARNING/BLOCKER/INFO từ `report.checks`; lỗi tải → thông báo + "Thử lại". → cài đặt (nạp động `pdfjs-dist`, `GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs"`; Excel tối đa 200 dòng/sheet) → PASS → Commit.

### Task 13: FE — nối vào `AiReportsClient` + i18n

**Files:** Modify `components/dashboard/ai-reports/AiReportsClient.tsx`, `AiReportsClient.test.tsx`, `lib/i18n/en/dictionary.ts`

- [ ] Test hỏng: bấm "Tạo báo cáo" mở hộp thoại quét với báo cáo vừa tạo; khi polling trả `completed` → hộp thoại xem trước mở; mỗi dòng `completed`/`partial` có nút "Xem trước" (desktop và thẻ mobile) mở xem trước; mọi nhãn VI mới có bản EN (`translateToEnglish` khác VI). → cài đặt (hộp thoại quét đọc báo cáo từ state danh sách theo id; khi mở xem trước gọi `aiReportsApi.get(id)` để có `checks`) → PASS → Commit.

### Task 14: Kiểm chứng toàn bộ và bàn giao

- [ ] BE `JWT_SECRET=x JWT_REFRESH_SECRET=y npm run verify:full` — Expected: tất cả suite PASS.
- [ ] FE `npm run verify:full`, `node scripts/check-protected-pages.mjs --frontend-only` — Expected: 0 lỗi lint, Vitest PASS, "306 files unchanged".
- [ ] Ảnh chụp `/demo/report-builder` 1440 và 390 px: hộp thoại quét giữa chừng, xem trước tab PDF và Excel.
- [ ] gitleaks `--log-opts=main..HEAD` hai repo: no leaks.
- [ ] ff-merge vào `main` cục bộ, bundle, chép sang máy, `fetch` + `merge --ff-only`, khôi phục khác biệt CRLF nếu có. Không push.
