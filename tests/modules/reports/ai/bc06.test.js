const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { reportingYear: 2026 };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-06', PARAMS))); mutate(s); return s; };

describe('BC-06 Hạn ngạch & MRV', () => {
  const snapshot = buildSnapshot('BC-06', getSampleSource('BC-06', PARAMS), PARAMS);

  test('definition: 5 fixed questions, wave 3, bans trading advice and ownership / transfer / surrender claims', () => {
    const d = getDefinition('BC-06');
    expect(d.wave).toBe(3);
    expect(d.questions.map((q) => q.id)).toEqual(['BC06-Q1', 'BC06-Q2', 'BC06-Q3', 'BC06-Q4', 'BC06-Q5']);
    expect(d.questions[1].text).toBe('Nếu giữ tốc độ hiện tại, cuối kỳ sẽ thừa hay thiếu khoảng bao nhiêu?');
    expect(d.never.join(' ')).toMatch(/mua\/bán hạn ngạch/);
    expect(d.never.join(' ')).toMatch(/nộp trả/);
  });

  test('quota used so far = inventoried emissions / authority quota', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 87.1, unit: '% hạn ngạch', status: 'watch' });
    expect(kpi(snapshot, 'KPI-02')).toMatchObject({ value: 1002, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 1150, unit: 'tCO₂e' });
  });

  test('run-rate projection: cumulative ÷ months covered × 12; shortfall (+) / surplus (−) with and without planned reductions', () => {
    expect(kpi(snapshot, 'KPI-04')).toMatchObject({ value: 1202.4, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ label: 'Thiếu (+) / thừa (−) nếu giữ tốc độ', value: 12.4, status: 'risk' });
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ label: 'Thiếu (+) / thừa (−) nếu đạt giảm dự kiến', value: -39.6, status: 'ok' });
    const rows = Object.fromEntries(sheet(snapshot, 'DUPHONG').rows.map((r) => [r.item, r.value]));
    expect(rows['Số tháng có dữ liệu']).toBe(10);
    expect(rows['Vị thế đã lập (theo dịch vụ, chưa quy cả năm)']).toBe(-240);
  });

  test('monthly sheet: cumulative emissions against the pro-rata quota line', () => {
    const rows = sheet(snapshot, 'THANG').rows;
    expect(rows).toHaveLength(10);
    expect(rows[9]).toMatchObject({ month: '10/2026', tco2e: 102, cumulative: 1002, quotaLine: 958.3333 });
  });

  test('allocations: Vietnamese instrument / status labels, draft records flagged', () => {
    const rows = sheet(snapshot, 'VITHE').rows;
    expect(rows.map((r) => r.instrument)).toEqual(['Hạn ngạch do cơ quan phân bổ', 'Ngân sách nội bộ', 'Tín chỉ tham chiếu']);
    expect(rows[2]).toMatchObject({ status: 'Bản nháp tham chiếu', evidence: 'Chưa có' });
  });

  test('gaps: per-allocation evidence, missing months inside the covered period; blocker codes in Vietnamese', () => {
    const missingMonth = buildSnapshot('BC-06', sampleWith((s) => { s.monthly = s.monthly.filter((m) => m.month !== '2026-04'); }), PARAMS);
    expect(missingMonth.quality.gaps.map((g) => g.group)).toContain('Thiếu dữ liệu tháng 04/2026');
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups).toEqual(expect.arrayContaining(['NS-2026-01: phân bổ chưa có chứng từ xác nhận', 'TC-2026-01: phân bổ chưa có chứng từ xác nhận']));
    expect(snapshot.quality.gaps.every((g) => !/POSITION_|[a-z]+_[a-z]+/.test(`${g.group} ${g.action}`))).toBe(true);
  });

  test('no authority quota → usage and positions are missing, not 0', () => {
    const none = buildSnapshot('BC-06', sampleWith((s) => { s.allocations = s.allocations.filter((a) => a.instrument_type !== 'authority_quota'); s.position.authority_quota_tco2e = 0; }), PARAMS);
    expect(kpi(none, 'KPI-01')).toMatchObject({ value: null, status: 'missing' });
    expect(none.quality.gaps[0]).toMatchObject({ group: 'Chưa có hạn ngạch do cơ quan phân bổ', risk: 'Cao' });
  });

  test('gate: needs an allowance position for the year', () => {
    expect(checkGate('BC-06', { position: null }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_ALLOWANCE' });
    expect(checkGate('BC-06', getSampleSource('BC-06', PARAMS), PARAMS)).toEqual({ ok: true });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-06', periodLabel: 'Năm 2026', subjectLabel: 'Xưởng nhuộm Long An', isSample: true });
  });
});
