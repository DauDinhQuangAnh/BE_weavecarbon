const { getDefinition } = require('../definitions');
const {
  GLOSSARY, num, round, sum, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatMonthLabel
} = require('./common');

const FUEL_LABELS = { diesel: 'Dầu diesel', lpg: 'LPG', gasoline: 'Xăng', coal: 'Than', natural_gas: 'Khí tự nhiên', fuel_oil: 'Dầu FO' };
const ANOMALY_THRESHOLD_PCT = 15;
const COMPANY_WIDE = 'Chung toàn doanh nghiệp';
// Dòng được coi là "đã xác nhận": hóa đơn đã xác nhận/duyệt, hoặc chứng từ gốc đã xác minh/khóa, hoặc hoạt động đã duyệt.
const VERIFIED_ROW_STATUSES = new Set(['verified', 'approved', 'confirmed', 'locked']);
const VERIFIED_EVIDENCE_STATUSES = new Set(['verified', 'locked', 'third_party_verified']);
const isVerifiedRow = (r) => VERIFIED_ROW_STATUSES.has(r.status) || VERIFIED_EVIDENCE_STATUSES.has(r.evidence_status);

function shiftMonth(period, delta) {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthsEndingAt(period, count) {
  return Array.from({ length: count }, (_, i) => shiftMonth(period, i - count + 1));
}

/** Đổi tham số kỳ thành danh sách tháng của kỳ này và kỳ trước. */
function resolvePeriod(rawPeriod, availableMonths = []) {
  const value = String(rawPeriod || '').trim().toUpperCase();
  const quarter = value.match(/^(\d{4})-Q([1-4])$/);
  if (quarter) {
    const year = Number(quarter[1]);
    const q = Number(quarter[2]);
    const end = `${year}-${String(q * 3).padStart(2, '0')}`;
    const months = monthsEndingAt(end, 3);
    const prevEnd = shiftMonth(end, -3);
    const prevQ = q === 1 ? 4 : q - 1;
    const prevYear = q === 1 ? year - 1 : year;
    return { type: 'quarter', key: value, months, label: `Quý ${q}/${year}`, previous: { months: monthsEndingAt(prevEnd, 3), label: `Quý ${prevQ}/${prevYear}` } };
  }
  let month = /^\d{4}-\d{2}$/.test(value) ? value : null;
  if (!month) {
    const sorted = [...availableMonths].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
    month = sorted.length ? sorted[sorted.length - 1] : new Date().toISOString().slice(0, 7);
  }
  const prev = shiftMonth(month, -1);
  return { type: 'month', key: month, months: [month], label: formatMonthLabel(month), previous: { months: [prev], label: formatMonthLabel(prev) } };
}

function availableMonths(source) {
  return [...(source.electricity || []), ...(source.fuel || [])].map((r) => r.billing_period);
}

function filterElectricity(source, params) {
  const facility = String(params.facilityName || '').trim();
  const rows = source.electricity || [];
  return facility ? rows.filter((r) => r.facility_name === facility) : rows;
}

function inMonths(rows, months) {
  const set = new Set(months);
  return rows.filter((r) => set.has(r.billing_period));
}

/** Gom phát thải theo "nguồn": điện theo từng cơ sở, nhiên liệu theo loại. Đơn vị kg. */
function sourceTotals(electricity, fuel) {
  const map = new Map();
  for (const r of electricity) {
    const key = `Điện — ${r.facility_name || 'Không rõ cơ sở'}`;
    const item = map.get(key) || { label: key, scope: 'Scope 2', facility: r.facility_name || 'Không rõ cơ sở', kg: 0, activity: 0, unit: 'kWh' };
    item.kg += num(r.scope2_co2e_kg) || 0;
    item.activity += num(r.kwh) || 0;
    map.set(key, item);
  }
  for (const r of fuel) {
    // Hóa đơn nhiên liệu tính theo lít; hoạt động đã duyệt có thể theo kg/m³ → tách dòng để không cộng lẫn đơn vị.
    const unit = r.unit || 'lít';
    const base = FUEL_LABELS[r.fuel_type] || r.fuel_type || 'Nhiên liệu khác';
    const label = unit === 'lít' ? base : `${base} (${unit})`;
    const item = map.get(label) || { label, scope: 'Scope 1', facility: COMPANY_WIDE, kg: 0, activity: 0, unit };
    item.kg += num(r.scope1_co2e_kg) || 0;
    item.activity += num(r.quantity_liters) || 0;
    map.set(label, item);
  }
  return map;
}

function totalsFor(electricity, fuel) {
  const scope1 = sum(fuel, (r) => r.scope1_co2e_kg);
  const scope2 = sum(electricity, (r) => r.scope2_co2e_kg);
  return { scope1, scope2, total: scope1 + scope2, kwh: sum(electricity, (r) => r.kwh) };
}

function productionFor(source, months) {
  const rows = (source.production || []).filter((r) => months.includes(r.period));
  if (!rows.length) return null;
  return { quantity: sum(rows, (r) => r.quantity), unit: rows[0].unit || 'sản phẩm' };
}

function gate(source, params) {
  const period = resolvePeriod(params.period, availableMonths(source));
  const electricity = inMonths(filterElectricity(source, params), period.months);
  const fuel = inMonths(source.fuel || [], period.months);
  if (!electricity.length && !fuel.length) {
    return {
      ok: false,
      code: 'AI_REPORT_NO_DATA',
      message: `${period.label} chưa có dữ liệu hoạt động (hóa đơn điện/nhiên liệu). Hãy nhập dữ liệu hoặc dùng dữ liệu mẫu.`
    };
  }
  return { ok: true };
}

/** Hóa đơn chưa có số kg CO₂e lưu sẵn thì tính lại = lượng tiêu thụ × hệ số (cùng công thức ứng dụng dùng khi lưu). */
function withEmissions(source) {
  const product = (a, b) => (num(a) !== null && num(b) !== null ? num(a) * num(b) : null);
  return {
    ...source,
    electricity: (source.electricity || []).map((r) => (num(r.scope2_co2e_kg) !== null ? r
      : { ...r, scope2_co2e_kg: product(r.kwh, r.emission_factor_kg_per_kwh) })),
    fuel: (source.fuel || []).map((r) => (num(r.scope1_co2e_kg) !== null ? r
      : { ...r, scope1_co2e_kg: product(r.quantity_liters, r.emission_factor_kg_per_liter) }))
  };
}

function build(rawSource, params) {
  const definition = getDefinition('BC-01');
  const source = withEmissions(rawSource);
  const allElectricity = filterElectricity(source, params);
  const allFuel = source.fuel || [];
  const period = resolvePeriod(params.period, availableMonths(source));
  const cur = { el: inMonths(allElectricity, period.months), fu: inMonths(allFuel, period.months) };
  const prev = { el: inMonths(allElectricity, period.previous.months), fu: inMonths(allFuel, period.previous.months) };
  const curT = totalsFor(cur.el, cur.fu);
  const prevT = totalsFor(prev.el, prev.fu);
  const hasPrev = prev.el.length + prev.fu.length > 0;

  // Theo nguồn
  const curSources = sourceTotals(cur.el, cur.fu);
  const prevSources = sourceTotals(prev.el, prev.fu);
  const sourceRows = [...curSources.values()]
    .sort((a, b) => b.kg - a.kg)
    .map((item) => {
      const before = prevSources.get(item.label);
      const t = item.kg / 1000;
      const pt = before ? before.kg / 1000 : null;
      return {
        source: item.label, scope: item.scope, activity: round(item.activity, 2), activityUnit: item.unit,
        tco2e: round(t), previousTco2e: pt === null ? null : round(pt),
        changePct: pt ? round(((t - pt) / pt) * 100, 1) : null,
        sharePct: curT.total ? round((item.kg / curT.total) * 100, 1) : null
      };
    });

  // Theo cơ sở
  const facilityMap = new Map();
  for (const item of curSources.values()) {
    const f = facilityMap.get(item.facility) || { facility: item.facility, scope1: 0, scope2: 0 };
    if (item.scope === 'Scope 1') f.scope1 += item.kg; else f.scope2 += item.kg;
    facilityMap.set(item.facility, f);
  }
  const prevFacility = new Map();
  for (const item of prevSources.values()) {
    prevFacility.set(item.facility, (prevFacility.get(item.facility) || 0) + item.kg);
  }
  const facilityRows = [...facilityMap.values()]
    .map((f) => {
      const total = (f.scope1 + f.scope2) / 1000;
      const before = prevFacility.has(f.facility) ? prevFacility.get(f.facility) / 1000 : null;
      return {
        facility: f.facility, scope1Tco2e: round(f.scope1 / 1000), scope2Tco2e: round(f.scope2 / 1000), tco2e: round(total),
        previousTco2e: before === null ? null : round(before), changePct: before ? round(((total - before) / before) * 100, 1) : null
      };
    })
    .sort((a, b) => b.tco2e - a.tco2e);

  // Xu hướng 12 tháng
  const lastMonth = period.months[period.months.length - 1];
  const trendRows = monthsEndingAt(lastMonth, 12).map((month) => {
    const t = totalsFor(inMonths(allElectricity, [month]), inMonths(allFuel, [month]));
    const hasData = inMonths(allElectricity, [month]).length + inMonths(allFuel, [month]).length > 0;
    return {
      month, monthLabel: formatMonthLabel(month),
      scope1Tco2e: hasData ? round(t.scope1 / 1000) : null,
      scope2Tco2e: hasData ? round(t.scope2 / 1000) : null,
      tco2e: hasData ? round(t.total / 1000) : null
    };
  });

  // Cường độ phát thải
  const production = productionFor(source, period.months);
  const prevProduction = productionFor(source, period.previous.months);
  const intensity = production && production.quantity ? curT.total / production.quantity : null;
  const prevIntensity = prevProduction && prevProduction.quantity && hasPrev ? prevT.total / prevProduction.quantity : null;
  const intensityRows = [
    { item: 'Tổng phát thải', unit: 'tCO₂e', current: round(curT.total / 1000), previous: hasPrev ? round(prevT.total / 1000) : null },
    { item: 'Sản lượng', unit: production ? production.unit : 'sản phẩm', current: production ? production.quantity : null, previous: prevProduction ? prevProduction.quantity : null },
    { item: 'Cường độ phát thải', unit: 'kgCO₂e/sản phẩm', current: intensity === null ? null : round(intensity, 4), previous: prevIntensity === null ? null : round(prevIntensity, 4) }
  ].map((row) => ({ ...row, changePct: row.current !== null && row.previous ? round(((row.current - row.previous) / row.previous) * 100, 1) : null }));

  // Điểm bất thường: so mỗi nguồn trong tháng cuối kỳ với trung bình 3 tháng trước đó.
  const anomalyRows = [];
  const baseMonths = monthsEndingAt(shiftMonth(lastMonth, -1), 3);
  const lastSources = sourceTotals(inMonths(allElectricity, [lastMonth]), inMonths(allFuel, [lastMonth]));
  for (const item of lastSources.values()) {
    const history = baseMonths.map((m) => sourceTotals(inMonths(allElectricity, [m]), inMonths(allFuel, [m])).get(item.label)).filter(Boolean);
    if (history.length < 3) continue;
    const mean = history.reduce((s, h) => s + h.kg, 0) / history.length;
    if (!mean) continue;
    const deviation = ((item.kg - mean) / mean) * 100;
    if (Math.abs(deviation) > ANOMALY_THRESHOLD_PCT) {
      anomalyRows.push({
        item: item.label, kind: 'Biến động mạnh', month: formatMonthLabel(lastMonth),
        value: round(item.kg / 1000), baseline: round(mean / 1000), deviationPct: round(deviation, 1),
        note: `Lệch ${round(deviation, 1)}% so với trung bình 3 tháng trước.`
      });
    }
  }
  for (const r of [...cur.el, ...cur.fu]) {
    if (!r.evidence_document_id) {
      const label = r.kwh !== undefined ? `Điện — ${r.facility_name}` : (FUEL_LABELS[r.fuel_type] || r.fuel_type);
      anomalyRows.push({
        item: label, kind: 'Thiếu chứng từ', month: formatMonthLabel(r.billing_period),
        value: round((num(r.scope2_co2e_kg ?? r.scope1_co2e_kg) || 0) / 1000), baseline: null, deviationPct: null,
        note: 'Số liệu đã nhập nhưng chưa gắn chứng từ gốc.'
      });
    }
  }

  // Chất lượng dữ liệu
  const curRows = [...cur.el, ...cur.fu];
  const evidencePct = curRows.length ? (curRows.filter((r) => r.evidence_document_id).length / curRows.length) * 100 : null;
  const verifiedPct = curRows.length ? (curRows.filter(isVerifiedRow).length / curRows.length) * 100 : null;
  const gaps = (source.dataGaps || []).map(gapFromRow);
  if (!production) {
    gaps.push({ group: 'Số liệu sản lượng của kỳ', status: 'Thiếu', risk: 'Trung bình', action: 'Nhập sản lượng để tính cường độ phát thải', deadline: null });
  }
  const quality = qualityFrom({ dqlRows: source.dqlRows || [], evidencePct, verifiedPct, gaps });

  const kpis = [
    kpi('KPI-01', 'Tổng phát thải kỳ này', curT.total / 1000, 'tCO₂e', { previous: hasPrev ? prevT.total / 1000 : null }),
    kpi('KPI-02', 'Scope 1 (nhiên liệu)', curT.scope1 / 1000, 'tCO₂e', { previous: hasPrev ? prevT.scope1 / 1000 : null }),
    kpi('KPI-03', 'Scope 2 (điện mua vào)', curT.scope2 / 1000, 'tCO₂e', { previous: hasPrev ? prevT.scope2 / 1000 : null }),
    kpi('KPI-04', 'Điện tiêu thụ', curT.kwh / 1000, 'MWh', { previous: hasPrev ? prevT.kwh / 1000 : null }),
    kpi('KPI-05', 'Cường độ phát thải', intensity, 'kgCO₂e/sản phẩm', { previous: prevIntensity }),
    kpi('KPI-06', 'Điểm bất thường cần kiểm tra', anomalyRows.length, 'điểm', { status: anomalyRows.length ? 'watch' : 'ok' })
  ];

  const sheets = [
    sheet('NGUON', 'Theo nguồn & Scope', 'Phát thải của kỳ theo từng nguồn (điện từng cơ sở, từng loại nhiên liệu).', 'Xem nguồn nào lớn nhất và thay đổi nhiều nhất.', [
      { key: 'source', header: 'Nguồn' }, { key: 'scope', header: 'Phạm vi' },
      { key: 'activity', header: 'Lượng tiêu thụ', numFmt: '#,##0' }, { key: 'activityUnit', header: 'Đơn vị' },
      { key: 'tco2e', header: 'Phát thải (tCO₂e)', numFmt: '#,##0.00' }, { key: 'previousTco2e', header: 'Kỳ trước (tCO₂e)', numFmt: '#,##0.00' },
      { key: 'changePct', header: 'Thay đổi (%)', numFmt: '0.0' }, { key: 'sharePct', header: 'Tỷ trọng (%)', numFmt: '0.0' }
    ], sourceRows),
    sheet('COSO', 'Theo cơ sở', 'Phát thải theo cơ sở; nhiên liệu chưa gắn cơ sở được ghi là "Chung toàn doanh nghiệp".', 'Xem cơ sở nào đang kéo phát thải lên.', [
      { key: 'facility', header: 'Cơ sở' }, { key: 'scope1Tco2e', header: 'Scope 1 (tCO₂e)', numFmt: '#,##0.00' },
      { key: 'scope2Tco2e', header: 'Scope 2 (tCO₂e)', numFmt: '#,##0.00' }, { key: 'tco2e', header: 'Tổng (tCO₂e)', numFmt: '#,##0.00' },
      { key: 'previousTco2e', header: 'Kỳ trước (tCO₂e)', numFmt: '#,##0.00' }, { key: 'changePct', header: 'Thay đổi (%)', numFmt: '0.0' }
    ], facilityRows),
    sheet('XUHUONG', 'Xu hướng 12 tháng', 'Phát thải 12 tháng gần nhất tính đến cuối kỳ báo cáo.', 'Thấy xu hướng tăng/giảm theo mùa.', [
      { key: 'monthLabel', header: 'Tháng' }, { key: 'scope1Tco2e', header: 'Scope 1 (tCO₂e)', numFmt: '#,##0.00' },
      { key: 'scope2Tco2e', header: 'Scope 2 (tCO₂e)', numFmt: '#,##0.00' }, { key: 'tco2e', header: 'Tổng (tCO₂e)', numFmt: '#,##0.00' }
    ], trendRows),
    sheet('CUONGDO', 'Cường độ phát thải', 'Phát thải trên mỗi đơn vị sản lượng, so với kỳ trước.', 'Tách ảnh hưởng của sản lượng khỏi hiệu quả năng lượng.', [
      { key: 'item', header: 'Chỉ tiêu' }, { key: 'unit', header: 'Đơn vị' },
      { key: 'current', header: 'Kỳ này', numFmt: '#,##0.0000' }, { key: 'previous', header: 'Kỳ trước', numFmt: '#,##0.0000' },
      { key: 'changePct', header: 'Thay đổi (%)', numFmt: '0.0' }
    ], intensityRows),
    sheet('BATTHUONG', 'Điểm bất thường', `Nguồn lệch hơn ${ANOMALY_THRESHOLD_PCT}% so với trung bình 3 tháng trước, và số liệu chưa có chứng từ.`, 'Biết số nào cần kiểm tra lại.', [
      { key: 'item', header: 'Nguồn' }, { key: 'kind', header: 'Loại' }, { key: 'month', header: 'Tháng' },
      { key: 'value', header: 'Giá trị (tCO₂e)', numFmt: '#,##0.00' }, { key: 'baseline', header: 'TB 3 tháng trước (tCO₂e)', numFmt: '#,##0.00' },
      { key: 'deviationPct', header: 'Lệch (%)', numFmt: '0.0' }, { key: 'note', header: 'Ghi chú' }
    ], anomalyRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Cách tính', value: 'Phát thải = lượng tiêu thụ × hệ số phát thải ghi trên từng hóa đơn đã nhập; hoạt động đã duyệt dùng hệ số theo quy tắc Kiểm kê GHG.' },
      { item: 'Kỳ so sánh', value: `${period.label} so với ${period.previous.label}.` },
      { item: 'Ngưỡng bất thường', value: `Lệch hơn ${ANOMALY_THRESHOLD_PCT}% so với trung bình 3 tháng trước.` },
      { item: 'Nguồn hệ số điện', value: [...new Set(cur.el.map((r) => r.emission_factor_source).filter(Boolean))].join('; ') || 'Không có' }
    ])
  ];

  return {
    meta: {
      code: 'BC-01', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: params.facilityName ? `Cơ sở: ${params.facilityName}` : 'Toàn doanh nghiệp',
      periodLabel: period.label, previousPeriodLabel: period.previous.label, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { anomalyPct: ANOMALY_THRESHOLD_PCT, statusThresholds: 'Tăng >5%: cần chú ý; >15%: rủi ro' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never },
    glossary: GLOSSARY,
    special: {
      trend: trendRows.map((r) => ({ label: r.monthLabel.replace('Tháng ', 'T'), value: r.tco2e })),
      topSources: sourceRows.slice(0, 5).map((r) => ({ label: r.source, value: r.tco2e })),
      intensity: intensityRows
    }
  };
}

module.exports = { build, gate, resolvePeriod, monthsEndingAt };
