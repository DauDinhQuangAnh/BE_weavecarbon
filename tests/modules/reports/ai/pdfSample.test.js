/**
 * Bố cục theo mẫu WC-STEEL (spec 2026-12-09): khung trang, bìa, tổng quan, kiểm tra trước phát hành, dải A–D.
 */
const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const { renderPdf, BANNER } = require('../../../../src/modules/reports/ai/pdf');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { assess } = require('../../../../src/modules/reports/ai/provider');
const { guardAssessment } = require('../../../../src/modules/reports/ai/guard');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { issueChecks, countChecks } = require('../../../../src/modules/reports/ai/issueChecks');

const META = { reportId: 'rep-1', snapshotSha256: 'b'.repeat(64), provider: 'sample', model: 'weavecarbon-sample-rules-v1', createdAt: '2026-12-04T10:00:00.000Z', status: 'completed', removedAnswers: 0 };
const PARAMS = { 'BC-01': { period: '2026-11' }, 'BC-03': { reportingYear: 2025 }, 'BC-08': { cnCode: '72085100' } };

async function render(code, { isSample = true, meta = {}, sourcePatch = null } = {}) {
  const definition = getDefinition(code);
  const params = PARAMS[code] || {};
  const sample = getSampleSource(code, params);
  let source = isSample ? sample : { ...sample, isSample: false, company: { ...(sample.company || {}), name: 'Công ty ABC' } };
  if (sourcePatch) source = sourcePatch(source);
  const snapshot = buildSnapshot(code, source, params);
  const pack = buildDataPack(definition, snapshot);
  const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
  const guarded = guardAssessment(definition, pack, assessment).assessment;
  const fullMeta = { ...META, ...meta };
  const buffer = await renderPdf(definition, snapshot, guarded, fullMeta);
  const pageTexts = [];
  await pdfParse(buffer, {
    pagerender: async (page) => {
      const content = await page.getTextContent();
      const text = content.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ');
      pageTexts.push(text);
      return text;
    }
  });
  return { definition, snapshot, assessment: guarded, meta: fullMeta, pageTexts, all: pageTexts.join(' ') };
}

describe('PDF theo mẫu WC-STEEL — khung trang', () => {
  test('đầu trang từ trang 2, chân trang có mã báo cáo và "Trang x/y"', async () => {
    const { pageTexts } = await render('BC-01');
    const n = pageTexts.length;
    pageTexts.forEach((text, i) => {
      expect(text).toContain(`Trang ${i + 1}/${n}`);
      expect(text).toContain('WC-BC-01-THANG-11-2026-DEMO');
      if (i > 0) expect(text).toContain('WEAVECARBON | BÁO CÁO CARBON AI');
      expect(text).toContain('Đánh giá do AI tạo');
    });
    expect(pageTexts.join(' ')).not.toMatch(/Page \d/);
  });

  test('bốn dải phần A–D theo đúng thứ tự', async () => {
    const { all } = await render('BC-01');
    const parts = ['Phạm vi, căn cứ & phương pháp', 'Kết quả & nhận định', 'Đề xuất, chất lượng dữ liệu & kết luận', 'Phụ lục & truy vết'];
    const positions = parts.map((p) => all.indexOf(p));
    positions.forEach((pos, i) => expect(pos).toBeGreaterThan(-1));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});
