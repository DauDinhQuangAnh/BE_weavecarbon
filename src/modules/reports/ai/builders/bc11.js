const { getDefinition } = require('../definitions');
const { GLOSSARY, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const BAND_LABELS = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const HAZARD_LABELS = { heat: 'nắng nóng', drought: 'hạn hán', extreme_rainfall: 'mưa cực đoan' };
const SOURCE_LABELS = { supplier_specific: 'Số liệu của nhà cung cấp', estimated: 'Ước tính', proxy: 'Hệ số thay thế', facility_inventory: 'Số liệu kiểm kê của cơ sở' };
const MISSING_SOURCE = 'Chưa có số liệu';
const REQUEST_LABELS = { overdue: 'Quá hạn', waiting: 'Đang chờ', sent: 'Đã gửi', draft: 'Bản nháp', received: 'Đã nhận' };
const REQUEST_ORDER = ['overdue', 'waiting', 'sent', 'draft', 'received'];
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };

/** 'YYYY' → 'Năm YYYY'; 'YYYY-Qn' → 'Quý n/YYYY'. */
function periodLabelOf(period) {
  const m = /^(\d{4})(?:-Q([1-4]))?$/.exec(String(period || ''));
  if (!m) return null;
  return m[2] ? `Quý ${m[2]}/${m[1]}` : `Năm ${m[1]}`;
}

function selectSuppliers(source, params = {}) {
  const group = String(params.supplierGroup || '').trim().toLowerCase();
  return (source.suppliers || []).filter((s) => !group || String(s.category || '').trim().toLowerCase() === group);
}

