const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const STATUS_LABELS = { proposed: 'Đề xuất', approved_internal: 'Đã duyệt nội bộ', in_progress: 'Đang thực hiện', completed: 'Hoàn thành', cancelled: 'Đã hủy' };
const SCENARIO_LABELS = { baseline: 'Cơ sở', planned: 'Theo kế hoạch', conservative: 'Thận trọng', stress: 'Bất lợi' };
const ROLE_LABELS = { baseline: 'Số liệu cơ sở', methodology: 'Phương pháp', approval: 'Phê duyệt', implementation: 'Triển khai', monitoring: 'Giám sát', verification: 'Xác minh' };
const PROOF_ROLES = new Set(['monitoring', 'verification']);
const RUNNING = new Set(['in_progress']);
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };

function gate(source) {
  if (!Array.isArray(source.initiatives) || !source.initiatives.length) {
    return { ok: false, code: 'AI_REPORT_NO_INITIATIVE', message: 'Chưa có sáng kiến giảm phát thải nào. Hãy thêm sáng kiến ở trang Giảm phát thải hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

const sortByRisk = (gaps) => gaps.map((g, i) => ({ g, i }))
  .sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);

function build(source) {
  const definition = getDefinition('BC-07');
  const asOf = String(source.asOf || '').slice(0, 10);
  const initiatives = source.initiatives || [];
  const scenarios = source.scenarios || [];
  const active = initiatives.filter((i) => i.lifecycle_status !== 'cancelled');
  const planned = scenarios.filter((s) => s.scenario_type === 'planned' && active.some((i) => i.initiative_reference === s.initiative_reference));
  const plannedOf = (ref) => planned.filter((s) => s.initiative_reference === ref).reduce((t, s) => t + (num(s.expected_reduction_tco2e) || 0), 0);
  const proven = (i) => i.lifecycle_status === 'completed' && (i.evidence_roles || []).some((r) => PROOF_ROLES.has(r));
  const late = (i) => !['completed', 'cancelled'].includes(i.lifecycle_status) && i.planned_end && asOf && String(i.planned_end).slice(0, 10) < asOf;

  const target = round(active.reduce((t, i) => t + (num(i.target_reduction_tco2e) || 0), 0), 4);
  const plannedTotal = round(planned.reduce((t, s) => t + (num(s.expected_reduction_tco2e) || 0), 0), 4);
  const achieved = round(active.filter(proven).reduce((t, i) => t + plannedOf(i.initiative_reference), 0), 4);
  const progressPct = target ? round((achieved / target) * 100, 1) : null;
  const plannedPct = target ? round((plannedTotal / target) * 100, 1) : null;
  const shortfall = round(Math.max(0, target - plannedTotal), 4);
  const unproven = round(plannedTotal - achieved, 4);
  const running = active.filter((i) => RUNNING.has(i.lifecycle_status)).length;
  const lateList = active.filter(late);

  const initiativeRows = initiatives.map((i) => {
    const hasPlan = planned.some((s) => s.initiative_reference === i.initiative_reference);
    return {
      reference: i.initiative_reference, title: i.title, facility: i.facility_name || '', owner: i.owner_name || '',
      status: STATUS_LABELS[i.lifecycle_status] || i.lifecycle_status, start: formatDateVi(i.planned_start), end: formatDateVi(i.planned_end),
      target: num(i.target_reduction_tco2e), planned: hasPlan ? round(plannedOf(i.initiative_reference), 4) : null,
      achieved: proven(i) ? round(plannedOf(i.initiative_reference), 4) : null,
      evidence: (i.evidence_roles || []).map((r) => ROLE_LABELS[r] || r).join(', '), late: late(i) ? 'Trễ hạn' : ''
    };
  });
  const scenarioRows = scenarios.map((s) => ({
    initiative: s.initiative_reference, reference: s.scenario_reference, type: SCENARIO_LABELS[s.scenario_type] || s.scenario_type,
    period: `${formatDateVi(s.period_start)}–${formatDateVi(s.period_end)}`, baseline: num(s.baseline_emissions_tco2e),
    projected: num(s.projected_emissions_tco2e), reduction: num(s.expected_reduction_tco2e), evidenceCount: num(s.evidence_count) ?? 0,
    counted: s.scenario_type === 'planned' && planned.includes(s) ? 'Có' : 'Không (tham khảo)'
  }));
  const baselineSum = round(planned.reduce((t, s) => t + (num(s.baseline_emissions_tco2e) || 0), 0), 4);
  const projectedSum = round(planned.reduce((t, s) => t + (num(s.projected_emissions_tco2e) || 0), 0), 4);
  const targetRows = [
    { item: 'Mục tiêu giảm', value: target, unit: 'tCO₂e', note: `${active.length} sáng kiến còn hiệu lực` },
    { item: 'Giảm dự kiến theo kịch bản', value: plannedTotal, unit: 'tCO₂e', note: 'Kịch bản "theo kế hoạch"' },
    { item: 'Đã hoàn thành, có bằng chứng', value: achieved, unit: 'tCO₂e', note: 'Sáng kiến hoàn thành có chứng từ giám sát / xác minh' },
    { item: 'Phần dự kiến chưa có bằng chứng', value: unproven, unit: 'tCO₂e', note: 'Giảm dự kiến trừ phần đã có bằng chứng' },
    { item: 'Kịch bản dự kiến còn thiếu so với mục tiêu', value: shortfall, unit: 'tCO₂e', note: shortfall ? 'Cần thêm sáng kiến hoặc kịch bản' : 'Kịch bản đã đủ mục tiêu' },
    { item: 'Giảm dự kiến (% mục tiêu)', value: plannedPct, unit: '%', note: '' },
    { item: 'Đã hoàn thành, có bằng chứng (% mục tiêu)', value: progressPct, unit: '%', note: '' },
    { item: 'Phát thải cơ sở của các kịch bản', value: baselineSum, unit: 'tCO₂e', note: '' },
    { item: 'Phát thải sau các kịch bản', value: projectedSum, unit: 'tCO₂e', note: '' },
    { item: 'Mức phát thải nếu đạt mục tiêu', value: round(baselineSum - target, 4), unit: 'tCO₂e', note: 'Phát thải cơ sở của các kịch bản trừ mục tiêu' }
  ];

  const gaps = sortByRisk([
    ...active.filter((i) => i.lifecycle_status === 'completed' && !proven(i)).map((i) => ({ group: `${i.initiative_reference}: hoàn thành nhưng chưa có chứng từ giám sát`, status: 'Thiếu', risk: 'Cao',
      action: `Tải chứng từ giám sát (số đo sau khi triển khai) cho ${i.initiative_reference}`, deadline: null })),
    ...lateList.map((i) => ({ group: `${i.initiative_reference}: trễ hạn kết thúc (${formatDateVi(i.planned_end)})`, status: 'Trễ hạn', risk: 'Trung bình',
      action: `Cập nhật tiến độ hoặc kế hoạch mới cho ${i.initiative_reference}`, deadline: null })),
    ...active.filter((i) => !planned.some((s) => s.initiative_reference === i.initiative_reference)).map((i) => ({ group: `${i.initiative_reference}: chưa có kịch bản`, status: 'Thiếu', risk: 'Trung bình',
      action: `Lập kịch bản theo kế hoạch cho ${i.initiative_reference}`, deadline: null })),
    ...planned.filter((s) => !num(s.evidence_count)).map((s) => ({ group: `${s.scenario_reference}: kịch bản chưa có chứng từ`, status: 'Thiếu', risk: 'Trung bình',
      action: `Gắn chứng từ số liệu cơ sở và giả định cho kịch bản ${s.scenario_reference}`, deadline: null })),
    ...(shortfall > 0 ? [{ group: 'Kịch bản chưa đủ mục tiêu', status: 'Thiếu', risk: 'Thấp', action: 'Bổ sung sáng kiến hoặc kịch bản để bù phần còn thiếu so với mục tiêu', deadline: null }] : []),
    ...(source.dataGaps || []).map(gapFromRow)
  ]);
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    // Tính trên cả sáng kiến và kịch bản: sáng kiến đã hoàn thành phải có chứng từ giám sát / xác minh; kịch bản phải có chứng từ đính kèm.
    evidencePct: active.length + planned.length
      ? ((active.filter((i) => (i.lifecycle_status === 'completed' ? proven(i) : (i.evidence_roles || []).length > 0)).length
        + planned.filter((sc) => num(sc.evidence_count) > 0).length) / (active.length + planned.length)) * 100
      : null,
    verifiedPct: active.length ? (active.filter(proven).length / active.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Mục tiêu giảm (các sáng kiến còn hiệu lực)', target, 'tCO₂e', { status: 'ok' }),
    kpi('KPI-02', 'Giảm dự kiến theo kịch bản', plannedTotal, 'tCO₂e', { status: shortfall ? 'watch' : 'ok' }),
    kpi('KPI-03', 'Đã hoàn thành, có bằng chứng', achieved, 'tCO₂e', { status: achieved ? 'ok' : 'watch' }),
    kpi('KPI-04', 'Tiến độ đã có bằng chứng', progressPct ?? null, '% mục tiêu', { status: progressPct === null ? 'missing' : (progressPct >= 80 ? 'ok' : (progressPct >= 40 ? 'watch' : 'risk')) }),
    kpi('KPI-05', 'Sáng kiến đang thực hiện', running, 'sáng kiến', { status: 'ok' }),
    kpi('KPI-06', 'Sáng kiến trễ hạn', lateList.length, 'sáng kiến', { status: lateList.length ? 'risk' : 'ok' })
  ];

  const sheets = [
    sheet('SANGKIEN', 'Danh sách sáng kiến', 'Từng sáng kiến: người phụ trách, thời gian, mục tiêu, lượng giảm dự kiến, phần đã có bằng chứng.', 'Biết sáng kiến nào hiệu quả, sáng kiến nào chậm.', [
      { key: 'reference', header: 'Mã sáng kiến' }, { key: 'title', header: 'Sáng kiến' }, { key: 'facility', header: 'Cơ sở' }, { key: 'owner', header: 'Phụ trách' },
      { key: 'status', header: 'Trạng thái' }, { key: 'start', header: 'Bắt đầu' }, { key: 'end', header: 'Kết thúc' },
      { key: 'target', header: 'Mục tiêu (tCO₂e)', numFmt: '#,##0.0' }, { key: 'planned', header: 'Dự kiến (tCO₂e)', numFmt: '#,##0.0' },
      { key: 'achieved', header: 'Đã có bằng chứng (tCO₂e)', numFmt: '#,##0.0' }, { key: 'evidence', header: 'Chứng từ' }, { key: 'late', header: 'Tiến độ' }
    ], initiativeRows),
    sheet('KICHBAN', 'Kịch bản', 'Các kịch bản giảm phát thải: kỳ, phát thải cơ sở, sau giảm và lượng giảm.', 'Xem giả định giảm của từng sáng kiến.', [
      { key: 'initiative', header: 'Sáng kiến' }, { key: 'reference', header: 'Kịch bản' }, { key: 'type', header: 'Loại' }, { key: 'period', header: 'Kỳ' },
      { key: 'baseline', header: 'Cơ sở (tCO₂e)', numFmt: '#,##0.0' }, { key: 'projected', header: 'Sau giảm (tCO₂e)', numFmt: '#,##0.0' },
      { key: 'reduction', header: 'Lượng giảm (tCO₂e)', numFmt: '#,##0.0' }, { key: 'evidenceCount', header: 'Số chứng từ', numFmt: '0' }, { key: 'counted', header: 'Tính vào dự kiến' }
    ], scenarioRows),
    sheet('MUCTIEU', 'So với mục tiêu', 'Mục tiêu, giảm dự kiến, phần đã có bằng chứng và khoảng cách còn lại.', 'Biết còn cách mục tiêu bao xa.', [
      { key: 'item', header: 'Chỉ tiêu' }, { key: 'value', header: 'Giá trị', numFmt: '#,##0.0' }, { key: 'unit', header: 'Đơn vị' }, { key: 'note', header: 'Ghi chú' }
    ], targetRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Tính đến ngày', value: formatDateVi(asOf) },
      { item: 'Sáng kiến', value: `${initiatives.length} sáng kiến (${active.length} còn hiệu lực)` },
      { item: 'Kịch bản', value: `${scenarios.length} kịch bản (${planned.length} theo kế hoạch được tính)` }
    ])
  ];

  return {
    meta: {
      code: 'BC-07', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `Toàn doanh nghiệp · ${active.length}\u00A0sáng kiến còn hiệu lực`,
      periodLabel: `Tính đến ${formatDateVi(asOf)}`, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: {
      achieved: '"Đã hoàn thành, có bằng chứng" chỉ gồm sáng kiến hoàn thành có chứng từ giám sát hoặc xác minh; không gộp với dự kiến.',
      late: 'Sáng kiến trễ hạn: chưa hoàn thành dù đã qua ngày kết thúc kế hoạch.'
    },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, asOf },
    glossary: [...GLOSSARY,
      { term: 'Kịch bản theo kế hoạch', meaning: 'Ước tính lượng giảm nếu sáng kiến triển khai đúng kế hoạch.' },
      { term: 'Chứng từ giám sát', meaning: 'Số đo sau khi triển khai (công tơ, hóa đơn) chứng minh lượng giảm.' }],
    special: {
      pathway: [
        { label: 'Phát thải cơ sở của các kịch bản', value: baselineSum },
        { label: 'Sau các kịch bản đã lập', value: projectedSum },
        { label: 'Mức nếu đạt mục tiêu', value: round(baselineSum - target, 4) }
      ],
      initiatives: initiativeRows.filter((r) => r.status !== STATUS_LABELS.cancelled)
    }
  };
}

module.exports = { build, gate };
