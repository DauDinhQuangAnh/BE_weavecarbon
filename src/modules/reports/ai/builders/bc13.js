const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

// Theo danh mục hồ sơ của hệ thống, vận đơn (do hãng vận tải phát hành) và phụ lục carbon (WeaveCarbon tạo) cùng thuộc nhóm R03.
const DOC_LABELS = {
  commercial_invoice: 'Hóa đơn thương mại (R01)',
  packing_list: 'Phiếu đóng gói (R02)',
  bill_of_lading: 'Vận đơn của hãng vận tải (R03)',
  vn_customs_handoff: 'Dữ liệu tờ khai xuất khẩu VNACCS (R04)',
  eu_import_handoff: 'Dữ liệu tờ khai nhập khẩu EU (R05)',
  ics2_dataset: 'Dữ liệu ENS / ICS2 (R06)',
  origin_workbook: 'Hồ sơ xuất xứ EVFTA (R07)',
  carbon_annex: 'Phụ lục carbon kèm vận đơn (R03)'
};
const DOC_STATUS = { draft: 'Nháp', blocked: 'Bị chặn', ready: 'Sẵn sàng, chưa phát hành', issued: 'Đã phát hành', superseded: 'Đã bị thay thế', failed: 'Lỗi tạo file' };
const CARRIER_STATUS = { received: 'Đã nhận', draft: 'Nháp', verified: 'Đã kiểm tra', superseded: 'Đã bị thay thế' };
const REVIEW_LABELS = { approved: 'Đã duyệt', rejected: 'Từ chối', changes_requested: 'Yêu cầu sửa' };
const EVENT_LABELS = {
  broker_received: 'Broker đã nhận', broker_validated: 'Broker đã kiểm tra', broker_rejected: 'Broker trả lại',
  authority_submitted: 'Đã gửi cơ quan hải quan', authority_accepted: 'Cơ quan hải quan đã tiếp nhận', authority_rejected: 'Cơ quan hải quan từ chối',
  authority_released: 'Cơ quan hải quan cho giải phóng hàng', authority_cancelled: 'Cơ quan hải quan hủy tờ khai',
  amendment_requested: 'Yêu cầu sửa đổi', amendment_submitted: 'Đã gửi sửa đổi'
};
const REJECTIONS = new Set(['broker_rejected', 'authority_rejected', 'amendment_requested']);
const PARTY = { exporter: 'bên xuất khẩu', importer: 'bên nhập khẩu', consignee: 'người nhận hàng', notifyParty: 'bên được thông báo' };
const PARTY_FIELD = { name: 'Tên', address: 'Địa chỉ', country: 'Quốc gia', contact: 'Liên hệ' };
const PROFILE_FIELDS = {
  importerEori: 'Mã EORI của nhà nhập khẩu', importerVatId: 'Mã VAT của nhà nhập khẩu', exporterTaxId: 'Mã số thuế bên xuất khẩu',
  carrierName: 'Hãng vận chuyển', invoiceNumber: 'Số hóa đơn', invoiceDate: 'Ngày hóa đơn', invoiceIssuePlace: 'Nơi lập hóa đơn',
  currency: 'Đơn vị tiền tệ', paymentTerms: 'Điều kiện thanh toán', transportMode: 'Phương thức vận tải', portOfLoading: 'Cảng / nơi xếp hàng',
  portOfDischarge: 'Cảng / nơi dỡ hàng', packingListNumber: 'Số phiếu đóng gói', packingListDate: 'Ngày phiếu đóng gói',
  incotermCode: 'Điều kiện Incoterm', incotermLocation: 'Địa điểm Incoterm', poContractId: 'Số PO / hợp đồng', freightAmount: 'Cước vận chuyển',
  insuranceAmount: 'Phí bảo hiểm', customsValueBasis: 'Căn cứ trị giá hải quan', customsValueAmount: 'Trị giá hải quan', discountAmount: 'Chiết khấu', surchargeAmount: 'Phụ phí'
};
const LINE_FIELDS = {
  hsCode: 'mã HS/CN', hsCodeSource: 'nguồn xác định mã HS/CN', hsCodeRuleset: 'phiên bản bảng mã HS/CN', quantity: 'số lượng', unitPrice: 'đơn giá',
  netWeightKg: 'trọng lượng tịnh', grossWeightKg: 'trọng lượng cả bì', originCountry: 'xuất xứ', goodsDescription: 'mô tả hàng', unit: 'đơn vị tính', currency: 'tiền tệ'
};
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
const OK = 'Khớp';
const DIFF = 'Lệch';

