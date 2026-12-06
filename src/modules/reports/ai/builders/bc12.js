const { getDefinition } = require('../definitions');
const { GLOSSARY, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet } = require('./common');

const HAZARDS = ['heat', 'drought', 'extreme_rainfall'];
const HAZARD_LABELS = { heat: 'Nắng nóng', drought: 'Hạn hán', extreme_rainfall: 'Mưa cực đoan' };
const BAND_LABELS = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const BAND_RANK = { high: 0, medium: 1, low: 2 };
const KIND_LABELS = { facility: 'Cơ sở', supplier: 'Nhà cung cấp' };
const SOURCE_LABELS = { ERA5_LAND: 'ERA5-Land (quan trắc tái phân tích)', CMIP6: 'CMIP6 (dự phóng)', OTHER: 'Nguồn khác' };
const SCENARIO_LABELS = { historical: 'Quan trắc', projection: 'Dự phóng' };
const SUBJECT_LABELS = { all: 'cơ sở và nhà cung cấp', facilities: 'chỉ cơ sở', suppliers: 'chỉ nhà cung cấp' };
const NOTE = 'Sàng lọc ban đầu — cần chuyên gia rà soát';
const HIGH_DEPENDENCY = 50;
const COARSE_METERS = 1000;
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };

const year = (d) => String(d || '').slice(0, 4);
const lowerFirst = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;

function gate(source, params = {}) {
  const any = (source.locations || []).some((l) => (l.assessments || []).length);
  if (!any) {
    const kind = (params.scenarioKind || 'historical') === 'projection' ? 'dự phóng' : 'quan trắc (lịch sử)';
    return { ok: false, code: 'AI_REPORT_NO_CLIMATE_ASSESSMENT',
      message: `Chưa có địa điểm nào được đánh giá rủi ro khí hậu theo kịch bản ${kind}. Hãy đánh giá trong mục Rủi ro khí hậu, chọn loại kịch bản khác hoặc dùng dữ liệu mẫu.` };
  }
  return { ok: true };
}

