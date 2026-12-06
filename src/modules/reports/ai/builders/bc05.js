const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const MODE_LABELS = { road: 'Đường bộ', sea: 'Đường biển', air: 'Đường hàng không', rail: 'Đường sắt' };
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
const LOW_CONFIDENCE = 60;

function gate(source) {
  if (!source.shipment) {
    return { ok: false, code: 'AI_REPORT_NO_SHIPMENT', message: 'Chưa có lô hàng nào (hoặc không tìm thấy mã lô hàng đã nhập). Hãy tạo lô hàng ở trang Theo dõi lô hàng hoặc dùng dữ liệu mẫu.' };
  }
  if (!Array.isArray(source.lines) || !source.lines.length) {
    return { ok: false, code: 'AI_REPORT_NO_PRODUCTS', message: 'Lô hàng này chưa gắn sản phẩm nên chưa tính được phát thải sản xuất. Hãy thêm sản phẩm vào lô hàng.' };
  }
  return { ok: true };
}

/** Phát thải sản xuất trên mỗi sản phẩm = nguyên liệu + sản xuất + bao bì (không gồm ước tính vận chuyển của PCF). */
function productionPerUnit(line) {
  const parts = [num(line.materials_co2e), num(line.production_co2e), num(line.packaging_co2e)];
  if (parts.every((v) => v === null)) return null;
  return parts.reduce((t, v) => t + (v || 0), 0);
}

function place(city, country) {
  return [city, country ? `(${country})` : null].filter(Boolean).join(' ') || 'Không rõ';
}

