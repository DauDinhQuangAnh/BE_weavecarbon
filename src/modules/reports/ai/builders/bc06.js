const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const INSTRUMENT_LABELS = { authority_quota: 'Hạn ngạch do cơ quan phân bổ', transfer_reference: 'Hạn ngạch nhận chuyển (tham chiếu)', internal_budget: 'Ngân sách nội bộ', credit_reference: 'Tín chỉ tham chiếu' };
const RECORD_LABELS = { evidence_confirmed: 'Đã có chứng từ xác nhận', draft_reference: 'Bản nháp tham chiếu' };
const SCENARIO_LABELS = { baseline: 'Cơ sở', planned: 'Theo kế hoạch', conservative: 'Thận trọng', stress: 'Bất lợi' };
const STATUS_LABELS = { proposed: 'Đề xuất', approved_internal: 'Đã duyệt nội bộ', in_progress: 'Đang thực hiện', completed: 'Hoàn thành', cancelled: 'Đã hủy' };
const BLOCKERS = {
  POSITION_INVENTORY_NOT_READY: ['Bản kiểm kê chưa sẵn sàng cho vị thế', 'Hoàn tất bản kiểm kê của cơ sở trước khi lập vị thế', 'Cao'],
  POSITION_INVENTORY_REVIEW_REQUIRED: ['Bản kiểm kê chưa được duyệt nội bộ', 'Duyệt nội bộ bản kiểm kê gắn với vị thế hạn ngạch', 'Cao'],
  POSITION_REPORTING_YEAR_MISMATCH: ['Năm của bản kiểm kê khác năm vị thế', 'Lập lại vị thế với bản kiểm kê đúng năm', 'Cao'],
  POSITION_FACILITY_ACTIVITY_REQUIRED: ['Cơ sở chưa có dữ liệu hoạt động trong bản kiểm kê', 'Gắn hóa đơn nhiên liệu, điện với cơ sở trong bản kiểm kê', 'Cao'],
  POSITION_ALLOCATION_REQUIRED: ['Chưa có bản ghi phân bổ', 'Nhập bản ghi phân bổ hạn ngạch của năm', 'Cao'],
  POSITION_AUTHORITY_QUOTA_REQUIRED: ['Chưa có hạn ngạch do cơ quan phân bổ', 'Nhập hạn ngạch theo quyết định phân bổ của cơ quan có thẩm quyền', 'Cao'],
  POSITION_SCENARIO_EVIDENCE_REQUIRED: ['Kịch bản giảm phát thải chưa có chứng từ', 'Gắn chứng từ cho các kịch bản dùng trong vị thế', 'Trung bình']
};
const AUTHORITY = new Set(['authority_quota', 'transfer_reference']);
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };

