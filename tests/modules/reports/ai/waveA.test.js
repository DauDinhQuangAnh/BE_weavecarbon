/** Tests for Wave A: Bilingual AI Reports (VI/EN), In-App Preview & Period Comparison. */
const express = require('express');
const ExcelJS = require('exceljs');
const { createAiReportService, createMemoryRepository } = require('../../../../src/modules/reports/ai/service');
const { createAiReportsRouter } = require('../../../../src/modules/reports/ai/routes');
const { guardAssessment, bannedPhrase, BANNED_PHRASES, BANNED_PHRASES_EN, REMOVED_TEXT_EN } = require('../../../../src/modules/reports/ai/guard');
const { listDefinitions, getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { buildPrompt } = require('../../../../src/modules/reports/ai/prompt');
const { renderPdf } = require('../../../../src/modules/reports/ai/pdf');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');

const SAMPLE_PARAMS = {
  'BC-01': { period: '2026-11' },
  'BC-02': { reportingYear: 2026 },
  'BC-03': { reportingYear: 2026 },
  'BC-04': { mode: 'single' },
  'BC-05': { includeTransport: 'yes' },
  'BC-06': { reportingYear: 2026 },
  'BC-07': {},
  'BC-08': { cnCode: '72085100' },
  'BC-09': { purpose: 'general' },
  'BC-10': { recipient: 'buyer' },
  'BC-11': {},
  'BC-12': { scenarioKind: 'historical', subjects: 'all' },
  'BC-13': {},
  'BC-14': { market: 'EU' },
  'BC-15': { period: '2026-11' }
};

async function startServer(service, defaultCompany = '11111111-1111-4111-8111-111111111111') {
  const app = express();
  app.use(express.json());
  app.use('/api/ai-reports', createAiReportsRouter({
    service,
    middlewares: [(req, _res, next) => { req.userId = 'user-1'; req.companyId = req.headers['x-company-id'] || defaultCompany; next(); }]
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/ai-reports`;
  const call = (path, { method = 'GET', body, company } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(company ? { 'x-company-id': company } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { server, call };
}

describe('Wave A — Bilingual AI Reports, Preview & Comparison', () => {
  test('guard.js preserves VI banned phrases and enforces EN banned phrases with negation exceptions', () => {
    expect(BANNED_PHRASES).toContain('đạt chuẩn');
    expect(BANNED_PHRASES).toContain('tuân thủ');
    expect(BANNED_PHRASES_EN).toEqual(expect.arrayContaining([
      'compliant', 'certified', 'verified', 'audited', 'carbon neutral', 'net zero', 'eco-friendly', 'guaranteed'
    ]));

    expect(bannedPhrase('This report is certified by ISO.', 'en')).toBe('certified');
    expect(bannedPhrase('Figures are verified and audited.', 'en')).toBe('verified');
    expect(bannedPhrase('Company is carbon neutral.', 'en')).toBe('carbon neutral');
    expect(bannedPhrase('Figures are not yet verified.', 'en')).toBeNull();
    expect(bannedPhrase('Not certified under ISO 14067.', 'en')).toBeNull();
    expect(bannedPhrase('This product is eco-friendly.', 'en')).toBe('eco-friendly');

    const def = getDefinition('BC-01', 'en');
    const pack = {
      kpis: [{ id: 'KPI-01', label: 'Total emissions', value: 120.5, unit: 'tCO₂e' }],
      tables: [{ key: 'NGUON', rows: [{ ref: 'NGUON-1', value: 120.5 }] }],
      quality: { l3PlusPct: 80, evidencePct: 75, verifiedPct: 70, gaps: [] }
    };
    const raw = {
      summary: [{ statement: 'Total emissions reached 120.5 tCO₂e.', status: 'ok', refs: ['KPI-01'] }],
      answers: [
        { question_id: 'BC01-Q1', conclusion: 'This dossier is fully certified at 120.5 tCO₂e.', evidence: [{ text: '120.5 tCO₂e', ref: 'KPI-01' }], actions: [], confidence: 'high', status: 'ok' },
        { question_id: 'BC01-Q2', conclusion: 'Grid electricity is 120.5 tCO₂e and not yet verified.', evidence: [{ text: '120.5 tCO₂e', ref: 'NGUON-1' }], actions: [], confidence: 'medium', status: 'watch' }
      ],
      recommendations: [],
      data_quality_notes: [],
      cannot_answer: []
    };
    const res = guardAssessment(def, pack, raw, { locale: 'en' });
    expect(res.removed.some((r) => r.questionId === 'BC01-Q1')).toBe(true);
    expect(res.assessment.answers.find((a) => a.question_id === 'BC01-Q1').conclusion).toBe(REMOVED_TEXT_EN);
    expect(res.assessment.answers.find((a) => a.question_id === 'BC01-Q2').removed).toBeUndefined();
  });

  test('buildPrompt emits English prompt and banned rules when locale is en', () => {
    const def = getDefinition('BC-01', 'en');
    const prompt = buildPrompt(def, { kpis: [], tables: [], quality: {} }, { locale: 'en' });
    expect(prompt).toContain('You are the carbon data analysis assistant for WeaveCarbon');
    expect(prompt).toContain('Never use banned phrases');
    expect(prompt).toContain('certified');
    expect(prompt).toContain('Periodic Carbon Report');
  });

  test('all 15/15 AI reports generate cleanly in EN with 0 removed answers and valid XLSX/PDF', async () => {
    const repo = createMemoryRepository();
    const service = createAiReportService({
      repository: repo,
      providerFor: () => 'sample'
    });

    for (const def of listDefinitions('en')) {
      const created = await service.createReport('company-en', 'user-1', {
        code: def.code,
        params: SAMPLE_PARAMS[def.code],
        useSample: true,
        locale: 'en'
      });
      expect(created.blocked).toBeUndefined();
      expect(created.report.locale).toBe('en');

      await service.runReport(created.report.id, 'company-en', { phase: 'full' });
      const done = await service.getReport(created.report.id, 'company-en');
      expect(done.status).toBe('completed');
      expect(done.removedAnswers).toBe(0);
      expect(done.hasXlsx).toBe(true);
      expect(done.hasPdf).toBe(true);

      const xlsxFile = await service.getFile(done.id, 'company-en', 'xlsx');
      expect(xlsxFile.filename).toMatch(/_EN\.xlsx$/);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxFile.buffer);
      expect(wb.worksheets[0].name).toBe('Overview');

      const pdfFile = await service.getFile(done.id, 'company-en', 'pdf');
      expect(pdfFile.filename).toMatch(/_EN\.pdf$/);
      expect(pdfFile.buffer.slice(0, 5).toString('utf8')).toBe('%PDF-');
    }
  }, 60000);

  test('locale cache isolation: VI and EN reports for same snapshot do not cross-reuse assessments', async () => {
    const repo = createMemoryRepository();
    let calls = 0;
    const { runAssessment } = require('../../../../src/modules/reports/ai/provider');
    const service = createAiReportService({
      repository: repo,
      providerFor: () => 'sample',
      assessmentRunner: async (args) => {
        calls += 1;
        return runAssessment(args);
      }
    });

    const vi1 = await service.createReport('company-1', 'user-1', { code: 'BC-01', params: { period: '2026-11' }, useSample: true, locale: 'vi' });
    await service.runReport(vi1.report.id, 'company-1');
    const en1 = await service.createReport('company-1', 'user-1', { code: 'BC-01', params: { period: '2026-11' }, useSample: true, locale: 'en' });
    await service.runReport(en1.report.id, 'company-1');
    expect(calls).toBe(2);

    const en2 = await service.createReport('company-1', 'user-1', { code: 'BC-01', params: { period: '2026-11' }, useSample: true, locale: 'en' });
    await service.runReport(en2.report.id, 'company-1');
    expect(calls).toBe(2);
  });

  test('HTTP API: invalid locale 400, /definitions?locale=en, /:id/preview with deep-links, tenant isolation & /compare', async () => {
    const repo = createMemoryRepository();
    const service = createAiReportService({ repository: repo, providerFor: () => 'sample' });
    const COMPANY_A = '11111111-1111-4111-8111-111111111111';
    const COMPANY_B = '22222222-2222-4222-8222-222222222222';
    const { server, call } = await startServer(service, COMPANY_A);
    try {
      const defsEnRes = await call('/definitions?locale=en');
      expect(defsEnRes.status).toBe(200);
      const defsEn = await defsEnRes.json();
      expect(defsEn.data.find((d) => d.code === 'BC-01').title).toBe('Periodic Carbon Report');

      expect((await call('/definitions?locale=fr')).status).toBe(400);
      expect((await call('/', { method: 'POST', body: { code: 'BC-01', params: { period: '2026-11' }, useSample: true, locale: 'jp' } })).status).toBe(400);

      const r1Res = await call('/', { method: 'POST', body: { code: 'BC-01', params: { period: '2026-10' }, useSample: true, locale: 'vi' } });
      expect(r1Res.status).toBe(202);
      const r1 = (await r1Res.json()).data;
      await service.runReport(r1.id, COMPANY_A);

      const r2Res = await call('/', { method: 'POST', body: { code: 'BC-01', params: { period: '2026-11' }, useSample: true, locale: 'vi' } });
      expect(r2Res.status).toBe(202);
      const r2 = (await r2Res.json()).data;
      await service.runReport(r2.id, COMPANY_A);

      const rOtherRes = await call('/', { method: 'POST', body: { code: 'BC-04', params: { mode: 'single' }, useSample: true, locale: 'vi' } });
      expect(rOtherRes.status).toBe(202);
      const rOther = (await rOtherRes.json()).data;
      await service.runReport(rOther.id, COMPANY_A);

      const prevRes = await call(`/${r2.id}/preview`);
      expect(prevRes.status).toBe(200);
      const prev = (await prevRes.json()).data;
      expect(prev.id).toBe(r2.id);
      expect(prev.kpis.length).toBeGreaterThan(0);
      expect(prev.answers.length).toBeGreaterThan(0);
      expect(Array.isArray(prev.quality.gaps)).toBe(true);
      if (prev.quality.gaps.length) {
        expect(prev.quality.gaps[0].actionUrl).toMatch(/^\//);
      }

      // Cross-tenant isolation
      expect((await call(`/${r2.id}/preview`, { company: COMPANY_B })).status).toBe(404);

      // Compare same code
      const cmpRes = await call(`/compare?baseId=${r1.id}&targetId=${r2.id}`);
      expect(cmpRes.status).toBe(200);
      const cmp = (await cmpRes.json()).data;
      expect(cmp.code).toBe('BC-01');
      expect(cmp.kpiDiffs.length).toBeGreaterThan(0);
      expect(cmp.qualityDiff).toBeDefined();

      // Type mismatch -> 400
      expect((await call(`/compare?baseId=${r1.id}&targetId=${rOther.id}`)).status).toBe(400);
      // Same id -> 400
      expect((await call(`/compare?baseId=${r1.id}&targetId=${r1.id}`)).status).toBe(400);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('renderPdf supports diagonal watermark overlay without errors', async () => {
    const def = getDefinition('BC-01', 'en');
    const source = getSampleSource('BC-01', { period: '2026-11' });
    const snapshot = buildSnapshot('BC-01', source, { period: '2026-11' });
    const pdfBuf = await renderPdf(def, snapshot, { summary: [], answers: [], recommendations: [], data_quality_notes: [], cannot_answer: [] }, {
      reportId: 'wm-test', snapshotSha256: 'abc123', provider: 'sample', model: 'test', locale: 'en', watermark: 'CONFIDENTIAL — BUYER: ACME CORP'
    });
    expect(Buffer.isBuffer(pdfBuf)).toBe(true);
    expect(pdfBuf.slice(0, 5).toString('utf8')).toBe('%PDF-');
  });
});
