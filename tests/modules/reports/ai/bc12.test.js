const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { scenarioKind: 'historical', subjects: 'all' };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-12', PARAMS))); mutate(s); return s; };

describe('BC-12 Rủi ro khí hậu', () => {
  const snapshot = buildSnapshot('BC-12', getSampleSource('BC-12', PARAMS), PARAMS);

  test('definition: 4 fixed questions, wave 4, no event forecast and no money figure', () => {
    const d = getDefinition('BC-12');
    expect(d.wave).toBe(4);
    expect(d.questions.map((q) => q.id)).toEqual(['BC12-Q1', 'BC12-Q2', 'BC12-Q3', 'BC12-Q4']);
    expect(d.questions[1].text).toBe('Đánh giá này chắc chắn đến đâu (nguồn dữ liệu, độ phân giải)?');
    expect(d.never.join(' ')).toMatch(/Dự báo một sự kiện cụ thể/);
    expect(d.never.join(' ')).toMatch(/thiệt hại bằng tiền/);
    expect(d.scopeNotes.join(' ')).toMatch(/ngập.*bão/);
  });

  test('heatmap: location × hazard, band per cell, "—" when not assessed', () => {
    expect(snapshot.special.heatmap).toEqual([
      { location: 'Nhà máy may Bình Dương', kind: 'Cơ sở', heat: 'Cao', drought: 'Thấp', extreme_rainfall: 'Trung bình' },
      { location: 'Kho thành phẩm Long An', kind: 'Cơ sở', heat: 'Trung bình', drought: '—', extreme_rainfall: 'Cao' },
      { location: 'Dệt Nam Phong — Nhà máy Nam Định', kind: 'Nhà cung cấp', heat: 'Cao', drought: '—', extreme_rainfall: 'Trung bình' },
      { location: 'Nhuộm Sài Gòn — Xưởng Củ Chi', kind: 'Nhà cung cấp', heat: 'Trung bình', drought: 'Trung bình', extreme_rainfall: '—' }
    ]);
  });

  test('priority list: band, then exposure × vulnerability, then dependency on the location', () => {
    const rows = sheet(snapshot, 'UUTIEN').rows;
    expect(rows.map((r) => [r.rank, r.location, r.hazard, r.band, r.score, r.dependencyPct])).toEqual([
      [1, 'Nhà máy may Bình Dương', 'Nắng nóng', 'Cao', 20, 70],
      [2, 'Dệt Nam Phong — Nhà máy Nam Định', 'Nắng nóng', 'Cao', 16, 60],
      [3, 'Kho thành phẩm Long An', 'Mưa cực đoan', 'Cao', 16, 20],
      [4, 'Nhuộm Sài Gòn — Xưởng Củ Chi', 'Hạn hán', 'Trung bình', 9, 30]
    ]);
    expect(rows.every((r) => r.note === 'Sàng lọc ban đầu — cần chuyên gia rà soát')).toBe(true);
  });

  test('hazard sheet keeps the metric and its unit; exposure sheet keeps the ratings and rationale', () => {
    expect(sheet(snapshot, 'DIADIEM').rows[0]).toMatchObject({ location: 'Nhà máy may Bình Dương', kind: 'Cơ sở', hazard: 'Nắng nóng', metric: 'Số ngày nhiệt độ tối đa trên 35°C',
      value: 62, unit: 'ngày/năm', horizon: '1995–2024', band: 'Cao' });
    expect(sheet(snapshot, 'PHOINHIEM').rows[0]).toMatchObject({ exposure: 5, vulnerability: 4, score: 20, rationale: 'Xưởng may không có điều hòa, ca đêm ít.' });
  });

  test('sources sheet: dataset, version, resolution and uncertainty, with how many assessments use each', () => {
    expect(sheet(snapshot, 'NGUON').rows.map(({ ref, ...r }) => r)).toEqual([{ source: 'ERA5-Land (quan trắc tái phân tích)', dataset: 'ERA5-Land daily', version: '2024.1',
      spatial: '0,1° (~9 km)', temporal: 'Ngày', scenario: 'Quan trắc 1995–2024', assessments: 9, uncertainty: 'Ô lưới thô, chưa hiệu chỉnh với trạm đo tại chỗ.' }]);
  });

  test('KPIs', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 3, status: 'risk' });
    expect(kpi(snapshot, 'KPI-02').value).toBe(4);
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 9, status: 'watch' });
    expect(kpi(snapshot, 'KPI-04').value).toBe(2);
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 3, unit: '/12 cặp địa điểm × hiểm họa chưa đánh giá' });
  });

  test('gaps: high risk and high dependency first; missing hazards, coarse locations, specialist review; no money figures', () => {
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups[0]).toBe('Rủi ro cao, phụ thuộc lớn: Nhà máy may Bình Dương');
    expect(groups).toEqual(expect.arrayContaining(['Rủi ro cao, phụ thuộc lớn: Dệt Nam Phong — Nhà máy Nam Định', 'Rủi ro cao: Kho thành phẩm Long An',
      'Chưa đánh giá hạn hán: Kho thành phẩm Long An', 'Kết quả chưa được chuyên gia rà soát', 'Vị trí chưa chính xác: Nhuộm Sài Gòn — Xưởng Củ Chi']));
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
    const { bannedPhrase } = require('../../../../src/modules/reports/ai/guard');
    const cells = snapshot.sheets.filter((s) => s.key !== 'PP').flatMap((s) => s.rows.flatMap((r) => Object.values(r).map(String)));
    expect(cells.filter((c) => bannedPhrase(c) || /VNĐ|VND|đồng\b|USD|thiệt hại/i.test(c))).toEqual([]);
  });

  test('subjects filter and gate', () => {
    const facilities = buildSnapshot('BC-12', getSampleSource('BC-12', { subjects: 'facilities' }), { ...PARAMS, subjects: 'facilities' });
    expect(facilities.special.heatmap.map((r) => r.kind)).toEqual(['Cơ sở', 'Cơ sở']);
    expect(checkGate('BC-12', getSampleSource('BC-12', PARAMS), PARAMS)).toEqual({ ok: true });
    expect(checkGate('BC-12', { locations: [] }, { scenarioKind: 'projection' })).toMatchObject({ ok: false, code: 'AI_REPORT_NO_CLIMATE_ASSESSMENT', message: expect.stringMatching(/dự phóng/) });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-12', periodLabel: 'Quan trắc 1995–2024', subjectLabel: '4 địa điểm · cơ sở và nhà cung cấp', isSample: true });
    const one = buildSnapshot('BC-12', sampleWith((s) => { s.locations = s.locations.slice(0, 1); }), PARAMS);
    expect(one.meta.subjectLabel).toBe('1 địa điểm · cơ sở và nhà cung cấp');
  });
});