function gate(source) {
  if (!source.position) {
    return { ok: false, code: 'AI_REPORT_NO_ALLOWANCE', message: 'Chưa có vị thế hạn ngạch cho năm này. Hãy nhập phân bổ hạn ngạch và lập vị thế ở trang Giảm phát thải, hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

const monthVi = (ym) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;

function build(source, params) {
  const definition = getDefinition('BC-06');
  const year = Number(params.reportingYear || source.reportingYear);
  const position = source.position;
  const allocations = source.allocations || [];
  const authority = allocations.filter((a) => AUTHORITY.has(a.instrument_type)).reduce((t, a) => t + (num(a.quantity_tco2e) || 0), 0);
  const credits = allocations.filter((a) => a.instrument_type === 'credit_reference').reduce((t, a) => t + (num(a.quantity_tco2e) || 0), 0);
  const internal = allocations.filter((a) => a.instrument_type === 'internal_budget').reduce((t, a) => t + (num(a.quantity_tco2e) || 0), 0);
  // Tín chỉ chưa xác nhận: còn bản nháp, chưa có chứng từ hoặc khác năm báo cáo — vẫn trừ vào vị thế nhưng phải nêu rõ.
  const unconfirmed = allocations.filter((a) => a.instrument_type === 'credit_reference'
    && (a.record_status === 'draft_reference' || !a.has_evidence || (a.vintage_year && Number(a.vintage_year) !== year)));
  const unconfirmedCredits = unconfirmed.reduce((t, a) => t + (num(a.quantity_tco2e) || 0), 0);
  const hasAuthority = authority > 0;
  const gross = num(position.gross_emissions_tco2e) || 0;
  const scenarios = source.scenarios || [];
  const plannedReduction = scenarios.filter((s) => s.scenario_type === 'planned').reduce((t, s) => t + (num(s.expected_reduction_tco2e) || 0), 0);

  // ── Theo tháng ──
  const monthly = [...(source.monthly || [])].filter((m) => String(m.month).startsWith(String(year))).sort((a, b) => a.month.localeCompare(b.month));
  const lastMonth = monthly.length ? Number(monthly[monthly.length - 1].month.slice(5, 7)) : 0;
  let cumulative = 0;
  const monthRows = monthly.map((m) => {
    cumulative += num(m.tco2e) || 0;
    const index = Number(m.month.slice(5, 7));
    return { month: monthVi(m.month), tco2e: num(m.tco2e), cumulative: round(cumulative, 4), quotaLine: hasAuthority ? round((authority * index) / 12, 4) : null,
      overLine: hasAuthority && cumulative > (authority * index) / 12 ? 'Vượt' : '' };
  });
  const monthlyTotal = round(cumulative + (num(source.unknownMonthTco2e) || 0), 4);
  const missingMonths = Array.from({ length: lastMonth }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((ym) => !monthly.some((m) => m.month === ym));

  // ── Dự phóng ──
  const runRate = lastMonth ? round((monthlyTotal / lastMonth) * 12, 4) : null;
  const gapRunRate = hasAuthority && runRate !== null ? round(runRate - authority - credits, 4) : null;
  const gapWithPlan = gapRunRate === null ? null : round(gapRunRate - plannedReduction, 4);
  const usedPct = hasAuthority ? round((gross / authority) * 100, 1) : null;
  const projectionRows = [
    { item: 'Phát thải đã kiểm kê (Scope 1 + 2)', value: gross, unit: 'tCO₂e', note: source.inventory ? `Bản kiểm kê ${source.inventory.inventory_reference}` : '' },
    { item: 'Số tháng có dữ liệu', value: lastMonth - missingMonths.length, unit: 'tháng', note: lastMonth ? `Đến tháng ${String(lastMonth).padStart(2, '0')}/${year}` : 'Chưa có dữ liệu theo tháng' },
    { item: 'Dự phóng cả năm nếu giữ tốc độ', value: runRate, unit: 'tCO₂e', note: 'Lũy kế ÷ số tháng × 12' },
    { item: 'Hạn ngạch được phân bổ', value: hasAuthority ? round(authority, 4) : null, unit: 'tCO₂e', note: '' },
    { item: 'Tín chỉ tham chiếu', value: round(credits, 4), unit: 'tCO₂e', note: 'Chỉ tham chiếu nội bộ' },
    { item: 'Ngân sách nội bộ', value: round(internal, 4), unit: 'tCO₂e', note: 'Không tính vào vị thế' },
    { item: 'Giảm dự kiến theo kịch bản', value: round(plannedReduction, 4), unit: 'tCO₂e', note: 'Kịch bản "theo kế hoạch" gắn với vị thế' },
    { item: 'Thiếu (+) / thừa (−) nếu giữ tốc độ', value: gapRunRate, unit: 'tCO₂e', note: 'Dự phóng − hạn ngạch − tín chỉ' },
    { item: 'Thiếu (+) / thừa (−) nếu đạt giảm dự kiến', value: gapWithPlan, unit: 'tCO₂e', note: 'Như trên, trừ thêm giảm dự kiến' },
    ...(unconfirmedCredits > 0 ? [
      { item: 'Tín chỉ chưa xác nhận (nháp / chưa có chứng từ / khác năm)', value: round(unconfirmedCredits, 4), unit: 'tCO₂e', note: unconfirmed.map((a) => a.allocation_reference).join(', ') },
      { item: 'Thiếu (+) / thừa (−) nếu giữ tốc độ, không tính tín chỉ chưa xác nhận', value: gapRunRate === null ? null : round(gapRunRate + unconfirmedCredits, 4), unit: 'tCO₂e', note: 'Dự phóng − hạn ngạch − tín chỉ đã xác nhận' },
      { item: 'Thiếu (+) / thừa (−) nếu đạt giảm dự kiến, không tính tín chỉ chưa xác nhận', value: gapWithPlan === null ? null : round(gapWithPlan + unconfirmedCredits, 4), unit: 'tCO₂e', note: 'Như trên, trừ thêm giảm dự kiến' }
    ] : []),
    { item: 'Vị thế đã lập (theo dịch vụ, chưa quy cả năm)', value: num(position.projected_position_tco2e), unit: 'tCO₂e', note: `Lập ngày ${formatDateVi(position.created_at)}` }
  ];

  const allocationRows = allocations.map((a) => ({
    reference: a.allocation_reference, instrument: INSTRUMENT_LABELS[a.instrument_type] || a.instrument_type, status: RECORD_LABELS[a.record_status] || a.record_status,
    quantity: num(a.quantity_tco2e), vintage: a.vintage_year ? String(a.vintage_year) : '', externalReference: a.external_reference || '', evidence: a.has_evidence ? 'Có' : 'Chưa có'
  }));
  const scenarioRows = scenarios.map((s) => ({
    initiative: s.initiative_reference, title: s.initiative_title || '', status: STATUS_LABELS[s.lifecycle_status] || s.lifecycle_status || '',
    scenario: s.scenario_reference, type: SCENARIO_LABELS[s.scenario_type] || s.scenario_type, reduction: num(s.expected_reduction_tco2e), evidenceCount: num(s.evidence_count) ?? 0
  }));

  const draftAllocations = allocations.filter((a) => a.record_status !== 'evidence_confirmed');
  const blockers = (Array.isArray(position.blockers) ? position.blockers : [])
    .filter((b) => b !== 'POSITION_ALLOCATION_EVIDENCE_REQUIRED' || !draftAllocations.length)
    .filter((b) => b !== 'POSITION_AUTHORITY_QUOTA_REQUIRED');
  const gaps = [
    ...(!hasAuthority ? [{ group: BLOCKERS.POSITION_AUTHORITY_QUOTA_REQUIRED[0], status: 'Thiếu', risk: 'Cao', action: BLOCKERS.POSITION_AUTHORITY_QUOTA_REQUIRED[1], deadline: null }] : []),
    ...draftAllocations.map((a) => ({ group: `${a.allocation_reference}: phân bổ chưa có chứng từ xác nhận`, status: RECORD_LABELS[a.record_status] || a.record_status,
      risk: AUTHORITY.has(a.instrument_type) ? 'Cao' : 'Trung bình', action: `Tải chứng từ và số tham chiếu cho bản ghi ${a.allocation_reference}`, deadline: null })),
    ...blockers.map((code) => {
      const [group, action, risk] = BLOCKERS[code] || ['Điểm cần kiểm tra của vị thế hạn ngạch', `Xử lý điểm chặn của vị thế (mã ${code})`, 'Trung bình'];
      return { group, status: 'Cần xử lý', risk, action, deadline: null };
    }),
    ...missingMonths.map((ym) => ({ group: `Thiếu dữ liệu tháng ${monthVi(ym)}`, status: 'Thiếu', risk: 'Trung bình', action: `Nhập hóa đơn nhiên liệu, điện tháng ${monthVi(ym)} cho cơ sở`, deadline: null })),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: allocations.length ? (allocations.filter((a) => a.has_evidence).length / allocations.length) * 100 : null,
    verifiedPct: allocations.length ? (allocations.filter((a) => a.record_status === 'evidence_confirmed').length / allocations.length) * 100 : null,
    gaps
  });

  const posStatus = (v) => (v === null ? 'missing' : (v > 0 ? 'risk' : 'ok'));
  const kpis = [
    kpi('KPI-01', 'Đã dùng hạn ngạch', usedPct, '% hạn ngạch', { status: usedPct === null ? 'missing' : (usedPct > 100 ? 'risk' : (usedPct >= 80 ? 'watch' : 'ok')) }),
    kpi('KPI-02', 'Phát thải đã kiểm kê (Scope 1 + 2)', gross, 'tCO₂e', { status: 'ok' }),
    kpi('KPI-03', 'Hạn ngạch được phân bổ', hasAuthority ? authority : null, 'tCO₂e', { status: hasAuthority ? 'ok' : 'missing' }),
    kpi('KPI-04', 'Dự phóng cả năm nếu giữ tốc độ', runRate, 'tCO₂e', { status: runRate === null ? 'missing' : 'ok' }),
    kpi('KPI-05', 'Thiếu (+) / thừa (−) nếu giữ tốc độ', gapRunRate, 'tCO₂e', { status: posStatus(gapRunRate) }),
    kpi('KPI-06', 'Thiếu (+) / thừa (−) nếu đạt giảm dự kiến', gapWithPlan, 'tCO₂e', { status: posStatus(gapWithPlan) })
  ];

  const sheets = [
    sheet('VITHE', 'Vị thế hạn ngạch', 'Các bản ghi phân bổ hạn ngạch, ngân sách nội bộ và tín chỉ tham chiếu của năm.', 'Biết cơ sở được phân bổ bao nhiêu và đã có chứng từ chưa.', [
      { key: 'reference', header: 'Mã bản ghi' }, { key: 'instrument', header: 'Loại' }, { key: 'status', header: 'Trạng thái' }, { key: 'quantity', header: 'Số lượng (tCO₂e)', numFmt: '#,##0.0' },
      { key: 'vintage', header: 'Năm' }, { key: 'externalReference', header: 'Tham chiếu' }, { key: 'evidence', header: 'Chứng từ' }
    ], allocationRows),
    sheet('THANG', 'Phát thải theo tháng', 'Phát thải từng tháng, lũy kế và đường hạn ngạch chia đều theo tháng.', 'Xem tốc độ dùng hạn ngạch.', [
      { key: 'month', header: 'Tháng' }, { key: 'tco2e', header: 'Phát thải (tCO₂e)', numFmt: '#,##0.0' }, { key: 'cumulative', header: 'Lũy kế (tCO₂e)', numFmt: '#,##0.0' },
      { key: 'quotaLine', header: 'Hạn ngạch chia đều (tCO₂e)', numFmt: '#,##0.0' }, { key: 'overLine', header: 'So với đường hạn ngạch' }
    ], monthRows),
    sheet('DUPHONG', 'Dự phóng cuối kỳ', 'Dự phóng cả năm theo tốc độ hiện tại và mức thiếu / thừa so với hạn ngạch.', 'Biết cuối năm có thể thừa hay thiếu.', [
      { key: 'item', header: 'Chỉ tiêu' }, { key: 'value', header: 'Giá trị', numFmt: '#,##0.0' }, { key: 'unit', header: 'Đơn vị' }, { key: 'note', header: 'Ghi chú' }
    ], projectionRows),
    sheet('SANGKIEN', 'Sáng kiến ảnh hưởng', 'Các kịch bản giảm phát thải gắn với vị thế hạn ngạch.', 'Biết sáng kiến nào ảnh hưởng tới kết quả.', [
      { key: 'initiative', header: 'Sáng kiến' }, { key: 'title', header: 'Tên' }, { key: 'status', header: 'Trạng thái' }, { key: 'scenario', header: 'Kịch bản' },
      { key: 'type', header: 'Loại' }, { key: 'reduction', header: 'Giảm dự kiến (tCO₂e)', numFmt: '#,##0.0' }, { key: 'evidenceCount', header: 'Số chứng từ', numFmt: '0' }
    ], scenarioRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Cơ sở', value: source.facility?.name || '' },
      { item: 'Bản kiểm kê', value: source.inventory ? `${source.inventory.inventory_reference} (${formatDateVi(source.inventory.reporting_period_start)}–${formatDateVi(source.inventory.reporting_period_end)})` : 'Không rõ' },
      { item: 'Vị thế hạn ngạch', value: `Lập ngày ${formatDateVi(position.created_at)} — ${position.readiness_status === 'ready_for_internal_review' ? 'sẵn sàng rà soát nội bộ' : 'còn thiếu thông tin'}` }
    ])
  ];

  return {
    meta: { code: 'BC-06', title: definition.title, companyName: source.company?.name || '', subjectLabel: source.facility?.name || 'Cơ sở', periodLabel: `Năm ${year}`, previousPeriodLabel: null, isSample: Boolean(source.isSample) },
    kpis,
    sheets,
    quality,
    rules: {
      position: 'Dương = thiếu hạn ngạch, âm = thừa. Hạn ngạch và tín chỉ không trừ vào phát thải đã kiểm kê.',
      usage: 'Đã dùng ≥ 80% hạn ngạch: cần chú ý; > 100%: rủi ro.'
    },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never },
    glossary: [...GLOSSARY,
      { term: 'Hạn ngạch', meaning: 'Lượng phát thải tối đa cơ quan có thẩm quyền phân bổ cho cơ sở trong năm.' },
      { term: 'Dự phóng giữ tốc độ', meaning: 'Ước tính phát thải cả năm nếu các tháng còn lại phát thải như trung bình các tháng đã qua.' }],
    special: { months: monthRows, scenarios: scenarioRows }
  };
}

module.exports = { build, gate };
