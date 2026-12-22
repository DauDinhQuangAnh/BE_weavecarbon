/**
 * Điều phối Báo cáo AI: tạo (B1), chạy nền qua operational_jobs (B2–B8), đánh giá lại, đánh dấu đã xem, tải file.
 */
const { getDefinition, listDefinitions } = require('./definitions');
const { checkGate, buildSnapshot } = require('./builders');
const { getSampleSource } = require('./sampleSources');
const { loadSource: loadDbSource } = require('./dbSources');
const { buildWorkbook } = require('./xlsx');
const { buildDataPack } = require('./dataPack');
const { runAssessment, AiUnavailableError } = require('./provider');
const { renderPdf } = require('./pdf');
const { sha256Hex } = require('./hash');
const { createPgRepository, createMemoryRepository } = require('./repository');
const { issueChecks, countChecks, dataRowCount } = require('./issueChecks');
const { normalizeLocale, localizeSnapshot } = require('./i18n/localize');
const { buildReportPreview } = require('./preview');
const { compareAiReports } = require('./compare');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';
const TERMINAL = new Set(['completed', 'partial', 'failed']);
const MAX_ACTIVE_PER_COMPANY = 5;

function blocked(code, message) {
  return { blocked: true, code, message };
}

/** Kiểm tra và chuẩn hóa tham số theo loại báo cáo. */
function normalizeParams(code, raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  switch (code) {
    case 'BC-01': {
      const period = String(p.period || '').trim().toUpperCase();
      if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period) && !/^\d{4}-Q[1-4]$/.test(period)) {
        return { error: 'Kỳ báo cáo phải có dạng YYYY-MM (tháng) hoặc YYYY-Q1…Q4 (quý).' };
      }
      const facilityName = String(p.facilityName || '').trim().slice(0, 200);
      return { value: { ...(period ? { period } : {}), ...(facilityName ? { facilityName } : {}) } };
    }
    case 'BC-02': {
      const year = Number(p.reportingYear);
      if (!Number.isInteger(year) || year < 2020 || year > 2100) return { error: 'Năm kiểm kê là bắt buộc (2020–2100).' };
      const caseReference = String(p.caseReference || '').trim().slice(0, 120);
      return { value: { reportingYear: year, ...(caseReference ? { caseReference } : {}) } };
    }
    case 'BC-03': {
      const year = Number(p.reportingYear);
      if (!Number.isInteger(year) || year < 2020 || year > 2100) return { error: 'Năm kiểm kê là bắt buộc (2020–2100).' };
      const inventoryReference = String(p.inventoryReference || '').trim().slice(0, 120);
      return { value: { reportingYear: year, ...(inventoryReference ? { inventoryReference } : {}) } };
    }
    case 'BC-04': {
      const mode = p.mode === 'portfolio' ? 'portfolio' : 'single';
      const productId = String(p.productId || '').trim();
      return { value: { mode, ...(productId ? { productId } : {}) } };
    }
    case 'BC-05': {
      const shipmentReference = String(p.shipmentReference || '').trim().slice(0, 120);
      const includeTransport = p.includeTransport === 'no' ? 'no' : 'yes';
      return { value: { ...(shipmentReference ? { shipmentReference } : {}), includeTransport } };
    }
    case 'BC-06': {
      const year = Number(p.reportingYear);
      if (!Number.isInteger(year) || year < 2020 || year > 2100) return { error: 'Năm là bắt buộc (2020–2100).' };
      return { value: { reportingYear: year } };
    }
    case 'BC-07':
      return { value: {} };
    case 'BC-09': {
      const purpose = ['general', 'mau06', 'pcf', 'buyer'].includes(p.purpose) ? p.purpose : 'general';
      const asOf = String(p.asOf || '').trim();
      if (asOf && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return { error: 'Ngày tính đến phải có dạng YYYY-MM-DD.' };
      return { value: { purpose, ...(asOf ? { asOf } : {}) } };
    }
    case 'BC-10': {
      const productId = String(p.productId || '').trim();
      const recipient = p.recipient === 'verifier' ? 'verifier' : 'buyer';
      return { value: { ...(productId ? { productId } : {}), recipient } };
    }
    case 'BC-11': {
      const period = String(p.period || '').trim().toUpperCase();
      if (period && !/^\d{4}(-Q[1-4])?$/.test(period)) return { error: 'Kỳ không hợp lệ (YYYY hoặc YYYY-Qn).' };
      const modelReference = String(p.modelReference || '').trim().slice(0, 120);
      const supplierGroup = String(p.supplierGroup || '').trim().slice(0, 120);
      return { value: { ...(period ? { period } : {}), ...(modelReference ? { modelReference } : {}), ...(supplierGroup ? { supplierGroup } : {}) } };
    }
    case 'BC-12': {
      const scenarioKind = String(p.scenarioKind || 'historical').trim();
      const subjects = String(p.subjects || 'all').trim();
      if (!['historical', 'projection'].includes(scenarioKind)) return { error: 'Loại kịch bản không hợp lệ.' };
      if (!['all', 'facilities', 'suppliers'].includes(subjects)) return { error: 'Phạm vi địa điểm không hợp lệ.' };
      return { value: { scenarioKind, subjects } };
    }
    case 'BC-13': {
      const shipmentReference = String(p.shipmentReference || '').trim().slice(0, 120);
      return { value: shipmentReference ? { shipmentReference } : {} };
    }
    case 'BC-08': {
      const raw = String(p.cnCode ?? '').trim();
      if (!raw) return { error: 'Mã CN là bắt buộc.' };
      const cnCode = raw.replace(/[\s.]/g, '');
      if (!/^\d{4,10}$/.test(cnCode)) return { error: 'Mã CN phải gồm 4–10 chữ số.' };
      const period = String(p.period || '').trim().toUpperCase();
      if (period && !/^\d{4}(-Q[1-4])?$/.test(period)) return { error: 'Kỳ không hợp lệ (YYYY hoặc YYYY-Qn).' };
      const importerName = String(p.importerName || '').trim().slice(0, 120);
      return { value: { cnCode, ...(period ? { period } : {}), ...(importerName ? { importerName } : {}) } };
    }
    case 'BC-14': {
      const productId = String(p.productId || '').trim();
      const assessmentDate = String(p.assessmentDate || '').trim();
      if (assessmentDate && !/^\d{4}-\d{2}-\d{2}$/.test(assessmentDate)) return { error: 'Ngày đánh giá không hợp lệ (YYYY-MM-DD).' };
      return { value: { ...(productId ? { productId } : {}), market: 'EU', ...(assessmentDate ? { assessmentDate } : {}) } };
    }
    case 'BC-15': {
      const period = String(p.period || '').trim().toUpperCase();
      if (!period) return { error: 'Kỳ báo cáo là bắt buộc.' };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) && !/^\d{4}-Q[1-4]$/.test(period)) return { error: 'Kỳ báo cáo phải có dạng YYYY-MM (tháng) hoặc YYYY-Q1…Q4 (quý).' };
      const facilityReference = String(p.facilityReference || '').trim().slice(0, 120);
      const deviceReference = String(p.deviceReference || '').trim().slice(0, 120);
      return { value: { period, ...(facilityReference ? { facilityReference } : {}), ...(deviceReference ? { deviceReference } : {}) } };
    }
    default:
      return { error: 'Loại báo cáo không tồn tại.' };
  }
}

