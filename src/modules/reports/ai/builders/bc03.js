const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, changePct, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const CATEGORY_LABELS = {
  stationary_combustion: 'Đốt nhiên liệu tĩnh',
  mobile_combustion: 'Đốt nhiên liệu di động',
  process_emissions: 'Phát thải quá trình',
  fugitive_emissions: 'Phát thải rò rỉ',
  purchased_electricity: 'Điện mua vào',
  purchased_steam: 'Hơi nước mua vào',
  purchased_heat: 'Nhiệt mua vào',
  purchased_cooling: 'Làm mát mua vào',
  purchased_goods_and_services: 'Hàng hóa và dịch vụ mua vào',
  capital_goods: 'Tài sản cố định',
  fuel_and_energy_related_activities: 'Hoạt động liên quan nhiên liệu và năng lượng',
  upstream_transportation: 'Vận chuyển và phân phối đầu vào',
  upstream_transportation_and_distribution: 'Vận chuyển và phân phối đầu vào',
  waste_generated: 'Chất thải phát sinh',
  waste_generated_in_operations: 'Chất thải phát sinh',
  business_travel: 'Đi công tác',
  employee_commuting: 'Đi lại của nhân viên',
  upstream_leased_assets: 'Tài sản thuê (đầu vào)',
  downstream_transportation: 'Vận chuyển và phân phối đầu ra',
  downstream_transportation_and_distribution: 'Vận chuyển và phân phối đầu ra',
  processing_of_sold_products: 'Chế biến sản phẩm đã bán',
  use_of_sold_products: 'Sử dụng sản phẩm đã bán',
  end_of_life_treatment: 'Xử lý cuối vòng đời sản phẩm đã bán',
  end_of_life_treatment_of_sold_products: 'Xử lý cuối vòng đời sản phẩm đã bán',
  downstream_leased_assets: 'Tài sản cho thuê (đầu ra)',
  franchises: 'Nhượng quyền',
  investments: 'Đầu tư'
};
const DECISION_LABELS = { quantified: 'Đã tính', excluded: 'Loại trừ', not_relevant: 'Không liên quan', screened: 'Sàng lọc' };
const APPROACH_LABELS = { operational_control: 'kiểm soát vận hành', financial_control: 'kiểm soát tài chính', equity_share: 'tỷ lệ vốn' };
const SCOPE3_CLAIM_LABELS = { not_included: 'Không gồm Scope 3', screened: 'Scope 3 ở mức sàng lọc', full_inventory: 'Scope 3 kiểm kê đầy đủ' };
const ASSURANCE_LEVELS = { limited: 'có giới hạn', reasonable: 'hợp lý' };
const SCOPE_LABELS = { scope1: 'Scope 1', scope2: 'Scope 2', scope3: 'Scope 3' };
const LOCATION = 'Theo lưới điện';
const MARKET = 'Theo hợp đồng';
const CONTROLLED_EVIDENCE = new Set(['verified', 'locked', 'third_party_verified']);

