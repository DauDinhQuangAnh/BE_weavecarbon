const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapSheet, methodSheet } = require('./common');

const OK = 'Đủ';
const MISSING = 'Thiếu';
const CHECK = 'Cần kiểm tra';

const BLOCKER_LABELS = {
  MRV_APPLICABILITY_UNRESOLVED: 'Chưa xác định rõ cơ sở có thuộc danh mục phải kiểm kê hay không',
  MRV_MEASUREMENT_PLAN_REQUIRED: 'Chưa có kế hoạch đo lường (giám sát)',
  MRV_INVENTORY_NOT_READY: 'Bản kiểm kê chưa ở trạng thái sẵn sàng rà soát',
  MRV_INVENTORY_BLOCKERS: 'Bản kiểm kê còn điểm chặn (thiếu dữ liệu hoặc chứng từ)',
  MRV_DQL_GATE_FAILED: 'Chất lượng dữ liệu chưa đạt (có nguồn ở mức L1/L2)'
};

// Việc cần làm riêng cho từng điểm chặn — tránh nhiều khoảng trống cùng một câu chung chung.
const BLOCKER_ACTIONS = {
  MRV_APPLICABILITY_UNRESOLVED: 'Xác định cơ sở có thuộc danh mục phải kiểm kê',
  MRV_MEASUREMENT_PLAN_REQUIRED: 'Lập kế hoạch đo lường (giám sát) cho cơ sở',
  MRV_INVENTORY_NOT_READY: 'Hoàn tất bản kiểm kê để chuyển sang rà soát',
  MRV_INVENTORY_BLOCKERS: 'Bổ sung dữ liệu và chứng từ còn thiếu trong bản kiểm kê',
  MRV_DQL_GATE_FAILED: 'Nâng chất lượng dữ liệu các nguồn đang ở mức L1/L2'
};

const SCOPE_LABELS = { scope1: 'Scope 1', scope2: 'Scope 2', scope3: 'Scope 3' };
const FACTOR_TYPE_LABELS = { published: 'Công bố chính thức', self_declared: 'Tự khai', estimated: 'Ước tính', supplier: 'Nhà cung cấp' };

function nonEmpty(value) {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value && typeof value === 'object' && Object.keys(value).length);
}