function asciiSlug(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function publicReport(row) {
  if (!row) return null;
  const guard = row.guard_result || null;
  return {
    id: row.id,
    code: row.definition_code,
    title: row.title,
    status: row.status,
    locale: row.locale || 'vi',
    params: row.params || {},
    useSample: Boolean(row.use_sample),
    periodLabel: row.period_label || null,
    subjectLabel: row.subject_label || null,
    errorCode: row.error_code || null,
    errorMessage: row.error_message || null,
    hasXlsx: Boolean(row.has_xlsx),
    hasPdf: Boolean(row.has_pdf),
    aiProvider: row.ai_provider || null,
    aiModel: row.ai_model || null,
    removedAnswers: guard && Array.isArray(guard.removed) ? guard.removed.length : 0,
    reviewedBy: row.reviewed_by_name || null,
    reviewedAt: row.reviewed_at || null,
    definitionVersion: row.definition_version,
    questionSetVersion: row.question_set_version,
    snapshotSha256: row.snapshot_sha256 || null,
    createdAt: row.created_at,
    completedAt: row.completed_at || null
  };
}

function defaultProvider() {
  return process.env.AI_REPORTS_PROVIDER === 'sample' ? 'sample' : 'gemini';
}

function createAiReportService({
  repository,
  queue,
  db,
  loadSource = loadDbSource,
  assessmentRunner = runAssessment,
  providerFor = defaultProvider,
  now = () => new Date(),
  log = null
} = {}) {
  async function resolveSource(code, companyId, params, useSample) {
    if (useSample) {
      const source = getSampleSource(code, params);
      const gate = checkGate(code, source, params);
      return gate.ok ? { ok: true, source } : gate;
    }
    return loadSource(db, code, companyId, params);
  }

  async function enqueue(task) {
    if (!queue) return;
    await queue.enqueueWithReceipt(task);
  }

  async function renderAndStore(row, definition, snapshot, assessmentResult, { status = 'completed', removedAnswers = 0, watermark = null } = {}) {
    const locale = row.locale === 'en' ? 'en' : 'vi';
    const pdf = await renderPdf(definition, snapshot, assessmentResult.assessment, {
      reportId: row.id, snapshotSha256: row.snapshot_sha256, provider: assessmentResult.provider, model: assessmentResult.model,
      createdAt: row.created_at, reviewedBy: row.reviewed_by_name, reviewedAt: row.reviewed_at, locale, watermark, status, removedAnswers
    });
    return { pdf, pdf_sha256: sha256Hex(pdf) };
  }

  async function assessPhase(row, definition, snapshot, { force = false } = {}) {
    const locale = row.locale === 'en' ? 'en' : 'vi';
    await repository.update(row.id, row.company_id, { status: 'assessing' });
    const dataPack = buildDataPack(definition, snapshot);
    let result = null;
    if (!force) {
      const reusable = await repository.findReusable(row.company_id, definition.code, row.snapshot_sha256, definition.questionSetVersion, row.id, locale);
      if (reusable) {
        result = { assessment: reusable.assessment, guard: reusable.guard_result, provider: reusable.ai_provider, model: reusable.ai_model, promptSha256: reusable.prompt_sha256 };
      }
    }
    try {
      if (!result) result = await assessmentRunner({ definition, dataPack, provider: providerFor(row), locale });
    } catch (error) {
      const unavailable = error instanceof AiUnavailableError;
      if (log && !unavailable) log.error({ err: error, reportId: row.id }, '[ai-reports] assessment failed');
      await repository.update(row.id, row.company_id, {
        status: 'partial', error_code: 'AI_UNAVAILABLE',
        error_message: unavailable ? `Chưa tạo được đánh giá AI: ${error.message} File XLSX vẫn tải được; bấm "Tạo lại đánh giá" để thử lại.` : 'Chưa tạo được đánh giá AI do lỗi tạm thời. File XLSX vẫn tải được; bấm "Tạo lại đánh giá" để thử lại.',
        pdf: null, pdf_sha256: null, completed_at: now()
      });
      return;
    }
    const guard = result.guard || { removed: [], removedRatio: 0, ok: true };
    if (!guard.ok) {
      await repository.update(row.id, row.company_id, {
        status: 'partial', error_code: 'AI_GUARD_REJECTED', guard_result: guard, ai_provider: result.provider, ai_model: result.model,
        error_message: 'Phần lớn câu trả lời của AI không qua được bước kiểm tra nên chưa xuất PDF. File XLSX vẫn tải được; bấm "Tạo lại đánh giá".',
        pdf: null, pdf_sha256: null, completed_at: now()
      });
      return;
    }
    const files = await renderAndStore(row, definition, snapshot, result, { removedAnswers: guard.removed ? guard.removed.length : 0 });
    await repository.update(row.id, row.company_id, {
      status: 'completed', error_code: null, error_message: null, assessment: result.assessment, guard_result: guard,
      ai_provider: result.provider, ai_model: result.model, prompt_sha256: result.promptSha256, ...files, completed_at: now()
    });
  }

  return {
    listDefinitions: (locale = 'vi') => listDefinitions(locale),

    async createReport(companyId, userId, { code, params, useSample, locale = 'vi' } = {}) {
      const validLocale = normalizeLocale(locale);
      if (!validLocale) return blocked('AI_REPORT_INVALID_LOCALE', 'Ngôn ngữ báo cáo không hợp lệ (chỉ hỗ trợ vi hoặc en).');
      const definition = getDefinition(code, validLocale);
      if (!definition) return blocked('AI_REPORT_UNKNOWN', 'Loại báo cáo không tồn tại.');
      const normalized = normalizeParams(definition.code, params);
      if (normalized.error) return blocked('AI_REPORT_INVALID_PARAMS', normalized.error);
      if (await repository.countActive(companyId) >= MAX_ACTIVE_PER_COMPANY) {
        return blocked('AI_REPORT_TOO_MANY_RUNNING', `Đang có ${MAX_ACTIVE_PER_COMPANY} báo cáo đang chạy. Vui lòng chờ các báo cáo này xong rồi tạo tiếp.`);
      }
      const gate = await resolveSource(definition.code, companyId, normalized.value, Boolean(useSample));
      if (!gate.ok) return blocked(gate.code, gate.message);
      const row = await repository.insert({
        company_id: companyId, created_by: userId || null, definition_code: definition.code, definition_version: definition.version,
        question_set_version: definition.questionSetVersion, params: normalized.value, use_sample: Boolean(useSample),
        locale: validLocale, title: definition.title
      });
      await enqueue({ type: 'ai_report', reportId: row.id, companyId, phase: 'full', idempotencyKey: `ai_report:${row.id}:full` });
      return { report: publicReport(row) };
    },

    /** Chạy nền. phase 'full' = B2–B8; phase 'assess' = chỉ đánh giá lại từ snapshot đã lưu. */
    async runReport(reportId, companyId, { phase = 'full', force = phase === 'assess' } = {}) {
      const row = await repository.findById(reportId, companyId);
      if (!row) return;
      const locale = row.locale === 'en' ? 'en' : 'vi';
      const definition = getDefinition(row.definition_code, locale);
      if (phase === 'assess' && row.snapshot) {
        await assessPhase(row, definition, row.snapshot, { force });
        return;
      }
      try {
        await repository.update(row.id, companyId, { status: 'computing', error_code: null, error_message: null });
        const loaded = await resolveSource(definition.code, companyId, row.params || {}, row.use_sample);
        if (!loaded.ok) {
          await repository.update(row.id, companyId, { status: 'failed', error_code: loaded.code, error_message: loaded.message, completed_at: now() });
          return;
        }
        const rawSnapshot = buildSnapshot(definition.code, loaded.source, row.params || {});
        const snapshot = locale === 'en' ? localizeSnapshot(rawSnapshot, 'en') : rawSnapshot;
        const snapshotSha256 = sha256Hex(snapshot);
        const xlsx = await buildWorkbook(definition, snapshot, { reportId: row.id, snapshotSha256, locale });
        const updated = await repository.update(row.id, companyId, {
          status: 'data_ready', snapshot, snapshot_sha256: snapshotSha256, xlsx, xlsx_sha256: sha256Hex(xlsx),
          period_label: snapshot.meta.periodLabel, subject_label: snapshot.meta.subjectLabel
        });
        await assessPhase({ ...row, ...updated, snapshot_sha256: snapshotSha256 }, definition, snapshot, { force });
      } catch (error) {
        if (log) log.error({ err: error, reportId }, '[ai-reports] report generation failed');
        await repository.update(reportId, companyId, { status: 'failed', error_code: 'AI_REPORT_FAILED', error_message: 'Lỗi khi tính số liệu báo cáo. Vui lòng thử lại hoặc liên hệ hỗ trợ.', completed_at: now() });
      }
    },

    async reassess(reportId, companyId) {
      const row = await repository.findLight(reportId, companyId);
      if (!row) return null;
      if (!['partial', 'completed'].includes(row.status) || !row.snapshot_sha256) {
        return blocked('AI_REPORT_NOT_READY', 'Chỉ đánh giá lại được báo cáo đã có số liệu.');
      }
      const updated = await repository.update(reportId, companyId, { status: 'assessing', error_code: null, error_message: null });
      await enqueue({ type: 'ai_report', reportId, companyId, phase: 'assess', idempotencyKey: `ai_report:${reportId}:assess:${now().getTime()}` });
      return { report: publicReport(updated) };
    },

    async markReviewed(reportId, companyId, { name } = {}) {
      const clean = String(name || '').trim();
      if (!clean || clean.length > 120) return blocked('AI_REPORT_INVALID_REVIEWER', 'Tên người xem phải có từ 1 đến 120 ký tự.');
      const row = await repository.findById(reportId, companyId);
      if (!row) return null;
      const reviewedAt = now();
      const patch = { reviewed_by_name: clean, reviewed_at: reviewedAt };
      if (row.status === 'completed' && row.snapshot && row.assessment) {
        const locale = row.locale === 'en' ? 'en' : 'vi';
        const definition = getDefinition(row.definition_code, locale);
        Object.assign(patch, await renderAndStore({ ...row, reviewed_by_name: clean, reviewed_at: reviewedAt }, definition, row.snapshot, {
          assessment: row.assessment, provider: row.ai_provider, model: row.ai_model
        }, { removedAnswers: Array.isArray(row.guard_result?.removed) ? row.guard_result.removed.length : 0 }));
      }
      const updated = await repository.update(reportId, companyId, patch);
      return { report: publicReport(updated) };
    },

    async listReports(companyId, { limit = 50 } = {}) {
      return (await repository.list(companyId, Math.min(Math.max(Number(limit) || 50, 1), 200))).map(publicReport);
    },

    async getReport(reportId, companyId) {
      const row = await repository.findForChecks(reportId, companyId);
      const report = publicReport(row);
      if (!report) return null;
      // Kiểm tra trước phát hành + số liệu đã quét, tính lại từ snapshot đã lưu (không gọi AI).
      if (!row.snapshot) return { ...report, checks: null, scan: null };
      const items = issueChecks({ snapshot: row.snapshot, assessment: row.assessment || null, status: row.status, removedAnswers: report.removedAnswers, locale: row.locale === 'en' ? 'en' : 'vi' });
      return {
        ...report,
        checks: { ...countChecks(items), items },
        scan: { dataRows: dataRowCount(row.snapshot), sheets: (row.snapshot.sheets || []).length, evidencePct: row.snapshot.quality?.evidencePct ?? null }
      };
    },

    async getFile(reportId, companyId, kind, { watermark = null } = {}) {
      if (!['xlsx', 'pdf'].includes(kind)) return null;
      const row = await repository.findById(reportId, companyId);
      if (!row || !row[kind]) return null;
      let buffer = Buffer.isBuffer(row[kind]) ? row[kind] : Buffer.from(row[kind]);
      if (kind === 'pdf' && watermark && row.snapshot && row.assessment) {
        const locale = row.locale === 'en' ? 'en' : 'vi';
        const definition = getDefinition(row.definition_code, locale);
        buffer = await renderPdf(definition, row.snapshot, row.assessment, {
          reportId: row.id, snapshotSha256: row.snapshot_sha256, provider: row.ai_provider, model: row.ai_model,
          createdAt: row.created_at, reviewedBy: row.reviewed_by_name, reviewedAt: row.reviewed_at, locale, watermark,
          status: row.status, removedAnswers: Array.isArray(row.guard_result?.removed) ? row.guard_result.removed.length : 0
        });
      }
      const base = [row.definition_code, asciiSlug(row.period_label), row.use_sample ? 'DEMO' : null, row.locale === 'en' ? 'EN' : null].filter(Boolean).join('_');
      return { buffer, filename: `${base}.${kind}`, mime: kind === 'xlsx' ? XLSX_MIME : PDF_MIME };
    },

    async getPreview(reportId, companyId) {
      const row = await repository.findById(reportId, companyId);
      if (!row) return null;
      const definition = getDefinition(row.definition_code, row.locale === 'en' ? 'en' : 'vi');
      return buildReportPreview(row, definition);
    },

    async compareReports(companyId, baseId, targetId) {
      if (!baseId || !targetId) return blocked('AI_REPORT_INVALID_PARAMS', 'Cần cung cấp cả baseId và targetId.');
      if (baseId === targetId) return blocked('AI_REPORT_INVALID_PARAMS', 'Vui lòng chọn 2 báo cáo khác nhau để so sánh.');
      const [base, target] = await Promise.all([repository.findById(baseId, companyId), repository.findById(targetId, companyId)]);
      if (!base || !target) return null;
      if (base.definition_code !== target.definition_code) {
        return blocked('AI_REPORT_COMPARE_TYPE_MISMATCH', 'Chỉ có thể so sánh 2 báo cáo cùng loại (cùng mã BC-xx).');
      }
      if (!base.snapshot || !target.snapshot) {
        return blocked('AI_REPORT_NOT_READY', 'Cả 2 báo cáo phải có dữ liệu hoàn chỉnh trước khi so sánh.');
      }
      return { comparison: compareAiReports(base, target) };
    },

    isTerminal: (status) => TERMINAL.has(status),
    repository
  };
}

let defaultService = null;
let defaultWaveB = null;
let defaultWaveC = null;

/** Dịch vụ dùng thật: repository Postgres + hàng đợi operational_jobs. */
function getAiReportService() {
  if (!defaultService) {
    const db = require('../../shared/database');
    const logger = require('../../shared/logger');
    const queue = {
      enqueueWithReceipt: (task) => require('../jobQueue').enqueueWithReceipt(task)
    };
    defaultService = createAiReportService({ repository: createPgRepository(db), queue, db, log: logger });
  }
  return defaultService;
}

function getWaveBServices() {
  if (!defaultWaveB) {
    const db = require('../../shared/database');
    const reportService = getAiReportService();
    const { createShareService, createPgShareRepository } = require('./sharesService');
    const { createScheduledReports } = require('./scheduler');
    const { createAlertService, createPgAlertRepository } = require('./alertsService');
    const { createWorkspaceService, createPgGuidedRepository } = require('./workspaceService');
    defaultWaveB = {
      shares: createShareService({ shareRepository: createPgShareRepository(db), reportRepository: reportService.repository, reportService }),
      schedules: createScheduledReports(db),
      alerts: createAlertService({ repository: createPgAlertRepository(db), db }),
      workspace: createWorkspaceService({ guidedRepository: createPgGuidedRepository(db), db, reportRepository: reportService.repository })
    };
  }
  return defaultWaveB;
}

function createWorkspaceServices(db) {
  const { transaction, promote, commitRows } = require('./workspaceWrites');
  const { createIntakeService, createPgIntakeRepository } = require('./intakeService');
  const { createSmartImportService, createPgSmartImportRepository } = require('./smartImportService');
  const { createWhatIfService, createPgSimulationRepository } = require('./whatIfService');
  const { createSupplierPortalService, createPgSupplierPortalRepository } = require('./supplierPortalService');
  const intake = createIntakeService({ repository: createPgIntakeRepository(db) });
  intake.confirmPromote = (...args) => transaction(db, (client) => createIntakeService({
    repository: createPgIntakeRepository(client, true), promoteHandler: (data) => promote(client, data)
  }).confirmPromote(...args));
  const smartImport = createSmartImportService({ repository: createPgSmartImportRepository(db) });
  smartImport.commit = (...args) => transaction(db, (client) => createSmartImportService({
    repository: createPgSmartImportRepository(client, true), commitHandler: (data) => commitRows(client, data)
  }).commit(...args));
  return { intake, smartImport,
    supplierPortal: createSupplierPortalService({ repository: createPgSupplierPortalRepository(db) }),
    whatIf: createWhatIfService({ repository: createPgSimulationRepository(db) })
  };
}

function getWaveCServices() {
  if (!defaultWaveC) {
    const db = require('../../shared/database');
    defaultWaveC = createWorkspaceServices(db);
  }
  return defaultWaveC;
}

module.exports = { createWorkspaceServices, createAiReportService, createMemoryRepository, getAiReportService, getWaveBServices, getWaveCServices, normalizeParams, publicReport };