/** Phát hiện của bản kiểm kê R13 → nhóm khoảng trống + việc cần làm (tiếng Việt, mỗi mã một việc riêng). */
const FINDING_TEXT = {
  GHG_ORGANIZATIONAL_BOUNDARY_INVALID: ['Chưa chọn cách xác định ranh giới tổ chức', 'Chọn cách xác định ranh giới (kiểm soát vận hành, tài chính hoặc tỷ lệ vốn)', 'Cao'],
  GHG_REPORTING_PERIOD_INVALID: ['Kỳ báo cáo không hợp lệ', 'Sửa ngày bắt đầu/kết thúc kỳ kiểm kê', 'Cao'],
  GHG_ENTITY_BOUNDARY_INCOMPLETE: ['Danh sách pháp nhân trong ranh giới chưa đủ thông tin', 'Ghi tỷ lệ sở hữu, quyết định đưa vào và lý do cho từng pháp nhân', 'Cao'],
  GHG_FACILITY_BOUNDARY_INCOMPLETE: ['Danh sách cơ sở chưa đủ thông tin', 'Ghi quốc gia, quyết định đưa vào và lý do cho từng cơ sở', 'Cao'],
  GHG_FACILITY_MAPPING_REQUIRED: ['Chưa gắn nguồn phát thải với cơ sở', 'Gắn hóa đơn nhiên liệu và điện với cơ sở tương ứng', 'Cao'],
  GHG_OPERATIONAL_BOUNDARY_INCOMPLETE: ['Ranh giới hoạt động (Scope 1–2) chưa đủ quyết định', 'Ghi quyết định và lý do cho từng hạng mục Scope 1–2', 'Cao'],
  GHG_SOURCE_EXCLUDED: ['Có hạng mục bị loại trừ khỏi ranh giới', 'Nêu rõ hạng mục loại trừ và lý do trong bản gửi đi', 'Trung bình'],
  GHG_SCOPE3_CLAIM_REQUIRED: ['Chưa nêu phạm vi Scope 3', 'Chọn không gồm, sàng lọc hoặc kiểm kê đầy đủ Scope 3', 'Cao'],
  GHG_SCOPE3_COVERAGE_INCOMPLETE: ['Scope 3 chưa có quyết định theo hạng mục', 'Ghi quyết định cho từng hạng mục Scope 3', 'Cao'],
  GHG_GAS_COVERAGE_INCOMPLETE: ['Chưa ghi cách xử lý từng loại khí', 'Ghi khí nào đã tính, khí nào không liên quan và lý do', 'Trung bình'],
  GHG_BASE_YEAR_INVALID: ['Năm cơ sở không hợp lệ', 'Chọn lại năm cơ sở không muộn hơn năm báo cáo', 'Cao'],
  GHG_RECALCULATION_POLICY_INCOMPLETE: ['Chưa có chính sách tính lại năm cơ sở', 'Ghi chính sách và ngưỡng tính lại năm cơ sở', 'Trung bình'],
  GHG_ACTIVITY_SOURCE_INCOMPLETE: ['Dòng dữ liệu hoạt động thiếu thông tin hoặc chứng từ', 'Bổ sung hệ số, phiên bản và chứng từ cho các dòng hoạt động còn thiếu', 'Cao'],
  GHG_ACTIVITY_SOURCE_NOT_REVIEWED: ['Có hóa đơn chưa được duyệt', 'Duyệt các hóa đơn còn ở trạng thái chờ trước khi đưa vào kiểm kê', 'Cao'],
  GHG_ACTIVITY_NOT_REPRODUCIBLE: ['Có dòng không tính lại được từ dữ liệu × hệ số', 'Kiểm tra lại lượng và hệ số của các dòng không khớp', 'Cao'],
  GHG_QUANTIFIED_CATEGORY_HAS_NO_SOURCE: ['Hạng mục ghi "đã tính" nhưng chưa có dữ liệu', 'Nhập dữ liệu cho hạng mục đã đánh dấu "đã tính"', 'Cao'],
  GHG_FUEL_FACTOR_PROVENANCE_REQUIRED: ['Hệ số nhiên liệu thiếu nguồn hoặc phiên bản', 'Ghi nguồn, phiên bản và cơ sở GWP cho hệ số nhiên liệu', 'Trung bình'],
  GHG_EVIDENCE_UNRESOLVED: ['Có chứng từ không tìm thấy trong hệ thống', 'Tải lại các chứng từ đang bị thiếu tệp', 'Cao'],
  GHG_EVIDENCE_NOT_CONTROLLED: ['Chứng từ chưa được khóa', 'Khóa chứng từ (có mã kiểm tra) trước khi gửi đi', 'Trung bình'],
  GHG_SCOPE2_DUAL_REPORTING_INCOMPLETE: ['Scope 2 theo hợp đồng chưa đủ căn cứ', 'Bổ sung phương pháp và chứng từ hợp đồng mua điện cho Scope 2', 'Trung bình'],
  GHG_DATA_COMPLETENESS_INVALID: ['Chưa nêu mức đầy đủ dữ liệu', 'Ghi mức đầy đủ dữ liệu (0–100%)', 'Trung bình'],
  GHG_DATA_INCOMPLETE: ['Độ đầy đủ dữ liệu dưới 100%', 'Bổ sung dữ liệu còn thiếu và nêu phần chưa có trong bản gửi đi', 'Trung bình'],
  GHG_EXCLUSION_INCOMPLETE: ['Nguồn loại trừ thiếu lý do hoặc ước tính ảnh hưởng', 'Ghi lý do và ước tính ảnh hưởng cho từng nguồn loại trừ', 'Trung bình'],
  GHG_ASSURANCE_INVALID: ['Thông tin thẩm tra chưa đủ căn cứ', 'Bổ sung đơn vị, mức đảm bảo, ngày và chứng từ thẩm tra', 'Cao']
};