function fieldLabel(path) {
  const p = String(path || '');
  let m = p.match(/^profile\.(exporter|importer|consignee|notifyParty)\.(\w+)$/);
  if (m) return `${PARTY_FIELD[m[2]] || 'Thông tin'} ${PARTY[m[1]]}`;
  m = p.match(/^profile\.(\w+)$/);
  if (m) return PROFILE_FIELDS[m[1]] || 'Thông tin hồ sơ xuất khẩu';
  m = p.match(/^lines\[(\d+)\]\.(\w+)$/);
  if (m) return `Dòng ${Number(m[1]) + 1}: ${LINE_FIELDS[m[2]] || 'thông tin dòng hàng'}`;
  m = p.match(/^packages\[(\d+)\]\.(\w+)$/);
  if (m) return `Kiện ${Number(m[1]) + 1}: ${LINE_FIELDS[m[2]] || 'thông tin kiện'}`;
  if (p === 'lines') return 'Dòng hàng';
  return 'Thông tin khác của hồ sơ xuất khẩu';
}

function gate(source) {
  if (!source.shipment) return { ok: false, code: 'AI_REPORT_NO_SHIPMENT', message: 'Chưa có lô hàng nào (hoặc không tìm thấy mã lô hàng đã nhập).' };
  if (!source.profile) return { ok: false, code: 'AI_REPORT_NO_EXPORT_PROFILE', message: 'Lô hàng này chưa có hồ sơ xuất khẩu. Hãy nhập thông tin xuất khẩu ở trang Lô hàng hoặc dùng dữ liệu mẫu.' };
  return { ok: true };
}

/** So khớp các giá trị có mặt: số kiện phải bằng nhau, còn lại theo dung sai tương đối. */
function compare(values, tolerance) {
  const present = values.filter((v) => v !== null && v !== undefined);
  if (present.length < 2) return 'Thiếu dữ liệu';
  const base = present[0];
  return present.every((v) => Math.abs(v - base) <= Math.max(tolerance === 0 ? 0 : 0.01, Math.abs(base) * tolerance)) ? OK : DIFF;
}

