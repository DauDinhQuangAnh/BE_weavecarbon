const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');

const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, name) => snapshot.sheets.find((s) => s.name === name);

describe('common snapshot shape', () => {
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
  ])('%s snapshot has kpis, ≤7 sheets ending with method sheet, refs on rows', (code, params) => {
    const snapshot = buildSnapshot(code, getSampleSource(code, params), params);
    expect(snapshot.meta.code).toBe(code);
    expect(snapshot.meta.isSample).toBe(true);
    expect(snapshot.meta).not.toHaveProperty('generatedAt');
    expect(snapshot.kpis.length).toBeGreaterThanOrEqual(3);
    expect(snapshot.kpis.length).toBeLessThanOrEqual(6);
    expect(snapshot.sheets.length).toBeLessThanOrEqual(7);
    expect(snapshot.sheets[snapshot.sheets.length - 1].name).toBe('Nguồn & phương pháp');
    // Excel không cho hai sheet trùng tên (kể cả với sheet khoảng trống chung).
    expect(new Set(snapshot.sheets.map((s) => s.name)).size).toBe(snapshot.sheets.length);
    // Mã sheet đi vào mã dẫn chứng (vd. MATDL-12) trong cột hẹp của PDF: tối đa 9 ký tự để không xuống dòng.
    expect(snapshot.sheets.filter((s) => s.key.length > 9).map((s) => s.key)).toEqual([]);
    for (const s of snapshot.sheets) {
      expect(s.name.length).toBeLessThanOrEqual(20);
      for (const row of s.rows) expect(row.ref).toMatch(/^[A-Z0-9]+-\d+$/);
    }
    for (const k of snapshot.kpis) {
      expect(k.id).toMatch(/^KPI-0\d$/);
      expect(['ok', 'watch', 'risk', 'missing']).toContain(k.status);
    }
  });

  test('snapshot is deterministic for the same input', () => {
    const a = buildSnapshot('BC-01', getSampleSource('BC-01', {}), { period: '2026-11' });
    const b = buildSnapshot('BC-01', getSampleSource('BC-01', {}), { period: '2026-11' });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('BC-01 carbon định kỳ', () => {
  const source = getSampleSource('BC-01', {});
  const snapshot = buildSnapshot('BC-01', source, { period: '2026-11' });
  const sumKg = (period) =>
    source.electricity.filter((r) => r.billing_period === period).reduce((s, r) => s + r.scope2_co2e_kg, 0) +
    source.fuel.filter((r) => r.billing_period === period).reduce((s, r) => s + r.scope1_co2e_kg, 0);

  test('total equals sum of scope 1 and 2 invoices in tonnes', () => {
    expect(kpi(snapshot, 'KPI-01').value).toBeCloseTo(sumKg('2026-11') / 1000, 3);
    expect(kpi(snapshot, 'KPI-01').previous).toBeCloseTo(sumKg('2026-10') / 1000, 3);
  });

  test('change percent is computed against previous period', () => {
    const expected = ((sumKg('2026-11') - sumKg('2026-10')) / sumKg('2026-10')) * 100;
    expect(kpi(snapshot, 'KPI-01').changePct).toBeCloseTo(expected, 1);
  });

  test('quarter period covers three months', () => {
    const q = buildSnapshot('BC-01', source, { period: '2026-Q3' });
    const expected = ['2026-07', '2026-08', '2026-09'].reduce((s, p) => s + sumKg(p), 0) / 1000;
    expect(kpi(q, 'KPI-01').value).toBeCloseTo(expected, 3);
    expect(q.meta.periodLabel).toBe('Quý 3/2026');
  });

  test('flags the dyeing plant spike as anomaly', () => {
    const anomalies = sheet(snapshot, 'Điểm bất thường').rows;
    expect(anomalies.some((r) => r.item.includes('Xưởng nhuộm Long An'))).toBe(true);
  });

  test('intensity is null and a gap is raised when production is missing', () => {
    const noProd = buildSnapshot('BC-01', { ...source, production: [] }, { period: '2026-11' });
    expect(kpi(noProd, 'KPI-05').value).toBeNull();
    expect(kpi(noProd, 'KPI-05').status).toBe('missing');
    expect(noProd.quality.gaps.some((g) => g.group.includes('sản lượng'))).toBe(true);
  });

  test('facility filter keeps only that facility electricity', () => {
    const one = buildSnapshot('BC-01', source, { period: '2026-11', facilityName: 'Nhà máy may Bình Dương' });
    expect(sheet(one, 'Theo cơ sở').rows.map((r) => r.facility)).not.toContain('Xưởng nhuộm Long An');
  });
});

describe('BC-01 with stored emissions missing', () => {
  test('falls back to activity × factor when scope1/scope2 kg is empty', () => {
    const source = {
      company: { name: 'Công ty ABC' },
      electricity: [{ facility_name: 'Nhà máy A', billing_period: '2026-11', kwh: 1000, emission_factor_kg_per_kwh: 0.5, scope2_co2e_kg: null, status: 'verified', evidence_document_id: 'e1' }],
      fuel: [{ billing_period: '2026-11', fuel_type: 'diesel', quantity_liters: 900, emission_factor_kg_per_liter: 2.68, scope1_co2e_kg: null, status: 'reviewed', evidence_document_id: 'e2' }],
      production: [], dqlRows: [], dataGaps: []
    };
    const snap = buildSnapshot('BC-01', source, { period: '2026-11' });
    expect(kpi(snap, 'KPI-02').value).toBeCloseTo(2.412, 3);
    expect(kpi(snap, 'KPI-01').value).toBeCloseTo(2.912, 3);
    const diesel = snap.sheets.find((s) => s.key === 'NGUON').rows.find((r) => /diesel/i.test(r.source || r.label || ''));
    expect(diesel).toBeTruthy();
    expect(Object.values(diesel)).toContain(2.412);
  });
});

describe('BC-01 gate', () => {
  test('blocks when period has no activity rows', () => {
    const result = checkGate('BC-01', { electricity: [], fuel: [], production: [] }, { period: '2026-11' });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('AI_REPORT_NO_DATA');
    expect(result.message).toMatch(/chưa có dữ liệu hoạt động/);
  });

  test('passes for sample source', () => {
    expect(checkGate('BC-01', getSampleSource('BC-01', {}), { period: '2026-11' }).ok).toBe(true);
  });
});

describe('BC-02 Mẫu 06', () => {
  const snapshot = buildSnapshot('BC-02', getSampleSource('BC-02', {}), { reportingYear: 2025 });

  test('checklist marks missing evidence and self-declared factor', () => {
    const rows = sheet(snapshot, 'Bảng kiểm Mẫu 06').rows;
    expect(rows.find((r) => r.item.startsWith('Dữ liệu hoạt động')).status).toBe('Thiếu');
    expect(rows.find((r) => r.item.startsWith('Hệ số phát thải')).status).toBe('Cần kiểm tra');
    expect(rows.find((r) => r.item.startsWith('Kiểm soát chất lượng')).status).toBe('Đủ');
  });

  test('totals come from inventory in tonnes with previous year', () => {
    expect(kpi(snapshot, 'KPI-01').value).toBeCloseTo(1060.99, 2);
    expect(kpi(snapshot, 'KPI-01').previous).toBeCloseTo(971.42, 2);
  });

  test('filing blockers are listed in Vietnamese', () => {
    expect(kpi(snapshot, 'KPI-05').value).toBe(2);
    expect(snapshot.quality.gaps.some((g) => /chất lượng dữ liệu/i.test(g.group))).toBe(true);
  });

  test('each gap has its own action, so recommendations never repeat the same title', () => {
    const actions = snapshot.quality.gaps.map((g) => g.action);
    expect(actions.length).toBeGreaterThan(2);
    expect(new Set(actions).size).toBe(actions.length);
  });

  test('gate blocks when no MRV case exists', () => {
    expect(checkGate('BC-02', { case: null }, { reportingYear: 2025 }).code).toBe('AI_REPORT_NO_CASE');
  });
});

describe('BC-04 PCF', () => {
  const source = getSampleSource('BC-04', {});

  test('single mode picks highest emitting product and stage shares sum to 100', () => {
    const snapshot = buildSnapshot('BC-04', source, { mode: 'single' });
    expect(snapshot.meta.subjectLabel).toContain('Quần jean denim');
    const shares = sheet(snapshot, 'Theo giai đoạn').rows.map((r) => r.sharePct);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 1);
  });

  test('precomputed scenario reduction is exposed for the cotton tee', () => {
    const snapshot = buildSnapshot('BC-04', source, { mode: 'single', productId: 'sample-p1' });
    expect(kpi(snapshot, 'KPI-05').value).toBeCloseTo(0.95, 4);
    expect(sheet(snapshot, 'So với lần trước').rows.length).toBeGreaterThan(0);
  });

  test('portfolio mode ranks products per kg', () => {
    const snapshot = buildSnapshot('BC-04', source, { mode: 'portfolio' });
    const rows = sheet(snapshot, 'Danh mục sản phẩm').rows;
    expect(rows).toHaveLength(3);
    expect(rows[0].perKg).toBeGreaterThanOrEqual(rows[1].perKg);
  });

  test('gate blocks when no product has a calculation', () => {
    expect(checkGate('BC-04', { products: [] }, { mode: 'single' }).code).toBe('AI_REPORT_NO_PRODUCT');
  });
});

describe('BC-09 chất lượng dữ liệu', () => {
  const source = getSampleSource('BC-09', {});

  test('overdue uses asOf and excludes verified gaps', () => {
    const snapshot = buildSnapshot('BC-09', source, { purpose: 'general', asOf: '2026-12-04' });
    expect(kpi(snapshot, 'KPI-03').value).toBe(1);
    expect(kpi(snapshot, 'KPI-02').value).toBe(6);
  });

  test('purpose filter keeps only matching regulation tag', () => {
    const snapshot = buildSnapshot('BC-09', source, { purpose: 'pcf', asOf: '2026-12-04' });
    expect(sheet(snapshot, 'Khoảng trống').rows).toHaveLength(2);
  });

  test('purpose filter understands free-text legal tags from real data', () => {
    const real = { ...source, dataGaps: [
      { data_group: 'A', current_status: 'missing', risk_level: 'high', regulation_tag: 'Quyết định 13/2024/QĐ-TTg' },
      { data_group: 'B', current_status: 'missing', risk_level: 'high', regulation_tag: 'ISO 14067:2018' },
      { data_group: 'C', current_status: 'missing', risk_level: 'high', regulation_tag: 'EU CBAM Annex IV' }
    ] };
    const rows = (purpose) => sheet(buildSnapshot('BC-09', real, { purpose, asOf: '2026-12-04' }), 'Khoảng trống').rows.map((r) => r.group);
    expect(rows('mau06')).toEqual(['A']);
    expect(rows('pcf')).toEqual(['B']);
    expect(rows('buyer')).toEqual(['C']);
  });

  test('average quality score is compared with previous month', () => {
    const snapshot = buildSnapshot('BC-09', source, { purpose: 'general', asOf: '2026-12-04' });
    expect(kpi(snapshot, 'KPI-04').previous).toBeCloseTo(3.25, 2);
    expect(kpi(snapshot, 'KPI-04').value).toBeCloseTo(3.17, 2);
  });
});
