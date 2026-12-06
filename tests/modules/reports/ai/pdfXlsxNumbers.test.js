const ExcelJS = require('exceljs');
const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const { renderPdf } = require('../../../../src/modules/reports/ai/pdf');
const { buildWorkbook } = require('../../../../src/modules/reports/ai/xlsx');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { assess } = require('../../../../src/modules/reports/ai/provider');
const { guardAssessment, unknownNumbers } = require('../../../../src/modules/reports/ai/guard');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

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
const META = { reportId: 'rep-1', snapshotSha256: 'b'.repeat(64), provider: 'sample', model: 'weavecarbon-sample-rules-v1', createdAt: '2026-12-04T10:00:00.000Z' };

function numbersIn(value, out) {
  if (typeof value === 'number' && Number.isFinite(value)) out.push(value);
  else if (typeof value === 'string') {
    for (const m of value.matchAll(/\d[\d.,]*\d|\d/g)) {
      const t = m[0];
      for (const s of [t.replace(/\./g, '').replace(',', '.'), t.replace(/,/g, '')]) if (Number.isFinite(Number(s))) out.push(Number(s));
    }
  } else if (value && typeof value === 'object') {
    if (value.text !== undefined) numbersIn(value.text, out);
    if (value.richText) value.richText.forEach((r) => numbersIn(r.text, out));
    if (value.result !== undefined) numbersIn(value.result, out);
  }
  return out;
}

async function render(code) {
  const params = PARAMS[code];
  const definition = getDefinition(code);
  const snapshot = buildSnapshot(code, getSampleSource(code, params), params);
  const pack = buildDataPack(definition, snapshot);
  const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
  const guarded = guardAssessment(definition, pack, assessment).assessment;
  // Lấy từng mẩu chữ riêng (không nối ô bảng liền nhau như pdf.text).
  const pdf = await pdfParse(await renderPdf(definition, snapshot, guarded, META), {
    pagerender: (page) => page.getTextContent().then((c) => c.items.map((i) => i.str).join('\n'))
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook(definition, snapshot, META));
  const allowed = [];
  wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => numbersIn(cell.value, allowed))));
  return { text: pdf.text, allowed };
}

describe('every number printed in the PDF can be found in the XLSX of the same report', () => {
  test.each(Object.keys(PARAMS))('%s', async (code) => {
    const { text, allowed } = await render(code);
    // Khối phiên bản (mã kiểm tra, ID, ngày tạo) không phải số liệu.
    const body = text.split('Thông tin phiên bản')[0];
    const lines = body.split('\n')
      .map((line) => line.replace(/ISO \d+(-\d+)?(:\d{4})?/g, 'ISO'))
      // Số thứ tự đề xuất trong ma trận ưu tiên (1, 2, 3…) không phải số liệu.
      .filter((line) => !/^\s*[1-9]\s*$/.test(line))
      .filter((line) => unknownNumbers(line, allowed).length);
    expect(lines).toEqual([]);
  });
});
