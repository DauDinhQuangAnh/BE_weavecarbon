const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const STAGES = [
  { key: 'materials_co2e', label: 'Nguyên vật liệu' },
  { key: 'production_co2e', label: 'Sản xuất' },
  { key: 'transport_co2e', label: 'Vận chuyển' },
  { key: 'packaging_co2e', label: 'Bao bì' }
];

const MATERIAL_LABELS = {
  cotton: 'Cotton', organic_cotton: 'Cotton hữu cơ', recycled_cotton: 'Cotton tái chế', polyester: 'Polyester',
  recycled_polyester: 'Polyester tái chế', elastane: 'Elastane (spandex)', nylon: 'Nylon', hemp: 'Sợi gai dầu',
  linen: 'Lanh', wool: 'Len', viscose: 'Viscose', leather: 'Da'
};

function total(product) {
  const t = num(product.total_co2e);
  return t !== null ? t : STAGES.reduce((s, st) => s + (num(product[st.key]) || 0), 0);
}

function gate(source) {
  if (!Array.isArray(source.products) || !source.products.length) {
    return { ok: false, code: 'AI_REPORT_NO_PRODUCT', message: 'Chưa có sản phẩm nào được tính dấu chân carbon. Hãy hoàn tất đánh giá sản phẩm hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

function pickProduct(products, productId) {
  const chosen = productId ? products.find((p) => String(p.id) === String(productId)) : null;
  return chosen || [...products].sort((a, b) => total(b) - total(a))[0];
}

function portfolioRows(products) {
  return products
    .map((p) => {
      const t = total(p);
      const weight = num(p.weight_kg);
      const stageMax = STAGES.map((st) => ({ label: st.label, v: num(p[st.key]) || 0 })).sort((a, b) => b.v - a.v)[0];
      return {
        sku: p.sku, name: p.name, category: p.category || '', weightKg: weight, totalKg: round(t),
        perKg: weight ? round(t / weight) : null, largestStage: stageMax.label,
        confidence: num(p.data_confidence_score)
      };
    })
    .sort((a, b) => (b.perKg ?? -1) - (a.perKg ?? -1));
}

function build(source, params) {
  const definition = getDefinition('BC-04');
  const mode = params.mode === 'portfolio' ? 'portfolio' : 'single';
  const products = source.products || [];
  const product = pickProduct(products, params.productId);
  const t = total(product);
  const weight = num(product.weight_kg);

  const stageRows = STAGES.map((st) => {
    const v = num(product[st.key]) || 0;
    return { stage: st.label, kgco2e: round(v), sharePct: t ? round((v / t) * 100, 2) : null };
  });
  const largest = [...stageRows].sort((a, b) => b.kgco2e - a.kgco2e)[0];

  const materials = Array.isArray(product.materials) ? product.materials : [];
  const materialsKg = num(product.materials_co2e) || 0;
  const bomRows = materials
    .map((m) => ({
      material: MATERIAL_LABELS[m.materialType] || m.materialType, percentage: num(m.percentage),
      origin: m.source === 'imported' ? 'Nhập khẩu' : (m.source === 'domestic' ? 'Trong nước' : (m.source || 'Không rõ')),
      certifications: Array.isArray(m.certifications) && m.certifications.length ? m.certifications.join(', ').toUpperCase() : 'Không',
      estimatedKgco2e: round((materialsKg * (num(m.percentage) || 0)) / 100)
    }))
    .sort((a, b) => b.estimatedKgco2e - a.estimatedKgco2e);

  const scenario = (source.scenarios || []).find((s) => String(s.productId) === String(product.id)) || null;
  const scenarioReduction = scenario ? materialsKg - num(scenario.newMaterialsCo2e) : null;

  const previous = product.previous || null;
  const compareRows = previous ? [
    ...STAGES.map((st) => ({ item: st.label, current: round(num(product[st.key]) || 0), previous: round(num(previous[st.key]) || 0) })),
    { item: 'Tổng', current: round(t), previous: round(num(previous.total_co2e)) }
  ].map((r) => ({ ...r, change: round(r.current - r.previous), changePct: r.previous ? round(((r.current - r.previous) / r.previous) * 100, 1) : null })) : [];

  const gaps = (source.dataGaps || []).map(gapFromRow);
  if (!materials.length) gaps.push({ group: 'Định mức nguyên liệu (BOM)', status: 'Thiếu', risk: 'Cao', action: 'Khai báo thành phần nguyên liệu của sản phẩm', deadline: null });
  if (!weight) gaps.push({ group: 'Khối lượng sản phẩm', status: 'Thiếu', risk: 'Trung bình', action: 'Nhập khối lượng để quy đổi theo kg', deadline: null });
  const quality = qualityFrom({ dqlRows: source.dqlRows || [], gaps });
  const confidence = num(product.data_confidence_score);

  const rankRows = portfolioRows(products);
  let kpis;
  if (mode === 'portfolio') {
    const perKg = rankRows.map((r) => r.perKg).filter((v) => v !== null);
    kpis = [
      kpi('KPI-01', 'Số sản phẩm đã tính', products.length, 'SKU', { status: 'ok' }),
      kpi('KPI-02', 'Cao nhất trên mỗi kg', perKg.length ? Math.max(...perKg) : null, 'kgCO₂e/kg', { status: 'ok' }),
      kpi('KPI-03', 'Trung bình trên mỗi kg', perKg.length ? perKg.reduce((a, b) => a + b, 0) / perKg.length : null, 'kgCO₂e/kg', { status: 'ok' }),
      kpi('KPI-04', 'Độ tin cậy dữ liệu trung bình', rankRows.length ? rankRows.reduce((s, r) => s + (r.confidence || 0), 0) / rankRows.length : null, '%', { status: 'ok' })
    ];
  } else {
    kpis = [
      kpi('KPI-01', 'Dấu chân carbon mỗi sản phẩm', t, 'kgCO₂e/sản phẩm', { previous: previous ? num(previous.total_co2e) : null }),
      kpi('KPI-02', `Giai đoạn lớn nhất: ${largest.stage}`, largest.sharePct, '% tổng', { status: largest.sharePct > 60 ? 'watch' : 'ok' }),
      kpi('KPI-03', 'Phát thải trên mỗi kg sản phẩm', weight ? t / weight : null, 'kgCO₂e/kg'),
      kpi('KPI-04', 'Độ tin cậy dữ liệu', confidence, '%', { status: confidence === null ? 'missing' : (confidence >= 70 ? 'ok' : (confidence >= 50 ? 'watch' : 'risk')) }),
      kpi('KPI-05', 'Giảm được theo kịch bản tính sẵn', scenarioReduction, 'kgCO₂e/sản phẩm', { status: scenarioReduction === null ? 'missing' : 'ok' })
    ];
  }

  const snap = product.snapshot || {};
  const sheets = [
    sheet('GIAIDOAN', 'Theo giai đoạn', 'Phát thải của một sản phẩm chia theo giai đoạn vòng đời.', 'Thấy giai đoạn nào chiếm nhiều nhất.', [
      { key: 'stage', header: 'Giai đoạn' }, { key: 'kgco2e', header: 'Phát thải (kgCO₂e/sp)', numFmt: '0.0000' }, { key: 'sharePct', header: 'Tỷ trọng (%)', numFmt: '0.0' }
    ], stageRows),
    sheet('BOM', 'Định mức nguyên liệu', 'Thành phần nguyên liệu; phát thải từng nguyên liệu ước tính theo tỷ lệ khối lượng.', 'Biết nguyên liệu nào đóng góp nhiều nhất.', [
      { key: 'material', header: 'Nguyên liệu' }, { key: 'percentage', header: 'Tỷ lệ (%)', numFmt: '0.0' }, { key: 'origin', header: 'Xuất xứ' },
      { key: 'certifications', header: 'Chứng nhận' }, { key: 'estimatedKgco2e', header: 'Ước tính (kgCO₂e/sp)', numFmt: '0.0000' }
    ], bomRows),
    sheet('SOSANH', 'So với lần trước', previous ? `So với phiên bản ${previous.version} (${formatDateVi(previous.calculated_at)}).` : 'Chưa có lần tính trước để so sánh.', 'Hiểu vì sao kết quả thay đổi.', [
      { key: 'item', header: 'Giai đoạn' }, { key: 'current', header: 'Lần này (kgCO₂e)', numFmt: '0.0000' }, { key: 'previous', header: 'Lần trước (kgCO₂e)', numFmt: '0.0000' },
      { key: 'change', header: 'Chênh lệch', numFmt: '0.0000' }, { key: 'changePct', header: 'Thay đổi (%)', numFmt: '0.0' }
    ], compareRows),
    ...(mode === 'portfolio' ? [sheet('DANHMUC', 'Danh mục sản phẩm', 'Các sản phẩm đã tính, xếp theo phát thải trên mỗi kg.', 'Chọn nhóm sản phẩm cần cải thiện trước.', [
      { key: 'sku', header: 'SKU' }, { key: 'name', header: 'Tên sản phẩm' }, { key: 'category', header: 'Nhóm' },
      { key: 'weightKg', header: 'Khối lượng (kg)', numFmt: '0.000' }, { key: 'totalKg', header: 'PCF (kgCO₂e/sp)', numFmt: '0.0000' },
      { key: 'perKg', header: 'kgCO₂e/kg', numFmt: '0.00' }, { key: 'largestStage', header: 'Giai đoạn lớn nhất' }, { key: 'confidence', header: 'Độ tin cậy (%)', numFmt: '0' }
    ], rankRows)] : []),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Đơn vị chức năng', value: '1 sản phẩm hoàn chỉnh' },
      { item: 'Phiên bản tính', value: `Lần ${snap.version || '?'} — ${formatDateVi(snap.calculated_at)}` },
      { item: 'Phương pháp', value: snap.methodology_version || 'Không rõ' },
      { item: 'Bộ hệ số', value: snap.factor_registry_version || 'Không rõ' },
      { item: 'GWP', value: snap.gwp_basis || 'Không rõ' },
      { item: 'Phân bổ nguyên liệu', value: 'Phát thải từng nguyên liệu ước tính theo tỷ lệ khối lượng trong định mức.' },
      ...(scenario ? [{ item: 'Kịch bản tính sẵn', value: `${scenario.label}: phát thải nguyên liệu còn ${scenario.newMaterialsCo2e} kgCO₂e/sp.` }] : [])
    ])
  ];

  return {
    meta: {
      code: 'BC-04', title: definition.title, companyName: source.company?.name || '', mode,
      subjectLabel: mode === 'portfolio' ? `Danh mục ${products.length} sản phẩm` : `${product.name} (${product.sku})`,
      periodLabel: `Lần tính ${formatDateVi(snap.calculated_at)}`, previousPeriodLabel: previous ? `Lần tính ${formatDateVi(previous.calculated_at)}` : null,
      isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { dominantStagePct: 60 },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, scenario: scenario ? scenario.label : null },
    glossary: [...GLOSSARY, { term: 'PCF', meaning: 'Dấu chân carbon của sản phẩm.' }],
    special: {
      stages: stageRows.map((r) => ({ label: r.stage, value: r.kgco2e })),
      topMaterials: bomRows.slice(0, 5),
      ranking: mode === 'portfolio' ? rankRows : []
    }
  };
}

module.exports = { build, gate };
