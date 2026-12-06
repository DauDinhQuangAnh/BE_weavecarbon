const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = {};
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-11', PARAMS))); mutate(s); return s; };

describe('BC-11 Nhà cung cấp & mức độ trọng yếu', () => {
  const snapshot = buildSnapshot('BC-11', getSampleSource('BC-11', PARAMS), PARAMS);

  test('definition: 5 fixed questions, wave 4, never advise ending a supplier relationship', () => {
    const d = getDefinition('BC-11');
    expect(d.wave).toBe(4);
    expect(d.questions.map((q) => q.id)).toEqual(['BC11-Q1', 'BC11-Q2', 'BC11-Q3', 'BC11-Q4', 'BC11-Q5']);
    expect(d.questions[3].text).toBe('Nếu một nhà cung cấp quan trọng gặp sự cố khí hậu, ảnh hưởng đến sản xuất ra sao?');
    expect(d.never.join(' ')).toMatch(/ngừng hợp tác/);
  });

  test('suppliers ranked by weighted score, with the three scores, band and dependency facts in Vietnamese', () => {
    const rows = sheet(snapshot, 'NCC').rows;
    expect(rows.map((r) => r.supplier)).toEqual(['Dệt Nam Phong', 'Nhuộm Sài Gòn', 'Sợi Hòa Bình', 'Bao bì Minh Phát', 'Phụ liệu Á Châu']);
    expect(rows[0]).toMatchObject({ reference: 'NCC-01', category: 'Vải', carbonScore: 82, climateScore: 64, dependencyScore: 88, weightedScore: 78.4,
      band: 'Cao', singleSource: 'Có', dependencyPct: 60, hazards: 'Nắng nóng, mưa cực đoan' });
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 1, status: 'risk' });
    expect(kpi(snapshot, 'KPI-02').value).toBe(5);
    expect(kpi(snapshot, 'KPI-06').value).toBe(2);
  });

  test('coverage: share of supply-chain emissions with supplier-specific data; estimates, proxies and missing kept apart', () => {
    expect(sheet(snapshot, 'NGUONSL').rows.map(({ ref, ...r }) => r)).toEqual([
      { source: 'Số liệu của nhà cung cấp', suppliers: 2, tco2e: 450, sharePct: 51.1 },
      { source: 'Ước tính', suppliers: 1, tco2e: 286, sharePct: 32.5 },
      { source: 'Hệ số thay thế', suppliers: 1, tco2e: 145, sharePct: 16.5 },
      { source: 'Chưa có số liệu', suppliers: 1, tco2e: null, sharePct: null }
    ]);
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 51.1, unit: '% phát thải chuỗi cung ứng' });
    expect(kpi(snapshot, 'KPI-04')).toMatchObject({ value: 1 });
    expect(sheet(snapshot, 'DOPHU').rows.find((r) => r.supplier === 'Phụ liệu Á Châu')).toMatchObject({ tco2e: null, source: 'Chưa có số liệu' });
  });

  test('data requests: unanswered first, overdue counted', () => {
    const rows = sheet(snapshot, 'YEUCAU').rows;
    expect(rows.map((r) => [r.supplier, r.status])).toEqual([['Nhuộm Sài Gòn', 'Quá hạn'], ['Sợi Hòa Bình', 'Đang chờ'], ['Dệt Nam Phong', 'Đã nhận'], ['Phụ liệu Á Châu', 'Đã nhận']]);
    expect(rows[0]).toMatchObject({ data: 'Điện năng tiêu thụ; Lượng hóa chất nhuộm', deadline: '30/11/2026' });
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 2, status: 'risk' });
  });

  test('matrix: carbon band × dependency band using the model thresholds', () => {
    expect(snapshot.special.matrix).toEqual([
      { dependency: 'Phụ thuộc cao', low: '', medium: '', high: 'Dệt Nam Phong' },
      { dependency: 'Phụ thuộc trung bình', low: '', medium: 'Nhuộm Sài Gòn', high: 'Sợi Hòa Bình' },
      { dependency: 'Phụ thuộc thấp', low: 'Bao bì Minh Phát, Phụ liệu Á Châu', medium: '', high: '' }
    ]);
  });

  test('gaps: ordered by impact, unique actions, never advise ending a relationship', () => {
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups).toEqual(expect.arrayContaining(['Yêu cầu dữ liệu quá hạn: Nhuộm Sài Gòn', 'Nguồn duy nhất, ưu tiên cao: Dệt Nam Phong',
      'Chưa có số liệu carbon: Phụ liệu Á Châu', 'Đang dùng hệ số thay thế: Nhuộm Sài Gòn', 'Đang dùng số ước tính: Sợi Hòa Bình',
      'Điểm trọng yếu chưa được chuyên gia rà soát', 'Đang chờ phản hồi: Sợi Hòa Bình']));
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
    expect(snapshot.quality.gaps.filter((g) => /ngừng|chấm dứt|thay nhà cung cấp/i.test(g.action))).toEqual([]);
  });

  test('no Guard-banned phrase in any cell the AI could quote', () => {
    const { bannedPhrase } = require('../../../../src/modules/reports/ai/guard');
    const cells = snapshot.sheets.filter((s) => s.key !== 'PP').flatMap((s) => s.rows.flatMap((r) => Object.values(r).map(String)));
    expect(cells.filter((c) => bannedPhrase(c))).toEqual([]);
  });

  test('supplier group filter', () => {
    const fabric = buildSnapshot('BC-11', getSampleSource('BC-11', {}), { supplierGroup: 'Vải' });
    expect(sheet(fabric, 'NCC').rows.map((r) => r.supplier)).toEqual(['Dệt Nam Phong']);
    expect(sheet(fabric, 'YEUCAU').rows.map((r) => r.supplier)).toEqual(['Dệt Nam Phong']);
    expect(kpi(fabric, 'KPI-05').value).toBe(0);
    expect(fabric.meta.subjectLabel).toBe('Mô hình MH-TRONGYEU (bản 2) · nhóm Vải');
    expect(checkGate('BC-11', getSampleSource('BC-11', {}), { supplierGroup: 'Hóa chất' })).toMatchObject({ ok: false, code: 'AI_REPORT_NO_SUPPLIER_SCORE' });
  });

  test('gate: approved weighting model and at least one scored supplier', () => {
    expect(checkGate('BC-11', getSampleSource('BC-11', PARAMS), PARAMS)).toEqual({ ok: true });
    expect(checkGate('BC-11', { model: null, suppliers: [] }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_APPROVED_MODEL' });
    expect(checkGate('BC-11', sampleWith((s) => { s.model.approval_status = 'draft'; }), PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_APPROVED_MODEL' });
    expect(checkGate('BC-11', sampleWith((s) => { s.suppliers = []; }), PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_SUPPLIER_SCORE' });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-11', periodLabel: '01/07/2026–31/12/2026', subjectLabel: 'Mô hình MH-TRONGYEU (bản 2)', isSample: true });
    const year = buildSnapshot('BC-11', getSampleSource('BC-11', {}), { period: '2026-Q4' });
    expect(year.meta.periodLabel).toBe('Quý 4/2026');
  });
});