const REVIEW_LABELS = { needs_information: 'Người rà soát yêu cầu bổ sung thông tin', rejected: 'Người rà soát chưa chấp nhận bản kiểm kê' };

const t = (kg) => (num(kg) === null ? null : round(num(kg) / 1000, 4));
const categoryLabel = (code) => CATEGORY_LABELS[code] || code || 'Không rõ';
const evidenceIds = (row) => (Array.isArray(row.evidenceDocumentIds) ? row.evidenceDocumentIds : (row.evidenceDocumentId ? [row.evidenceDocumentId] : []));

function gate(source) {
  if (!source.inventory) {
    return { ok: false, code: 'AI_REPORT_NO_INVENTORY', message: 'Chưa có bản kiểm kê KNK doanh nghiệp cho năm này. Hãy lập kiểm kê ở trang Kiểm kê GHG doanh nghiệp hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

function assuranceLabel(result, input) {
  const status = result.assuranceStatus || 'not_independently_verified';
  if (status === 'not_independently_verified') return 'Chưa thẩm tra độc lập';
  const a = input.assurance || {};
  const details = [a.providerName, a.statementDate ? formatDateVi(a.statementDate) : null].filter(Boolean).join(', ');
  return `Đã thẩm tra độc lập — mức đảm bảo ${ASSURANCE_LEVELS[status] || status}${details ? ` (${details})` : ''}`;
}

function build(source, params) {
  const definition = getDefinition('BC-03');
  const inventory = source.inventory;
  const input = inventory.input_snapshot || {};
  const result = inventory.result_snapshot || {};
  const totals = result.totals || {};
  const activities = Array.isArray(inventory.activity_snapshot) ? inventory.activity_snapshot : [];
  const year = Number(params.reportingYear || source.reportingYear || String(inventory.reporting_period_end || '').slice(0, 4));
  const boundary = input.organizationalBoundary || {};
  const ops = input.operationalBoundary || {};
  const baseYear = input.baseYear || {};
  const s2acc = input.scope2Accounting || {};
  const marketApplicable = Boolean(s2acc.marketBasedApplicable) && num(totals.scope2MarketBasedKgCo2e) !== null;
  const scope3Included = ops.scope3Claim && ops.scope3Claim !== 'not_included' && num(totals.scope3KgCo2e) !== null;
  const facilities = Array.isArray(input.facilities) ? input.facilities : [];
  const includedFacilities = facilities.filter((f) => f.included);

  const gross = t(totals.grossScope1AndLocationScope2KgCo2e ?? ((num(totals.scope1KgCo2e) || 0) + (num(totals.scope2LocationBasedKgCo2e) || 0)));
  const prev = source.previousInventory?.totals || null;
  const prevLabel = source.previousInventory ? `Năm ${source.previousInventory.reportingYear || year - 1}` : null;

  // ── So với năm cơ sở ──
  const baseT = t(baseYear.emissionsKgCo2e);
  const basePct = baseT ? round(changePct(gross, baseT), 1) : null;
  const structural = String(baseYear.structuralChanges || '').trim();
  const threshold = num(baseYear.significanceThresholdPercent);
  const recalcNote = structural
    ? `Có — đã ghi nhận thay đổi cấu trúc hoặc phương pháp; cần đánh giá ảnh hưởng so với ngưỡng ${threshold === null ? 'chưa đặt' : `${threshold}%`}.`
    : 'Chưa ghi nhận thay đổi cấu trúc hoặc phương pháp.';
  const baseRows = [
    { item: 'Năm cơ sở', value: null, unit: '', note: baseYear.year ? String(baseYear.year) : 'Chưa chọn' },
    { item: 'Phát thải năm cơ sở (Scope 1 + 2)', value: baseT, unit: 'tCO₂e', note: '' },
    { item: `Phát thải năm ${year} (Scope 1 + 2)`, value: gross, unit: 'tCO₂e', note: '' },
    { item: 'Thay đổi so với năm cơ sở', value: basePct, unit: '%', note: '' },
    { item: 'Ngưỡng tính lại năm cơ sở', value: threshold, unit: '%', note: baseYear.recalculationPolicy || 'Chưa có chính sách' },
    { item: 'Thay đổi cấu trúc / phương pháp', value: null, unit: '', note: structural || 'Chưa ghi nhận' },
    { item: 'Cần xem xét tính lại năm cơ sở', value: null, unit: '', note: recalcNote }
  ];

  // ── Theo Scope, hạng mục và cách tính ──
  const groups = new Map();
  for (const a of activities) {
    const method = a.scope === 'scope2' ? (a.accountingMethod === 'market_based' ? MARKET : LOCATION) : '';
    const key = [a.scope, a.category, a.gas || 'CO2e', method].join('|');
    const g = groups.get(key) || { scope: SCOPE_LABELS[a.scope] || a.scope, category: categoryLabel(a.category), gas: a.gas || 'CO2e', method, kg: 0, sourceCount: 0 };
    g.kg += num(a.calculatedCo2eKg) || 0;
    g.sourceCount += 1;
    groups.set(key, g);
  }
  const gasRows = [...groups.values()]
    .map(({ kg, ...g }) => ({ ...g, tco2e: round(kg / 1000, 4) }))
    .sort((a, b) => a.scope.localeCompare(b.scope) || b.tco2e - a.tco2e);

  const separate = [
    { item: 'CO₂ sinh học', tco2e: t(totals.biogenicCo2Kg ?? input.biogenicCo2Kg) ?? 0, note: 'Báo cáo tách riêng, không trừ vào tổng.' },
    { item: 'Lượng loại bỏ (removals)', tco2e: t(totals.removalsCo2Kg ?? input.removalsCo2Kg) ?? 0, note: 'Báo cáo tách riêng, không trừ vào tổng.' },
    { item: 'Tín chỉ bù trừ đã hủy (offsets)', tco2e: t(totals.offsetsRetiredKgCo2e ?? input.offsetsRetiredKgCo2e) ?? 0, note: 'Báo cáo tách riêng, không trừ vào tổng.' }
  ];
  // Ba khoản tách riêng cũng ghi trong sheet "Theo Scope & khí" để số in trên PDF tra được trong XLSX.
  const separateRows = separate.map((r) => ({ scope: 'Tách riêng', category: r.item, gas: r.item === 'CO₂ sinh học' ? 'CO2' : 'CO2e', method: 'Không cộng vào tổng', tco2e: r.tco2e, sourceCount: null }));

  // ── Scope 2 hai cách tính (luôn 2 dòng) ──
  const s2Loc = t(totals.scope2LocationBasedKgCo2e);
  const s2Mkt = marketApplicable ? t(totals.scope2MarketBasedKgCo2e) : null;
  const s2Diff = s2Mkt === null || s2Loc === null ? null : round(s2Mkt - s2Loc, 4);
  const scope2Rows = [
    { method: 'Theo lưới điện (location-based)', tco2e: s2Loc, status: 'Đã tính', diffTco2e: null, diffPct: null,
      note: `Hệ số lưới điện${s2acc.locationBasedFactorVersion ? ` phiên bản ${s2acc.locationBasedFactorVersion}` : ''}.` },
    marketApplicable
      ? { method: 'Theo hợp đồng mua điện (market-based)', tco2e: s2Mkt, status: 'Đã tính', diffTco2e: s2Diff, diffPct: round(changePct(s2Mkt, s2Loc), 1),
        note: s2acc.marketBasedMethod || 'Theo hợp đồng / chứng chỉ điện.' }
      : { method: 'Theo hợp đồng mua điện (market-based)', tco2e: null, status: 'Chưa áp dụng', diffTco2e: null, diffPct: null,
        note: 'Chưa có hợp đồng mua điện hoặc chứng chỉ năng lượng tái tạo được ghi nhận.' }
  ];

  // ── Scope 3 theo hạng mục ──
  const scope3Kg = (category) => activities.filter((a) => a.scope === 'scope3' && a.category === category).reduce((sum, a) => sum + (num(a.calculatedCo2eKg) || 0), 0);
  const exclusions = Array.isArray(input.exclusions) ? input.exclusions : [];
  const scope3Rows = [
    ...(ops.scope3 || []).map((d) => ({
      category: categoryLabel(d.category), decision: DECISION_LABELS[d.status] || 'Chưa quyết định',
      tco2e: d.status === 'quantified' ? round(scope3Kg(d.category) / 1000, 4) : null, impactPct: null, rationale: d.rationale || ''
    })),
    ...exclusions.map((e) => ({ category: e.source, decision: 'Nguồn loại trừ', tco2e: null, impactPct: num(e.estimatedImpactPercent), rationale: e.rationale || '' }))
  ];

  // ── Ranh giới ──
  const boundaryRows = [
    ...(boundary.entities || []).map((e) => ({ kind: 'Pháp nhân', name: e.name, detail: num(e.ownershipPercent) === null ? '' : `Sở hữu ${e.ownershipPercent}%`, included: e.included ? 'Có' : 'Không', rationale: e.rationale || '' })),
    ...facilities.map((f) => ({ kind: 'Cơ sở', name: f.name, detail: f.country || '', included: f.included ? 'Có' : 'Không', rationale: f.rationale || '' }))
  ];

  // ── Khoảng trống ──
  const noEvidence = activities.filter((a) => !evidenceIds(a).length);
  const findingCodes = [...new Set((result.findings || []).map((f) => f.code))];
  const completeness = num(input.dataCompletenessPercent);
  const review = source.review || null;
  const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
  const gaps = [
    ...noEvidence.map((a) => ({ group: `Chứng từ nguồn ${a.sourceReference}`, status: 'Thiếu', risk: a.scope === 'scope3' ? 'Trung bình' : 'Cao', action: `Tải chứng từ cho nguồn ${a.sourceReference}`, deadline: null })),
    ...findingCodes.map((code) => {
      const [group, action, risk] = FINDING_TEXT[code] || ['Điểm cần kiểm tra trong bản kiểm kê', `Xử lý phát hiện của bản kiểm kê (mã ${code})`, 'Trung bình'];
      const detail = code === 'GHG_DATA_INCOMPLETE' && completeness !== null ? ` (hiện ${completeness}%)` : '';
      return { group, status: 'Cần xử lý', risk, action: `${action}${detail}`, deadline: null };
    }),
    ...exclusions.map((e) => {
      const impact = num(e.estimatedImpactPercent);
      return { group: `Nguồn loại trừ: ${e.source}`, status: 'Loại trừ', risk: impact !== null && impact >= 5 ? 'Cao' : (impact !== null && impact >= 1 ? 'Trung bình' : 'Thấp'),
        action: `Ước tính lại hoặc đưa vào kiểm kê: ${e.source}`, deadline: null };
    }),
    ...((result.missingInputs || []).length ? [{ group: 'Thông tin kiểm kê còn thiếu', status: 'Thiếu', risk: 'Cao', action: 'Điền các trường còn thiếu trong bản kiểm kê', deadline: null }] : []),
    ...(!review ? [{ group: 'Chưa có người rà soát bản kiểm kê', status: 'Thiếu', risk: 'Trung bình', action: 'Giao người rà soát nội bộ duyệt bản kiểm kê trước khi gửi đi', deadline: null }]
      : (REVIEW_LABELS[review.decision] ? [{ group: REVIEW_LABELS[review.decision], status: 'Cần xử lý', risk: 'Cao', action: 'Xử lý ý kiến của người rà soát rồi lập lại bản kiểm kê', deadline: null }] : [])),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i }))
    // Ảnh hưởng cao lên đầu (giữ thứ tự gốc khi cùng mức) — đề xuất và "Việc nên làm trước" lấy từ đầu danh sách.
    .sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i)
    .map(({ g }) => g);

  const evidence = Array.isArray(inventory.evidence_snapshot) ? inventory.evidence_snapshot : [];
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: activities.length ? ((activities.length - noEvidence.length) / activities.length) * 100 : null,
    verifiedPct: evidence.length ? (evidence.filter((e) => CONTROLLED_EVIDENCE.has(e.status)).length / evidence.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Tổng phát thải Scope 1 + 2 (theo lưới điện)', gross, 'tCO₂e', { previous: prev ? t(prev.grossScope1AndLocationScope2KgCo2e) : null }),
    kpi('KPI-02', 'Scope 1', t(totals.scope1KgCo2e), 'tCO₂e', { previous: prev ? t(prev.scope1KgCo2e) : null }),
    kpi('KPI-03', 'Scope 2 theo lưới điện', s2Loc, 'tCO₂e', { previous: prev ? t(prev.scope2LocationBasedKgCo2e) : null }),
    kpi('KPI-04', 'Scope 2 theo hợp đồng mua điện', s2Mkt, 'tCO₂e', marketApplicable
      ? { previous: prev ? t(prev.scope2MarketBasedKgCo2e) : null } : { status: 'missing' }),
    kpi('KPI-05', SCOPE3_CLAIM_LABELS[ops.scope3Claim] && scope3Included ? `Scope 3 (${ops.scope3Claim === 'screened' ? 'sàng lọc' : 'đầy đủ'})` : 'Scope 3',
      scope3Included ? t(totals.scope3KgCo2e) : null, 'tCO₂e', scope3Included ? { previous: prev ? t(prev.scope3KgCo2e) : null } : { status: 'missing' }),
    kpi('KPI-06', 'So với năm cơ sở (Scope 1 + 2)', basePct, baseYear.year ? `% so với năm ${baseYear.year}` : '%',
      { status: basePct === null ? 'missing' : (structural || basePct > 0 ? 'watch' : 'ok') })
  ];


  const approach = APPROACH_LABELS[boundary.approach] || 'chưa chọn cách xác định ranh giới';
  const assurance = assuranceLabel(result, input);
  const sheets = [
    sheet('RANHGIOI', 'Ranh giới & cơ sở', `Ranh giới tổ chức theo ${approach}; pháp nhân và cơ sở được đưa vào hay loại ra.`, 'Biết bản kiểm kê gồm những đơn vị nào.', [
      { key: 'kind', header: 'Loại' }, { key: 'name', header: 'Tên' }, { key: 'detail', header: 'Chi tiết' },
      { key: 'included', header: 'Trong ranh giới' }, { key: 'rationale', header: 'Lý do' }
    ], boundaryRows),
    sheet('KHI', 'Theo Scope & khí', 'Phát thải theo Scope, hạng mục, loại khí và cách tính (Scope 2); cuối bảng là các khoản báo cáo tách riêng, không cộng vào tổng.', 'Xem phát thải đến từ đâu.', [
      { key: 'scope', header: 'Scope' }, { key: 'category', header: 'Hạng mục' }, { key: 'gas', header: 'Khí' }, { key: 'method', header: 'Cách tính' },
      { key: 'tco2e', header: 'Phát thải (tCO₂e)', numFmt: '#,##0.000' }, { key: 'sourceCount', header: 'Số dòng dữ liệu', numFmt: '0' }
    ], [...gasRows, ...separateRows]),
    sheet('SCOPE2', 'Scope 2 hai cách', 'Scope 2 theo lưới điện và theo hợp đồng mua điện, trình bày song song.', 'So sánh hai cách tính Scope 2.', [
      { key: 'method', header: 'Cách tính' }, { key: 'tco2e', header: 'Phát thải (tCO₂e)', numFmt: '#,##0.000' }, { key: 'status', header: 'Trạng thái' },
      { key: 'diffTco2e', header: 'Chênh với lưới điện (tCO₂e)', numFmt: '#,##0.000' }, { key: 'diffPct', header: 'Chênh (%)', numFmt: '0.0' }, { key: 'note', header: 'Ghi chú' }
    ], scope2Rows),
    sheet('SCOPE3', 'Scope 3 hạng mục', `${SCOPE3_CLAIM_LABELS[ops.scope3Claim] || 'Chưa nêu phạm vi Scope 3'}; quyết định theo từng hạng mục và các nguồn loại trừ.`, 'Biết hạng mục nào đã tính, loại trừ và mức ảnh hưởng.', [
      { key: 'category', header: 'Hạng mục / nguồn' }, { key: 'decision', header: 'Quyết định' }, { key: 'tco2e', header: 'Phát thải (tCO₂e)', numFmt: '#,##0.000' },
      { key: 'impactPct', header: 'Ước tính ảnh hưởng (%)', numFmt: '0.0' }, { key: 'rationale', header: 'Lý do' }
    ], scope3Rows),
    sheet('NAMCOSO', 'So với năm cơ sở', 'So sánh phát thải Scope 1 + 2 với năm cơ sở và chính sách tính lại.', 'Biết có cần tính lại năm cơ sở không.', [
      { key: 'item', header: 'Chỉ tiêu' }, { key: 'value', header: 'Giá trị', numFmt: '#,##0.0' }, { key: 'unit', header: 'Đơn vị' }, { key: 'note', header: 'Ghi chú' }
    ], baseRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Bản kiểm kê', value: `${inventory.inventory_reference} (lần ${inventory.revision}), kỳ ${formatDateVi(inventory.reporting_period_start)}–${formatDateVi(inventory.reporting_period_end)}` },
      { item: 'Ranh giới tổ chức', value: `Theo ${approach}. ${boundary.description || ''}`.trim() },
      { item: 'Phạm vi', value: SCOPE3_CLAIM_LABELS[ops.scope3Claim] || 'Chưa nêu phạm vi Scope 3' },
      { item: 'Bộ quy tắc', value: inventory.ruleset_version || result.rulesetVersion || '' },
      { item: 'Cơ sở GWP', value: s2acc.gwpBasis || '' },
      { item: 'Mức đầy đủ dữ liệu', value: completeness === null ? 'Chưa nêu' : `${completeness}%` },
      { item: 'Độ không chắc chắn', value: input.uncertaintyAssessment || 'Chưa đánh giá' },
      { item: 'Thẩm tra', value: assurance },
      { item: 'Rà soát nội bộ', value: review ? `${review.decision === 'approved_for_internal_report' ? 'Đã duyệt' : (REVIEW_LABELS[review.decision] || review.decision)}${review.created_at ? ` (${formatDateVi(review.created_at)})` : ''}` : 'Chưa rà soát' }
    ])
  ];

  return {
    meta: {
      code: 'BC-03', title: definition.title, companyName: source.company?.name || input.reportingEntityName || '',
      subjectLabel: `Toàn doanh nghiệp · ${approach} · ${includedFacilities.length}\u00A0cơ sở`,
      periodLabel: `Năm ${year}`, previousPeriodLabel: prevLabel, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: {
      totals: 'Tổng = Scope 1 + Scope 2 theo lưới điện; Scope 3, CO₂ sinh học, lượng loại bỏ và bù trừ báo cáo riêng.',
      baseYear: 'Cần xem xét tính lại năm cơ sở khi có thay đổi cấu trúc hoặc phương pháp; ngưỡng theo chính sách của doanh nghiệp.'
    },
    context: {
      references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never,
      assuranceStatus: assurance, scope3Claim: SCOPE3_CLAIM_LABELS[ops.scope3Claim] || 'Chưa nêu', boundaryApproach: approach,
      reviewStatus: review ? review.decision : 'not_reviewed'
    },
    glossary: [...GLOSSARY,
      { term: 'Scope 3', meaning: 'Phát thải gián tiếp khác trong chuỗi giá trị (nguyên liệu mua vào, vận chuyển, đi công tác…).' },
      { term: 'Theo lưới điện / theo hợp đồng', meaning: 'Hai cách tính Scope 2: dùng hệ số lưới điện trung bình, hoặc hệ số theo hợp đồng / chứng chỉ điện đã mua.' },
      { term: 'Năm cơ sở', meaning: 'Năm dùng làm mốc để so sánh phát thải qua các năm.' }],
    special: {
      scopeBars: [
        { label: 'Scope 1', value: t(totals.scope1KgCo2e) },
        { label: 'Scope 2 (theo lưới điện)', value: s2Loc },
        ...(marketApplicable ? [{ label: 'Scope 2 (theo hợp đồng)', value: s2Mkt }] : []),
        ...(scope3Included ? [{ label: `Scope 3 (${ops.scope3Claim === 'screened' ? 'sàng lọc' : 'đầy đủ'})`, value: t(totals.scope3KgCo2e) }] : [])
      ],
      baseYear: baseRows.filter((r) => r.item !== 'Năm cơ sở'),
      separate
    }
  };
}

module.exports = { build, gate, CATEGORY_LABELS, FINDING_TEXT };
