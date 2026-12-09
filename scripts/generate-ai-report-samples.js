#!/usr/bin/env node
/**
 * Sinh bộ file mẫu Báo cáo AI (XLSX + PDF) cho 4 báo cáo Đợt 1 bằng dữ liệu mẫu và bộ đánh giá theo quy tắc (không gọi AI ngoài).
 * Kèm definitions.json và samples.json (nhãn của từng file mẫu) (giống GET /api/ai-reports/definitions) cho chế độ Demo của FE.
 * Dùng: node scripts/generate-ai-report-samples.js <thư-mục-đích>
 */
const fs = require('fs');
const path = require('path');
const { createAiReportService, createMemoryRepository } = require('../src/modules/reports/ai/service');
const { publicDefinitions } = require('../src/modules/reports/ai/definitions');

const PARAMS = {
  'BC-01': { period: '2026-11' },
  'BC-02': { reportingYear: 2025 },
  'BC-03': { reportingYear: 2025 },
  'BC-04': { mode: 'single' },
  'BC-05': { includeTransport: 'yes' },
  'BC-06': { reportingYear: 2026 },
  'BC-07': {},
  'BC-09': { purpose: 'general', asOf: '2026-12-04' },
  'BC-10': { recipient: 'buyer' },
  'BC-08': { cnCode: '72085100' },
  'BC-11': {},
  'BC-12': { scenarioKind: 'historical', subjects: 'all' },
  'BC-13': {},
  'BC-14': { market: 'EU' },
  'BC-15': { period: '2026-11' }
};
const COMPANY = '00000000-0000-4000-8000-000000000001';

async function main() {
  const outDir = path.resolve(process.argv[2] || 'ai-report-samples');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'definitions.json'), `${JSON.stringify(publicDefinitions(), null, 2)}\n`);
  const service = createAiReportService({ repository: createMemoryRepository(), queue: null, providerFor: () => 'sample' });
  const manifest = {};
  for (const [code, params] of Object.entries(PARAMS)) {
    const created = await service.createReport(COMPANY, null, { code, params, useSample: true });
    if (created.blocked) throw new Error(`${code}: ${created.message}`);
    await service.runReport(created.report.id, COMPANY);
    const report = await service.getReport(created.report.id, COMPANY);
    if (report.status !== 'completed') throw new Error(`${code}: status ${report.status} ${report.errorMessage || ''}`);
    manifest[code] = { title: report.title, periodLabel: report.periodLabel, subjectLabel: report.subjectLabel, params: report.params, aiModel: report.aiModel, checks: report.checks, scan: report.scan };
    for (const kind of ['xlsx', 'pdf']) {
      const file = await service.getFile(report.id, COMPANY, kind);
      const name = `${code}-mau.${kind}`;
      fs.writeFileSync(path.join(outDir, name), file.buffer);
      console.log(`Wrote ${name} (${file.buffer.length} bytes)`);
    }
  }
  fs.writeFileSync(path.join(outDir, 'samples.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

main().catch((error) => { console.error(error); process.exit(1); });