function build(source, params) {
  const definition = getDefinition('BC-12');
  const withReferences = (params.scenarioKind || 'historical') === 'projection' ? definition
    : { ...definition, references: definition.references.filter((r) => !/CMIP6/.test(r)) };
  const subjects = params.subjects || 'all';
  const locations = (source.locations || []).filter((l) => (l.assessments || []).length);
  const entries = locations.flatMap((l) => l.assessments.map((a) => ({ l, a, score: Number(a.exposure_rating) * Number(a.vulnerability_rating) })));

  const hazardRows = entries.map(({ l, a }) => ({
    location: l.name, kind: KIND_LABELS[l.kind], hazard: HAZARD_LABELS[a.hazard_type], metric: a.hazard_metric || '', value: a.metric_value === null || a.metric_value === undefined ? null : Number(a.metric_value),
    unit: a.metric_unit || '', horizon: `${year(a.horizon_start)}–${year(a.horizon_end)}`, scenario: a.scenario_name || a.scenario_reference || '', band: BAND_LABELS[a.priority_band]
  }));
  const exposureRows = entries.map(({ l, a, score }) => ({
    location: l.name, hazard: HAZARD_LABELS[a.hazard_type], exposure: Number(a.exposure_rating), vulnerability: Number(a.vulnerability_rating), score,
    dependencyPct: l.dependencyPct === null || l.dependencyPct === undefined ? null : round(Number(l.dependencyPct), 1), rationale: a.rating_rationale || ''
  }));

  // Danh sách ưu tiên: mỗi địa điểm lấy hiểm họa nặng nhất; xếp theo mức → phơi nhiễm × dễ tổn thương → mức phụ thuộc.
  const worst = locations.map((l) => {
    const top = l.assessments.map((a) => ({ a, score: Number(a.exposure_rating) * Number(a.vulnerability_rating) }))
      .sort((x, y) => (BAND_RANK[x.a.priority_band] - BAND_RANK[y.a.priority_band]) || (y.score - x.score))[0];
    return { l, a: top.a, score: top.score, dep: Number(l.dependencyPct) || 0 };
  }).sort((x, y) => (BAND_RANK[x.a.priority_band] - BAND_RANK[y.a.priority_band]) || (y.score - x.score) || (y.dep - x.dep));
  const priorityRows = worst.map((w, i) => ({
    rank: i + 1, location: w.l.name, kind: KIND_LABELS[w.l.kind], hazard: HAZARD_LABELS[w.a.hazard_type], band: BAND_LABELS[w.a.priority_band], score: w.score,
    dependencyPct: w.l.dependencyPct === null || w.l.dependencyPct === undefined ? null : round(Number(w.l.dependencyPct), 1), note: NOTE
  }));

  const heatmap = locations.map((l) => {
    const cell = (h) => { const a = l.assessments.find((x) => x.hazard_type === h); return a ? BAND_LABELS[a.priority_band] : '—'; };
    return { location: l.name, kind: KIND_LABELS[l.kind], heat: cell('heat'), drought: cell('drought'), extreme_rainfall: cell('extreme_rainfall') };
  });

  // Nguồn dữ liệu: gộp theo nguồn, bộ dữ liệu, phiên bản, độ phân giải, kịch bản.
  const sourceMap = new Map();
  for (const { a } of entries) {
    const key = [a.source_kind, a.dataset_identifier, a.dataset_version, a.spatial_resolution, a.temporal_resolution, a.scenario_name || a.scenario_reference].join('|');
    const row = sourceMap.get(key) || { source: SOURCE_LABELS[a.source_kind] || 'Nguồn khác', dataset: a.dataset_identifier || '', version: a.dataset_version || '',
      spatial: a.spatial_resolution || '', temporal: a.temporal_resolution || '', scenario: a.scenario_name || a.scenario_reference || '', assessments: 0, notes: new Set() };
    row.assessments += 1;
    if (a.uncertainty_notes) row.notes.add(a.uncertainty_notes);
    sourceMap.set(key, row);
  }
  const sourceRows = [...sourceMap.values()].map(({ notes, ...r }) => ({ ...r, uncertainty: [...notes].join(' ') }));

  const highLocations = worst.filter((w) => w.a.priority_band === 'high');
  const highDependent = highLocations.filter((w) => w.dep >= HIGH_DEPENDENCY);
  const missingPairs = locations.flatMap((l) => HAZARDS.filter((h) => !l.assessments.some((a) => a.hazard_type === h)).map((h) => ({ l, h })));
  const coarse = locations.filter((l) => Number(l.precision_meters) > COARSE_METERS);
  const needReview = entries.filter(({ a }) => a.screening_status !== 'reviewed');
  const plan = (w) => (w.l.kind === 'supplier'
    ? `Trao đổi với ${w.l.name} về kế hoạch ứng phó ${lowerFirst(HAZARD_LABELS[w.a.hazard_type])}`
    : `Lập kế hoạch ứng phó ${lowerFirst(HAZARD_LABELS[w.a.hazard_type])} cho ${w.l.name}`);
  const gaps = [
    ...highDependent.map((w) => ({ group: `Rủi ro cao, phụ thuộc lớn: ${w.l.name}`, status: `${HAZARD_LABELS[w.a.hazard_type]} mức cao`, risk: 'Cao', action: plan(w), deadline: null })),
    ...highLocations.filter((w) => w.dep < HIGH_DEPENDENCY).map((w) => ({ group: `Rủi ro cao: ${w.l.name}`, status: `${HAZARD_LABELS[w.a.hazard_type]} mức cao`, risk: 'Trung bình',
      action: `Rà soát biện pháp phòng ${lowerFirst(HAZARD_LABELS[w.a.hazard_type])} tại ${w.l.name}`, deadline: null })),
    ...missingPairs.map(({ l, h }) => ({ group: `Chưa đánh giá ${lowerFirst(HAZARD_LABELS[h])}: ${l.name}`, status: 'Thiếu', risk: 'Trung bình',
      action: `Bổ sung đánh giá ${lowerFirst(HAZARD_LABELS[h])} cho ${l.name}`, deadline: null })),
    ...(needReview.length ? [{ group: 'Kết quả chưa được chuyên gia rà soát', status: 'Chờ rà soát', risk: 'Trung bình', action: 'Nhờ chuyên gia khí hậu rà soát các địa điểm mức cao', deadline: null }] : []),
    ...coarse.map((l) => ({ group: `Vị trí chưa chính xác: ${l.name}`, status: 'Tọa độ thô', risk: 'Thấp', action: `Cập nhật tọa độ chính xác cho ${l.name}`, deadline: null })),
    { group: 'Chưa sàng lọc ngập và bão', status: 'Ngoài phạm vi dữ liệu', risk: 'Thấp', action: 'Bổ sung sàng lọc ngập và bão khi hệ thống có dữ liệu', deadline: null },
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  const totalPairs = locations.length * HAZARDS.length;
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    // Đánh giá khí hậu chưa có chứng từ đính kèm: để trống, không lấy độ phủ cặp địa điểm × hiểm họa thay cho chứng từ.
    evidencePct: null,
    verifiedPct: entries.length ? ((entries.length - needReview.length) / entries.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Địa điểm rủi ro mức cao', highLocations.length, 'địa điểm', { status: highLocations.length ? 'risk' : 'ok' }),
    kpi('KPI-02', 'Địa điểm đã đánh giá', locations.length, 'địa điểm'),
    kpi('KPI-03', 'Đánh giá cần chuyên gia rà soát', needReview.length, 'đánh giá', { status: needReview.length ? 'watch' : 'ok' }),
    kpi('KPI-04', 'Rủi ro cao và phụ thuộc lớn', highDependent.length, 'địa điểm', { status: highDependent.length ? 'risk' : 'ok' }),
    kpi('KPI-05', 'Hiểm họa chưa đánh giá', missingPairs.length, `/${totalPairs} cặp địa điểm × hiểm họa chưa đánh giá`, { status: missingPairs.length ? 'watch' : 'ok' }),
    kpi('KPI-06', 'Địa điểm có tọa độ thô', coarse.length, 'địa điểm', { status: coarse.length ? 'watch' : 'ok' })
  ];

  const sheets = [
    sheet('DIADIEM', 'Địa điểm & hiểm họa', 'Chỉ số hiểm họa của từng địa điểm theo kịch bản đã chọn.', 'Biết mỗi địa điểm gặp hiểm họa gì, mức nào.', [
      { key: 'location', header: 'Địa điểm' }, { key: 'kind', header: 'Loại' }, { key: 'hazard', header: 'Hiểm họa' }, { key: 'metric', header: 'Chỉ số' },
      { key: 'value', header: 'Giá trị', numFmt: '#,##0.##' }, { key: 'unit', header: 'Đơn vị' }, { key: 'horizon', header: 'Giai đoạn' }, { key: 'band', header: 'Mức ưu tiên' }
    ], hazardRows),
    sheet('PHOINHIEM', 'Mức phơi nhiễm', 'Mức phơi nhiễm và dễ tổn thương (1–5) do doanh nghiệp chấm, kèm lý do và mức phụ thuộc vào địa điểm.', 'Hiểu vì sao một địa điểm được xếp mức đó.', [
      { key: 'location', header: 'Địa điểm' }, { key: 'hazard', header: 'Hiểm họa' }, { key: 'exposure', header: 'Phơi nhiễm (1–5)', numFmt: '0' },
      { key: 'vulnerability', header: 'Dễ tổn thương (1–5)', numFmt: '0' }, { key: 'score', header: 'Phơi nhiễm × tổn thương', numFmt: '0' },
      { key: 'dependencyPct', header: '% sản xuất phụ thuộc', numFmt: '0.0' }, { key: 'rationale', header: 'Lý do chấm' }
    ], exposureRows),
    sheet('UUTIEN', 'Danh sách ưu tiên', 'Mỗi địa điểm với hiểm họa nặng nhất, xếp theo mức ưu tiên, phơi nhiễm × tổn thương rồi mức phụ thuộc.', 'Biết nên xử lý địa điểm nào trước.', [
      { key: 'rank', header: 'Thứ tự', numFmt: '0' }, { key: 'location', header: 'Địa điểm' }, { key: 'kind', header: 'Loại' }, { key: 'hazard', header: 'Hiểm họa nặng nhất' },
      { key: 'band', header: 'Mức ưu tiên' }, { key: 'score', header: 'Phơi nhiễm × tổn thương', numFmt: '0' }, { key: 'dependencyPct', header: '% sản xuất phụ thuộc', numFmt: '0.0' },
      { key: 'note', header: 'Ghi chú' }
    ], priorityRows),
    sheet('NGUON', 'Nguồn & mô hình', 'Bộ dữ liệu khí hậu, phiên bản, độ phân giải và ghi chú về độ không chắc chắn.', 'Biết đánh giá chắc chắn đến đâu.', [
      { key: 'source', header: 'Nguồn' }, { key: 'dataset', header: 'Bộ dữ liệu' }, { key: 'version', header: 'Phiên bản' }, { key: 'spatial', header: 'Độ phân giải không gian' },
      { key: 'temporal', header: 'Độ phân giải thời gian' }, { key: 'scenario', header: 'Kịch bản' }, { key: 'assessments', header: 'Số đánh giá', numFmt: '0' },
      { key: 'uncertainty', header: 'Độ không chắc chắn' }
    ], sourceRows),
    gapSheet(gaps),
    // CMIP6 chỉ là khung tham chiếu khi báo cáo chạy kịch bản dự phóng.
    methodSheet(withReferences, [
      { item: 'Loại kịch bản', value: SCENARIO_LABELS[params.scenarioKind || 'historical'] },
      { item: 'Phạm vi địa điểm', value: SUBJECT_LABELS[subjects] },
      { item: 'Mức ưu tiên', value: 'Do doanh nghiệp chấm từ phơi nhiễm và dễ tổn thương; chưa có chuyên gia duyệt.' },
      { item: 'Phụ thuộc lớn', value: `Từ ${HIGH_DEPENDENCY}% sản xuất trở lên` },
      { item: 'Tọa độ thô', value: `Sai số vị trí trên ${COARSE_METERS} m` }
    ])
  ];

  const starts = entries.map(({ a }) => year(a.horizon_start)).filter(Boolean).sort();
  const ends = entries.map(({ a }) => year(a.horizon_end)).filter(Boolean).sort();
  return {
    meta: {
      code: 'BC-12', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `${locations.length} địa điểm · ${SUBJECT_LABELS[subjects]}`,
      periodLabel: `${SCENARIO_LABELS[params.scenarioKind || 'historical']} ${starts[0]}–${ends[ends.length - 1]}`, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { label: `Mọi kết quả: ${lowerFirst(NOTE)}.`, money: 'Không có con số thiệt hại bằng tiền.' },
    context: { references: withReferences.references, scopeNotes: definition.scopeNotes, never: definition.never },
    glossary: [...GLOSSARY, { term: 'Phơi nhiễm', meaning: 'Mức địa điểm chịu tác động của hiểm họa (1–5).' }, { term: 'Dễ tổn thương', meaning: 'Mức hoạt động tại địa điểm bị ảnh hưởng khi hiểm họa xảy ra (1–5).' }],
    special: { heatmap, priority: priorityRows.slice(0, 8).map(({ note, ...r }) => r) }
  };
}

module.exports = { build, gate };
