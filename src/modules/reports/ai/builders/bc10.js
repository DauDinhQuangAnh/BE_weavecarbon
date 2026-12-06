const { getDefinition } = require('../definitions');
const { GLOSSARY, num, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const STAGE_LABELS = {
  materials: 'Nguyên liệu',
  packaging: 'Bao bì',
  finished_goods_manufacturing: 'Sản xuất',
  logistics_and_storage: 'Vận chuyển & lưu kho',
  end_of_life: 'Cuối vòng đời',
  use_phase: 'Sử dụng'
};
const MISSING_LABELS = {
  activity_evidence: 'Thiếu chứng từ hoạt động',
  activity_evidence_term_mapping: 'Chứng từ hoạt động chưa gắn với mục tính',
  activity_evidence_period: 'Chứng từ hoạt động chưa ghi kỳ',
  factor_evidence: 'Thiếu chứng từ hệ số',
  factor_evidence_version_mapping: 'Chứng từ hệ số chưa gắn phiên bản hệ số',
  factor_evidence_period: 'Chứng từ hệ số chưa ghi kỳ'
};
const MISSING_ACTIONS = {
  activity_evidence: 'tải chứng từ hoạt động',
  activity_evidence_term_mapping: 'gắn chứng từ hoạt động với mục tính',
  activity_evidence_period: 'ghi kỳ cho chứng từ hoạt động',
  factor_evidence: 'tải chứng từ hệ số',
  factor_evidence_version_mapping: 'gắn chứng từ hệ số với phiên bản hệ số',
  factor_evidence_period: 'ghi kỳ cho chứng từ hệ số'
};
const EVIDENCE_STATUS = { uploaded: 'Đã tải lên', reviewed: 'Đã rà soát', locked: 'Đã khóa', rejected: 'Bị từ chối' };
const ASSURANCE_OUTCOMES = {
  requested: 'Đã gửi yêu cầu thẩm tra', evidence_received: 'Bên thẩm tra đã nhận chứng từ', limited_assurance: 'Đảm bảo có giới hạn',
  reasonable_assurance: 'Đảm bảo hợp lý', qualified: 'Kết luận có ngoại trừ', adverse: 'Kết luận trái ngược', withdrawn: 'Đã rút yêu cầu'
};
const RECIPIENT_LABELS = { buyer: 'buyer', verifier: 'bên xác minh' };
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
const OK = 'Đủ';
const MISSING = 'Thiếu';

function gate(source) {
  if (!source.bundle) {
    return { ok: false, code: 'AI_REPORT_NO_BUNDLE', message: 'Chưa có gói bằng chứng nào đã hoàn tất (hoặc sản phẩm đã chọn chưa có gói). Hãy tạo gói ở trang Gói bằng chứng hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

const stageLabel = (stage) => STAGE_LABELS[stage] || stage || 'Khác';
const missingText = (codes) => (codes || []).map((c) => MISSING_LABELS[c] || 'Thiếu chứng từ').join('; ');
function termAction(t) {
  const steps = [...new Set((t.missingCodes || []).map((c) => MISSING_ACTIONS[c] || 'bổ sung chứng từ'))].join(' và ');
  const text = steps || 'bổ sung chứng từ';
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} cho mục tính ${t.term}${t.detail ? ` (${t.detail})` : ''}`;
}
const shortHash = (hash) => (hash ? `${String(hash).slice(0, 16)}…` : '');

function build(source, params) {
  const definition = getDefinition('BC-10');
  const recipient = (params.recipient || source.recipient) === 'verifier' ? 'verifier' : 'buyer';
  const asOf = String(source.asOf || '').slice(0, 10);
  const bundle = source.bundle;
  const manifest = bundle.manifest || {};
  const calc = manifest.calculation || {};
  const evidence = Array.isArray(manifest.evidence) ? manifest.evidence : [];
  const terms = Array.isArray(manifest.termEvidenceCoverage?.terms) ? manifest.termEvidenceCoverage.terms : [];
  const statusById = new Map((source.evidenceStatus || []).map((e) => [e.id, e]));
  const bundleVersion = num(calc.version);
  const currentVersion = num(source.currentSnapshot?.version);
  const versionsBehind = bundleVersion !== null && currentVersion !== null ? Math.max(0, currentVersion - bundleVersion) : null;

  // ── Mục lục bằng chứng ──
  const evidenceRows = evidence.map((e) => {
    const current = statusById.get(e.evidenceDocumentId) || null;
    const validTo = current?.valid_to ? String(current.valid_to).slice(0, 10) : null;
    let issue = '';
    if (!current) issue = 'Không còn trong hệ thống';
    else if (current.status === 'rejected') issue = 'Bị từ chối';
    else if (validTo && asOf && validTo < asOf) issue = `Hết hạn (${formatDateVi(validTo)})`;
    else if (current.status !== 'locked') issue = 'Chưa khóa';
    return {
      name: current?.document_name || e.filename || e.evidenceDocumentId, type: e.evidenceType || '',
      period: e.reportingPeriodStart && e.reportingPeriodEnd ? `${formatDateVi(e.reportingPeriodStart)}–${formatDateVi(e.reportingPeriodEnd)}` : 'Chưa ghi kỳ',
      terms: (e.calculationTermNumbers || []).join(', '), factors: (e.factorVersionIds || []).join(', '),
      sha256: shortHash(e.sha256), status: current ? (EVIDENCE_STATUS[current.status] || current.status) : 'Không rõ', issue
    };
  });
  const problemEvidence = evidenceRows.filter((r) => r.issue);

  // ── Độ phủ theo mục tính ──
  const coverageRows = terms.map((t, i) => ({
    term: (num(t.termIndex) ?? i) + 1, stage: stageLabel(t.stage), detail: t.detail || '',
    activityCount: (t.activityEvidenceDocumentIds || []).length, factorCount: (t.factorEvidenceDocumentIds || []).length,
    status: t.status === 'covered' ? OK : MISSING, missing: t.status === 'covered' ? '' : missingText(t.missing)
  }));
  const missingCodesByTerm = new Map(terms.map((t, i) => [(num(t.termIndex) ?? i) + 1, t.missing || []]));
  const covered = coverageRows.filter((r) => r.status === OK).length;
  const coveredPct = coverageRows.length ? round((covered / coverageRows.length) * 100, 1) : null;
  const stageCoverage = [...new Set(coverageRows.map((r) => r.stage))].map((stage) => {
    const rows = coverageRows.filter((r) => r.stage === stage);
    const ok = rows.filter((r) => r.status === OK).length;
    return { stage, terms: rows.length, covered: ok, pct: round((ok / rows.length) * 100, 1) };
  });

  // ── Lịch sử rà soát ──
  const reviews = source.reviews || [];
  const latestReview = reviews[0] || null;
  const approved = latestReview?.decision === 'approved';
  const links = (source.shareLinks || []).map((l) => {
    const expires = l.expires_at ? String(l.expires_at).slice(0, 10) : null;
    const exhausted = num(l.max_downloads) !== null && num(l.download_count) >= num(l.max_downloads);
    const state = l.revoked_at ? 'Đã thu hồi' : (expires && asOf && expires < asOf ? 'Hết hạn' : (exhausted ? 'Hết lượt tải' : 'Còn hiệu lực'));
    return { ...l, state, expires };
  });
  const activeLinks = links.filter((l) => l.state === 'Còn hiệu lực');
  const assurance = (source.assurance || [])[0] || null;
  const assuranceStatus = assurance
    ? `${ASSURANCE_OUTCOMES[assurance.outcome] || assurance.outcome} — ${[assurance.provider_name, formatDateVi(assurance.statement_date)].filter(Boolean).join(', ')}`
    : 'Chưa thẩm tra độc lập';
  const historyRows = [
    { date: formatDateVi(bundle.created_at), event: 'Tạo gói', detail: `Gói lần ${bundle.version}, từ lần tính PCF ${bundleVersion ?? '—'}`, state: 'Hoàn tất' },
    ...[...reviews].reverse().map((r) => ({
      date: formatDateVi(r.reviewed_at), event: 'Rà soát nội bộ',
      detail: `${(r.qa_exceptions || []).length} ngoại lệ QA${r.notes ? ` — ${r.notes}` : ''}`, state: r.decision === 'approved' ? 'Đã duyệt' : 'Từ chối'
    })),
    ...(source.issuance ? [{ date: formatDateVi(source.issuance.issued_at), event: 'Phát hành', detail: source.issuance.criteria || '', state: 'Đã phát hành' }] : []),
    ...links.map((l) => ({
      date: formatDateVi(l.created_at), event: 'Link chia sẻ',
      detail: `${l.label || 'Không tên'} — hạn ${formatDateVi(l.expires)}, đã tải ${num(l.download_count) ?? 0}${num(l.max_downloads) !== null ? `/${num(l.max_downloads)}` : ''} lần`, state: l.state
    })),
    ...(source.assurance || []).map((a) => ({ date: formatDateVi(a.statement_date || a.recorded_at), event: 'Thẩm tra', detail: [a.provider_name, a.standard].filter(Boolean).join(' · '), state: ASSURANCE_OUTCOMES[a.outcome] || a.outcome }))
  ];

  // ── Hệ số & phiên bản ──
  const factorIds = [...new Set(terms.map((t) => t.factorVersionId).filter(Boolean))];
  const factorRows = [
    { item: 'Lần tính PCF của gói', value: bundleVersion === null ? '—' : `Lần ${bundleVersion} (${formatDateVi(calc.calculatedAt)})`,
      status: versionsBehind ? `Cũ hơn lần tính hiện tại (lần ${currentVersion})` : OK },
    { item: 'Phương pháp', value: calc.methodologyVersion || '—', status: '' },
    { item: 'Bộ hệ số', value: calc.factorRegistryVersion || '—', status: '' },
    { item: 'Cơ sở GWP', value: calc.gwpBasis || '—', status: '' },
    { item: 'Phiên bản bộ tính', value: calc.engineVersion || '—', status: '' },
    { item: 'Mã kiểm tra dữ liệu đầu vào', value: shortHash(calc.canonicalInputHash) || '—', status: '' },
    { item: 'Mã kiểm tra gói (manifest)', value: shortHash(manifest.manifestSha256) || '—', status: '' },
    ...factorIds.map((id) => {
      const hasEvidence = terms.some((t) => t.factorVersionId === id && (t.factorEvidenceDocumentIds || []).length);
      return { item: `Hệ số ${id}`, value: terms.filter((t) => t.factorVersionId === id).map((t) => t.detail).join(', '), status: hasEvidence ? 'Có chứng từ' : 'Chưa có chứng từ' };
    })
  ];

  // ── Yêu cầu của bên nhận ──
  const allLocked = evidenceRows.length > 0 && evidenceRows.every((r) => r.status === EVIDENCE_STATUS.locked && r.sha256);
  const allPeriods = evidenceRows.every((r) => r.period !== 'Chưa ghi kỳ');
  const factorCovered = terms.length > 0 && terms.every((t) => (t.factorEvidenceDocumentIds || []).length);
  const requests = [
    { request: 'Số PCF khớp lần tính mới nhất', status: versionsBehind ? 'Cần cập nhật' : OK, note: versionsBehind ? `Gói dùng lần ${bundleVersion}, hiện tại lần ${currentVersion}.` : 'Gói dùng lần tính mới nhất.',
      action: `Tạo lại gói bằng chứng từ lần tính PCF mới nhất (lần ${currentVersion})` },
    { request: 'Chứng từ cho từng mục tính', status: covered === coverageRows.length && coverageRows.length ? OK : MISSING, note: `${covered}/${coverageRows.length} mục tính đủ chứng từ.`,
      action: 'Bổ sung chứng từ còn thiếu cho các mục tính (xem sheet Độ phủ bằng chứng)' },
    { request: 'Hệ số phát thải có chứng từ nguồn', status: factorCovered ? OK : MISSING, note: factorCovered ? 'Mọi mục tính có chứng từ hệ số.' : 'Còn mục tính chưa có chứng từ hệ số.',
      action: 'Tải chứng từ nguồn cho các hệ số còn thiếu' },
    { request: 'Chứng từ còn hiệu lực, không bị từ chối', status: problemEvidence.some((r) => r.issue !== 'Chưa khóa') ? MISSING : OK,
      note: problemEvidence.filter((r) => r.issue !== 'Chưa khóa').map((r) => `${r.name}: ${r.issue.toLowerCase()}`).join('; ') || 'Không có chứng từ hết hạn hoặc bị từ chối.',
      action: 'Thay chứng từ hết hạn hoặc bị từ chối bằng bản hợp lệ' },
    { request: 'Gói đã được duyệt nội bộ', status: approved ? OK : MISSING, note: latestReview ? `Lần rà soát gần nhất: ${approved ? 'đã duyệt' : 'từ chối'} (${formatDateVi(latestReview.reviewed_at)}).` : 'Chưa rà soát.',
      action: 'Rà soát và duyệt gói trước khi gửi' },
    { request: 'Link chia sẻ còn hiệu lực', status: activeLinks.length ? OK : MISSING, note: activeLinks.length ? `${activeLinks.length} link còn hiệu lực.` : 'Không có link còn hiệu lực.',
      action: `Tạo link chia sẻ có thời hạn cho ${RECIPIENT_LABELS[recipient]}` },
    ...(recipient === 'verifier' ? [
      { request: 'Gói đã phát hành chính thức (có tiêu chí)', status: source.issuance ? OK : MISSING, note: source.issuance ? source.issuance.criteria || 'Đã phát hành.' : 'Chưa phát hành.',
        action: 'Phát hành gói (ghi tiêu chí và tuyên bố)' },
      { request: 'Mọi chứng từ đã khóa, có mã kiểm tra', status: allLocked ? OK : MISSING, note: allLocked ? 'Đã khóa toàn bộ.' : 'Còn chứng từ chưa khóa.', action: 'Khóa các chứng từ chưa khóa (tạo mã kiểm tra)' },
      { request: 'Mỗi chứng từ ghi rõ kỳ', status: allPeriods ? OK : MISSING, note: allPeriods ? 'Đủ kỳ.' : 'Còn chứng từ chưa ghi kỳ.', action: 'Ghi kỳ cho các chứng từ còn thiếu kỳ' },
      { request: 'Kết quả thẩm tra trước đó', status: assurance ? OK : 'Chưa có', note: assuranceStatus, action: '' }
    ] : [])
  ];
  for (const r of requests) if (r.status === OK) r.action = '';
  const met = requests.filter((r) => r.status === OK).length;

  // ── Khoảng trống ──
  const gaps = [
    ...(versionsBehind ? [{ group: 'Gói dùng lần tính PCF cũ', status: `Lần ${bundleVersion}`, risk: 'Cao', action: `Tạo lại gói bằng chứng từ lần tính PCF mới nhất (lần ${currentVersion})`, deadline: null }] : []),
    ...(!approved ? [{ group: 'Gói chưa được duyệt nội bộ', status: latestReview ? 'Từ chối' : 'Chưa rà soát', risk: 'Cao', action: 'Rà soát và duyệt gói trước khi gửi', deadline: null }] : []),
    ...(recipient === 'verifier' && !source.issuance ? [{ group: 'Gói chưa phát hành', status: 'Chưa phát hành', risk: 'Cao', action: 'Phát hành gói (ghi tiêu chí và tuyên bố) trước khi gửi bên xác minh', deadline: null }] : []),
    ...coverageRows.filter((r) => r.status !== OK).map((r) => ({ group: `Mục tính ${r.term}: ${r.stage} — ${r.detail}`, status: MISSING, risk: 'Cao',
      action: termAction({ ...r, missingCodes: missingCodesByTerm.get(r.term) }), deadline: null })),
    // Ngày hết hạn ghi ở cột nhóm (rộng), cột trạng thái chỉ ghi "Hết hạn" để ngày không bị cắt đôi trong bảng PDF.
    ...problemEvidence.filter((r) => r.issue !== 'Chưa khóa').map((r) => {
      const label = r.issue.replace(/ \(.*\)$/, '');
      const date = (r.issue.match(/\((\d{2}\/\d{2}\/\d{4})\)/) || [])[1];
      return { group: `Chứng từ ${label.toLowerCase()}${date ? ` ngày ${date}` : ''}: ${r.name}`, status: label, risk: 'Cao', action: `Thay chứng từ ${r.name} bằng bản hợp lệ`, deadline: null };
    }),
    ...problemEvidence.filter((r) => r.issue === 'Chưa khóa').map((r) => ({ group: `Chứng từ chưa khóa: ${r.name}`, status: r.status, risk: recipient === 'verifier' ? 'Cao' : 'Trung bình', action: `Khóa chứng từ ${r.name} (tạo mã kiểm tra)`, deadline: null })),
    ...(!activeLinks.length ? [{ group: 'Chưa có link chia sẻ còn hiệu lực', status: links.length ? 'Hết hạn / đã thu hồi' : 'Chưa tạo', risk: 'Trung bình', action: `Tạo link chia sẻ có thời hạn cho ${RECIPIENT_LABELS[recipient]}`, deadline: null }] : []),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i }))
    .sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i)
    .map(({ g }) => g);

  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    evidencePct: coveredPct,
    verifiedPct: evidenceRows.length ? (evidenceRows.filter((r) => r.status === EVIDENCE_STATUS.locked).length / evidenceRows.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Mục tính đủ chứng từ', coveredPct, `% (${covered}/${coverageRows.length} mục tính)`,
      { status: coveredPct === null ? 'missing' : (coveredPct >= 100 ? 'ok' : (coveredPct >= 70 ? 'watch' : 'risk')) }),
    kpi('KPI-02', 'Chứng từ trong gói', evidenceRows.length, 'chứng từ', { status: evidenceRows.length ? 'ok' : 'missing' }),
    kpi('KPI-03', 'Chứng từ có vấn đề', problemEvidence.length, 'chứng từ', { status: problemEvidence.length ? 'risk' : 'ok' }),
    kpi('KPI-04', `Yêu cầu của ${RECIPIENT_LABELS[recipient]} đã đáp ứng`, met, `/${requests.length} yêu cầu`, { status: met === requests.length ? 'ok' : (met >= requests.length - 2 ? 'watch' : 'risk') }),
    kpi('KPI-05', 'Link chia sẻ còn hiệu lực', activeLinks.length, 'link', { status: activeLinks.length ? 'ok' : 'watch' }),
    kpi('KPI-06', 'Lần tính PCF mới hơn gói', versionsBehind, 'lần', { status: versionsBehind === null ? 'missing' : (versionsBehind ? 'risk' : 'ok') })
  ];

  const sku = bundle.sku || manifest.product?.sku || '';
  const productName = bundle.product_name || manifest.product?.name || '';
  const sheets = [
    sheet('MUCLUC', 'Mục lục bằng chứng', 'Từng chứng từ trong gói: loại, kỳ, gắn với mục tính nào, mã kiểm tra và trạng thái hiện tại.', 'Kiểm tra chứng từ trước khi gửi.', [
      { key: 'name', header: 'Chứng từ' }, { key: 'type', header: 'Loại' }, { key: 'period', header: 'Kỳ' }, { key: 'terms', header: 'Mục tính' },
      { key: 'factors', header: 'Phiên bản hệ số' }, { key: 'sha256', header: 'Mã kiểm tra (SHA-256)' }, { key: 'status', header: 'Trạng thái' }, { key: 'issue', header: 'Vấn đề' }
    ], evidenceRows),
    sheet('DOPHU', 'Độ phủ bằng chứng', 'Mỗi mục tính PCF đã có chứng từ hoạt động và chứng từ hệ số chưa.', 'Biết số liệu nào chưa có chứng từ.', [
      { key: 'term', header: 'Mục tính', numFmt: '0' }, { key: 'stage', header: 'Giai đoạn' }, { key: 'detail', header: 'Nội dung' },
      { key: 'activityCount', header: 'Chứng từ hoạt động', numFmt: '0' }, { key: 'factorCount', header: 'Chứng từ hệ số', numFmt: '0' },
      { key: 'status', header: 'Trạng thái' }, { key: 'missing', header: 'Còn thiếu' }
    ], coverageRows),
    sheet('HESO', 'Hệ số & phiên bản', 'Lần tính PCF, phương pháp, bộ hệ số và các hệ số dùng trong gói.', 'Biết gói có khớp số liệu hiện tại không.', [
      { key: 'item', header: 'Mục' }, { key: 'value', header: 'Nội dung' }, { key: 'status', header: 'Trạng thái' }
    ], factorRows),
    sheet('RASOAT', 'Lịch sử rà soát', 'Tạo gói, rà soát nội bộ, phát hành, link chia sẻ và thẩm tra.', 'Biết gói đã qua những bước nào.', [
      { key: 'date', header: 'Ngày' }, { key: 'event', header: 'Sự kiện' }, { key: 'detail', header: 'Chi tiết' }, { key: 'state', header: 'Trạng thái' }
    ], historyRows),
    sheet('YEUCAU', 'Yêu cầu bên nhận', `Những điều ${RECIPIENT_LABELS[recipient]} thường hỏi và gói đã có câu trả lời chưa.`, 'Chuẩn bị trước câu hỏi của bên nhận.', [
      { key: 'request', header: 'Bên nhận cần' }, { key: 'status', header: 'Trạng thái' }, { key: 'note', header: 'Ghi chú' }, { key: 'action', header: 'Việc cần làm' }
    ], requests),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Gói bằng chứng', value: `Lần ${bundle.version} — ${sku} · ${productName}, tạo ${formatDateVi(bundle.created_at)}` },
      { item: 'Người nhận', value: RECIPIENT_LABELS[recipient] },
      { item: 'Tính đến ngày', value: formatDateVi(asOf) },
      { item: 'Trạng thái gói', value: 'Rà soát nội bộ — chưa thẩm tra độc lập trừ khi có bản ghi thẩm tra' },
      { item: 'Thẩm tra', value: assuranceStatus }
    ])
  ];

  return {
    meta: {
      code: 'BC-10', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `${sku} · ${productName}`,
      periodLabel: `Gói lần ${bundle.version} · gửi ${RECIPIENT_LABELS[recipient]}`, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: {
      coverage: 'Một mục tính "Đủ" khi có chứng từ hoạt động và chứng từ hệ số, ghi kỳ và gắn đúng mục.',
      expiry: 'Chứng từ hết hạn khi ngày hiệu lực cuối trước ngày tính đến.',
      stale: 'Gói "cũ" khi sản phẩm đã có lần tính PCF mới hơn lần tính dùng trong gói.'
    },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never, recipient: RECIPIENT_LABELS[recipient], assuranceStatus, asOf },
    glossary: [...GLOSSARY,
      { term: 'Mục tính', meaning: 'Một dòng trong phép tính PCF (một nguyên liệu, một nguồn năng lượng, một chặng…) có hệ số riêng.' },
      { term: 'SHA-256', meaning: 'Mã kiểm tra của tệp — tệp bị sửa dù một ký tự thì mã sẽ khác.' }],
    special: { stageCoverage, requests }
  };
}

module.exports = { build, gate, STAGE_LABELS, MISSING_LABELS };