function gate(source) {
  if (!source.case) {
    return { ok: false, code: 'AI_REPORT_NO_CASE', message: 'Chưa có hồ sơ MRV (kiểm kê cấp cơ sở) cho năm này. Hãy tạo hồ sơ ở trang Kiểm kê Việt Nam hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

function build(source, params) {
  const definition = getDefinition('BC-02');
  const year = Number(params.reportingYear || source.reportingYear);
  const result = source.inventory?.result_snapshot || null;
  const totals = result?.totals || {};
  const sources = Array.isArray(result?.sources) ? result.sources : [];
  const plan = source.plan || null;
  const planRefs = new Set((plan?.source_map || []).map((s) => s.sourceReference));
  const dqlRows = source.dqlRows || [];
  const blockers = source.filing?.blockers || [];
  const lowDql = dqlRows.filter((r) => ['L1', 'L2'].includes(r.data_quality_level));
  const noEvidence = sources.filter((s) => !Array.isArray(s.evidenceIds) || !s.evidenceIds.length);
  const weakFactors = sources.filter((s) => s.factorType && s.factorType !== 'published');
  const notInPlan = sources.filter((s) => !planRefs.has(s.sourceReference));
  const blockerFindings = (result?.findings || []).filter((f) => f.severity === 'blocker');

  const checklist = [
    { item: 'Thông tin cơ sở và diện phải kiểm kê', status: source.case.applicability_status === 'confirmed_listed' ? OK : CHECK,
      note: source.case.applicability_status === 'confirmed_listed' ? `Đã xác nhận trong danh mục (${source.case.listing_reference || 'có tham chiếu'}).` : 'Chưa xác nhận rõ thuộc danh mục.' },
    { item: 'Ranh giới và danh sách nguồn phát thải', status: !plan ? MISSING : (notInPlan.length ? CHECK : OK),
      note: !plan ? 'Chưa có kế hoạch đo lường để xác định ranh giới.' : (notInPlan.length ? `${notInPlan.length} nguồn chưa có trong kế hoạch.` : 'Mọi nguồn đều có trong kế hoạch.') },
    { item: 'Dữ liệu hoạt động có chứng từ', status: !sources.length ? MISSING : (noEvidence.length ? MISSING : OK),
      note: noEvidence.length ? `Nguồn chưa có chứng từ: ${noEvidence.map((s) => s.sourceReference).join(', ')}.` : 'Mọi nguồn đều gắn chứng từ.' },
    { item: 'Hệ số phát thải và GWP', status: !sources.length ? MISSING : (weakFactors.length ? CHECK : OK),
      note: weakFactors.length ? `Hệ số tự khai/ước tính: ${weakFactors.map((s) => s.sourceReference).join(', ')}.` : 'Dùng hệ số công bố chính thức.' },
    { item: 'Kết quả kiểm kê theo nguồn và loại khí', status: !result ? MISSING : (blockerFindings.length ? CHECK : OK),
      note: !result ? 'Chưa có bản kiểm kê.' : (blockerFindings.length ? `${blockerFindings.length} điểm chặn trong bản kiểm kê.` : 'Đã có kết quả.') },
    { item: 'Kế hoạch đo lường (giám sát)', status: plan ? OK : MISSING, note: plan ? `${plan.plan_reference} (lần ${plan.revision}).` : 'Chưa lập.' },
    { item: 'Kiểm soát chất lượng (QA/QC)', status: nonEmpty(plan?.qaqc_plan) ? OK : MISSING, note: nonEmpty(plan?.qaqc_plan) ? 'Đã mô tả trong kế hoạch.' : 'Chưa mô tả.' },
    { item: 'Đánh giá độ không chắc chắn', status: nonEmpty(plan?.uncertainty_plan) ? OK : MISSING, note: nonEmpty(plan?.uncertainty_plan) ? 'Đã mô tả trong kế hoạch.' : 'Chưa có đánh giá độ không chắc chắn.' },
    { item: 'Chất lượng dữ liệu (mức L3 trở lên)', status: !dqlRows.length ? MISSING : (lowDql.length ? CHECK : OK),
      note: lowDql.length ? `Nguồn ở mức thấp: ${lowDql.map((r) => `${r.subject_reference} (${r.data_quality_level})`).join(', ')}.` : 'Đạt.' }
  ];
  const okCount = checklist.filter((c) => c.status === OK).length;

  const sourceRows = sources.map((s) => ({
    sourceReference: s.sourceReference, description: s.description || '', scope: SCOPE_LABELS[s.scope] || s.scope,
    quantity: num(s.quantity), unit: s.unit || '', tco2e: round((num(s.calculatedCo2eKg) || 0) / 1000),
    evidence: Array.isArray(s.evidenceIds) && s.evidenceIds.length ? `${s.evidenceIds.length} chứng từ` : 'Chưa có'
  }));
  const factorRows = sources.map((s) => ({
    sourceReference: s.sourceReference, factorValue: num(s.factorValue), factorUnit: s.factorUnit || '',
    factorSource: s.factorSource || '', factorVersion: s.factorVersion || '', factorType: FACTOR_TYPE_LABELS[s.factorType] || s.factorType || 'Không rõ'
  }));
  const planRows = sources.map((s) => {
    const entry = (plan?.source_map || []).find((p) => p.sourceReference === s.sourceReference);
    return { sourceReference: s.sourceReference, inPlan: entry ? 'Có' : 'Chưa', method: entry?.method || '' };
  });

  const gaps = [
    ...blockers.map((code) => ({ group: BLOCKER_LABELS[code] || code, status: MISSING, risk: 'Cao', action: BLOCKER_ACTIONS[code] || `Xử lý điểm chặn: ${BLOCKER_LABELS[code] || code}`, deadline: null })),
    ...noEvidence.map((s) => ({ group: `Chứng từ nguồn ${s.sourceReference}`, status: MISSING, risk: 'Cao', action: `Tải chứng từ gốc cho nguồn ${s.sourceReference}`, deadline: null })),
    ...weakFactors.map((s) => ({ group: `Hệ số của nguồn ${s.sourceReference}`, status: FACTOR_TYPE_LABELS[s.factorType] || s.factorType, risk: 'Trung bình', action: `Thay hệ số của nguồn ${s.sourceReference} bằng hệ số công bố chính thức`, deadline: null }))
  ];
  const evidence = source.evidence || [];
  const quality = qualityFrom({
    dqlRows,
    evidencePct: sources.length ? ((sources.length - noEvidence.length) / sources.length) * 100 : null,
    verifiedPct: evidence.length ? (evidence.filter((e) => e.status === 'verified').length / evidence.length) * 100 : null,
    gaps
  });

  const prevTotals = source.previousInventory?.totals || null;
  const kgToT = (v) => (num(v) === null ? null : num(v) / 1000);
  const kpis = [
    kpi('KPI-01', 'Tổng phát thải năm (Scope 1 + 2)', kgToT(totals.grossScope1AndLocationScope2KgCo2e), 'tCO₂e', { previous: prevTotals ? kgToT(prevTotals.grossScope1AndLocationScope2KgCo2e) : null }),
    kpi('KPI-02', 'Scope 1', kgToT(totals.scope1KgCo2e), 'tCO₂e', { previous: prevTotals ? kgToT(prevTotals.scope1KgCo2e) : null }),
    kpi('KPI-03', 'Scope 2 (theo lưới điện)', kgToT(totals.scope2LocationBasedKgCo2e), 'tCO₂e', { previous: prevTotals ? kgToT(prevTotals.scope2LocationBasedKgCo2e) : null }),
    kpi('KPI-04', 'Nhóm nội dung Mẫu 06 đã đủ', okCount, `/${checklist.length} nhóm`, { status: okCount === checklist.length ? 'ok' : (okCount >= checklist.length - 2 ? 'watch' : 'risk') }),
    kpi('KPI-05', 'Điểm chặn trước khi rà soát', blockers.length, 'điểm', { status: blockers.length ? 'risk' : 'ok' }),
    kpi('KPI-06', 'Nguồn chưa có chứng từ', noEvidence.length, 'nguồn', { status: noEvidence.length ? 'risk' : 'ok' })
  ];

  const sheets = [
    sheet('MAU06', 'Bảng kiểm Mẫu 06', 'Các nhóm nội dung cần có để lập Mẫu 06 (bảng kiểm nội bộ, không phải mẫu nộp).', 'Biết nhóm nào đủ, thiếu hoặc cần kiểm tra.', [
      { key: 'item', header: 'Nhóm nội dung' }, { key: 'status', header: 'Trạng thái' }, { key: 'note', header: 'Ghi chú' }
    ], checklist),
    sheet('NGUON', 'Nguồn phát thải', 'Dữ liệu hoạt động và phát thải theo từng nguồn trong bản kiểm kê.', 'Đối chiếu số liệu với chứng từ.', [
      { key: 'sourceReference', header: 'Mã nguồn' }, { key: 'description', header: 'Mô tả' }, { key: 'scope', header: 'Phạm vi' },
      { key: 'quantity', header: 'Lượng', numFmt: '#,##0.00' }, { key: 'unit', header: 'Đơn vị' },
      { key: 'tco2e', header: 'Phát thải (tCO₂e)', numFmt: '#,##0.000' }, { key: 'evidence', header: 'Chứng từ' }
    ], sourceRows),
    sheet('HESO', 'Hệ số & GWP', 'Hệ số dùng cho từng nguồn, nguồn gốc và phiên bản.', 'Kiểm tra hệ số có đúng phiên bản và có công bố chính thức.', [
      { key: 'sourceReference', header: 'Mã nguồn' }, { key: 'factorValue', header: 'Hệ số', numFmt: '0.0000' }, { key: 'factorUnit', header: 'Đơn vị' },
      { key: 'factorSource', header: 'Nguồn hệ số' }, { key: 'factorVersion', header: 'Phiên bản' }, { key: 'factorType', header: 'Loại' }
    ], factorRows),
    sheet('KEHOACH', 'Kế hoạch đo lường', 'Đối chiếu nguồn phát thải với kế hoạch đo lường (giám sát).', 'Biết nguồn nào chưa có phương pháp đo.', [
      { key: 'sourceReference', header: 'Mã nguồn' }, { key: 'inPlan', header: 'Có trong kế hoạch' }, { key: 'method', header: 'Phương pháp' }
    ], planRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Hồ sơ MRV', value: `${source.case.case_reference} (lần ${source.case.revision}) — ${source.case.facility_name}` },
      { item: 'Bản kiểm kê', value: source.inventory ? `${source.inventory.inventory_reference} (lần ${source.inventory.revision})` : 'Chưa có' },
      { item: 'Năm kiểm kê', value: String(year) },
      { item: 'Ghi chú', value: 'Bản in Mẫu 06 xuất riêng ở trang Kiểm kê Việt Nam và không chứa nội dung AI.' }
    ])
  ];

  return {
    meta: {
      code: 'BC-02', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `${source.case.facility_name} (${source.case.facility_reference || source.case.case_reference})`,
      periodLabel: `Năm ${year}`, previousPeriodLabel: prevTotals ? `Năm ${year - 1}` : null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { readiness: 'Đủ = có dữ liệu và chứng từ; Cần kiểm tra = có nhưng chưa chắc chắn; Thiếu = chưa có' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, filingStatus: source.filing?.readiness_status || 'not_prepared' },
    glossary: GLOSSARY,
    special: { checklist, sources: sourceRows }
  };
}

module.exports = { build, gate, BLOCKER_LABELS, BLOCKER_ACTIONS };