function gate(source, params = {}) {
  if (!source.model || source.model.approval_status !== 'approved') {
    return { ok: false, code: 'AI_REPORT_NO_APPROVED_MODEL', message: 'Chưa có mô hình trọng số mức độ trọng yếu nào được duyệt. Hãy duyệt mô hình trong mục Mức độ trọng yếu rồi tạo lại báo cáo.' };
  }
  if (!selectSuppliers(source, params).length) {
    return { ok: false, code: 'AI_REPORT_NO_SUPPLIER_SCORE', message: 'Chưa có nhà cung cấp nào được chấm điểm theo mô hình này (trong kỳ và nhóm đã chọn). Hãy chấm điểm nhà cung cấp hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

function build(source, params) {
  const definition = getDefinition('BC-11');
  const model = source.model;
  const suppliers = selectSuppliers(source, params).slice().sort((a, b) => Number(b.weighted_score) - Number(a.weighted_score));
  const band = (score) => (score >= Number(model.high_threshold) ? 'high' : (score >= Number(model.medium_threshold) ? 'medium' : 'low'));
  const hazardsText = (list) => {
    const text = [...new Set((list || []).map((h) => HAZARD_LABELS[h]).filter(Boolean))].join(', ');
    return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : '';
  };

  // ── Nhà cung cấp & điểm ──
  const supplierRows = suppliers.map((s) => ({
    reference: s.supplier_reference, supplier: s.name, category: s.category || '', material: s.material || '',
    carbonScore: round(Number(s.carbon_score), 1), climateScore: round(Number(s.climate_score), 1), dependencyScore: round(Number(s.dependency_score), 1),
    weightedScore: round(Number(s.weighted_score), 1), band: BAND_LABELS[s.priority_band] || 'Thấp',
    singleSource: s.single_source ? 'Có' : 'Không', dependencyPct: s.production_dependency_percent === null || s.production_dependency_percent === undefined ? null : round(Number(s.production_dependency_percent), 1),
    skus: s.dependent_sku_count ?? null, hazards: hazardsText(s.hazards)
  }));

  // ── Độ phủ dữ liệu carbon ──
  const withCarbon = suppliers.filter((s) => s.carbon && s.carbon.gross_kg_co2e !== null && s.carbon.gross_kg_co2e !== undefined);
  const totalKg = withCarbon.reduce((a, s) => a + Number(s.carbon.gross_kg_co2e), 0);
  const share = (kg) => (totalKg > 0 ? round((kg / totalKg) * 100, 1) : null);
  const coverageRows = suppliers.map((s) => {
    const has = withCarbon.includes(s);
    const kg = has ? Number(s.carbon.gross_kg_co2e) : null;
    return { supplier: s.name, tco2e: has ? round(kg / 1000, 1) : null, source: has ? (SOURCE_LABELS[s.carbon.source_kind] || 'Khác') : MISSING_SOURCE,
      dql: has ? (s.carbon.data_quality_level || '') : '', sharePct: has ? share(kg) : null };
  });
  const bySource = (kind) => withCarbon.filter((s) => s.carbon.source_kind === kind);
  const sourceRow = (kind) => {
    const list = bySource(kind);
    const kg = list.reduce((a, s) => a + Number(s.carbon.gross_kg_co2e), 0);
    return { source: SOURCE_LABELS[kind], suppliers: list.length, tco2e: round(kg / 1000, 1), sharePct: share(kg) };
  };
  const missingCarbon = suppliers.filter((s) => !withCarbon.includes(s));
  const sourceRows = [
    ...['supplier_specific', 'estimated', 'proxy', 'facility_inventory'].filter((k) => bySource(k).length || k === 'supplier_specific').map(sourceRow),
    ...(missingCarbon.length ? [{ source: MISSING_SOURCE, suppliers: missingCarbon.length, tco2e: null, sharePct: null }] : [])
  ];
  const specificShare = sourceRows[0].sharePct;

  // ── Yêu cầu dữ liệu ──
  const asOf = String(source.asOf || '').slice(0, 10);
  // Chỉ yêu cầu của các nhà cung cấp trong phạm vi (nhóm) đã chọn.
  const inScope = new Set(suppliers.map((s) => String(s.name).trim().toLowerCase()));
  const requests = (source.requests || []).filter((r) => inScope.has(String(r.supplier_name || '').trim().toLowerCase())).map((r) => {
    const overdue = r.status !== 'received' && r.deadline && asOf && String(r.deadline).slice(0, 10) < asOf;
    return { ...r, effectiveStatus: overdue && r.status !== 'draft' ? 'overdue' : r.status };
  }).sort((a, b) => REQUEST_ORDER.indexOf(a.effectiveStatus) - REQUEST_ORDER.indexOf(b.effectiveStatus));
  const requestRows = requests.map((r) => ({
    supplier: r.supplier_name, material: r.material_supplied || '', data: (r.required_data || []).join('; '),
    sent: formatDateVi(r.sent_at) || '', deadline: formatDateVi(r.deadline) || '', status: REQUEST_LABELS[r.effectiveStatus] || r.effectiveStatus
  }));
  const unanswered = requests.filter((r) => ['overdue', 'waiting', 'sent'].includes(r.effectiveStatus));

  // ── Ma trận carbon × phụ thuộc ──
  const names = (dep, carbon) => suppliers.filter((s) => band(Number(s.dependency_score)) === dep && band(Number(s.carbon_score)) === carbon).map((s) => s.name).join(', ');
  const matrix = [['high', 'Phụ thuộc cao'], ['medium', 'Phụ thuộc trung bình'], ['low', 'Phụ thuộc thấp']]
    .map(([dep, label]) => ({ dependency: label, low: names(dep, 'low'), medium: names(dep, 'medium'), high: names(dep, 'high') }));

  const high = suppliers.filter((s) => s.priority_band === 'high');
  const single = suppliers.filter((s) => s.single_source);
  const gaps = [
    ...requests.filter((r) => r.effectiveStatus === 'overdue').map((r) => ({ group: `Yêu cầu dữ liệu quá hạn: ${r.supplier_name}`, status: 'Quá hạn', risk: 'Cao',
      action: `Nhắc ${r.supplier_name} gửi dữ liệu đã yêu cầu`, deadline: null })),
    ...single.filter((s) => s.priority_band === 'high').map((s) => ({ group: `Nguồn duy nhất, ưu tiên cao: ${s.name}`, status: 'Phụ thuộc một nguồn', risk: 'Cao',
      action: `Lập kế hoạch dự phòng nguồn cung cho ${s.material ? s.material.charAt(0).toLowerCase() + s.material.slice(1) : s.name}`, deadline: null })),
    ...single.filter((s) => s.priority_band === 'medium').map((s) => ({ group: `Nguồn duy nhất: ${s.name}`, status: 'Phụ thuộc một nguồn', risk: 'Trung bình',
      action: `Đánh giá phương án dự phòng cho phần việc của ${s.name}`, deadline: null })),
    ...missingCarbon.map((s) => ({ group: `Chưa có số liệu carbon: ${s.name}`, status: 'Thiếu', risk: s.priority_band === 'low' ? 'Trung bình' : 'Cao',
      action: `Gửi yêu cầu số liệu carbon cho ${s.name}`, deadline: null })),
    ...bySource('proxy').map((s) => ({ group: `Đang dùng hệ số thay thế: ${s.name}`, status: 'Hệ số thay thế', risk: 'Trung bình',
      action: `Thay hệ số thay thế bằng số liệu do ${s.name} cung cấp`, deadline: null })),
    ...bySource('estimated').map((s) => ({ group: `Đang dùng số ước tính: ${s.name}`, status: 'Ước tính', risk: 'Trung bình',
      action: `Đề nghị ${s.name} cung cấp số liệu phát thải thực tế`, deadline: null })),
    ...(suppliers.some((s) => s.review_status !== 'reviewed') ? [{ group: 'Điểm trọng yếu chưa được chuyên gia rà soát', status: 'Chờ rà soát', risk: 'Trung bình',
      action: 'Nhờ chuyên gia rà soát điểm của các nhà cung cấp ưu tiên cao', deadline: null }] : []),
    ...requests.filter((r) => ['waiting', 'sent'].includes(r.effectiveStatus)).map((r) => ({ group: `Đang chờ phản hồi: ${r.supplier_name}`, status: REQUEST_LABELS[r.effectiveStatus], risk: 'Thấp',
      action: `Theo dõi phản hồi của ${r.supplier_name}${r.deadline ? ` trước ${formatDateVi(r.deadline)}` : ''}`, deadline: null })),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  // Chất lượng dữ liệu của chính số liệu carbon nhà cung cấp (thang hệ thống: L5 cao nhất, L1 thấp nhất).
  const quality = qualityFrom({
    dqlRows: withCarbon.filter((s) => s.carbon.data_quality_level).map((s) => ({ subject_type: 'supplier', subject_reference: s.name,
      data_quality_level: s.carbon.data_quality_level, overall_score: s.carbon.data_quality_score ?? null })),
    // Chỉ số liệu có chứng từ đính kèm thật; chỉ điểm đã được chuyên gia rà soát mới tính là đã xác nhận.
    evidencePct: suppliers.length ? (withCarbon.filter((s) => s.carbon.has_evidence).length / suppliers.length) * 100 : null,
    verifiedPct: suppliers.length ? (suppliers.filter((s) => s.review_status === 'reviewed').length / suppliers.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Nhà cung cấp ưu tiên cao', high.length, 'nhà cung cấp', { status: high.length ? 'risk' : 'ok' }),
    kpi('KPI-02', 'Nhà cung cấp đã chấm điểm', suppliers.length, 'nhà cung cấp'),
    kpi('KPI-03', 'Có số liệu thật từ nhà cung cấp', specificShare, '% phát thải chuỗi cung ứng', { status: specificShare === null ? 'missing' : (specificShare >= 80 ? 'ok' : 'watch'), higherIsWorse: false }),
    kpi('KPI-04', 'Nhà cung cấp chưa có số liệu carbon', missingCarbon.length, 'nhà cung cấp', { status: missingCarbon.length ? 'watch' : 'ok' }),
    kpi('KPI-05', 'Yêu cầu dữ liệu chưa phản hồi', unanswered.length, 'yêu cầu', { status: unanswered.some((r) => r.effectiveStatus === 'overdue') ? 'risk' : (unanswered.length ? 'watch' : 'ok') }),
    kpi('KPI-06', 'Nhà cung cấp là nguồn duy nhất', single.length, 'nhà cung cấp', { status: single.some((s) => s.priority_band === 'high') ? 'risk' : (single.length ? 'watch' : 'ok') })
  ];

  const sheets = [
    sheet('NCC', 'Nhà cung cấp & điểm', 'Điểm carbon, khí hậu, phụ thuộc và điểm tổng theo mô hình trọng số đã duyệt, xếp từ cao xuống thấp.', 'Biết nhà cung cấp nào cần chú ý nhất.', [
      { key: 'reference', header: 'Mã NCC' }, { key: 'supplier', header: 'Nhà cung cấp' }, { key: 'category', header: 'Nhóm' }, { key: 'material', header: 'Cung cấp' },
      { key: 'carbonScore', header: 'Điểm carbon', numFmt: '0.0' }, { key: 'climateScore', header: 'Điểm khí hậu', numFmt: '0.0' },
      { key: 'dependencyScore', header: 'Điểm phụ thuộc', numFmt: '0.0' }, { key: 'weightedScore', header: 'Điểm tổng', numFmt: '0.0' },
      { key: 'band', header: 'Mức ưu tiên' }, { key: 'singleSource', header: 'Nguồn duy nhất' }, { key: 'dependencyPct', header: '% sản xuất phụ thuộc', numFmt: '0.0' },
      { key: 'skus', header: 'Số mã hàng phụ thuộc', numFmt: '0' }, { key: 'hazards', header: 'Hiểm họa khí hậu' }
    ], supplierRows),
    sheet('DOPHU', 'Độ phủ dữ liệu', 'Số liệu carbon của từng nhà cung cấp và nguồn của số liệu.', 'Biết số liệu chuỗi cung ứng tin được đến đâu.', [
      { key: 'supplier', header: 'Nhà cung cấp' }, { key: 'tco2e', header: 'tCO₂e', numFmt: '#,##0.0' }, { key: 'source', header: 'Nguồn số liệu' },
      { key: 'dql', header: 'Mức chất lượng' }, { key: 'sharePct', header: '% tổng đã có', numFmt: '0.0' }
    ], coverageRows),
    sheet('NGUONSL', 'Theo nguồn số liệu', 'Phát thải chuỗi cung ứng gộp theo nguồn số liệu.', 'Biết bao nhiêu phần là số thật của nhà cung cấp.', [
      { key: 'source', header: 'Nguồn số liệu' }, { key: 'suppliers', header: 'Số nhà cung cấp', numFmt: '0' },
      { key: 'tco2e', header: 'tCO₂e', numFmt: '#,##0.0' }, { key: 'sharePct', header: '% tổng đã có', numFmt: '0.0' }
    ], sourceRows),
    sheet('YEUCAU', 'Yêu cầu dữ liệu', 'Yêu cầu dữ liệu đã gửi nhà cung cấp và trạng thái phản hồi.', 'Biết ai chưa phản hồi.', [
      { key: 'supplier', header: 'Nhà cung cấp' }, { key: 'material', header: 'Cung cấp' }, { key: 'data', header: 'Dữ liệu yêu cầu' },
      { key: 'sent', header: 'Ngày gửi' }, { key: 'deadline', header: 'Hạn' }, { key: 'status', header: 'Trạng thái' }
    ], requestRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Mô hình trọng số', value: `${model.model_reference} (bản ${model.revision}, đã duyệt)` },
      { item: 'Trọng số', value: `Carbon ${model.carbon_weight_percent}% · khí hậu ${model.climate_weight_percent}% · phụ thuộc ${model.dependency_weight_percent}%` },
      { item: 'Ngưỡng mức ưu tiên', value: `Trung bình từ ${model.medium_threshold} điểm, cao từ ${model.high_threshold} điểm` },
      { item: 'Lý do chọn trọng số', value: model.rationale || '—' },
      ...(params.supplierGroup ? [{ item: 'Nhóm nhà cung cấp', value: params.supplierGroup }] : [])
    ])
  ];

  const ends = suppliers.map((s) => String(s.period_end || '').slice(0, 10)).filter(Boolean).sort();
  const starts = suppliers.map((s) => String(s.period_start || '').slice(0, 10)).filter(Boolean).sort();
  const periodLabel = periodLabelOf(params.period) || (ends.length ? `${formatDateVi(starts[0])}–${formatDateVi(ends[ends.length - 1])}` : '');
  return {
    meta: {
      code: 'BC-11', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `Mô hình ${model.model_reference} (bản ${model.revision})${params.supplierGroup ? ` · nhóm ${params.supplierGroup}` : ''}`,
      periodLabel, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { band: `Mức ưu tiên theo điểm tổng: trung bình từ ${model.medium_threshold}, cao từ ${model.high_threshold}.`, coverage: 'Chỉ số liệu do nhà cung cấp gửi mới tính là số thật.' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never },
    glossary: [...GLOSSARY, { term: 'Mức độ trọng yếu', meaning: 'Điểm tổng hợp từ carbon, rủi ro khí hậu và mức phụ thuộc của sản xuất vào nhà cung cấp.' }],
    special: { matrix, ranking: supplierRows.slice(0, 8).map((r) => ({ supplier: r.supplier, band: r.band, weightedScore: r.weightedScore, dependencyPct: r.dependencyPct, singleSource: r.singleSource, hazards: r.hazards })) }
  };
}

module.exports = { build, gate, periodLabelOf };
