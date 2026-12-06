const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { includeTransport: 'yes' };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);

function sampleWith(mutate) {
  const source = JSON.parse(JSON.stringify(getSampleSource('BC-05', PARAMS)));
  mutate(source);
  return source;
}

describe('BC-05 Carbon theo lô hàng', () => {
  const snapshot = buildSnapshot('BC-05', getSampleSource('BC-05', PARAMS), PARAMS);

  test('definition carries the 6 fixed questions and the CBAM ban', () => {
    const d = getDefinition('BC-05');
    expect(d.questions.map((q) => q.id)).toEqual(['BC05-Q1', 'BC05-Q2', 'BC05-Q3', 'BC05-Q4', 'BC05-Q5', 'BC05-Q6']);
    expect(d.questions[0].text).toBe('Tóm lại, lô này phát thải bao nhiêu, tính ra mỗi sản phẩm / mỗi kg là bao nhiêu?');
    expect(d.never.join(' ')).toMatch(/CBAM/);
  });

  test('production = Σ quantity × (materials + production + packaging) per unit; the product-level transport estimate is NOT added', () => {
    expect(kpi(snapshot, 'KPI-04')).toMatchObject({ value: 22.974, unit: 'tCO₂e' });
    const withProductTransport = (22974 + 3000 * 0.42 + 1200 * 0.61 + 445.464) / 1000;
    expect(kpi(snapshot, 'KPI-01').value).not.toBeCloseTo(withProductTransport, 2);
  });

  test('transport = sum of the recorded legs; totals per product and per kg', () => {
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 0.4455, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 23.4195, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-02')).toMatchObject({ value: 5.5761, unit: 'kgCO₂e/sản phẩm', previous: 4.7837, changePct: 16.6 });
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 16.2635, unit: 'kgCO₂e/kg hàng' });
  });

  test('production / transport split uses the KPI figures (tCO₂e), so the PDF bar values are in the XLSX', () => {
    expect(snapshot.special.split).toEqual([{ label: 'Sản xuất', value: 22.974 }, { label: 'Vận chuyển', value: 0.4455 }]);
  });

  test('heaviest leg is named and every leg has its share', () => {
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ label: 'Chặng nặng nhất: Đường biển', value: 0.4262 });
    const legs = sheet(snapshot, 'VANCHUYEN').rows;
    expect(legs.map((l) => l.mode)).toEqual(['Đường bộ', 'Đường biển', 'Đường sắt']);
    expect(legs.reduce((t, l) => t + l.sharePct, 0)).toBeCloseTo(100, 0);
    expect(legs[1]).toMatchObject({ from: 'Cảng Cát Lái', to: 'Cảng Rotterdam', distanceKm: 18500, co2eKg: 426.24 });
  });

  test('transport allocated to products adds up to the transport total; falls back to line weight, then quantity', () => {
    const sum = (s) => sheet(s, 'SANPHAM').rows.reduce((t, r) => t + r.transportKg, 0);
    expect(sum(snapshot)).toBeCloseTo(445.464, 3);
    const byWeight = buildSnapshot('BC-05', sampleWith((s) => { s.lines.forEach((l) => { l.allocated_co2e = null; }); }), PARAMS);
    expect(sheet(byWeight, 'SANPHAM').rows[0].transportKg).toBeCloseTo(445.464 * 660 / 1440, 3);
    expect(sheet(byWeight, 'PHANBO').rows.find((r) => r.item === 'Cách chia vận chuyển').value).toBe('Theo khối lượng từng dòng hàng');
    const byQty = buildSnapshot('BC-05', sampleWith((s) => { s.lines.forEach((l) => { l.allocated_co2e = null; l.weight_kg = null; }); }), PARAMS);
    expect(sheet(byQty, 'SANPHAM').rows[0].transportKg).toBeCloseTo(445.464 * 3000 / 4200, 3);
    expect(sum(byQty)).toBeCloseTo(445.464, 3);
  });

  test('no recorded legs: transport is missing (not 0), no division by zero when weight is unknown', () => {
    const none = buildSnapshot('BC-05', sampleWith((s) => { s.legs = []; s.shipment.total_weight_kg = null; s.lines.forEach((l) => { l.weight_kg = null; l.allocated_co2e = null; }); }), PARAMS);
    expect(kpi(none, 'KPI-05')).toMatchObject({ value: null, status: 'missing' });
    expect(kpi(none, 'KPI-03')).toMatchObject({ value: null, status: 'missing' });
    expect(kpi(none, 'KPI-06')).toMatchObject({ value: null, status: 'missing' });
    expect(none.quality.gaps.map((g) => g.group)).toEqual(expect.arrayContaining(['Chặng vận chuyển của lô', 'Khối lượng lô hàng']));
  });

  test('includeTransport = no: total is production only', () => {
    const prodOnly = buildSnapshot('BC-05', getSampleSource('BC-05', { includeTransport: 'no' }), { includeTransport: 'no' });
    expect(kpi(prodOnly, 'KPI-01').value).toBe(22.974);
    expect(prodOnly.meta.subjectLabel).toMatch(/không gồm vận chuyển/);
  });

  test('a product without a PCF calculation is a high-impact gap and contributes no production emissions', () => {
    const missing = buildSnapshot('BC-05', sampleWith((s) => {
      Object.assign(s.lines[1], { materials_co2e: null, production_co2e: null, packaging_co2e: null, snapshot_version: null });
    }), PARAMS);
    expect(kpi(missing, 'KPI-04').value).toBe(12.39);
    expect(missing.quality.gaps[0]).toMatchObject({ group: 'PCF của sản phẩm QJ-DEN-02', risk: 'Cao' });
  });

  test('low-confidence PCF and data gaps are listed; gaps ordered by impact', () => {
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups).toEqual(expect.arrayContaining(['Độ tin cậy PCF của QJ-DEN-02', 'Hãng vận chuyển chặng 3']));
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  test('comparison with previous lots: per-product figures and change against this lot', () => {
    const rows = sheet(snapshot, 'SOSANH').rows;
    expect(rows.map((r) => r.reference)).toEqual(['LH-2026-118 (lô này)', 'LH-2026-097', 'LH-2026-081']);
    expect(rows[1]).toMatchObject({ perUnitKg: 5.3424 });
  });

  test('gate: needs a shipment with products', () => {
    expect(checkGate('BC-05', { shipment: null }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_SHIPMENT' });
    expect(checkGate('BC-05', { shipment: { id: 's' }, lines: [] }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_PRODUCTS' });
    expect(checkGate('BC-05', getSampleSource('BC-05', PARAMS), PARAMS)).toEqual({ ok: true });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-05', periodLabel: 'Lô LH-2026-118', isSample: true });
    expect(snapshot.meta.subjectLabel).toBe('Bình Dương (VN) → Hamburg (DE) · 4.200\u00A0sản phẩm');
  });
});
