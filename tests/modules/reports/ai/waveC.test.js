/** Tests for Wave C: OCR Document Intake, Supplier Magic-Link Portal & Smart Excel/CSV Import. */
const express = require('express');
const ExcelJS = require('exceljs');
const { createAiReportService, createMemoryRepository } = require('../../../../src/modules/reports/ai/service');
const { createAiReportsRouter } = require('../../../../src/modules/reports/ai/routes');
const { createIntakeService, createMemoryIntakeRepository, parseVnBillingMonth } = require('../../../../src/modules/reports/ai/intakeService');
const { createSupplierPortalService, createMemorySupplierPortalRepository } = require('../../../../src/modules/reports/ai/supplierPortalService');
const { createSmartImportService, createMemorySmartImportRepository } = require('../../../../src/modules/reports/ai/smartImportService');

const COMPANY_A = '11111111-1111-4111-8111-111111111111';

async function startWaveCApp() {
  const promotedRecords = [];
  const committedBatches = [];
  const reportService = createAiReportService({ repository: createMemoryRepository(), providerFor: () => 'sample' });
  const intakeService = createIntakeService({
    repository: createMemoryIntakeRepository(),
    promoteHandler: async (ctx) => {
      promotedRecords.push(ctx);
      return '99999999-9999-4999-8999-999999999999';
    }
  });
  const supplierPortalService = createSupplierPortalService({ repository: createMemorySupplierPortalRepository() });
  const smartImportService = createSmartImportService({
    repository: createMemorySmartImportRepository(),
    commitHandler: async (ctx) => {
      committedBatches.push(ctx);
      return ctx.rows.length;
    }
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/ai-reports', createAiReportsRouter({
    service: reportService,
    intakeService,
    supplierPortalService,
    smartImportService,
    middlewares: [(req, _res, next) => {
      req.userId = 'user-1';
      req.companyId = req.headers['x-company-id'] || COMPANY_A;
      next();
    }]
  }));

  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/ai-reports`;
  const call = (path, { method = 'GET', body, company } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(company ? { 'x-company-id': company } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { server, call, promotedRecords, committedBatches };
}

describe('Wave C — OCR Intake, Supplier Magic-Link Portal & Smart Import', () => {
  test('OCR Intake: VN EVN normalization, magic-byte validation, SHA-256 dedupe & strict human confirmation', async () => {
    expect(parseVnBillingMonth('01/11/2026')).toBe('2026-11');
    const ctx = await startWaveCApp();
    try {
      // Spoofed binary rejected (400)
      const spoofed = await ctx.call('/workspace/intake/extract', {
        method: 'POST',
        body: {
          documentType: 'electricity_invoice',
          filename: 'fake.pdf',
          mimeType: 'application/pdf',
          contentBase64: Buffer.from([0x00, 0x01, 0x02, 0x03]).toString('base64')
        }
      });
      expect(spoofed.status).toBe(400);

      // Valid VN EVN text extraction
      const rawText = 'Hóa đơn tiền điện EVNSPC\nSố hóa đơn: EVN-2026-1109\nNgày lập: 01/11/2026\nĐiện năng tiêu thụ: 12.500 kWh';
      const ex1 = await ctx.call('/workspace/intake/extract', {
        method: 'POST',
        body: { documentType: 'electricity_invoice', filename: 'evn_11_2026.txt', rawText }
      });
      expect(ex1.status).toBe(201);
      const draft = (await ex1.json()).data;
      expect(draft.status).toBe('pending_review');
      expect(draft.extractedFields.billingMonth).toBe('2026-11');
      expect(draft.extractedFields.quantity).toBe(12500);
      expect(ctx.promotedRecords.length).toBe(0); // Never auto-committed!

      // Duplicate SHA-256 rejected (409)
      const dup = await ctx.call('/workspace/intake/extract', {
        method: 'POST',
        body: { documentType: 'electricity_invoice', filename: 'evn_11_2026_copy.txt', rawText }
      });
      expect(dup.status).toBe(409);

      // Missing reviewer name rejected (400)
      expect((await ctx.call(`/workspace/intake/${draft.id}/confirm-promote`, { method: 'POST', body: {} })).status).toBe(400);

      // Explicit human confirmation promotes atomically
      const promotedRes = await ctx.call(`/workspace/intake/${draft.id}/confirm-promote`, {
        method: 'POST',
        body: { reviewedByName: 'Nguyễn Văn A', fields: { quantity: 12600 } }
      });
      expect(promotedRes.status).toBe(200);
      const promoted = (await promotedRes.json()).data;
      expect(promoted.status).toBe('promoted');
      expect(promoted.promotedTargetTable).toBe('electricity_invoices');
      expect(ctx.promotedRecords.length).toBe(1);
      expect(ctx.promotedRecords[0].fields.quantity).toBe(12600);
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });

  test('Supplier Magic-Link Portal: public submission without login, single-use 410 & admin approval to L4', async () => {
    const ctx = await startWaveCApp();
    try {
      const tokRes = await ctx.call('/workspace/supplier-portal/tokens', {
        method: 'POST',
        body: {
          supplierName: 'Công ty Sợi Xanh',
          supplierEmail: 'esg@soixanh.vn',
          materialSupplied: 'Sợi Cotton Organic',
          reportingPeriod: '2026'
        }
      });
      expect(tokRes.status).toBe(201);
      const tok = (await tokRes.json()).data;
      expect(tok.rawToken).toBeTruthy();

      // Public view without auth
      const pubGet = await ctx.call(`/public/supplier-portal/${tok.rawToken}`);
      expect(pubGet.status).toBe(200);
      expect((await pubGet.json()).data.supplierName).toBe('Công ty Sợi Xanh');

      // Public submit
      const subRes = await ctx.call(`/public/supplier-portal/${tok.rawToken}/submit`, {
        method: 'POST',
        body: {
          submittedByName: 'Lê Minh',
          submittedByEmail: 'minh@soixanh.vn',
          emissionFactorKgCo2ePerKg: 3.45,
          recycledContentPct: 35,
          methodologyNote: 'ISO 14067 cradle-to-gate'
        }
      });
      expect(subRes.status).toBe(201);
      const sub = (await subRes.json()).data;
      expect(sub.status).toBe('pending_review');
      expect(sub.qualityLevel).toBe('L2');

      // Single-use token returns 410 on reuse
      expect((await ctx.call(`/public/supplier-portal/${tok.rawToken}`)).status).toBe(410);

      // Admin approves -> upgrades to L4
      const revRes = await ctx.call(`/workspace/supplier-portal/submissions/${sub.id}/review`, {
        method: 'POST',
        body: { decision: 'approved', reviewedByName: 'Trần ESG', reviewNote: 'Đã đối chiếu chứng từ' }
      });
      expect(revRes.status).toBe(200);
      const reviewed = (await revRes.json()).data;
      expect(reviewed.status).toBe('approved');
      expect(reviewed.qualityLevel).toBe('L4');
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });

  test('Smart Excel/CSV Import: templates, Dry-Run VN 01/11 timezone, error XLSX & idempotent commit', async () => {
    const ctx = await startWaveCApp();
    try {
      const tplRes = await ctx.call('/workspace/smart-import/template/fuel_invoices');
      expect(tplRes.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(await tplRes.arrayBuffer()));
      expect(wb.worksheets[0].name).toBe('Template');

      const valRes = await ctx.call('/workspace/smart-import/validate', {
        method: 'POST',
        body: {
          domain: 'fuel_invoices',
          filename: 'fuel_nov.xlsx',
          rows: [
            { billing_month: '01/11/2026', facility_name: 'NM-01', fuel_type: 'LPG', quantity: '1.200', unit: 'kg' },
            { billing_month: '01/11/2026', facility_name: 'NM-01', fuel_type: 'LPG', quantity: '1.200', unit: 'kg' }, // duplicate
            { billing_month: 'invalid', facility_name: 'NM-01', fuel_type: 'DO', quantity: -5, unit: 'L' } // invalid
          ]
        }
      });
      expect(valRes.status).toBe(201);
      const job = (await valRes.json()).data;
      expect(job.validRows).toBe(1);
      expect(job.errorRows).toBe(2);
      expect(job.previewRows[0].data.billing_month).toBe('2026-11');
      expect(job.previewRows[0].data.quantity).toBe(1200);

      // Error XLSX downloadable
      const errXlsx = await ctx.call(`/workspace/smart-import/jobs/${job.id}/error-file`);
      expect(errXlsx.status).toBe(200);
      const errWb = new ExcelJS.Workbook();
      await errWb.xlsx.load(Buffer.from(await errXlsx.arrayBuffer()));
      expect(errWb.worksheets[0].rowCount).toBe(3); // header + 2 errors

      // Idempotent commit
      const c1 = await (await ctx.call(`/workspace/smart-import/jobs/${job.id}/commit`, {
        method: 'POST',
        body: { idempotencyKey: 'import-key-001' }
      })).json();
      expect(c1.data.job.status).toBe('committed');
      expect(c1.data.idempotentReplay).toBe(false);
      expect(ctx.committedBatches.length).toBe(1);

      // Replay does not double-commit
      const c2 = await (await ctx.call(`/workspace/smart-import/jobs/${job.id}/commit`, {
        method: 'POST',
        body: { idempotencyKey: 'import-key-001' }
      })).json();
      expect(c2.data.idempotentReplay).toBe(true);
      expect(ctx.committedBatches.length).toBe(1);
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });
});