function build(source) {
  const definition = getDefinition('BC-13');
  const { shipment, profile } = source;
  const reference = shipment.reference_number || String(shipment.id).slice(0, 8);
  const market = String(profile.target_market || '').toUpperCase();
  const lines = source.lines || [];
  const pkg = source.packageSummary || {};
  const carrier = (source.carrierDocuments || []).find((d) => d.document_type === 'bill_of_lading') || (source.carrierDocuments || [])[0] || null;
  const docs = source.documents || [];
  const lastChange = profile.updated_at ? String(profile.updated_at) : null;

  // ── Danh mục chứng từ ──
  const requiredTypes = ['commercial_invoice', 'packing_list', 'bill_of_lading', 'vn_customs_handoff',
    ...(market === 'EU' ? ['eu_import_handoff', 'ics2_dataset'] : []), ...(profile.preferential_origin_claim ? ['origin_workbook'] : [])];
  const optionalTypes = ['carbon_annex', ...(market !== 'EU' ? ['eu_import_handoff', 'ics2_dataset'] : []), ...(!profile.preferential_origin_claim ? ['origin_workbook'] : [])];
  const listed = [...requiredTypes, ...optionalTypes.filter((t) => t === 'carbon_annex' || docs.some((d) => d.document_type === t))];
  const docRows = listed.map((type) => {
    const required = requiredTypes.includes(type) ? 'Cần có' : 'Tùy chọn';
    if (type === 'bill_of_lading') {
      return { document: DOC_LABELS[type], required, version: null, status: carrier ? (CARRIER_STATUS[carrier.status] || carrier.status) : 'Chưa có',
        review: '', date: carrier ? formatDateVi(carrier.issue_date) : '', note: carrier ? `Số ${carrier.document_number}` : '', ready: Boolean(carrier && carrier.status !== 'draft') };
    }
    const d = docs.find((x) => x.document_type === type);
    if (!d) return { document: DOC_LABELS[type], required, version: null, status: 'Chưa tạo', review: '', date: '', note: '', ready: false };
    const stale = lastChange && d.status !== 'superseded' && String(d.created_at) < lastChange;
    return {
      document: DOC_LABELS[type], required, version: num(d.version), status: DOC_STATUS[d.status] || d.status,
      review: d.latest_review ? (REVIEW_LABELS[d.latest_review.decision] || d.latest_review.decision) : '', date: formatDateVi(d.issued_at || d.created_at),
      note: stale ? `Có thể đã cũ: dữ liệu lô sửa ngày ${formatDateVi(lastChange)}, sau khi tạo chứng từ` : '', ready: d.status === 'issued', stale,
      pending: ['draft', 'ready', 'blocked', 'failed'].includes(d.status) || (d.latest_review && d.latest_review.decision !== 'approved')
    };
  });
  const requiredRows = docRows.filter((r) => r.required === 'Cần có');
  const readyCount = requiredRows.filter((r) => r.ready).length;

  // ── Đối chiếu chéo ──
  const sum = (key) => (lines.length && lines.every((l) => num(l[key]) !== null) ? round(lines.reduce((t, l) => t + num(l[key]), 0), 4) : null);
  const goods = lines.reduce((t, l) => t + (num(l.quantity) || 0) * (num(l.unit_price) || 0), 0);
  const invoiceTotal = lines.length ? round(goods - (num(profile.discount_amount) || 0) + (num(profile.surcharge_amount) || 0)
    + (num(profile.freight_amount) || 0) + (num(profile.insurance_amount) || 0), 2) : null;
  const unconfirmed = lines.filter((l) => !l.hs_code_confirmed);
  const currentHs = [...new Set(lines.map((l) => l.hs_code).filter(Boolean))].sort().join(',');
  const issuedHsMismatch = docs.filter((d) => d.status === 'issued' && Array.isArray(d.payload_hs_codes) && [...new Set(d.payload_hs_codes)].sort().join(',') !== currentHs);
  const hsStatus = issuedHsMismatch.length ? DIFF : (unconfirmed.length ? 'Chưa xác nhận' : OK);
  const checkRows = [
    { indicator: 'Số kiện', a: null, b: num(pkg.count), c: num(carrier?.package_count), tolerance: 0 },
    { indicator: 'Trọng lượng cả bì (kg)', a: sum('gross_weight_kg'), b: num(pkg.grossKg), c: num(carrier?.gross_weight_kg), tolerance: 0.005 },
    { indicator: 'Trọng lượng tịnh (kg)', a: sum('net_weight_kg'), b: num(pkg.netKg), c: null, tolerance: 0.005 },
    { indicator: `Giá trị (${profile.currency || 'tiền tệ'})`, a: invoiceTotal, b: num(profile.customs_value_amount), c: null, tolerance: 0.001 }
  ].map(({ tolerance, ...r }) => ({ ...r, status: compare([r.a, r.b, r.c], tolerance), note: '' }));
  checkRows.push({ indicator: 'Mã HS', a: null, b: null, c: null, status: hsStatus,
    note: issuedHsMismatch.length ? `${issuedHsMismatch.map((d) => DOC_LABELS[d.document_type]).join(', ')} dùng bộ mã khác dòng hàng hiện tại`
      : unconfirmed.map((l) => `Dòng ${l.line_number} (${l.sku}): mã ${l.hs_code || 'chưa có'} chưa xác nhận`).join('; ') });
  for (const r of checkRows) if (r.status === DIFF && !r.note) r.note = 'Các nguồn ghi giá trị khác nhau — đối chiếu lại chứng từ';
  const matched = checkRows.filter((r) => r.status === OK).length;

  // ── Trường bắt buộc ──
  const fieldRows = (source.requirementResults || []).filter((r) => r.status === 'missing' || r.status === 'invalid').map((r) => ({
    document: DOC_LABELS[r.document_type] || 'Chứng từ khác', field: fieldLabel(r.field_path), status: r.status === 'missing' ? 'Thiếu' : 'Sai hoặc không khớp', code: r.requirement_code
  }));
  const eventRows = (source.events || []).map((e) => ({ date: formatDateVi(e.occurred_at), event: EVENT_LABELS[e.event_type] || e.event_type,
    source: e.source_type === 'authority' ? 'Cơ quan hải quan' : 'Broker', reference: e.external_reference || '', message: e.message_text || '' }));
  const lastRejection = [...(source.events || [])].reverse().find((e) => REJECTIONS.has(e.event_type));

  // ── Khoảng trống ──
  const byDoc = new Map();
  for (const f of fieldRows) byDoc.set(f.document, [...(byDoc.get(f.document) || []), f.field]);
  const gaps = [
    ...checkRows.filter((r) => r.status === DIFF).map((r) => ({ group: `Lệch ${r.indicator.replace(/ \(.*\)$/, '').toLowerCase()} giữa các chứng từ`, status: DIFF, risk: 'Cao',
      action: `Đối chiếu và sửa ${r.indicator.replace(/ \(.*\)$/, '').toLowerCase()} trên phiếu đóng gói, vận đơn và hóa đơn`, deadline: null })),
    ...(lastRejection ? [{ group: `${EVENT_LABELS[lastRejection.event_type]} hồ sơ (${formatDateVi(lastRejection.occurred_at)})`,
      status: 'Cần xử lý', risk: 'Cao', action: `Xử lý lý do bị trả lại: ${lastRejection.message_text || 'xem lịch sử sự kiện'}`, deadline: null }] : []),
    ...requiredRows.filter((r) => r.status === 'Chưa tạo' || r.status === 'Chưa có').map((r) => ({ group: `Chưa tạo: ${r.document}`, status: 'Thiếu', risk: 'Cao',
      action: `Tạo ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)}`, deadline: null })),
    ...[...byDoc.entries()].map(([doc, fields]) => ({ group: `Thiếu ${fields.length} trường bắt buộc: ${doc}`, status: 'Thiếu', risk: 'Cao',
      action: `Bổ sung ${fields.slice(0, 3).map((f) => f.charAt(0).toLowerCase() + f.slice(1)).join(', ')}${fields.length > 3 ? '…' : ''} cho ${doc.charAt(0).toLowerCase()}${doc.slice(1)}`, deadline: null })),
    ...(hsStatus === 'Chưa xác nhận' ? [{ group: 'Mã HS chưa xác nhận', status: 'Chưa xác nhận', risk: 'Trung bình',
      action: `Xác nhận mã HS cho ${unconfirmed.map((l) => `dòng ${l.line_number} (${l.sku})`).join(', ')}`, deadline: null }] : []),
    ...docRows.filter((r) => r.pending).map((r) => ({ group: `${r.document}: ${r.status.toLowerCase()}${r.review ? `, ${r.review.toLowerCase()}` : ''}`, status: r.status, risk: 'Trung bình',
      action: `Hoàn tất duyệt và phát hành ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)}`, deadline: null })),
    ...docRows.filter((r) => r.stale).map((r) => ({ group: `${r.document}: có thể đã cũ`, status: 'Cần kiểm tra', risk: 'Trung bình',
      action: `Tạo lại ${r.document.charAt(0).toLowerCase()}${r.document.slice(1)} từ dữ liệu lô mới nhất`, deadline: null })),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: requiredRows.length ? (readyCount / requiredRows.length) * 100 : null,
    verifiedPct: docs.length ? (docs.filter((d) => d.latest_review?.decision === 'approved').length / docs.length) * 100 : null,
    gaps
  });

  const pendingCount = docRows.filter((r) => r.pending).length;
  const staleCount = docRows.filter((r) => r.stale).length;
  const kpis = [
    kpi('KPI-01', 'Chứng từ cần có đã sẵn sàng', readyCount, `/${requiredRows.length} chứng từ cần có đã sẵn sàng`, { status: readyCount === requiredRows.length ? 'ok' : (readyCount >= requiredRows.length - 1 ? 'watch' : 'risk') }),
    kpi('KPI-02', 'Chỉ tiêu đối chiếu khớp', matched, `/${checkRows.length} chỉ tiêu khớp`, { status: checkRows.some((r) => r.status === DIFF) ? 'risk' : (matched === checkRows.length ? 'ok' : 'watch') }),
    kpi('KPI-03', 'Trường bắt buộc còn thiếu / sai', fieldRows.length, 'trường', { status: fieldRows.length ? 'risk' : 'ok' }),
    kpi('KPI-04', 'Chứng từ nháp hoặc chưa duyệt', pendingCount, 'chứng từ', { status: pendingCount ? 'watch' : 'ok' }),
    kpi('KPI-05', 'Chứng từ có thể đã cũ', staleCount, 'chứng từ', { status: staleCount ? 'watch' : 'ok' }),
    kpi('KPI-06', 'Tổng giá trị hóa đơn', invoiceTotal, profile.currency || '', { status: invoiceTotal === null ? 'missing' : 'ok' })
  ];

  const sheets = [
    sheet('DANHMUC', 'Danh mục chứng từ', 'Các chứng từ của lô hàng: cần có hay tùy chọn, phiên bản mới nhất, trạng thái và lần duyệt gần nhất.', 'Biết chứng từ nào còn thiếu hoặc chưa duyệt.', [
      { key: 'document', header: 'Chứng từ' }, { key: 'required', header: 'Yêu cầu' }, { key: 'version', header: 'Phiên bản', numFmt: '0' }, { key: 'status', header: 'Trạng thái' },
      { key: 'review', header: 'Duyệt gần nhất' }, { key: 'date', header: 'Ngày' }, { key: 'note', header: 'Ghi chú' }
    ], docRows.map(({ ready, stale, pending, ...r }) => r)),
    sheet('DOICHIEU', 'Đối chiếu chéo', 'So số kiện, trọng lượng, giá trị và mã HS giữa dòng hàng, phiếu đóng gói, vận đơn và trị giá hải quan.', 'Phát hiện chứng từ lệch nhau.', [
      { key: 'indicator', header: 'Chỉ tiêu' }, { key: 'a', header: 'Dòng hàng / hóa đơn', numFmt: '#,##0.00' }, { key: 'b', header: 'Phiếu đóng gói / trị giá hải quan', numFmt: '#,##0.00' },
      { key: 'c', header: 'Vận đơn', numFmt: '#,##0.00' }, { key: 'status', header: 'Kết quả' }, { key: 'note', header: 'Ghi chú' }
    ], checkRows),
    sheet('TRUONG', 'Trường còn thiếu', 'Các trường thông tin bắt buộc còn thiếu hoặc sai theo kiểm tra của hệ thống.', 'Biết cần bổ sung thông tin gì.', [
      { key: 'document', header: 'Chứng từ' }, { key: 'field', header: 'Trường' }, { key: 'status', header: 'Trạng thái' }, { key: 'code', header: 'Mã kiểm tra' }
    ], fieldRows),
    sheet('SUKIEN', 'Lịch sử sự kiện', 'Các sự kiện broker / cơ quan hải quan đã ghi nhận cho lô hàng.', 'Theo dõi tiến trình bàn giao hồ sơ.', [
      { key: 'date', header: 'Ngày' }, { key: 'event', header: 'Sự kiện' }, { key: 'source', header: 'Nguồn' }, { key: 'reference', header: 'Số tham chiếu' }, { key: 'message', header: 'Nội dung' }
    ], eventRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Lô hàng', value: `${reference} — hóa đơn ${profile.invoice_number || 'chưa có số'}` },
      { item: 'Thị trường đích', value: market || 'Chưa nêu' },
      { item: 'Điều kiện giao hàng', value: profile.incoterm_code || 'Chưa nêu' },
      { item: 'Ưu đãi xuất xứ', value: profile.preferential_origin_claim ? 'Có đề nghị — cần hồ sơ xuất xứ EVFTA' : 'Không đề nghị' }
    ])
  ];

  return {
    meta: { code: 'BC-13', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `Hóa đơn ${profile.invoice_number || 'chưa có số'} · thị trường ${market || 'chưa nêu'}`, periodLabel: `Lô ${reference}`, previousPeriodLabel: null, isSample: Boolean(source.isSample) },
    kpis,
    sheets,
    quality,
    rules: { tolerance: 'Số kiện phải bằng nhau; trọng lượng lệch tối đa 0,5 %; giá trị lệch tối đa 0,1 %.', stale: 'Chứng từ tạo trước lần sửa dữ liệu lô gần nhất có thể đã cũ.' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, market },
    glossary: [...GLOSSARY, { term: 'Broker', meaning: 'Đại lý làm thủ tục hải quan nhận bộ hồ sơ từ doanh nghiệp.' },
      { term: 'Vận đơn', meaning: 'Chứng từ của hãng vận chuyển xác nhận đã nhận hàng (B/L, AWB, CMR).' }],
    special: { checks: checkRows, documents: docRows.map(({ ready, stale, pending, ...r }) => r) }
  };
}

module.exports = { build, gate, fieldLabel, DOC_LABELS };
