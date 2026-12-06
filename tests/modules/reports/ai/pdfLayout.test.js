/**
 * Bố cục PDF đo trên vị trí chữ thật (pdf.js trong pdf-parse): nhãn biểu đồ không đè nhau,
 * dòng phụ của thẻ KPI không chạm đáy thẻ. Nhãn dài ≥ 60 ký tự cho BC-01 và BC-04.
 */
const PDFDocument = require('pdfkit');
const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const { renderPdf } = require('../../../../src/modules/reports/ai/pdf');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { assess } = require('../../../../src/modules/reports/ai/provider');
const { guardAssessment } = require('../../../../src/modules/reports/ai/guard');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const META = { reportId: 'r', snapshotSha256: 'b'.repeat(64), provider: 'sample', model: 'm', createdAt: '2026-12-04T10:00:00.000Z' };
const LONG_FACILITY = 'Cong ty TNHH Det May Xanh Viet Nam — Nha may so 2 Khu cong nghiep';
const LONG_PRODUCT = 'Áo khoác gió hai lớp chống thấm nước dành cho xuất khẩu thị trường EU';
const PAGE_H = 841.89;
const LEFT = 42;
const LABEL_SIZE = 9;
const SUB_SIZE = 9;

async function renderWithPositions(code, source, params) {
  const definition = getDefinition(code);
  const snapshot = buildSnapshot(code, source, params);
  const pack = buildDataPack(definition, snapshot);
  const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
  const rects = [];
  const rules = [];
  const original = PDFDocument.prototype.roundedRect;
  const originalMoveTo = PDFDocument.prototype.moveTo;
  const originalLineTo = PDFDocument.prototype.lineTo;
  let start = null;
  PDFDocument.prototype.roundedRect = function patched(x, y, w, h, r) {
    rects.push({ pageNo: this._root.data.Pages.data.Kids.length, x, y, w, h });
    return original.call(this, x, y, w, h, r);
  };
  PDFDocument.prototype.moveTo = function patchedMoveTo(x, y) {
    start = { x, y };
    return originalMoveTo.call(this, x, y);
  };
  // Đường kẻ ngang (cùng y) — dùng để kiểm tra chữ không bị đường kẻ cắt ngang.
  PDFDocument.prototype.lineTo = function patchedLineTo(x, y) {
    if (start && Math.abs(start.y - y) < 0.01) rules.push({ pageNo: this._root.data.Pages.data.Kids.length, x1: Math.min(start.x, x), x2: Math.max(start.x, x), y });
    start = { x, y };
    return originalLineTo.call(this, x, y);
  };
  let buffer;
  try {
    buffer = await renderPdf(definition, snapshot, guardAssessment(definition, pack, assessment).assessment, META);
  } finally {
    PDFDocument.prototype.roundedRect = original;
    PDFDocument.prototype.moveTo = originalMoveTo;
    PDFDocument.prototype.lineTo = originalLineTo;
  }
  const items = [];
  await pdfParse(buffer, {
    pagerender: async (page) => {
      const content = await page.getTextContent();
      for (const it of content.items) {
        if (it.str.trim()) items.push({ page: page.pageIndex + 1, x: it.transform[4], y: it.transform[5], size: Math.abs(it.transform[0]), width: it.width, str: it.str });
      }
      return '';
    }
  });
  return { snapshot, items, rects, rules };
}

/** Các dòng chữ 9pt ở cột trái (nhãn hbars) trên mỗi trang, theo thứ tự từ trên xuống. */
function leftLabelLines(items) {
  const byPage = new Map();
  for (const it of items.filter((i) => Math.abs(i.x - LEFT) < 1.5 && Math.abs(i.size - LABEL_SIZE) < 0.05)) {
    if (!byPage.has(it.page)) byPage.set(it.page, []);
    byPage.get(it.page).push(it);
  }
  return [...byPage.values()].map((list) => list.sort((a, b) => b.y - a.y));
}

function expectNoOverlap(lines) {
  for (let i = 1; i < lines.length; i += 1) {
    const gap = lines[i - 1].y - lines[i].y;
    if (gap < 9) throw new Error(`"${lines[i - 1].str}" và "${lines[i].str}" chỉ cách ${gap.toFixed(1)}pt`);
  }
}

/** Dòng phụ 9pt trong thẻ KPI phải cách đáy thẻ ≥ 3pt (tính cả phần chân chữ). */
function expectSubLinesInsideCards(items, rects) {
  const cards = rects.filter((r) => r.h >= 60 && r.h <= 100 && r.w > 100);
  expect(cards.length).toBeGreaterThan(0);
  let checked = 0;
  for (const card of cards) {
    const top = PAGE_H - card.y;
    const bottom = PAGE_H - (card.y + card.h);
    const inside = items.filter((i) => i.page === card.pageNo && Math.abs(i.size - SUB_SIZE) < 0.05 && i.x >= card.x && i.x <= card.x + card.w && i.y < top && i.y > bottom - 10);
    for (const it of inside) {
      checked += 1;
      const descent = it.size * 0.25;
      if (it.y - descent < bottom + 3) throw new Error(`"${it.str}" chạm đáy thẻ KPI (${(it.y - descent - bottom).toFixed(1)}pt)`);
    }
  }
  expect(checked).toBeGreaterThan(0);
}

