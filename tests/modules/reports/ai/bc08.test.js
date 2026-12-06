const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { screenCnCode } = require('../../../../src/modules/reports/ai/builders/bc08');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { cnCode: '72085100' };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate, params = PARAMS) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-08', params))); mutate(s); return s; };

describe('BC-08 CBAM — sàng lọc mã CN', () => {
  test.each([
    ['72085100', { level: 'prefix', inScope: true, matchedEntry: '72', group: 'Sắt thép', packId: 'steel' }],
    ['73089098', { level: 'heading', inScope: true, matchedEntry: '7308', group: 'Sắt thép', packId: 'steel' }],
    ['76061299', { level: 'heading', inScope: true, matchedEntry: '7606', group: 'Nhôm', packId: 'aluminium' }],
    ['25231000', { level: 'heading', inScope: true, matchedEntry: '2523', group: 'Xi măng', packId: 'cement' }],
    ['31021010', { level: 'heading', inScope: true, matchedEntry: '3102', group: 'Phân bón', packId: 'fertiliser_chemicals' }],
    ['2716', { level: 'prefix', inScope: true, matchedEntry: '27160000', group: 'Điện', packId: null }],
    ['61091000', { level: 'excluded', inScope: false, group: 'Hàng dệt may' }],
    ['64039900', { level: 'excluded', inScope: false, group: 'Giày dép' }],
    ['84713000', { level: 'none', inScope: false }]
  ])('%s', (code, expected) => {
    expect(screenCnCode(code)).toMatchObject({ code, ...expected });
  });

  test('labels: prefix-only matches never claim to be in scope', () => {
    expect(screenCnCode('72085100').label).toBe('Có thể thuộc phạm vi — cần hải quan / pháp lý rà soát');
    expect(screenCnCode('73089098').label).toBe('Thuộc phạm vi theo bảng mã');
  });
});

