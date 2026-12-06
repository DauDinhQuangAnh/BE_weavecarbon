const { getDefinition } = require('../definitions');
const { CBAM_RULESET } = require('../../../shared/cbamRuleset');
const { GLOSSARY, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

// Nhóm hàng và gói tính của từng mục trong Phụ lục I (theo tiền tố mã CN).
const GROUPS = [
  { test: /^(2507|2523)/, group: 'Xi măng', packId: 'cement' },
  { test: /^27160000/, group: 'Điện', packId: null },
  { test: /^28041000/, group: 'Hydro', packId: null },
  { test: /^(2808|2814|28342100|3102|3105)/, group: 'Phân bón', packId: 'fertiliser_chemicals' },
  { test: /^(72|73)/, group: 'Sắt thép', packId: 'steel' },
  { test: /^76/, group: 'Nhôm', packId: 'aluminium' }
];
const EXCLUDED_CHAPTERS = { 61: 'Hàng dệt may', 62: 'Hàng dệt may', 64: 'Giày dép' };
const PACK_LABELS = { steel: 'thép', cement: 'xi măng', aluminium: 'nhôm', fertiliser_chemicals: 'phân bón / hóa chất' };
const LEVEL_LABELS = { heading: 'Khớp mục cấp nhóm', prefix: 'Chỉ khớp tiền tố', excluded: 'Không thuộc Phụ lục I', none: 'Không khớp mục nào' };
const SCOPE_LABELS = { heading: 'Thuộc phạm vi theo bảng mã', prefix: 'Có thể thuộc phạm vi — cần hải quan / pháp lý rà soát', excluded: 'Không thuộc phạm vi CBAM', none: 'Không thuộc phạm vi CBAM' };
const PROCESS_LABELS = {
  eaf: 'Lò hồ quang điện (EAF)', bof: 'Lò thổi oxy (BOF)', bf: 'Lò cao (BF)', rolling: 'Cán thép', kiln: 'Lò nung clinker', clinker: 'Sản xuất clinker',
  grinding: 'Nghiền xi măng', smelting: 'Điện phân nhôm', casting: 'Đúc nhôm', ammonia: 'Sản xuất amoniac'
};
const CATEGORY = {
  process: { label: 'Quá trình', part: 'direct' }, fuel: { label: 'Nhiên liệu', part: 'direct' }, feedstock: { label: 'Nguyên liệu phản ứng', part: 'direct' },
  steam: { label: 'Hơi / nhiệt mua vào', part: 'direct' }, electricity: { label: 'Điện', part: 'indirect' }, material: { label: 'Vật liệu mua vào', part: 'precursor' },
  transport: { label: 'Vận chuyển', part: 'outside' }, waste: { label: 'Chất thải', part: 'outside' }, water: { label: 'Nước', part: 'outside' }
};
const PART_LABELS = { direct: 'Trực tiếp', indirect: 'Gián tiếp (điện)', precursor: 'Tiền chất', outside: 'Ngoài ranh giới CBAM' };
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
const PRECURSOR_FACTOR = 'Hệ số gói ngành (chưa có số NCC tiền chất)';

/** Sàng lọc mã CN theo bảng mã Phụ lục I có phiên bản. Không bao giờ coi khớp tiền tố là chắc chắn thuộc phạm vi. */
function screenCnCode(rawCode) {
  const code = String(rawCode || '').replace(/[\s.]/g, '');
  const chapter = Number(code.slice(0, 2));
  if (EXCLUDED_CHAPTERS[chapter]) {
    return { code, chapter, level: 'excluded', inScope: false, matchedEntry: null, group: EXCLUDED_CHAPTERS[chapter], packId: null, label: SCOPE_LABELS.excluded };
  }
  // Mã nhập dài hơn hoặc bằng mục: khớp theo mục; mã nhập ngắn hơn mục (vd. 2716 so với 27160000): chỉ khớp một phần.
  const covering = CBAM_RULESET.prefixes.filter((p) => code.startsWith(p)).sort((a, b) => b.length - a.length)[0];
  const partial = covering ? null : CBAM_RULESET.prefixes.find((p) => p.startsWith(code));
  const entry = covering || partial;
  if (!entry) return { code, chapter, level: 'none', inScope: false, matchedEntry: null, group: null, packId: null, label: SCOPE_LABELS.none };
  const level = covering && entry.length >= 4 ? 'heading' : 'prefix';
  const meta = GROUPS.find((g) => g.test.test(entry)) || { group: 'Hàng thuộc Phụ lục I', packId: null };
  return { code, chapter, level, inScope: true, matchedEntry: entry, group: meta.group, packId: meta.packId, label: SCOPE_LABELS[level] };
}

function gate(source, params = {}) {
  const screen = screenCnCode(source.cnCode || params.cnCode);
  if (screen.level === 'excluded') {
    return { ok: false, code: 'AI_REPORT_CBAM_OUT_OF_SCOPE',
      message: `Mã CN ${screen.code} thuộc chương ${screen.chapter} (${screen.group.toLowerCase()}) nên không thuộc Phụ lục I của CBAM; không lập báo cáo này. Yêu cầu của thị trường EU cho sản phẩm xem ở báo cáo BC-14.` };
  }
  if (!screen.inScope) {
    return { ok: false, code: 'AI_REPORT_CBAM_OUT_OF_SCOPE', message: `Mã CN ${screen.code} không khớp mục nào trong Phụ lục I (bảng mã ${CBAM_RULESET.version}) nên không lập báo cáo CBAM.` };
  }
  if (!screen.packId) {
    return { ok: false, code: 'AI_REPORT_NO_EMBEDDED_DATA', message: `Hệ thống chưa có gói tính phát thải cho nhóm hàng ${screen.group.toLowerCase()}, nên chưa lập được số liệu nội hàm.` };
  }
  if (!source.pilot) {
    return { ok: false, code: 'AI_REPORT_NO_EMBEDDED_DATA', message: `Chưa có bản tính thí điểm ngành ${PACK_LABELS[screen.packId]} cho kỳ này. Hãy lập bản tính trong mục Gói ngành rồi tạo lại báo cáo.` };
  }
  if (source.pilot.status === 'needs_information' || (source.pilot.lines || []).some((l) => l.kgCo2e === null || l.kgCo2e === undefined)) {
    return { ok: false, code: 'AI_REPORT_EMBEDDED_INCOMPLETE', message: 'Bản tính thí điểm còn thiếu thông tin (có hệ số chưa được duyệt), nên chưa tính được phát thải nội hàm.' };
  }
  return { ok: true };
}

function build(source, params) {
  const definition = getDefinition('BC-08');
  const screen = screenCnCode(source.cnCode || params.cnCode);
  const pilot = source.pilot;
  const output = Number(pilot.output_tonnes) || 0;
  const perTonne = (kg) => (output > 0 ? round(kg / 1000 / output, 3) : null);
  const t = (kg) => round(kg / 1000, 3);

  const lines = (pilot.lines || []).map((l) => {
    const cat = CATEGORY[l.category] || { label: 'Khác', part: 'outside' };
    return { part: cat.part, category: cat.label, source: l.sourceReference, quantity: Number(l.activityQuantity), unit: l.activityUnit, kg: Number(l.kgCo2e) || 0, isProxy: Boolean(l.isProxy) };
  });
  const sumKg = (part) => lines.filter((l) => l.part === part).reduce((a, l) => a + l.kg, 0);
  const kg = { direct: sumKg('direct'), indirect: sumKg('indirect'), precursor: sumKg('precursor'), outside: sumKg('outside') };
  const embeddedKg = kg.direct + kg.indirect + kg.precursor;
  const share = (v) => (embeddedKg > 0 ? round((v / embeddedKg) * 100, 1) : null);
  const emissionRows = [
    { component: PART_LABELS.direct, tco2e: t(kg.direct), perTonne: perTonne(kg.direct), sharePct: share(kg.direct) },
    { component: PART_LABELS.indirect, tco2e: t(kg.indirect), perTonne: perTonne(kg.indirect), sharePct: share(kg.indirect) },
    { component: PART_LABELS.precursor, tco2e: t(kg.precursor), perTonne: perTonne(kg.precursor), sharePct: share(kg.precursor) },
    { component: 'Tổng phát thải nội hàm', tco2e: t(embeddedKg), perTonne: perTonne(embeddedKg), sharePct: embeddedKg > 0 ? 100 : null },
    { component: 'Ngoài ranh giới CBAM (không tính)', tco2e: t(kg.outside), perTonne: null, sharePct: null }
  ];
  const activityRows = lines.map((l) => ({ part: PART_LABELS[l.part], category: l.category, source: l.source, quantity: l.quantity, unit: l.unit, tco2e: t(l.kg),
    // Tiền chất luôn tính theo hệ số của gói ngành: bản tính thí điểm chưa có số do nhà cung cấp tiền chất công bố.
    dataSource: l.isProxy ? 'Hệ số thay thế (proxy)' : (l.part === 'precursor' ? PRECURSOR_FACTOR : 'Số liệu thực tế của cơ sở') }));
  const precursorRows = lines.filter((l) => l.part === 'precursor').map((l) => ({ source: l.source, quantity: l.quantity, unit: l.unit, tco2e: t(l.kg), perTonne: perTonne(l.kg),
    note: 'Tính theo hệ số của gói ngành; chưa có số do nhà cung cấp tiền chất công bố' }));

  const electricity = lines.filter((l) => l.part === 'indirect');
  const mwh = electricity.reduce((a, l) => a + (/^kwh$/i.test(l.unit) ? l.quantity / 1000 : (/^mwh$/i.test(l.unit) ? l.quantity : 0)), 0);
  const verified = (pilot.evidence || []).some((e) => e.status === 'third_party_verified');
  const facility = pilot.facility || {};
  const route = PROCESS_LABELS[pilot.process?.process_type] || pilot.process?.name || '';
  const vi = (v, digits) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits }).format(v);
  const fmtTonnes = (v) => `${vi(v, 1)} tấn`;
  // 10 thông tin nhà nhập khẩu EU thường hỏi cho hàng CBAM.
  const reqRows = [
    { item: 'Mã CN của hàng', status: screen.level === 'heading' ? 'Có' : 'Cần rà soát', value: screen.code, note: screen.label },
    { item: 'Cơ sở sản xuất và nước xuất xứ', status: facility.name ? 'Có' : 'Chưa có', value: facility.name ? `${facility.name} (${facility.country_code || '—'})` : '', note: '' },
    { item: 'Tuyến sản xuất', status: route ? 'Có' : 'Chưa có', value: route, note: '' },
    { item: 'Sản lượng của kỳ', status: output > 0 ? 'Có' : 'Chưa có', value: output > 0 ? fmtTonnes(output) : '', note: `${formatDateVi(pilot.period_start)}–${formatDateVi(pilot.period_end)}` },
    { item: 'Phát thải trực tiếp riêng', status: kg.direct > 0 ? 'Có' : 'Chưa có', value: kg.direct > 0 ? `${vi(perTonne(kg.direct), 3)} tCO₂e/tấn` : '', note: '' },
    { item: 'Lượng điện tiêu thụ', status: mwh > 0 ? 'Có' : 'Chưa có', value: mwh > 0 ? `${vi(mwh, 1)} MWh` : '', note: '' },
    { item: 'Tiền chất và phát thải nội hàm của tiền chất', status: precursorRows.length ? 'Cần rà soát' : 'Có', value: precursorRows.length ? `${precursorRows.length} tiền chất` : 'Không dùng tiền chất mua vào',
      note: precursorRows.length ? 'Đang tính theo hệ số, chưa có số của nhà cung cấp' : '' },
    { item: 'Giá carbon đã trả tại nước xuất xứ', status: 'Chưa có', value: '', note: 'Chưa có thông tin trong hệ thống' },
    { item: 'Báo cáo thẩm tra độc lập', status: verified ? 'Có' : 'Chưa có', value: '', note: verified ? '' : 'Chứng từ của bản tính mới ở mức đã khóa, chưa có bên thẩm tra' },
    { item: 'Phương pháp tính được chuyên gia duyệt', status: pilot.pack_approval_status === 'approved' ? 'Có' : 'Chưa có', value: pilot.pack_version || '', note: 'Gói tính đang chờ chuyên gia phê duyệt' }
  ];
  const missingReq = reqRows.filter((r) => r.status === 'Chưa có');

  const gaps = [
    ...(!verified ? [{ group: 'Chưa có báo cáo thẩm tra độc lập', status: 'Thiếu', risk: 'Cao', action: 'Mời bên thẩm tra được công nhận thẩm tra số liệu phát thải nội hàm', deadline: null }] : []),
    ...(screen.level === 'prefix' ? [{ group: 'Mã CN chỉ khớp tiền tố', status: 'Cần rà soát', risk: 'Cao', action: `Nhờ hải quan / pháp lý xác nhận mã CN ${screen.code} có thuộc Phụ lục I không`, deadline: null }] : []),
    ...lines.filter((l) => l.isProxy).map((l) => ({ group: `Dòng dùng hệ số thay thế: ${l.source}`, status: 'Hệ số thay thế', risk: 'Cao', action: `Thay hệ số thay thế bằng số đo thực tế cho ${l.source.charAt(0).toLowerCase()}${l.source.slice(1)}`, deadline: null })),
    ...(precursorRows.length ? [{ group: 'Tiền chất đang tính theo hệ số', status: 'Cần rà soát', risk: 'Trung bình', action: 'Đề nghị nhà cung cấp tiền chất gửi số liệu phát thải nội hàm thực tế', deadline: null }] : []),
    ...(pilot.pack_approval_status !== 'approved' ? [{ group: 'Phương pháp tính chưa được chuyên gia duyệt', status: 'Chờ duyệt', risk: 'Trung bình', action: `Gửi gói tính ngành ${PACK_LABELS[screen.packId] || ''} cho chuyên gia phê duyệt`.trim(), deadline: null }] : []),
    { group: 'Chưa có thông tin giá carbon đã trả tại nước xuất xứ', status: 'Thiếu', risk: 'Trung bình', action: 'Ghi nhận giá carbon đã trả tại nước xuất xứ (nếu có) kèm chứng từ', deadline: null },
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: (pilot.evidence || []).length ? 100 : 0,
    verifiedPct: (pilot.evidence || []).length ? ((pilot.evidence || []).filter((e) => e.status === 'third_party_verified').length / pilot.evidence.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Phát thải nội hàm trên mỗi tấn', perTonne(embeddedKg), 'tCO₂e/tấn', { status: verified ? 'ok' : 'watch', digits: 3 }),
    kpi('KPI-02', 'Phát thải trực tiếp trên mỗi tấn', perTonne(kg.direct), 'tCO₂e/tấn', { digits: 3 }),
    kpi('KPI-03', 'Phát thải gián tiếp trên mỗi tấn', perTonne(kg.indirect), 'tCO₂e/tấn', { digits: 3 }),
    kpi('KPI-04', 'Phát thải của tiền chất trên mỗi tấn', perTonne(kg.precursor), 'tCO₂e/tấn', { digits: 3 }),
    kpi('KPI-05', 'Sản lượng của kỳ', round(output, 1), 'tấn'),
    kpi('KPI-06', 'Thông tin nhà nhập khẩu thường cần', missingReq.length, `/${reqRows.length} mục chưa có`, { status: missingReq.length ? 'risk' : 'ok' })
  ];

  const screeningRows = [
    { item: 'Mã CN', value: screen.code },
    { item: 'Bảng mã', value: `${CBAM_RULESET.version} (hiệu lực ${formatDateVi(CBAM_RULESET.effectiveFrom)})` },
    { item: 'Mục khớp trong Phụ lục I', value: screen.matchedEntry || '—' },
    { item: 'Mức khớp', value: LEVEL_LABELS[screen.level] },
    { item: 'Nhóm hàng', value: screen.group || '—' },
    { item: 'Kết luận', value: screen.label },
    { item: 'Gói tính dùng cho số liệu', value: `${pilot.pack_version} (${pilot.study_reference}, bản ${pilot.revision})` }
  ];
  const sheets = [
    sheet('PHAMVI', 'Sàng lọc phạm vi', 'Kết quả đối chiếu mã CN với bảng mã Phụ lục I của CBAM.', 'Biết hàng có thuộc phạm vi CBAM không và vì sao.', [
      { key: 'item', header: 'Nội dung' }, { key: 'value', header: 'Kết quả' }
    ], screeningRows),
    sheet('PHATTHAI', 'Phát thải theo hàng', 'Phát thải nội hàm của hàng: trực tiếp, gián tiếp (điện) và tiền chất, trên tổng sản lượng của kỳ.', 'Biết mỗi tấn hàng mang bao nhiêu phát thải.', [
      { key: 'component', header: 'Thành phần' }, { key: 'tco2e', header: 'tCO₂e cả kỳ', numFmt: '#,##0.000' },
      { key: 'perTonne', header: 'tCO₂e/tấn', numFmt: '0.000' }, { key: 'sharePct', header: '% tổng nội hàm', numFmt: '0.0' }
    ], emissionRows),
    sheet('HOATDONG', 'Dòng hoạt động', 'Từng dòng số liệu của bản tính thí điểm, thuộc phần nào và là số thực tế hay hệ số thay thế.', 'Lần lại nguồn của từng con số.', [
      { key: 'part', header: 'Phần' }, { key: 'category', header: 'Loại' }, { key: 'source', header: 'Nguồn' },
      { key: 'quantity', header: 'Lượng', numFmt: '#,##0.##' }, { key: 'unit', header: 'Đơn vị' }, { key: 'tco2e', header: 'tCO₂e', numFmt: '#,##0.000' },
      { key: 'dataSource', header: 'Loại số liệu' }
    ], activityRows),
    sheet('TIENCHAT', 'Tiền chất', 'Vật liệu mua vào được tính là tiền chất (precursor) và phát thải nội hàm của chúng.', 'Biết phần phát thải đến từ đầu vào mua ngoài.', [
      { key: 'source', header: 'Tiền chất' }, { key: 'quantity', header: 'Lượng', numFmt: '#,##0.##' }, { key: 'unit', header: 'Đơn vị' },
      { key: 'tco2e', header: 'tCO₂e', numFmt: '#,##0.000' }, { key: 'perTonne', header: 'tCO₂e/tấn hàng', numFmt: '0.000' }, { key: 'note', header: 'Ghi chú' }
    ], precursorRows),
    sheet('YEUCAU', 'Thông tin nhà NK cần', 'Các thông tin nhà nhập khẩu EU thường yêu cầu cho hàng CBAM, đã có hay còn thiếu.', 'Biết còn phải chuẩn bị gì trước khi gửi số liệu.', [
      { key: 'item', header: 'Thông tin' }, { key: 'status', header: 'Trạng thái' }, { key: 'value', header: 'Giá trị' }, { key: 'note', header: 'Ghi chú' }
    ], reqRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Mã CN', value: screen.code },
      { item: 'Cơ sở sản xuất', value: facility.name ? `${facility.facility_reference || ''} · ${facility.name}`.replace(/^ · /, '') : '—' },
      { item: 'Kỳ của bản tính', value: `${formatDateVi(pilot.period_start)}–${formatDateVi(pilot.period_end)}` },
      { item: 'Ranh giới', value: 'Trực tiếp = quá trình, nhiên liệu, nguyên liệu phản ứng, hơi/nhiệt mua vào; gián tiếp = điện; tiền chất = vật liệu mua vào; vận chuyển, chất thải, nước không tính.' },
      { item: 'Không tính', value: 'Nghĩa vụ tài chính, giá chứng chỉ CBAM.' }
    ])
  ];

  const periodLabel = `${formatDateVi(pilot.period_start)}–${formatDateVi(pilot.period_end)}`;
  return {
    meta: {
      code: 'BC-08', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: [`CN ${screen.code}`, facility.name, source.importerName || params.importerName].filter(Boolean).join(' · '),
      periodLabel, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { screening: 'Khớp mục cấp chương hoặc mã nhập ngắn hơn mục: chỉ khớp tiền tố, cần rà soát.', boundary: 'Vận chuyển, chất thải, nước nằm ngoài ranh giới CBAM.' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, cnCode: screen.code },
    glossary: [...GLOSSARY, { term: 'CBAM', meaning: 'Cơ chế điều chỉnh biên giới carbon của EU.' }, { term: 'Tiền chất', meaning: 'Vật liệu đầu vào có phát thải nội hàm riêng (vd. gang thỏi, clinker).' }],
    special: {
      screening: screeningRows, scopeLevel: screen.level, scopeLabel: screen.label,
      emissions: emissionRows
    }
  };
}

module.exports = { build, gate, screenCnCode };