describe('PDF layout with long labels', () => {
  test('BC-01: long facility name in "5 nguồn lớn nhất" does not overlap the next bar label', async () => {
    const params = { period: '2026-11' };
    const source = getSampleSource('BC-01', params);
    source.electricity = source.electricity.map((r) => (r.facility_name === 'Nhà máy may Bình Dương' ? { ...r, facility_name: LONG_FACILITY } : r));
    const { snapshot, items } = await renderWithPositions('BC-01', source, params);
    expect(snapshot.special.topSources[0].label.length).toBeGreaterThanOrEqual(60);
    const pages = leftLabelLines(items);
    expect(pages.some((lines) => lines.some((l) => l.str.includes('Cong ty TNHH')))).toBe(true);
    pages.forEach(expectNoOverlap);
  });

  test('BC-01: KPI card sub-line ("kgCO₂e/sản phẩm · Tăng …% · Cần chú ý") stays clear of the card bottom', async () => {
    const params = { period: '2026-11' };
    const { items, rects } = await renderWithPositions('BC-01', getSampleSource('BC-01', params), params);
    expectSubLinesInsideCards(items, rects);
  });

  test('BC-04 portfolio: long product names in the ranking chart do not overlap', async () => {
    const params = { mode: 'portfolio' };
    const source = getSampleSource('BC-04', params);
    source.products = source.products.map((p, i) => ({ ...p, name: i === 0 ? LONG_PRODUCT : `${p.name} — phiên bản xuất khẩu dành cho khách hàng EU` }));
    const { snapshot, items, rects } = await renderWithPositions('BC-04', source, params);
    expect(snapshot.special.ranking.some((r) => `${r.sku} · ${r.name}`.length >= 60)).toBe(true);
    leftLabelLines(items).forEach(expectNoOverlap);
    expectSubLinesInsideCards(items, rects);
    const rightEdge = 595.28 - LEFT;
    const overflow = items.filter((i) => i.x + i.width > rightEdge + 1);
    expect(overflow.map((i) => i.str)).toEqual([]);
  });

  test.each([
    ['BC-01', { period: '2026-11' }],
    ['BC-02', { reportingYear: 2025 }],
    ['BC-03', { reportingYear: 2025 }],
    ['BC-04', { mode: 'single' }],
    ['BC-05', { includeTransport: 'yes' }],
    ['BC-06', { reportingYear: 2026 }],
    ['BC-07', {}],
    ['BC-09', { purpose: 'general', asOf: '2026-12-04' }],
    ['BC-10', { recipient: 'buyer' }],
    ['BC-08', { cnCode: '72085100' }],
    ['BC-11', {}],
    ['BC-12', { scenarioKind: 'historical', subjects: 'all' }],
    ['BC-13', {}],
    ['BC-14', { market: 'EU' }],
    ['BC-15', { period: '2026-11' }]
  ])('%s: cover table of contents points at the pages where each section starts', async (code, params) => {
    const { items } = await renderWithPositions(code, getSampleSource(code, params), params);
    const titleIs = (text) => items.find((i) => i.page > 1 && Math.abs(i.size - 21) < 0.1 && i.str.startsWith(text));
    const dividerTitle = items.find((i) => i.page > 1 && Math.abs(i.size - 33) < 0.1 && i.str.startsWith('Kết quả & nhận định'));
    const tocNumber = (label) => {
      const row = items.find((i) => i.page === 1 && i.str.includes(label));
      const num = items.find((i) => i.page === 1 && i !== row && Math.abs(i.y - row.y) < 1 && /^\d+$/.test(i.str.trim()));
      return Number(num.str);
    };
    expect(tocNumber('Tóm tắt & số liệu chính')).toBe(titleIs('Tóm tắt').page);
    expect(tocNumber('Kết quả & nhận định')).toBe(dividerTitle.page);
    expect(tocNumber('Đề xuất ưu tiên')).toBe(titleIs('Đề xuất ưu tiên').page);
    expect(tocNumber('Chất lượng dữ liệu & phạm vi')).toBe(titleIs('Chất lượng dữ liệu & phạm vi').page);
  });

  test.each([
    ['BC-01', { period: '2026-11' }],
    ['BC-02', { reportingYear: 2025 }],
    ['BC-03', { reportingYear: 2025 }],
    ['BC-05', { includeTransport: 'yes' }],
    ['BC-06', { reportingYear: 2026 }],
    ['BC-07', {}],
    ['BC-09', { purpose: 'general', asOf: '2026-12-04' }],
    ['BC-10', { recipient: 'buyer' }],
    ['BC-08', { cnCode: '72085100' }],
    ['BC-11', {}],
    ['BC-12', { scenarioKind: 'historical', subjects: 'all' }],
    ['BC-13', {}],
    ['BC-14', { market: 'EU' }],
    ['BC-15', { period: '2026-11' }]
  ])('%s: the version block never sits alone on the last page', async (code, params) => {
    const { items } = await renderWithPositions(code, getSampleSource(code, params), params);
    const version = items.find((i) => i.str.startsWith('Thông tin phiên bản'));
    const scope = items.find((i) => i.str.startsWith('Phạm vi & phương pháp'));
    expect(version.page).toBe(scope.page);
    expect(version.y).toBeLessThan(scope.y);
  });

  const SAMPLE_PARAMS = { 'BC-01': {}, 'BC-02': { reportingYear: 2025 }, 'BC-03': { reportingYear: 2025 }, 'BC-04': {}, 'BC-05': { includeTransport: 'yes' }, 'BC-06': { reportingYear: 2026 }, 'BC-07': {}, 'BC-09': {}, 'BC-10': { recipient: 'verifier' }, 'BC-08': { cnCode: '72085100' }, 'BC-11': {}, 'BC-12': { scenarioKind: 'historical', subjects: 'all' }, 'BC-13': {}, 'BC-14': { market: 'EU' }, 'BC-15': { period: '2026-11' } };

  test.each(Object.keys(SAMPLE_PARAMS))('%s: cover "File đi kèm" file name stays on one line', async (code) => {
    const { items } = await renderWithPositions(code, getSampleSource(code, SAMPLE_PARAMS[code]), SAMPLE_PARAMS[code]);
    const names = items.filter((i) => i.page === 1 && i.str.startsWith(`${code}_`));
    expect(names.map((i) => i.str)).toEqual([expect.stringMatching(new RegExp(`^${code}_.*_DEMO\\.xlsx$`))]);
  });

  test.each(Object.keys(SAMPLE_PARAMS))('%s: no full-width rule crosses a line of text', async (code) => {
    const { items, rules } = await renderWithPositions(code, getSampleSource(code, SAMPLE_PARAMS[code]), SAMPLE_PARAMS[code]);
    const wide = rules.filter((r) => r.x2 - r.x1 > 400);
    const crossings = [];
    for (const r of wide) {
      const ruleY = PAGE_H - r.y;
      for (const it of items.filter((i) => i.page === r.pageNo)) {
        // Thân chữ: từ chân chữ (≈0,25 cỡ chữ dưới đường chân) tới đỉnh (≈0,8 cỡ chữ), cộng 1,5pt đệm.
        if (ruleY > it.y - it.size * 0.25 - 1.5 && ruleY < it.y + it.size * 0.8 + 1.5) crossings.push(`trang ${r.pageNo}: "${it.str}"`);
      }
    }
    expect(crossings).toEqual([]);
  });

  test('BC-02: KPI label "(Scope 1 + 2)" is not split across lines', async () => {
    const { items } = await renderWithPositions('BC-02', getSampleSource('BC-02', {}), { reportingYear: 2025 });
    const lines = items.filter((i) => i.page === 2 && Math.abs(i.size - 9) < 0.05).map((i) => i.str.replace(/\u00a0/g, ' ').trim());
    expect(lines).toContain('(Scope 1 + 2)');
  });

  test.each(Object.keys(SAMPLE_PARAMS))('%s: each answer\'s "Nên làm" box stays on the page of its question', async (code) => {
    const { items } = await renderWithPositions(code, getSampleSource(code, SAMPLE_PARAMS[code]), SAMPLE_PARAMS[code]);
    const labels = items.filter((i) => /^CÂU \d+$/.test(i.str.trim())).sort((a, b) => a.page - b.page || b.y - a.y);
    const boxes = items.filter((i) => i.str.startsWith('Nên làm:'));
    const split = boxes.filter((box) => {
      const owner = [...labels].reverse().find((lab) => lab.page < box.page || (lab.page === box.page && lab.y >= box.y));
      return owner && owner.page !== box.page;
    }).map((b) => `trang ${b.page}: ${b.str.slice(0, 40)}`);
    expect(split).toEqual([]);
  });

  test.each(Object.keys(SAMPLE_PARAMS))('%s: a date (dd/mm/yyyy) is never split across two lines', async (code) => {
    const { items } = await renderWithPositions(code, getSampleSource(code, SAMPLE_PARAMS[code]), SAMPLE_PARAMS[code]);
    const split = items.filter((i) => {
      const t = i.str.trim();
      // Ngày bị cắt: dòng sau bắt đầu bằng "/mm/yyyy", hoặc dòng trước kết thúc bằng "(dd" hay "dd/mm/yy…" chưa đủ năm.
      return /^\/\d{2}\/\d{4}/.test(t) || /\(\d{1,2}$/.test(t) || /\b\d{1,2}\/\d{2}\/(\d{0,3})$/.test(t);
    }).map((i) => `trang ${i.page}: ${i.str}`);
    expect(split).toEqual([]);
  });
});
