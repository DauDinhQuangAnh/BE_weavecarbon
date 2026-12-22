/** HTTP API cho Báo cáo AI & Workspace Extensions: /api/ai-reports */
const express = require('express');
const { asyncHandler, sendError, sendSuccess } = require('../../shared/http');
const { publicDefinitions } = require('./definitions');
const { normalizeLocale } = require('./i18n/localize');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function defaultMiddlewares() {
  const { authenticate, requireRole } = require('../../shared/security');
  return [authenticate, requireRole('b2b')];
}

function createAiReportsRouter({
  service = null,
  middlewares = null,
  shareService = null,
  scheduleService = null,
  alertService = null,
  workspaceService = null,
  intakeService = null,
  supplierPortalService = null,
  smartImportService = null,
  whatIfService = null
} = {}) {
  const router = express.Router();
  const svc = () => service || require('./service').getAiReportService();
  const waveB = () => require('./service').getWaveBServices();
  const waveC = () => require('./service').getWaveCServices();
  const shares = () => shareService || waveB().shares;
  const schedules = () => scheduleService || waveB().schedules;
  const alerts = () => alertService || waveB().alerts;
  const workspace = () => workspaceService || waveB().workspace;
  const intake = () => intakeService || waveC().intake;
  const supplierPortal = () => supplierPortalService || waveC().supplierPortal;
  const smartImport = () => smartImportService || waveC().smartImport;
  const whatIf = () => whatIfService || waveC().whatIf;

  // ── Public (No-Auth) External Share Routes (MUST be mounted BEFORE authenticate) ──
  router.get('/public/shares/:token', asyncHandler(async (req, res) => {
    const accessToken = req.headers['x-share-access-token'] || req.query.accessToken || null;
    const result = await shares().getPublicShare(req.params.token, {
      accessToken: accessToken ? String(accessToken) : null,
      ip: req.ip,
      userAgent: req.headers['user-agent']
    });
    if (!result.ok) return sendError(res, { status: result.status, code: result.code, message: result.message });
    return sendSuccess(res, { data: result.data });
  }));

  router.post('/public/shares/:token/verify-pin', asyncHandler(async (req, res) => {
    const pin = String(req.body?.pin || '').trim();
    const result = await shares().verifyPin(req.params.token, pin, {
      ip: req.ip,
      userAgent: req.headers['user-agent']
    });
    if (!result.ok) return sendError(res, { status: result.status, code: result.code, message: result.message });
    return sendSuccess(res, { data: { accessToken: result.accessToken } });
  }));

  router.get('/public/shares/:token/download', asyncHandler(async (req, res) => {
    const accessToken = req.headers['x-share-access-token'] || req.query.accessToken || null;
    const format = String(req.query.format || 'pdf').toLowerCase();
    const result = await shares().downloadPublicFile(req.params.token, format, {
      accessToken: accessToken ? String(accessToken) : null,
      ip: req.ip,
      userAgent: req.headers['user-agent']
    });
    if (!result.ok) return sendError(res, { status: result.status, code: result.code, message: result.message });
    res.setHeader('Content-Type', result.file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${result.file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(result.file.buffer);
  }));

  // ── Wave C Public Supplier Magic-Link Portal Routes (BEFORE authenticate) ──
  router.get('/public/supplier-portal/:token', asyncHandler(async (req, res) => {
    const result = await supplierPortal().getPublicPortal(req.params.token);
    if (!result.ok) return sendError(res, { status: result.status, code: result.code, message: result.message });
    return sendSuccess(res, { data: result.data });
  }));

  router.post('/public/supplier-portal/:token/submit', asyncHandler(async (req, res) => {
    const result = await supplierPortal().submitPublic(req.params.token, req.body || {});
    if (!result.ok) return sendError(res, { status: result.status, code: result.code, message: result.message });
    return sendSuccess(res, { status: 201, data: result.submission });
  }));

  // ── Authenticated B2B Routes ──
  for (const middleware of middlewares || defaultMiddlewares()) router.use(middleware);
  router.use((req, res, next) => (req.companyId ? next()
    : sendError(res, { status: 403, code: 'NO_COMPANY', message: 'Tài khoản chưa thuộc doanh nghiệp nào đang hoạt động.' })));

  // Test routers inject their own auth chain. Live mutations must use company administration rights.
  const writeGuard = middlewares ? (_req, _res, next) => next() : require('../../shared/security').requireCompanyRoot;
  const noDemo = (req, res, next) => req.user?.is_demo_user || req.user?.isDemoUser
    ? sendError(res, { status: 403, code: 'DEMO_READ_ONLY', message: 'Không thể ghi dữ liệu khi dùng thử.' }) : next();
  const notFound = (res) => sendError(res, { status: 404, code: 'AI_REPORT_NOT_FOUND', message: 'Không tìm thấy báo cáo.' });
  const withId = (handler) => asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.id || ''))) return notFound(res);
    return handler(req, res);
  });
  const blockedResponse = (res, result) => {
    const status = ['AI_REPORT_UNKNOWN', 'AI_REPORT_INVALID_PARAMS', 'AI_REPORT_INVALID_LOCALE', 'AI_REPORT_COMPARE_TYPE_MISMATCH'].includes(result.code) ? 400
      : result.code === 'AI_REPORT_TOO_MANY_RUNNING' ? 429 : 422;
    return sendError(res, { status, code: result.code, message: result.message });
  };

  router.get('/definitions', asyncHandler(async (req, res) => {
    const locale = req.query.locale ? normalizeLocale(req.query.locale) : 'vi';
    if (!locale) return sendError(res, { status: 400, code: 'AI_REPORT_INVALID_LOCALE', message: 'Ngôn ngữ không hợp lệ (vi hoặc en).' });
    return sendSuccess(res, { data: publicDefinitions(locale) });
  }));

  router.get('/compare', asyncHandler(async (req, res) => {
    const baseId = String(req.query.baseId || '').trim();
    const targetId = String(req.query.targetId || '').trim();
    if (!UUID.test(baseId) || !UUID.test(targetId)) {
      return sendError(res, { status: 400, code: 'AI_REPORT_INVALID_PARAMS', message: 'baseId và targetId phải là UUID hợp lệ.' });
    }
    const result = await svc().compareReports(req.companyId, baseId, targetId);
    if (!result) return notFound(res);
    if (result.blocked) return blockedResponse(res, result);
    return sendSuccess(res, { data: result.comparison });
  }));

  // ── Wave B: Auto Schedules ──
  router.get('/schedules', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await schedules().list(req.companyId) });
  }));

  router.post('/schedules', noDemo, writeGuard, asyncHandler(async (req, res) => {
    const result = await schedules().create(req.companyId, req.userId, req.body || {});
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { status: 201, data: result.schedule });
  }));

  router.post('/schedules/run-due', noDemo, writeGuard, asyncHandler(async (req, res) => {
    const result = await schedules().runDue(req.companyId, req.userId);
    return sendSuccess(res, { data: result });
  }));

  router.patch('/schedules/:scheduleId', noDemo, writeGuard, asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.scheduleId || ''))) return sendError(res, { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'Không tìm thấy lịch.' });
    const result = await schedules().update(req.companyId, req.params.scheduleId, req.body || {});
    if (!result) return sendError(res, { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'Không tìm thấy lịch.' });
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { data: result.schedule });
  }));

  router.delete('/schedules/:scheduleId', noDemo, writeGuard, asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.scheduleId || ''))) return sendError(res, { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'Không tìm thấy lịch.' });
    const ok = await schedules().remove(req.companyId, req.params.scheduleId);
    if (!ok) return sendError(res, { status: 404, code: 'SCHEDULE_NOT_FOUND', message: 'Không tìm thấy lịch.' });
    return sendSuccess(res, { data: { deleted: true } });
  }));

  // ── Wave B: Proactive Alerts ──
  router.get('/alerts', asyncHandler(async (req, res) => {
    const unreadOnly = req.query.unreadOnly === 'true';
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    return sendSuccess(res, { data: await alerts().list(req.companyId, { unreadOnly, limit }) });
  }));

  router.post('/alerts/scan', noDemo, writeGuard, asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await alerts().scan(req.companyId) });
  }));

  router.patch('/alerts/read-all', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await alerts().markAllRead(req.companyId) });
  }));

  router.patch('/alerts/:alertId/read', asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.alertId || ''))) return sendError(res, { status: 404, code: 'ALERT_NOT_FOUND', message: 'Không tìm thấy cảnh báo.' });
    const updated = await alerts().markRead(req.companyId, req.params.alertId);
    return updated ? sendSuccess(res, { data: updated }) : sendError(res, { status: 404, code: 'ALERT_NOT_FOUND', message: 'Không tìm thấy cảnh báo.' });
  }));

  // ── Wave B: Guided Goal Workflows & Global Search ──
  router.get('/workspace/guided', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await workspace().getGuided(req.companyId) });
  }));

  router.put('/workspace/guided', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await workspace().updateGuided(req.companyId, req.userId, req.body || {}) });
  }));

  router.get('/workspace/search', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await workspace().search(req.companyId, req.query.q || '') });
  }));

  // ── Wave C: OCR Document Intake (Strict Human-in-the-Loop) ──
  router.get('/workspace/intake', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await intake().list(req.companyId) });
  }));

  router.post('/workspace/intake/extract', noDemo, writeGuard, asyncHandler(async (req, res) => {
    const result = await intake().extract(req.companyId, req.userId, req.body || {});
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { status: 201, data: result.draft });
  }));

  router.post('/workspace/intake/:draftId/confirm-promote', noDemo, writeGuard, asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.draftId || ''))) return sendError(res, { status: 404, code: 'INTAKE_NOT_FOUND', message: 'Không tìm thấy bản nháp OCR.' });
    const result = await intake().confirmPromote(req.companyId, req.userId, req.params.draftId, req.body || {});
    if (!result) return sendError(res, { status: 404, code: 'INTAKE_NOT_FOUND', message: 'Không tìm thấy bản nháp OCR.' });
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { data: result.draft });
  }));

  router.delete('/workspace/intake/:draftId', noDemo, writeGuard, asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.draftId || ''))) return sendError(res, { status: 404, code: 'INTAKE_NOT_FOUND', message: 'Không tìm thấy bản nháp OCR.' });
    const result = await intake().discard(req.companyId, req.params.draftId);
    return result ? sendSuccess(res, { data: result }) : sendError(res, { status: 404, code: 'INTAKE_NOT_FOUND', message: 'Không tìm thấy bản nháp OCR.' });
  }));

  // ── Wave C: Supplier Magic-Link Management & Review ──
  router.get('/workspace/supplier-portal/tokens', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await supplierPortal().listTokens(req.companyId) });
  }));

  router.post('/workspace/supplier-portal/tokens', asyncHandler(async (req, res) => {
    const result = await supplierPortal().createToken(req.companyId, req.userId, req.body || {});
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { status: 201, data: result.token });
  }));

  router.delete('/workspace/supplier-portal/tokens/:tokenId', asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.tokenId || ''))) return sendError(res, { status: 404, code: 'SUPPLIER_TOKEN_NOT_FOUND', message: 'Không tìm thấy liên kết.' });
    const revoked = await supplierPortal().revokeToken(req.companyId, req.params.tokenId);
    return revoked ? sendSuccess(res, { data: revoked }) : sendError(res, { status: 404, code: 'SUPPLIER_TOKEN_NOT_FOUND', message: 'Không tìm thấy liên kết.' });
  }));

  router.get('/workspace/supplier-portal/submissions', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await supplierPortal().listSubmissions(req.companyId) });
  }));

  router.post('/workspace/supplier-portal/submissions/:submissionId/review', asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.submissionId || ''))) return sendError(res, { status: 404, code: 'SUBMISSION_NOT_FOUND', message: 'Không tìm thấy phản hồi nhà cung cấp.' });
    const result = await supplierPortal().reviewSubmission(req.companyId, req.userId, req.params.submissionId, req.body || {});
    if (!result) return sendError(res, { status: 404, code: 'SUBMISSION_NOT_FOUND', message: 'Không tìm thấy phản hồi nhà cung cấp.' });
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { data: result.submission });
  }));

  // ── Wave C: Smart Excel/CSV Import ──
  router.get('/workspace/smart-import/domains', asyncHandler(async (_req, res) => {
    return sendSuccess(res, { data: smartImport().listDomains() });
  }));

  router.get('/workspace/smart-import/template/:domain', asyncHandler(async (req, res) => {
    const file = await smartImport().getTemplate(req.params.domain);
    if (!file) return sendError(res, { status: 400, code: 'SMART_IMPORT_INVALID_DOMAIN', message: 'Loại biểu mẫu không tồn tại.' });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.status(200).send(file.buffer);
  }));

  router.post('/workspace/smart-import/validate', noDemo, writeGuard, asyncHandler(async (req, res) => {
    const result = await smartImport().validate(req.companyId, req.userId, req.body || {});
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { status: 201, data: result.job });
  }));

  router.get('/workspace/smart-import/jobs', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await smartImport().listJobs(req.companyId) });
  }));

  router.get('/workspace/smart-import/jobs/:jobId/error-file', asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.jobId || ''))) return sendError(res, { status: 404, code: 'SMART_IMPORT_NOT_FOUND', message: 'Không tìm thấy phiên nhập.' });
    const file = await smartImport().getErrorFile(req.companyId, req.params.jobId);
    if (!file) return sendError(res, { status: 404, code: 'SMART_IMPORT_NOT_FOUND', message: 'Không tìm thấy phiên nhập.' });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.status(200).send(file.buffer);
  }));

  router.post('/workspace/smart-import/jobs/:jobId/commit', noDemo, writeGuard, asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.jobId || ''))) return sendError(res, { status: 404, code: 'SMART_IMPORT_NOT_FOUND', message: 'Không tìm thấy phiên nhập.' });
    const result = await smartImport().commit(req.companyId, req.userId, req.params.jobId, {
      idempotencyKey: req.body?.idempotencyKey || req.headers['x-idempotency-key'] || null
    });
    if (!result) return sendError(res, { status: 404, code: 'SMART_IMPORT_NOT_FOUND', message: 'Không tìm thấy phiên nhập.' });
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { data: result });
  }));

  // ── Wave D: What-If Carbon Simulator ──
  router.post('/workspace/simulations/what-if', (req,res,next) =>
    req.body?.save ? noDemo(req,res,() => writeGuard(req,res,next)) : next(), asyncHandler(async (req, res) => {
    const data = await whatIf().simulate(req.companyId, req.userId, req.body || {});
    return sendSuccess(res, { data });
  }));

  router.get('/workspace/simulations', asyncHandler(async (req, res) => {
    return sendSuccess(res, { data: await whatIf().list(req.companyId) });
  }));

  router.post('/workspace/simulations/:simId/save-as-scenario', noDemo, writeGuard, asyncHandler(async (req, res) => {
    if (!UUID.test(String(req.params.simId || ''))) return sendError(res, { status: 404, code: 'SIMULATION_NOT_FOUND', message: 'Không tìm thấy bản mô phỏng.' });
    const result = await whatIf().saveAsScenario(req.companyId, req.params.simId, req.userId, req.body || {});
    if (result?.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return result ? sendSuccess(res, { data: result }) : sendError(res, { status: 404, code: 'SIMULATION_NOT_FOUND', message: 'Không tìm thấy bản mô phỏng.' });
  }));

  // ── Core AI Report Routes ──
  router.get('/', asyncHandler(async (req, res) => {
    const data = await svc().listReports(req.companyId, { limit: req.query.limit });
    return sendSuccess(res, { data });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const body = req.body || {};
    const result = await svc().createReport(req.companyId, req.userId, {
      code: body.code, params: body.params, useSample: body.useSample === true || body.useSample === 'true',
      locale: body.locale !== undefined ? body.locale : 'vi'
    });
    if (result.blocked) return blockedResponse(res, result);
    return sendSuccess(res, { status: 202, data: result.report });
  }));

  router.get('/:id/preview', withId(async (req, res) => {
    const preview = await svc().getPreview(req.params.id, req.companyId);
    return preview ? sendSuccess(res, { data: preview }) : notFound(res);
  }));

  router.get('/:id/shares', withId(async (req, res) => {
    const list = await shares().listShares(req.params.id, req.companyId);
    return list ? sendSuccess(res, { data: list }) : notFound(res);
  }));

  router.post('/:id/shares', withId(async (req, res) => {
    const result = await shares().createShare(req.params.id, req.companyId, req.userId, req.body || {});
    if (!result) return notFound(res);
    if (result.error) return sendError(res, { status: result.status, code: result.error, message: result.message });
    return sendSuccess(res, { status: 201, data: result.share });
  }));

  router.delete('/:id/shares/:shareId', withId(async (req, res) => {
    if (!UUID.test(String(req.params.shareId || ''))) return sendError(res, { status: 404, code: 'AI_SHARE_NOT_FOUND', message: 'Không tìm thấy liên kết.' });
    const revoked = await shares().revokeShare(req.params.id, req.params.shareId, req.companyId);
    return revoked ? sendSuccess(res, { data: revoked }) : sendError(res, { status: 404, code: 'AI_SHARE_NOT_FOUND', message: 'Không tìm thấy liên kết.' });
  }));

  router.get('/:id', withId(async (req, res) => {
    const report = await svc().getReport(req.params.id, req.companyId);
    return report ? sendSuccess(res, { data: report }) : notFound(res);
  }));

  router.get('/:id/files/:kind', withId(async (req, res) => {
    const kind = String(req.params.kind || '').toLowerCase();
    if (!['xlsx', 'pdf'].includes(kind)) return sendError(res, { status: 400, code: 'AI_REPORT_INVALID_FILE', message: 'Chỉ hỗ trợ file xlsx hoặc pdf.' });
    const file = await svc().getFile(req.params.id, req.companyId, kind);
    if (!file) return notFound(res);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(file.buffer);
  }));

  router.post('/:id/reassess', withId(async (req, res) => {
    const result = await svc().reassess(req.params.id, req.companyId);
    if (!result) return notFound(res);
    if (result.blocked) return blockedResponse(res, result);
    return sendSuccess(res, { status: 202, data: result.report });
  }));

  router.post('/:id/review', withId(async (req, res) => {
    const result = await svc().markReviewed(req.params.id, req.companyId, { name: req.body?.name });
    if (!result) return notFound(res);
    if (result.blocked) return blockedResponse(res, result);
    return sendSuccess(res, { data: result.report });
  }));

  return router;
}

// Only the API process owns the timer. Importing the router for tests or OpenAPI is side-effect free.
if (require.main?.filename === require('node:path').resolve(__dirname, '../../../server.js')
    && process.env.REPORT_MAINTENANCE_ENABLED !== 'false') {
  setImmediate(() => {
    require.main.exports.startupReady.then(() => require('./scheduler').startMaintenance())
      .catch((err) => require('../../shared/logger').error({ err }, 'Cannot start report maintenance'));
  });
}

module.exports = { createAiReportsRouter };
