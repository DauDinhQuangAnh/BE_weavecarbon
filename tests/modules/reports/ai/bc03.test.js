const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { reportingYear: 2025 };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);

function sampleWith(mutate) {
  const source = JSON.parse(JSON.stringify(getSampleSource('BC-03', PARAMS)));
  mutate(source);
  return source;
}

describe('BC-03 Kiểm kê KNK cấp doanh nghiệp', () => {
  const snapshot = buildSnapshot('BC-03', getSampleSource('BC-03', PARAMS), PARAMS);

  test('definition carries the 7 fixed questions and the offset / verification bans', () => {
    const d = getDefinition('BC-03');
    expect(d.questions.map((q) => q.id)).toEqual(['BC03-Q1', 'BC03-Q2', 'BC03-Q3', 'BC03-Q4', 'BC03-Q5', 'BC03-Q6', 'BC03-Q7']);
    expect(d.questions[2].text).toBe('Scope 2 tính theo hai cách khác nhau bao nhiêu, vì sao?');
    expect(d.never.join(' ')).toMatch(/bù trừ/);
    expect(d.never.join(' ')).toMatch(/thẩm tra/);
  });

  test('KPIs come from the inventory totals (tCO₂e) and compare with the previous year', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 1073.39, previous: 971.42, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-02').value).toBeCloseTo(85.9084, 4);
    expect(kpi(snapshot, 'KPI-03').value).toBeCloseTo(987.4816, 4);
    expect(kpi(snapshot, 'KPI-04').value).toBeCloseTo(822.9911, 4);
    expect(kpi(snapshot, 'KPI-05').value).toBeCloseTo(2657.5, 1);
  });

  test('offsets, removals and biogenic CO₂ are reported separately and never netted from the total', () => {
    expect(kpi(snapshot, 'KPI-01').value).toBeCloseTo(85.90836 + 987.4816, 3);
    const separate = snapshot.special.separate;
    expect(separate.map((r) => r.item)).toEqual(['CO₂ sinh học', 'Lượng loại bỏ (removals)', 'Tín chỉ bù trừ đã hủy (offsets)']);
    expect(separate.find((r) => /offsets/.test(r.item)).tco2e).toBe(50);
    expect(separate.every((r) => /không trừ vào tổng/.test(r.note))).toBe(true);
    const values = snapshot.kpis.map((k) => k.value);
    expect(values).not.toContainEqual(expect.closeTo(1073.39 - 50, 2));
    const separateRows = sheet(snapshot, 'KHI').rows.filter((r) => r.scope === 'Tách riêng');
    expect(separateRows.map((r) => [r.category, r.tco2e, r.method])).toEqual([
      ['CO₂ sinh học', 3.2, 'Không cộng vào tổng'], ['Lượng loại bỏ (removals)', 0, 'Không cộng vào tổng'], ['Tín chỉ bù trừ đã hủy (offsets)', 50, 'Không cộng vào tổng']
    ]);
  });

  test('Scope 2 always shows both methods; market-based not applied → "Chưa áp dụng", not blank', () => {
    const both = sheet(snapshot, 'SCOPE2').rows;
    expect(both.map((r) => r.method)).toEqual(['Theo lưới điện (location-based)', 'Theo hợp đồng mua điện (market-based)']);
    const noMarket = buildSnapshot('BC-03', sampleWith((s) => {
      s.inventory.input_snapshot.scope2Accounting.marketBasedApplicable = false;
      s.inventory.result_snapshot.totals.scope2MarketBasedKgCo2e = null;
      s.inventory.activity_snapshot = s.inventory.activity_snapshot.filter((a) => a.accountingMethod !== 'market_based');
    }), PARAMS);
    const rows = sheet(noMarket, 'SCOPE2').rows;
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ tco2e: null, status: 'Chưa áp dụng' });
    expect(kpi(noMarket, 'KPI-04').status).toBe('missing');
  });

  test('scope & gas breakdown adds up to the inventory totals', () => {
    const rows = sheet(snapshot, 'KHI').rows;
    const total = (scope, method) => rows.filter((r) => r.scope === scope && (!method || r.method === method)).reduce((t, r) => t + r.tco2e, 0);
    expect(total('Scope 1')).toBeCloseTo(85.90836, 3);
    expect(total('Scope 2', 'Theo lưới điện')).toBeCloseTo(987.4816, 3);
    expect(total('Scope 3')).toBeCloseTo(2657.49995, 3);
  });

  test('Scope 3 sheet lists counted, excluded and not-relevant categories in Vietnamese with exclusion estimates', () => {
    const rows = sheet(snapshot, 'SCOPE3').rows;
    expect(rows.find((r) => r.category === 'Hàng hóa và dịch vụ mua vào')).toMatchObject({ decision: 'Đã tính', tco2e: 2450 });
    expect(rows.find((r) => r.category === 'Đi lại của nhân viên')).toMatchObject({ decision: 'Loại trừ' });
    expect(rows.find((r) => r.category === 'Chất thải phát sinh')).toMatchObject({ decision: 'Không liên quan' });
    expect(rows.find((r) => /Đi lại của nhân viên \(Scope 3\)/.test(r.category))).toMatchObject({ decision: 'Nguồn loại trừ', impactPct: 1.5 });
  });

  test('base-year comparison: % change, threshold and a recalculation flag when a structural change is recorded', () => {
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ value: 17.7, unit: '% so với năm 2023', status: 'watch' });
    const rows = sheet(snapshot, 'NAMCOSO').rows;
    expect(rows.find((r) => r.item === 'Phát thải năm cơ sở (Scope 1 + 2)')).toMatchObject({ value: 912 });
    expect(rows.find((r) => r.item === 'Cần xem xét tính lại năm cơ sở')).toMatchObject({ note: expect.stringMatching(/^Có/) });
    const noChange = buildSnapshot('BC-03', sampleWith((s) => { s.inventory.input_snapshot.baseYear.structuralChanges = ''; }), PARAMS);
    expect(sheet(noChange, 'NAMCOSO').rows.find((r) => r.item === 'Cần xem xét tính lại năm cơ sở').note).toMatch(/^Chưa ghi nhận/);
  });

  test('without a base year, KPI-06 is missing rather than 0', () => {
    const none = buildSnapshot('BC-03', sampleWith((s) => { s.inventory.input_snapshot.baseYear = { year: null, emissionsKgCo2e: null }; }), PARAMS);
    expect(kpi(none, 'KPI-06')).toMatchObject({ value: null, status: 'missing' });
  });

  test('gaps: evidence-less rows, exclusions and inventory findings are listed in Vietnamese', () => {
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups).toEqual(expect.arrayContaining([
      'Chứng từ nguồn S3-CONG-TAC', 'Nguồn loại trừ: Phát thải rò rỉ gas lạnh (Scope 1)', 'Độ đầy đủ dữ liệu dưới 100%'
    ]));
    expect(snapshot.quality.gaps.every((g) => !/[a-z]+_[a-z]+|must|the report/.test(`${g.group} ${g.action}`))).toBe(true);
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
  });

  test('gaps are ordered by impact (Cao first) so the top recommendations are the most important ones', () => {
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(snapshot.quality.gaps[0].risk).toBe('Cao');
  });

  test('assurance: no third-party record → "Chưa thẩm tra độc lập"; a real record shows its level', () => {
    expect(snapshot.context.assuranceStatus).toBe('Chưa thẩm tra độc lập');
    const assured = buildSnapshot('BC-03', sampleWith((s) => {
      s.inventory.result_snapshot.assuranceStatus = 'limited';
      s.inventory.input_snapshot.assurance = { verifiedLanguageRequested: true, providerName: 'Đơn vị thẩm tra (mẫu)', level: 'limited', statementDate: '2026-11-30' };
    }), PARAMS);
    expect(assured.context.assuranceStatus).toBe('Đã thẩm tra độc lập — mức đảm bảo có giới hạn (Đơn vị thẩm tra (mẫu), 30/11/2026)');
  });

  test('gate blocks when the year has no corporate inventory', () => {
    expect(checkGate('BC-03', { inventory: null, reportingYear: 2025 }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_INVENTORY' });
    expect(checkGate('BC-03', getSampleSource('BC-03', PARAMS), PARAMS)).toEqual({ ok: true });
  });

  test('meta: company, boundary approach and year', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-03', periodLabel: 'Năm 2025', previousPeriodLabel: 'Năm 2024', isSample: true });
    expect(snapshot.meta.subjectLabel).toBe('Toàn doanh nghiệp · kiểm soát vận hành · 2\u00A0cơ sở');
  });
});