function build(source, params) {
  const definition = getDefinition('BC-05');
  const shipment = source.shipment;
  const includeTransport = (params.includeTransport || 'yes') !== 'no';
  const legs = [...(source.legs || [])].sort((a, b) => (num(a.leg_order) || 0) - (num(b.leg_order) || 0));
  const lines = source.lines || [];
  const reference = shipment.reference_number || String(shipment.id).slice(0, 8);

  // ── Vận chuyển theo chặng ──
  const legKg = legs.map((l) => num(l.co2e));
  const hasLegs = legs.length > 0 && legKg.some((v) => v !== null);
  const transportKg = hasLegs ? legKg.reduce((t, v) => t + (v || 0), 0) : null;
  const weightKg = num(shipment.total_weight_kg);
  const legRows = legs.map((l, i) => ({
    order: num(l.leg_order) ?? i + 1, mode: MODE_LABELS[l.transport_mode] || l.transport_mode || 'Không rõ',
    from: l.origin_location || '', to: l.destination_location || '', distanceKm: num(l.distance_km),
    factor: num(l.emission_factor_used), co2eKg: round(legKg[i], 4),
    sharePct: transportKg ? round(((legKg[i] || 0) / transportKg) * 100, 1) : null, carrier: l.carrier_name || ''
  }));
  const heaviest = legRows.filter((r) => r.co2eKg !== null).reduce((a, b) => (!a || b.co2eKg > a.co2eKg ? b : a), null);

  // ── Chia vận chuyển cho từng dòng hàng ──
  const totalQty = lines.reduce((t, l) => t + (num(l.quantity) || 0), 0);
  const lineWeight = lines.reduce((t, l) => t + (num(l.weight_kg) || 0), 0);
  const storedAllocation = lines.every((l) => num(l.allocated_co2e) !== null);
  let allocationMethod;
  let shareOf;
  if (storedAllocation) {
    allocationMethod = 'Theo phân bổ đã lưu (tỷ lệ khối lượng)';
    const storedTotal = lines.reduce((t, l) => t + num(l.allocated_co2e), 0);
    shareOf = (l) => (storedTotal > 0 ? num(l.allocated_co2e) / storedTotal : 0);
  } else if (lineWeight > 0 && lines.every((l) => num(l.weight_kg) !== null)) {
    allocationMethod = 'Theo khối lượng từng dòng hàng';
    shareOf = (l) => num(l.weight_kg) / lineWeight;
  } else {
    allocationMethod = 'Theo số lượng sản phẩm (chưa có khối lượng từng dòng)';
    shareOf = (l) => (totalQty > 0 ? (num(l.quantity) || 0) / totalQty : 0);
  }

  const productRows = lines.map((l) => {
    const qty = num(l.quantity) || 0;
    const perUnit = productionPerUnit(l);
    const productionKg = perUnit === null ? null : perUnit * qty;
    const transport = transportKg === null ? null : transportKg * shareOf(l);
    const total = (productionKg || 0) + (includeTransport ? (transport || 0) : 0);
    return {
      sku: l.sku || '', name: l.name || '', quantity: qty, weightKg: num(l.weight_kg), productionPerUnit: round(perUnit, 4),
      productionKg: round(productionKg, 4), transportKg: round(transport, 4), totalKg: round(total, 4),
      perUnitKg: qty ? round(total / qty, 4) : null,
      pcf: l.snapshot_version ? `Lần ${l.snapshot_version} (${formatDateVi(l.calculated_at)})` : 'Chưa tính'
    };
  });
  const productionKg = lines.reduce((t, l) => {
    const perUnit = productionPerUnit(l);
    return t + (perUnit === null ? 0 : perUnit * (num(l.quantity) || 0));
  }, 0);
  const totalKg = productionKg + (includeTransport ? (transportKg || 0) : 0);
  const perUnitKg = totalQty ? totalKg / totalQty : null;
  const perKgGoods = weightKg ? totalKg / weightKg : null;

  const allocationRows = [
    { item: 'Cách tính phần sản xuất', value: 'Số lượng × (nguyên liệu + sản xuất + bao bì) mỗi sản phẩm theo lần tính PCF mới nhất' },
    { item: 'Cách chia vận chuyển', value: allocationMethod },
    { item: 'Ước tính vận chuyển trong PCF sản phẩm', value: 'Không cộng thêm (đã thay bằng các chặng thực tế của lô)' },
    { item: 'Tính vận chuyển vào tổng', value: includeTransport ? 'Có' : 'Không — tổng chỉ gồm phần sản xuất' },
    ...lines.map((l) => ({ item: `PCF ${l.sku}`, value: l.snapshot_version ? `Lần tính ${l.snapshot_version}, ngày ${formatDateVi(l.calculated_at)}, độ tin cậy ${num(l.data_confidence_score) ?? '—'}%` : 'Chưa có lần tính PCF' }))
  ];

  // ── So với lô trước ──
  const previous = (source.previousShipments || []).map((p) => {
    const qty = num(p.quantity) || 0;
    const total = (num(p.production_kg) || 0) + (includeTransport ? (num(p.transport_kg) || 0) : 0);
    return { reference: p.reference_number || '', date: formatDateVi(p.created_at), quantity: qty, perUnitKg: qty ? round(total / qty, 4) : null };
  }).filter((p) => p.perUnitKg !== null);
  const prevAvg = previous.length ? previous.reduce((t, p) => t + p.perUnitKg, 0) / previous.length : null;
  const compareRows = [
    { reference: `${reference} (lô này)`, date: formatDateVi(shipment.created_at), quantity: totalQty, perUnitKg: round(perUnitKg, 4), changePct: null },
    ...previous.map((p) => ({ ...p, changePct: perUnitKg && p.perUnitKg ? round(((perUnitKg - p.perUnitKg) / p.perUnitKg) * 100, 1) : null }))
  ];

  // ── Khoảng trống ──
  const gaps = [
    ...lines.filter((l) => productionPerUnit(l) === null).map((l) => ({ group: `PCF của sản phẩm ${l.sku}`, status: 'Thiếu', risk: 'Cao', action: `Tính PCF cho sản phẩm ${l.sku} trước khi gửi số liệu lô`, deadline: null })),
    ...(!hasLegs ? [{ group: 'Chặng vận chuyển của lô', status: 'Thiếu', risk: includeTransport ? 'Cao' : 'Thấp', action: `Nhập các chặng vận chuyển cho lô ${reference}`, deadline: null }] : []),
    ...(!weightKg ? [{ group: 'Khối lượng lô hàng', status: 'Thiếu', risk: 'Cao', action: `Nhập tổng khối lượng cho lô ${reference}`, deadline: null }] : []),
    ...legRows.filter((r) => r.distanceKm === null || r.factor === null || r.co2eKg === null).map((r) => ({ group: `Số liệu chặng ${r.order}`, status: 'Thiếu', risk: 'Cao', action: `Bổ sung quãng đường và hệ số cho chặng ${r.order}`, deadline: null })),
    ...lines.filter((l) => productionPerUnit(l) !== null && num(l.data_confidence_score) !== null && num(l.data_confidence_score) < LOW_CONFIDENCE)
      .map((l) => ({ group: `Độ tin cậy PCF của ${l.sku}`, status: `${num(l.data_confidence_score)}%`, risk: 'Trung bình', action: `Thay số liệu ước tính trong PCF của ${l.sku} bằng số liệu thực tế`, deadline: null })),
    ...legRows.filter((r) => !r.carrier).map((r) => ({ group: `Hãng vận chuyển chặng ${r.order}`, status: 'Thiếu', risk: 'Thấp', action: `Ghi hãng vận chuyển cho chặng ${r.order} (${r.from} → ${r.to})`, deadline: null })),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i }))
    .sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i)
    .map(({ g }) => g);

  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: null,
    verifiedPct: null,
    gaps
  });

  const t = (kg) => (kg === null || kg === undefined ? null : kg / 1000);
  const kpis = [
    kpi('KPI-01', includeTransport ? 'Tổng phát thải của lô' : 'Phát thải sản xuất của lô', t(totalKg), 'tCO₂e', { status: 'ok' }),
    kpi('KPI-02', 'Mỗi sản phẩm', perUnitKg, 'kgCO₂e/sản phẩm', { previous: prevAvg === null ? null : round(prevAvg, 4) }),
    kpi('KPI-03', 'Mỗi kg hàng', perKgGoods, 'kgCO₂e/kg hàng', perKgGoods === null ? { status: 'missing' } : { status: 'ok' }),
    kpi('KPI-04', 'Phần sản xuất', t(productionKg), 'tCO₂e', { status: 'ok' }),
    kpi('KPI-05', 'Phần vận chuyển', t(transportKg), 'tCO₂e', transportKg === null ? { status: 'missing' } : { status: includeTransport ? 'ok' : 'watch' }),
    kpi('KPI-06', heaviest ? `Chặng nặng nhất: ${heaviest.mode}` : 'Chặng nặng nhất', heaviest ? t(heaviest.co2eKg) : null, 'tCO₂e', heaviest ? { status: 'ok' } : { status: 'missing' })
  ];

  const route = `${place(shipment.origin_city, shipment.origin_country)} → ${place(shipment.destination_city, shipment.destination_country)}`;
  const qtyLabel = `${totalQty.toLocaleString('vi-VN')}\u00A0sản phẩm`;
  const sheets = [
    sheet('SANPHAM', 'Sản phẩm trong lô', 'Từng dòng hàng: số lượng, phát thải sản xuất và phần vận chuyển được chia.', 'Biết sản phẩm nào đóng góp nhiều nhất.', [
      { key: 'sku', header: 'Mã SP' }, { key: 'name', header: 'Sản phẩm' }, { key: 'quantity', header: 'Số lượng', numFmt: '#,##0' },
      { key: 'weightKg', header: 'Khối lượng (kg)', numFmt: '#,##0.0' }, { key: 'productionPerUnit', header: 'Sản xuất (kgCO₂e/sp)', numFmt: '0.000' },
      { key: 'productionKg', header: 'Sản xuất (kgCO₂e)', numFmt: '#,##0.0' }, { key: 'transportKg', header: 'Vận chuyển (kgCO₂e)', numFmt: '#,##0.00' },
      { key: 'totalKg', header: 'Tổng (kgCO₂e)', numFmt: '#,##0.0' }, { key: 'perUnitKg', header: 'Mỗi sản phẩm (kgCO₂e)', numFmt: '0.000' }, { key: 'pcf', header: 'Lần tính PCF' }
    ], productRows),
    sheet('PHANBO', 'Phân bổ & quy tắc', 'Cách tính phần sản xuất, cách chia vận chuyển cho sản phẩm và phiên bản PCF dùng.', 'Kiểm tra cách chia phát thải của lô.', [
      { key: 'item', header: 'Mục' }, { key: 'value', header: 'Nội dung' }
    ], allocationRows),
    sheet('VANCHUYEN', 'Các chặng vận chuyển', 'Các chặng đã ghi cho lô: phương thức, quãng đường, hệ số và phát thải.', 'Biết chặng nào nặng nhất.', [
      { key: 'order', header: 'Chặng', numFmt: '0' }, { key: 'mode', header: 'Phương thức' }, { key: 'from', header: 'Từ' }, { key: 'to', header: 'Đến' },
      { key: 'distanceKm', header: 'Quãng đường (km)', numFmt: '#,##0' }, { key: 'factor', header: 'Hệ số (kgCO₂e/t.km)', numFmt: '0.0000' },
      { key: 'co2eKg', header: 'Phát thải (kgCO₂e)', numFmt: '#,##0.00' }, { key: 'sharePct', header: 'Tỷ trọng (%)', numFmt: '0.0' }, { key: 'carrier', header: 'Hãng vận chuyển' }
    ], legRows),
    sheet('SOSANH', 'So với lô trước', 'Phát thải mỗi sản phẩm của lô này so với các lô trước có cùng sản phẩm.', 'Biết lô này cao hay thấp hơn.', [
      { key: 'reference', header: 'Lô hàng' }, { key: 'date', header: 'Ngày tạo' }, { key: 'quantity', header: 'Số lượng', numFmt: '#,##0' },
      { key: 'perUnitKg', header: 'Mỗi sản phẩm (kgCO₂e)', numFmt: '0.000' }, { key: 'changePct', header: 'Lô này chênh (%)', numFmt: '0.0' }
    ], compareRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Lô hàng', value: `${reference} — ${route}` },
      { item: 'Khối lượng lô', value: weightKg === null ? 'Chưa có' : `${weightKg.toLocaleString('vi-VN')} kg` },
      { item: 'Ngày đến', value: formatDateVi(shipment.actual_arrival || shipment.estimated_arrival) || 'Chưa có' },
      { item: 'So sánh lô trước', value: 'Các lô trước có ít nhất một sản phẩm trùng; phần sản xuất dùng PCF hiện tại của sản phẩm.' }
    ])
  ];

  return {
    meta: {
      code: 'BC-05', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `${route} · ${qtyLabel}${includeTransport ? '' : ' · không gồm vận chuyển'}`,
      periodLabel: `Lô ${reference}`, previousPeriodLabel: previous.length ? 'trung bình các lô trước' : null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: {
      production: 'Sản xuất = số lượng × (nguyên liệu + sản xuất + bao bì) mỗi sản phẩm.',
      transport: 'Vận chuyển = tổng các chặng đã ghi; không cộng ước tính vận chuyển trong PCF sản phẩm.',
      lowConfidence: `PCF có độ tin cậy dưới ${LOW_CONFIDENCE}% được ghi là khoảng trống.`
    },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, includeTransport, cbamApplicable: false },
    glossary: [...GLOSSARY,
      { term: 'PCF', meaning: 'Dấu chân carbon của một sản phẩm, tính trên mỗi sản phẩm.' },
      { term: 't.km', meaning: 'Tấn-kilômét — khối lượng hàng (tấn) nhân quãng đường (km).' }],
    special: {
      legs: legRows.map((r) => ({ label: `${r.order}. ${r.mode}: ${r.from} → ${r.to}`, value: round(r.co2eKg, 2), distanceKm: r.distanceKm })),
      products: productRows,
      // Cùng số với KPI-04 / KPI-05 (tCO₂e) để giá trị in trên thanh tra được trong XLSX.
      split: [
        { label: 'Sản xuất', value: kpis[3].value },
        ...(transportKg !== null ? [{ label: includeTransport ? 'Vận chuyển' : 'Vận chuyển (không tính vào tổng)', value: kpis[4].value }] : [])
      ]
    }
  };
}

module.exports = { build, gate, MODE_LABELS };
