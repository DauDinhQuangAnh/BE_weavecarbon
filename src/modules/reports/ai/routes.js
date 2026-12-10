/** HTTP API cho Báo cáo AI: /api/ai-reports */
const express = require('express');
const { asyncHandler, sendError, sendSuccess } = require('../../shared/http');
const { publicDefinitions } = require('./definitions');
const { normalizeLocale } = require('./i18n/localize');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function defaultMiddlewares() {
  const { authenticate, requireRole } = require('../../shared/security');
  return [authenticate, requireRole('b2b')];
}

function createAiReportsRouter({ service = null, middlewares = null } = {}) {
  const router = express.Router();
  const svc = () => service || require('./service').getAiReportService();
  for (const middleware of middlewares || defaultMiddlewares()) router.use(middleware);
  router.use((req, res, next) => (req.companyId ? next()
    : sendError(res, { status: 403, code: 'NO_COMPANY', message: 'Tài khoản chưa thuộc doanh nghiệp nào đang hoạt động.' })));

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

module.exports = { createAiReportsRouter };
