# Báo cáo AI — Đợt 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the shared "Báo cáo AI" pipeline (Đợt 0) plus four reports — BC-01 carbon định kỳ, BC-02 Mẫu 06 readiness, BC-04 PCF sản phẩm, BC-09 chất lượng dữ liệu — each producing an XLSX (numbers) and a PDF (AI assessment), testable with built-in sample data both when logged in and in `/demo`.

**Architecture:** Backend sub-module `src/modules/reports/ai/` inside the existing `reports` module (module list is fixed by `scripts/check-module-boundaries.js`). A report run is: gate → load source (DB or sample fixture) → pure builder → immutable snapshot + sha256 → XLSX (exceljs) → data pack → Gemini JSON (or deterministic `sample` provider) → guard → PDF (pdfkit + Be Vietnam Pro) → row in new table `ai_reports` with files as `bytea`. Work runs on the existing durable `operational_jobs` queue as job type `ai_report`. Frontend replaces the AI Report Builder tab with an "Báo cáo AI" client; `/demo` serves pre-generated sample files.

**Tech Stack:** Node 22 / Express / pg / pdfkit / exceljs (new BE dependency) / Jest; Next.js / TypeScript / Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-ai-reports-design.md` (§1 mechanism, §3 BC-01/02/04/09 cards).

## Global Constraints

- Hệ thống tính số, AI chỉ diễn giải; mọi KPI, bảng, biểu đồ trong PDF lấy thẳng từ snapshot, không qua AI.
- Mỗi kết luận AI có `refs` trỏ tới mã KPI/dòng tồn tại trong data pack.
- Từ cấm (guard): "đạt chuẩn", "tuân thủ", "được chứng nhận", "đã xác minh", "đã thẩm tra", "trung hòa carbon", "net zero", "không phát thải", "thân thiện môi trường", "chắc chắn", "đảm bảo".
- Kết luận ≤ 25 từ; mỗi câu trả lời ≤ 120 từ; tóm tắt 3–5 ý; đề xuất ≤ 5.
- Guard loại > 50% câu → không xuất PDF, trạng thái `partial`.
- XLSX: sheet 1 "Tổng quan", sheet cuối "Nguồn & phương pháp", tối đa 8 sheet, tên ≤ 20 ký tự, số lưu dạng số, tiêu đề cột có đơn vị.
- PDF: A4 dọc, nhãn "Đánh giá do AI tạo — chưa được xác minh độc lập" ở bìa và chân trang; khối 1–8 theo spec §1.11; ô "Đã xem bởi … / ngày …".
- Dữ liệu mẫu/demo: dấu "DEMO" trên mọi trang XLSX và PDF.
- Data pack không chứa họ tên, email, số điện thoại, file chứng từ gốc.
- Trạng thái: `queued` → `computing` → `data_ready` → `assessing` → `completed` | `partial` | `failed`.
- Bản in Mẫu 06 hiện có không đổi và không chứa nội dung AI.
- Mọi chữ hiển thị cho người dùng bằng tiếng Việt.

## Review Focus

1. Kỳ không có dữ liệu thật (công ty mới) → BC-01 bị chặn ở B1 với thông báo tiếng Việt, không gọi AI, không tạo file rỗng. (Task 3 test `blocks when period has no activity rows`.)
2. Production thiếu `GEMINI_API_KEY` hoặc Gemini lỗi → báo cáo `partial`, XLSX vẫn tải được, nút "Tạo lại đánh giá" hoạt động. (Task 7 test `missing API key yields partial with xlsx`.)
3. AI trả số không có trong data pack hoặc dùng từ cấm → câu bị bỏ, phần còn lại vẫn ra PDF. (Task 5 tests.)
4. Người công ty A gọi file của báo cáo công ty B → 404. (Task 8 test `file download is tenant scoped`.)
5. Chữ tiếng Việt có dấu hiển thị đúng trong PDF và XLSX. (Task 6 test extracts PDF text and checks "Phát thải".)

---

### Task 1: Definitions, hashing and sample sources

**Files:**
- Create: `src/modules/reports/ai/definitions.js`, `src/modules/reports/ai/hash.js`, `src/modules/reports/ai/sampleSources.js`
- Test: `tests/modules/reports/ai/definitions.test.js`

**Interfaces:**
- Produces: `listDefinitions(): Definition[]`, `getDefinition(code): Definition|null` where `Definition = { code:'BC-01'|'BC-02'|'BC-04'|'BC-09', version:'1.0.0', questionSetVersion:'1.0.0', title, purpose, subject, params:[{key,label,type,required,options?}], questions:[{id,text,basis}], never:string[], scopeNotes:string[], references:string[] }`; `canonicalJson(value): string`; `sha256Hex(value): string`; `getSampleSource(code, params): object`.

- [ ] Step 1: test — 4 definitions; question ids `BC01-Q1..Q7`, `BC02-Q1..Q7`, `BC04-Q1..Q7`, `BC09-Q1..Q6`; texts equal spec §3 tables verbatim; `sha256Hex({b:1,a:2}) === sha256Hex({a:2,b:1})`; every sample source has `company.name === 'Công ty Dệt May Mẫu (DEMO)'` and `isSample === true`.
- [ ] Step 2: run `npx jest tests/modules/reports/ai/definitions.test.js` → FAIL.
- [ ] Step 3: implement. Sample sources: BC-01 two facilities, 13 months electricity + fuel rows + monthly production; BC-02 case/plan/inventory/filing/DQL for 2025 with one blocker; BC-04 3 SKUs with stage CO₂e, materials %, two snapshot versions; BC-09 8 data gaps (mixed status/risk/deadline), 6 DQL rows, 2 evidence docs pending.
- [ ] Step 4: run → PASS. Step 5: commit `feat(ai-reports): definitions, hashing and sample sources`.

### Task 2: Pure snapshot builders BC-01/02/04/09

**Files:**
- Create: `src/modules/reports/ai/builders/{common,bc01,bc02,bc04,bc09}.js`, `src/modules/reports/ai/builders/index.js`
- Test: `tests/modules/reports/ai/builders.test.js`

**Interfaces:**
- Consumes: Task 1 sources.
- Produces: `buildSnapshot(code, source, params): Snapshot` where `Snapshot = { meta:{code,title,subjectLabel,periodLabel,companyName,isSample,generatedAt}, kpis:[{id:'KPI-01',label,value:number|null,unit,previous:number|null,changePct:number|null,status:'ok'|'watch'|'risk'|'missing',ref}], sheets:[{name,description,purpose,columns:[{key,header,unit?,numFmt?}],rows:object[]}], quality:{levels:{L1..L5:number}, evidencePct, primaryPct, gaps:[{group,status,risk,action,deadline}]}, rules:{anomalyPct:15}, context:{references,scopeNotes,never}, glossary:[{term,meaning}], special:{charts:[...] , tables:[...]}}`. Row ids `R-<sheet>-<n>` used as refs.

- [ ] Step 1: tests per builder on sample source — BC-01 total Scope1+2 for chosen month equals hand-computed sum; changePct vs previous month; anomaly flag when month > 115% of 3-month mean; intensity null + gap when production missing. BC-02 Mẫu 06 checklist items `đủ/thiếu/cần kiểm tra` reflect blockers. BC-04 stage shares sum to 100%. BC-09 overdue count uses `params.asOf`. All sheets: first "Tổng quan" excluded (added by xlsx), last is "Nguồn & phương pháp", ≤ 7 data sheets.
- [ ] Step 2: FAIL. Step 3: implement (all arithmetic here, rounded to 4 decimals). Step 4: PASS. Step 5: commit.

### Task 3: DB source loaders + gates

**Files:**
- Create: `src/modules/reports/ai/dbSources.js`
- Test: `tests/modules/reports/ai/dbSources.test.js` (fake `query`)

**Interfaces:**
- Produces: `loadSource(db, code, companyId, params): Promise<{ok:true,source}|{ok:false,code,message}>`.
- BC-01: `electricity_invoices`, `fuel_invoices` (billing_period `YYYY-MM`), last 13 months; production = sum of batch item quantities in period if available. Gate: no rows in period → `{ok:false, code:'AI_REPORT_NO_DATA', message:'Kỳ này chưa có dữ liệu hoạt động (hóa đơn điện/nhiên liệu). Hãy nhập dữ liệu hoặc dùng dữ liệu mẫu.'}`.
- BC-02: latest `vn_mrv_case_revisions` for `reportingYear`, its latest plan, latest `vn_mrv_filing_snapshots`, `corporate_ghg_inventory_revisions` referenced by filing (or latest), DQL rows. Gate: no case → `AI_REPORT_NO_CASE`.
- BC-04: `products` + `latest_product_assessment_snapshots` (+ previous version). Gate: none with snapshot → `AI_REPORT_NO_PRODUCT`.
- BC-09: `data_gaps`, `industrial_dql_assessments`, `evidence_documents` (status/valid_from). No gate.
- [ ] Steps: test `blocks when period has no activity rows`, test queries carry `company_id = $1`; implement; PASS; commit.

### Task 4: XLSX workbook

**Files:**
- Modify: `package.json` (add `exceljs` ^4.4.0)
- Create: `src/modules/reports/ai/xlsx.js`
- Test: `tests/modules/reports/ai/xlsx.test.js`

**Interfaces:** `buildWorkbook(definition, snapshot, meta:{reportId,snapshotSha256}): Promise<Buffer>`.
- [ ] Step 1: test reads buffer back with exceljs: first sheet "Tổng quan", last "Nguồn & phương pháp", ≤ 8 sheets, KPI cells numeric, header row frozen, Tổng quan has hyperlink rows to each sheet, "DEMO" in A1 for sample.
- [ ] Steps 2–5: FAIL → implement (title block, KPI strip, "Báo cáo này gồm", "Cách đọc", "Lưu ý", code/version/hash; status fill colours ok `E8F5EE` watch `FFF6E0` risk `FDECEA` missing `EEEEEE`) → PASS → commit.

### Task 5: Data pack, prompt, providers, guard

**Files:**
- Create: `src/modules/reports/ai/dataPack.js`, `prompt.js`, `provider.js`, `guard.js`
- Test: `tests/modules/reports/ai/assessment.test.js`

**Interfaces:**
- `buildDataPack(definition, snapshot): DataPack` (kpis, tables capped 50 rows, quality, rules, context, glossary; strips keys matching /name|email|phone|owner/ except `companyName`).
- `buildPrompt(definition, dataPack): string` (spec Phụ lục A rules + questions + JSON schema of spec §1.8).
- `assess({definition, dataPack, provider}): Promise<{assessment, provider, model, promptSha256}>`; provider `gemini` (axios → `generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`, `responseMimeType:'application/json'`, models from `GEMINI_MODEL`/`GEMINI_FALLBACK_MODELS`, default `gemini-3-flash-preview`, fallback `gemini-3.1-flash-lite`, timeout 60s) or `sample` (deterministic answers built from KPIs/quality; used for sample data when `AI_REPORTS_SAMPLE_PROVIDER=sample`, in tests and to generate demo files). Missing key → throws `AiUnavailableError`.
- `guardAssessment(definition, dataPack, raw): {assessment, removed:[{questionId,reason}], removedRatio, ok}`.
- [ ] Tests: number not in pack removed (`Tăng 99%` when pack has 12.3); banned word removed; unknown ref removed; > 50% removed → `ok:false`; data pack has no `owner`; sample provider output passes guard for all four sample snapshots; `missing API key throws AiUnavailableError`.
- [ ] FAIL → implement → PASS → commit.

### Task 6: PDF renderer

**Files:** Create `src/modules/reports/ai/pdf.js`; Test `tests/modules/reports/ai/pdf.test.js`.

**Interfaces:** `renderPdf(definition, snapshot, assessment, meta:{reportId,snapshotSha256,provider,model,createdAt,reviewedBy?,reviewedAt?}): Promise<Buffer>`. Blocks per spec §1.11; special block per card (BC-01 trend bars + top-5 sources; BC-02 Mẫu 06 checklist; BC-04 stage bars + top materials; BC-09 readiness bar + action table). Fonts `src/assets/fonts/BeVietnamPro-*.ttf`.
- [ ] Test: buffer starts `%PDF`; text (via pdf-parse if present, else zlib-inflated content check) contains "Phát thải", the banner text and "DEMO" for sample; page count 3–10.
- [ ] FAIL → implement → PASS → commit.

### Task 7: Persistence, service, job

**Files:**
- Create: `migrations/056_ai_reports.sql`, `src/modules/reports/ai/repository.js`, `src/modules/reports/ai/service.js`
- Modify: `src/modules/reports/jobQueue.js` (case `'ai_report'` → `loadAiReportService().runReport(task.reportId, task.companyId)`), `src/modules/reports/index.js` (export `aiReportService`, `aiReportsRouter`)
- Test: `tests/modules/reports/ai/service.test.js` (in-memory repository, fake queue)

**Interfaces:**
- Table `ai_reports(id uuid pk, company_id fk, created_by fk users, definition_code text, definition_version text, question_set_version text, params jsonb, use_sample bool, status text check(...), error_code text, error_message text, snapshot jsonb, snapshot_sha256 text, xlsx bytea, xlsx_sha256 text, pdf bytea, pdf_sha256 text, ai_provider text, ai_model text, prompt_sha256 text, assessment jsonb, guard_result jsonb, reviewed_by_name text, reviewed_at timestamptz, created_at, updated_at, completed_at)`, index `(company_id, created_at desc)`.
- Service: `createReport(companyId, userId, {code, params, useSample}) → {report}|{blocked,code,message}` (gate runs synchronously, then enqueue); `runReport(id, companyId)`; `reassess(id, companyId)`; `listReports(companyId, {limit})` (no bytea); `getReport(id, companyId)`; `getFile(id, companyId, kind:'xlsx'|'pdf') → {buffer, filename, mime}|null`; `markReviewed(id, companyId, {name})` (re-renders PDF).
- [ ] Tests: happy path status sequence ends `completed` with both files; `missing API key yields partial with xlsx`; reassess turns partial → completed; identical snapshot sha reuses assessment unless `force`.
- [ ] FAIL → implement → PASS → commit.

### Task 8: HTTP routes, OpenAPI, sample-file script

**Files:**
- Create: `src/modules/reports/ai/routes.js`, `src/routes/aiReports.js`, `scripts/generate-ai-report-samples.js`
- Modify: `src/config/apiRoutes.js` (`{ basePath: '/api/ai-reports', tag: 'AI reports', router }`), `openapi/openapi.json` (via `npm run openapi:export`), `src/config/openapiContract.js` if summaries needed
- Test: `tests/modules/reports/ai/routes.test.js` (supertest against express app with mocked service)

**Routes (all `authenticate`):** `GET /definitions`, `GET /` (list), `POST /` (create, 202 / 409 blocked with `{success:false,error:{code,message}}`), `GET /:id`, `GET /:id/files/:kind`, `POST /:id/reassess`, `POST /:id/review`.
- [ ] Tests: validation 400 for unknown code; `file download is tenant scoped` (404); content-disposition filename `BC-01_<period>.xlsx`.
- [ ] `node scripts/generate-ai-report-samples.js <outDir>` writes `BC-01-mau.xlsx/pdf` … `BC-09-mau.xlsx/pdf` using sample sources + sample provider.
- [ ] Run `npm run verify:full` with CI env → green. Commit.

### Task 9: Local end-to-end on Postgres

- [ ] Start Postgres 16 locally (`/usr/lib/postgresql/16/bin`), apply `DATABASE_SCHEMA.sql`, `npm run migrate`, boot server, register/login a user, `POST /api/ai-reports {code:'BC-01', useSample:true}`, poll to `completed`/`partial`, download both files, open PDF pages as images and look at them. Fix what breaks. No commit unless fixes.

### Task 10: Frontend client, tab, demo

**Files (FE repo):**
- Create: `lib/aiReportsApi.ts`, `components/dashboard/ai-reports/AiReportsClient.tsx`, `lib/demo/aiReportsDemo.ts`, `public/demo-assets/ai-reports/BC-0{1,2,4,9}-mau.{xlsx,pdf}`
- Modify: `app/(dashboard)/report-builder/page.tsx`, `app/demo/report-builder/page.tsx` (render `AiReportsClient`), `components/dashboard/reports/ReportsTabs.tsx` (label "Báo cáo AI"), `lib/demo/v2DemoHandlers.ts` (route `/ai-reports*` to demo module), `contracts/backend.openapi.json` + `lib/api/generated/backend.ts` (via `npm run contract:check:backend` sync)
- Test: `lib/aiReportsApi.test.ts`, `lib/demo/aiReportsDemo.test.ts`, `components/dashboard/ai-reports/AiReportsClient.test.tsx`

**UI:** 4 report cards (code, title, one-line purpose, "Đợt 1"); form with params from `GET /definitions` + checkbox "Dùng dữ liệu mẫu" (default on in demo); "Tạo báo cáo"; history table (status badge, created, two download buttons, "Tạo lại đánh giá" when partial, "Đánh dấu đã xem"); polls every 3 s while any row is non-terminal; blocked responses shown inline.
- [ ] Tests: api client builds correct paths; demo create returns completed report and download returns static asset path; client renders 4 cards and shows blocked message.
- [ ] `npm run check && npm test && npm run build && npm run performance:check` green. Commit.

### Task 11: Ship

- [ ] Push BE main, watch backend CI + deploy; then push FE main, watch frontend CI + deploy (`gh run watch`).
- [ ] Smoke production: `/demo/report-builder` downloads sample files; send the 8 sample files to the user.