describe('BC-08 CBAM — báo cáo', () => {
  const snapshot = buildSnapshot('BC-08', getSampleSource('BC-08', PARAMS), PARAMS);

  test('definition: 5 fixed questions, wave 3, bans financial obligation and prefix-only scope claims', () => {
    const d = getDefinition('BC-08');
    expect(d.wave).toBe(3);
    expect(d.questions.map((q) => q.id)).toEqual(['BC08-Q1', 'BC08-Q2', 'BC08-Q3', 'BC08-Q4', 'BC08-Q5']);
    expect(d.questions[1].text).toBe('Phát thải nội hàm trên mỗi tấn là bao nhiêu, đang dùng số thực tế hay giá trị mặc định?');
    expect(d.never.join(' ')).toMatch(/nghĩa vụ tài chính/);
    expect(d.never.join(' ')).toMatch(/tiền tố/);
    expect(d.params.find((p) => p.key === 'cnCode')).toMatchObject({ required: true });
  });

  test('embedded emissions per tonne: direct = process + fuel, indirect = electricity, precursors = purchased materials; transport outside the boundary', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 0.772, unit: 'tCO₂e/tấn' });
    expect(kpi(snapshot, 'KPI-02').value).toBe(0.19);
    expect(kpi(snapshot, 'KPI-03').value).toBe(0.297);
    expect(kpi(snapshot, 'KPI-04').value).toBe(0.285);
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 1200, unit: 'tấn' });
    // Số trên mỗi tấn hiển thị 3 chữ số thập phân, giống bảng phát thải.
    expect(['KPI-01', 'KPI-02', 'KPI-03', 'KPI-04'].map((id) => kpi(snapshot, id).digits)).toEqual([3, 3, 3, 3]);
    const rows = sheet(snapshot, 'PHATTHAI').rows;
    expect(rows.map((r) => [r.component, r.tco2e, r.perTonne])).toEqual([
      ['Trực tiếp', 228, 0.19], ['Gián tiếp (điện)', 355.968, 0.297], ['Tiền chất', 342, 0.285],
      ['Tổng phát thải nội hàm', 925.968, 0.772], ['Ngoài ranh giới CBAM (không tính)', 8.4, null]
    ]);
  });

  test('activity lines say which part they belong to and whether the figure is actual or a proxy', () => {
    const rows = sheet(snapshot, 'HOATDONG').rows;
    expect(rows.map((r) => r.part)).toEqual(['Trực tiếp', 'Trực tiếp', 'Gián tiếp (điện)', 'Tiền chất', 'Ngoài ranh giới CBAM']);
    expect(rows[2]).toMatchObject({ category: 'Điện', dataSource: 'Số liệu thực tế của cơ sở' });
    const proxy = buildSnapshot('BC-08', sampleWith((s) => { s.pilot.lines[0].isProxy = true; }), PARAMS);
    expect(sheet(proxy, 'HOATDONG').rows[0].dataSource).toBe('Hệ số thay thế (proxy)');
    expect(proxy.quality.gaps.map((g) => g.group)).toContain('Dòng dùng hệ số thay thế: Điện cực than chì và vôi trong lò hồ quang');
  });

  test('precursor sheet and screening sheet', () => {
    expect(sheet(snapshot, 'TIENCHAT').rows).toEqual([expect.objectContaining({ source: 'Gang thỏi mua ngoài', tco2e: 342, perTonne: 0.285 })]);
    const screen = Object.fromEntries(sheet(snapshot, 'PHAMVI').rows.map((r) => [r.item, r.value]));
    expect(screen).toMatchObject({ 'Mã CN': '72085100', 'Mục khớp trong Phụ lục I': '72', 'Kết luận': 'Có thể thuộc phạm vi — cần hải quan / pháp lý rà soát',
      'Bảng mã': 'EU-CBAM-ANNEX-I-2026.01 (hiệu lực 01/01/2026)' });
  });

  test('what the EU importer usually asks for: verification report, carbon price paid, expert-approved method are missing', () => {
    const rows = sheet(snapshot, 'YEUCAU').rows;
    expect(rows).toHaveLength(10);
    expect(rows.filter((r) => r.status === 'Chưa có').map((r) => r.item)).toEqual([
      'Giá carbon đã trả tại nước xuất xứ', 'Báo cáo thẩm tra độc lập', 'Phương pháp tính được chuyên gia duyệt']);
    expect(rows.find((r) => r.item === 'Lượng điện tiêu thụ')).toMatchObject({ status: 'Có', value: '540 MWh' });
    // Số trong chữ viết theo kiểu Việt Nam (dấu phẩy thập phân), giống PDF.
    expect(rows.find((r) => r.item === 'Phát thải trực tiếp riêng')).toMatchObject({ status: 'Có', value: '0,19 tCO₂e/tấn' });
    const odd = buildSnapshot('BC-08', sampleWith((s) => { s.pilot.lines[2].activityQuantity = 540550; }), PARAMS);
    expect(sheet(odd, 'YEUCAU').rows.find((r) => r.item === 'Lượng điện tiêu thụ').value).toBe('540,6 MWh');
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ value: 3, unit: '/10 mục chưa có', status: 'risk' });
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups[0]).toBe('Chưa có báo cáo thẩm tra độc lập');
    expect(groups).toContain('Mã CN chỉ khớp tiền tố');
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
  });

  test('no cell the AI could quote contains a financial figure or a Guard-banned phrase', () => {
    const { bannedPhrase } = require('../../../../src/modules/reports/ai/guard');
    const cells = snapshot.sheets.filter((s) => s.key !== 'PP').flatMap((s) => s.rows.flatMap((r) => Object.values(r).map(String)));
    expect(cells.filter((c) => bannedPhrase(c))).toEqual([]);
    expect(cells.filter((c) => /EUR|€|giá chứng chỉ|nghĩa vụ/i.test(c))).toEqual([]);
  });

  test('gate: blocks textiles, footwear, codes outside Annex I and goods without a calculation', () => {
    expect(checkGate('BC-08', getSampleSource('BC-08', PARAMS), PARAMS)).toEqual({ ok: true });
    const textile = checkGate('BC-08', { cnCode: '61091000' }, { cnCode: '61091000' });
    expect(textile).toMatchObject({ ok: false, code: 'AI_REPORT_CBAM_OUT_OF_SCOPE' });
    expect(textile.message).toMatch(/dệt may.*không thuộc Phụ lục I/);
    expect(checkGate('BC-08', { cnCode: '64039900' }, {}).message).toMatch(/giày dép/);
    expect(checkGate('BC-08', { cnCode: '84713000' }, {})).toMatchObject({ ok: false, code: 'AI_REPORT_CBAM_OUT_OF_SCOPE' });
    expect(checkGate('BC-08', { cnCode: '27160000', pilot: null }, {})).toMatchObject({ ok: false, code: 'AI_REPORT_NO_EMBEDDED_DATA', message: expect.stringMatching(/điện/) });
    expect(checkGate('BC-08', { cnCode: '72085100', pilot: null }, {})).toMatchObject({ ok: false, code: 'AI_REPORT_NO_EMBEDDED_DATA', message: expect.stringMatching(/thép/) });
    expect(checkGate('BC-08', sampleWith((s) => { s.pilot.status = 'needs_information'; }), PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_EMBEDDED_INCOMPLETE' });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-08', periodLabel: '01/01/2026–30/06/2026', isSample: true,
      subjectLabel: 'CN 72085100 · Nhà máy thép cán nóng (mẫu) · Nhà nhập khẩu mẫu tại EU' });
  });
});
