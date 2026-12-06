const { getDefinition } = require('../definitions');
const { GLOSSARY, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const REQUIREMENT_LABELS = {
  EU_TEXTILE_FIBRE_LABEL_SCOPE: 'Nhãn thành phần sợi dệt',
  EU_TEXTILE_ANIMAL_ORIGIN_DISCLOSURE: 'Ghi rõ phần có nguồn gốc động vật trên nhãn dệt',
  EU_FOOTWEAR_MATERIAL_LABEL_SCOPE: 'Nhãn vật liệu giày dép',
  EU_GPSR_BASELINE_SCOPE: 'An toàn sản phẩm chung (GPSR)',
  EU_REACH_SUBSTANCE_SCREEN: 'Rà soát hóa chất theo REACH',
  EU_REACH_ANNEX_XVII_TEXTILE_LEATHER_ROUTING: 'Hạn chế hóa chất REACH Phụ lục XVII cho dệt, da',
  EU_PPWR_PACKAGING_SCOPE: 'Bao bì và chất thải bao bì (PPWR)',
  EU_PPWR_PRODUCER_ROLE_AND_EPR: 'Trách nhiệm nhà sản xuất (EPR) với bao bì',
  EU_PPWR_SUPPLY_CHAIN_TRACEABILITY: 'Truy xuất chuỗi cung ứng bao bì',
  EU_CN_TARIC_ROUTING_DATASET_GAP: 'Phân loại mã CN / TARIC chưa đủ dữ liệu',
  EU_WILDLIFE_TRADE_SPECIES_ROUTING: 'Buôn bán loài hoang dã (CITES)',
  EU_WILDLIFE_TRADE_SPECIES_DATASET_GAP: 'Dữ liệu loài hoang dã chưa đủ để sàng lọc'
};
const DECISION_LABELS = { requirements_identified: 'Có khả năng áp dụng', specialist_review_required: 'Cần chuyên gia xác nhận', not_applicable: 'Có vẻ không áp dụng — cần xác nhận' };
const RISK_LABELS = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const EVIDENCE_LABELS = {
  risk_assessment: 'Đánh giá rủi ro sản phẩm', economic_operator_identity: 'Thông tin đơn vị chịu trách nhiệm tại EU', traceability_record: 'Hồ sơ truy xuất nguồn gốc',
  warning_language_plan: 'Cảnh báo bằng ngôn ngữ nước bán', material_substance_inventory: 'Danh mục chất trong vật liệu', current_reach_list_version: 'Phiên bản danh mục REACH hiện hành',
  supplier_declaration_or_lab_evidence: 'Cam kết nhà cung cấp hoặc kết quả thử nghiệm', fibre_composition_test: 'Kết quả thử thành phần sợi', label_artwork: 'Mẫu nhãn',
  packaging_material_declaration: 'Khai báo vật liệu bao bì', producer_registration: 'Đăng ký nhà sản xuất (EPR)'
};
const INPUT_LABELS = {
  packagingMaterialComposition: 'thành phần vật liệu bao bì', consumerProduct: 'sản phẩm có bán cho người tiêu dùng không', marketPlacementDate: 'ngày đưa sản phẩm ra thị trường',
  animalOrigin: 'có thành phần nguồn gốc động vật không', speciesScientificName: 'tên khoa học của loài', fibreComposition: 'thành phần sợi', cnCode: 'mã CN'
};
const DOC_STATUS = { verified: 'Đã duyệt nội bộ', uploaded: 'Đã tải lên', reviewed: 'Đã rà soát', rejected: 'Bị từ chối', missing: 'Chưa có', expired: 'Hết hạn' };
const CLAIM_STATUS = {
  blocked_prohibited: 'Bị chặn — cách diễn đạt không được phép', needs_information: 'Thiếu hồ sơ chứng minh',
  ready_for_legal_review: 'Sẵn sàng cho pháp chế rà soát', internal_draft: 'Bản nháp nội bộ'
};
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
const SOON_DAYS = 90;

function gate(source) {
  if (!source.product) return { ok: false, code: 'AI_REPORT_NO_PRODUCT', message: 'Không tìm thấy sản phẩm (hoặc chưa có lô hàng xuất khẩu nào có sản phẩm). Hãy chọn sản phẩm hoặc dùng dữ liệu mẫu.' };
  if (!String(source.product.hs_code || '').trim()) return { ok: false, code: 'AI_REPORT_NO_HS_CODE', message: 'Sản phẩm chưa có mã HS/CN nên chưa xác định được yêu cầu của thị trường. Hãy nhập mã HS/CN cho sản phẩm.' };
  return { ok: true };
}

const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function build(source, params) {
  const definition = getDefinition('BC-14');
  const market = (params.market || source.market || 'EU').toUpperCase();
  const asOf = String(params.assessmentDate || source.asOf || '').slice(0, 10);
  const product = source.product;
  const evaluation = source.evaluation || null;
  const sourceTitle = new Map((source.sources || []).map((x) => [x.id, x.title]));

  // ── Ma trận yêu cầu ──
  const requirementRows = (evaluation?.matches || []).map((m) => ({
    requirement: REQUIREMENT_LABELS[m.code] || 'Yêu cầu khác của thị trường', decision: DECISION_LABELS[m.decision] || 'Cần chuyên gia xác nhận',
    risk: RISK_LABELS[m.risk] || 'Trung bình', basis: sourceTitle.get(m.sourceId) || m.sourceId || '',
    evidence: [...new Set((m.requiredEvidenceTypes || []).map((t) => EVIDENCE_LABELS[t] || 'Chứng từ khác'))].join('; '),
    specialist: m.decision !== 'requirements_identified'
  }));
  const applicable = requirementRows.filter((r) => r.decision !== DECISION_LABELS.not_applicable);
  const specialist = requirementRows.filter((r) => r.specialist);

  // ── Trạng thái hồ sơ ──
  const docByCode = new Map((source.productDocs || []).map((d) => [d.document_code, d]));
  const soon = asOf ? addDays(asOf, SOON_DAYS) : null;
  const dossierRows = (source.catalogue || []).map((c) => {
    const d = docByCode.get(c.document_code);
    const validTo = d?.valid_to ? String(d.valid_to).slice(0, 10) : null;
    let status = d ? (DOC_STATUS[d.status] || d.status) : 'Chưa có';
    let state = d && d.status !== 'missing' && d.status !== 'rejected' ? 'ok' : 'missing';
    if (state === 'ok' && validTo && asOf && validTo < asOf) { status = `Hết hạn (${formatDateVi(validTo)})`; state = 'expired'; }
    else if (state === 'ok' && validTo && soon && validTo <= soon) { status = `Sắp hết hạn (${formatDateVi(validTo)})`; state = 'soon'; }
    return { document: c.document_name, required: c.required ? 'Bắt buộc' : 'Khuyến nghị', regulation: c.regulation_reference || '', status,
      validTo: validTo ? formatDateVi(validTo) : '', state };
  });
  const requiredDocs = dossierRows.filter((r) => r.required === 'Bắt buộc');
  const haveRequired = requiredDocs.filter((r) => r.state === 'ok' || r.state === 'soon').length;
  const expiring = dossierRows.filter((r) => r.state === 'expired' || r.state === 'soon');

  // ── Tuyên bố môi trường ──
  const claimRows = (source.claims || []).map((c) => ({
    reference: c.claim_reference, text: c.exact_claim_text || '', status: CLAIM_STATUS[c.automated_status] || c.automated_status,
    period: `${formatDateVi(c.communication_start) || '—'}–${formatDateVi(c.communication_end) || 'chưa định'}`, evidenceCount: Number(c.evidence_count) || 0,
    blocked: c.automated_status === 'blocked_prohibited', notReady: ['blocked_prohibited', 'needs_information'].includes(c.automated_status)
  }));
  const missingInputs = evaluation?.missingInputs || [];

  const gaps = [
    ...(!evaluation ? [{ group: `Chưa có đánh giá khả năng áp dụng cho thị trường ${market}`, status: 'Thiếu', risk: 'Cao',
      action: `Chạy đánh giá khả năng áp dụng cho lô hàng xuất khẩu có sản phẩm ${product.sku}`, deadline: null }] : []),
    ...requiredDocs.filter((r) => r.state === 'missing').map((r) => ({ group: `Chưa có: ${r.document}`, status: 'Thiếu', risk: 'Cao', action: `Chuẩn bị và tải lên ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)}`, deadline: null })),
    ...dossierRows.filter((r) => r.state === 'expired').map((r) => ({ group: `Hết hạn: ${r.document}`, status: 'Hết hạn', risk: 'Cao', action: `Gia hạn hoặc thay ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)}`, deadline: null })),
    ...claimRows.filter((c) => c.blocked).map((c) => ({ group: `Tuyên bố ${c.reference} bị chặn`, status: c.status, risk: 'Cao', action: `Bỏ hoặc viết lại tuyên bố ${c.reference} cụ thể, có số liệu chứng minh`, deadline: null })),
    ...claimRows.filter((c) => c.notReady && !c.blocked).map((c) => ({ group: `Tuyên bố ${c.reference} thiếu hồ sơ chứng minh`, status: c.status, risk: 'Cao', action: `Bổ sung bằng chứng cho tuyên bố ${c.reference}`, deadline: null })),
    ...dossierRows.filter((r) => r.state === 'soon').map((r) => ({ group: `Sắp hết hạn: ${r.document}`, status: 'Sắp hết hạn', risk: 'Trung bình', action: `Chuẩn bị bản mới của ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)} trước ngày ${r.validTo}`, deadline: null })),
    ...specialist.map((r) => ({ group: `Cần chuyên gia xác nhận: ${r.requirement}`, status: r.decision, risk: 'Trung bình', action: `Nhờ chuyên gia xác nhận yêu cầu ${r.requirement.charAt(0).toLowerCase()}${r.requirement.slice(1)}`, deadline: null })),
    ...missingInputs.map((code) => ({ group: `Thiếu thông tin đầu vào: ${INPUT_LABELS[code] || 'thông tin sản phẩm'}`, status: 'Thiếu', risk: 'Trung bình',
      action: `Bổ sung ${INPUT_LABELS[code] || 'thông tin sản phẩm còn thiếu'} rồi đánh giá lại`, deadline: null })),
    ...dossierRows.filter((r) => r.required === 'Khuyến nghị' && r.state === 'missing').map((r) => ({ group: `Chưa có (khuyến nghị): ${r.document}`, status: 'Thiếu', risk: 'Thấp',
      action: `Cân nhắc chuẩn bị ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)}`, deadline: null })),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: requiredDocs.length ? (haveRequired / requiredDocs.length) * 100 : null,
    verifiedPct: dossierRows.length ? (dossierRows.filter((r) => r.status === DOC_STATUS.verified).length / dossierRows.length) * 100 : null,
    gaps
  });

  const notReadyClaims = claimRows.filter((c) => c.notReady).length;
  const kpis = [
    kpi('KPI-01', 'Yêu cầu có khả năng áp dụng', evaluation ? applicable.length : null, 'yêu cầu', { status: !evaluation ? 'missing' : (applicable.length ? 'watch' : 'ok') }),
    kpi('KPI-02', 'Cần chuyên gia xác nhận', evaluation ? specialist.length : null, 'yêu cầu', { status: !evaluation ? 'missing' : (specialist.length ? 'watch' : 'ok') }),
    kpi('KPI-03', 'Hồ sơ bắt buộc đã có', haveRequired, `/${requiredDocs.length} hồ sơ bắt buộc đã có`, { status: haveRequired === requiredDocs.length ? 'ok' : 'risk' }),
    kpi('KPI-04', 'Hồ sơ hết hạn hoặc sắp hết hạn', expiring.length, 'hồ sơ', { status: dossierRows.some((r) => r.state === 'expired') ? 'risk' : (expiring.length ? 'watch' : 'ok') }),
    kpi('KPI-05', 'Tuyên bố môi trường chưa sẵn sàng', notReadyClaims, 'tuyên bố', { status: claimRows.some((c) => c.blocked) ? 'risk' : (notReadyClaims ? 'watch' : 'ok') }),
    kpi('KPI-06', 'Thông tin đầu vào còn thiếu', evaluation ? missingInputs.length : null, 'thông tin', { status: !evaluation ? 'missing' : (missingInputs.length ? 'watch' : 'ok') })
  ];

  const strip = (rows, keys) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))));
  const sheets = [
    sheet('YEUCAU', 'Ma trận yêu cầu', `Yêu cầu của thị trường ${market} có khả năng áp dụng cho sản phẩm, căn cứ và chứng cứ cần có.`, 'Biết cần lưu ý những yêu cầu nào.', [
      { key: 'requirement', header: 'Yêu cầu' }, { key: 'decision', header: 'Khả năng áp dụng' }, { key: 'risk', header: 'Mức ảnh hưởng' },
      { key: 'basis', header: 'Căn cứ' }, { key: 'evidence', header: 'Chứng cứ cần có' }
    ], strip(requirementRows, ['specialist'])),
    sheet('HOSO', 'Trạng thái hồ sơ', 'Hồ sơ tuân thủ của sản phẩm theo danh mục yêu cầu của thị trường.', 'Biết hồ sơ nào đã có, còn thiếu hay sắp hết hạn.', [
      { key: 'document', header: 'Hồ sơ' }, { key: 'required', header: 'Mức yêu cầu' }, { key: 'regulation', header: 'Căn cứ' },
      { key: 'status', header: 'Trạng thái' }, { key: 'validTo', header: 'Hiệu lực đến' }
    ], strip(dossierRows, ['state'])),
    sheet('TUYENBO', 'Tuyên bố môi trường', 'Các tuyên bố môi trường đã đăng ký cho lô hàng có sản phẩm này và trạng thái hồ sơ chứng minh.', 'Biết tuyên bố nào dùng được.', [
      { key: 'reference', header: 'Mã tuyên bố' }, { key: 'text', header: 'Nội dung tuyên bố' }, { key: 'status', header: 'Trạng thái' },
      { key: 'period', header: 'Thời gian dùng' }, { key: 'evidenceCount', header: 'Số bằng chứng', numFmt: '0' }
    ], strip(claimRows, ['blocked', 'notReady'])),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Sản phẩm', value: `${product.sku} · ${product.name} · HS ${product.hs_code}` },
      { item: 'Thị trường', value: market },
      { item: 'Bộ quy tắc', value: evaluation ? `${evaluation.ruleset_version} (phạm vi ${evaluation.ruleset_coverage === 'complete' ? 'đầy đủ' : 'giới hạn'})` : 'Chưa có đánh giá' },
      { item: 'Ngày đánh giá', value: evaluation ? formatDateVi(evaluation.assessment_date) : '—' },
      { item: 'Lô hàng dùng để đánh giá', value: source.shipment?.reference_number || '—' },
      ...(source.sources || []).map((x) => ({ item: `Căn cứ ${x.id}`, value: x.title }))
    ])
  ];

  return {
    meta: {
      code: 'BC-14', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `${product.sku} · ${product.name} · HS ${product.hs_code}`,
      periodLabel: `Thị trường ${market}${evaluation ? ` · ${formatDateVi(evaluation.assessment_date)}` : ''}`, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { expiry: `Hồ sơ hết hạn trước ngày đánh giá: hết hạn; trong ${SOON_DAYS} ngày tới: sắp hết hạn.`, conclusion: 'Mọi yêu cầu chỉ ở mức "có khả năng áp dụng, cần chuyên gia xác nhận".' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, market, asOf },
    glossary: [...GLOSSARY, { term: 'GPSR', meaning: 'Quy định chung về an toàn sản phẩm của EU.' }, { term: 'REACH', meaning: 'Quy định của EU về hóa chất trong sản phẩm.' }],
    special: { matrix: dossierRows.map(({ state, ...r }) => r), requirements: strip(requirementRows, ['specialist']), claims: claimRows.map(({ blocked, notReady, ...c }) => c) }
  };
}

module.exports = { build, gate, REQUIREMENT_LABELS };
