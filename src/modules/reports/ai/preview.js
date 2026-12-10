/** Lightweight inline preview builder for /api/ai-reports/:id/preview with ref -> dashboard deep-links. */

const DEFAULT_ROUTE_BY_REPORT = {
  'BC-01': '/emissions',
  'BC-02': '/vn-mrv',
  'BC-03': '/emissions',
  'BC-04': '/products',
  'BC-05': '/track-shipment',
  'BC-06': '/vn-mrv',
  'BC-07': '/mitigation-operations',
  'BC-08': '/cbam-report',
  'BC-09': '/data-gap',
  'BC-10': '/evidence',
  'BC-11': '/suppliers',
  'BC-12': '/climate-risk',
  'BC-13': '/export',
  'BC-14': '/compliance',
  'BC-15': '/weavenode'
};

const PREFIX_ROUTES = [
  [/^THIETBI-|^MATDL-|^DOISOAT-|^FIRMWARE-/i, '/weavenode'],
  [/^HOADON-/i, '/activity-data'],
  [/^NCC-|^DOPHU-|^NGUONSL-|^YEUCAU-/i, '/suppliers'],
  [/^DIADIEM-|^PHOINHIEM-|^UUTIEN-/i, '/climate-risk'],
  [/^DANHMUC-|^DOICHIEU-|^TRUONG-|^SUKIEN-/i, '/export'],
  [/^HOSO-|^TUYENBO-/i, '/compliance'],
  [/^SANGKIEN-|^KICHBAN-|^MUCTIEU-/i, '/mitigation-operations'],
  [/^VITHE-|^DUPHONG-/i, '/vn-mrv'],
  [/^PHAMVI-|^TIENCHAT-|^HOATDONG-|^PHATTHAI-/i, '/cbam-report'],
  [/^CHUNGTU-|^DOPHU_BC-|^CHIASE-/i, '/evidence'],
  [/^CHANG-|^SANPHAM-/i, '/track-shipment'],
  [/^VATLIEU-|^GIAIDOAN-/i, '/products']
];

function actionUrlForRef(code, ref, textHint = '') {
  const cleanRef = String(ref || '').trim();
  const hint = String(textHint || '').toLowerCase();
  if (cleanRef.startsWith('GAP-') || cleanRef === 'QUALITY') {
    if (/weavenode|wn-\d+|hiệu chuẩn|mất kết nối|đồng hồ/.test(hint)) return '/weavenode';
    if (/nhà cung cấp|ncc|yêu cầu dữ liệu|nguồn duy nhất/.test(hint)) return '/suppliers';
    if (/vận đơn|phiếu đóng gói|eori|hóa đơn thương mại|broker|r0[1-6]/.test(hint)) return '/export';
    if (/gpsr|reach|tuyên bố|epr|bao bì/.test(hint)) return '/compliance';
    if (/sáng kiến|kịch bản|sk-\d+|kb-\d+/.test(hint)) return '/mitigation-operations';
    if (/cbam|tiền chất|mã cn/.test(hint)) return '/cbam-report';
    if (/khí hậu|nắng nóng|hạn hán|mưa cực đoan|tọa độ/.test(hint)) return '/climate-risk';
    if (/chứng từ|hết hạn|gói bằng chứng|thẩm tra/.test(hint)) return '/evidence';
    return DEFAULT_ROUTE_BY_REPORT[code] || '/data-gap';
  }
  for (const [pattern, route] of PREFIX_ROUTES) {
    if (pattern.test(cleanRef)) {
      if (/^YEUCAU-/i.test(cleanRef) && code === 'BC-08') return '/cbam-report';
      if (/^YEUCAU-/i.test(cleanRef) && code === 'BC-14') return '/compliance';
      return route;
    }
  }
  return DEFAULT_ROUTE_BY_REPORT[code] || '/overview';
}

function buildReportPreview(row, definition) {
  const snapshot = row.snapshot || null;
  const assessment = row.assessment || null;
  const code = row.definition_code;
  const q = snapshot?.quality || { levels: { L1: 0, L2: 0, L3: 0, L4: 0, L5: 0 }, gaps: [] };
  const gaps = (q.gaps || []).map((g, i) => {
    const ref = `GAP-${i + 1}`;
    return {
      ref,
      group: g.group,
      status: g.status,
      risk: g.risk,
      action: g.action,
      deadline: g.deadline || null,
      actionUrl: actionUrlForRef(code, ref, `${g.group} ${g.action}`)
    };
  });

  const qMap = new Map((definition?.questions || []).map((item) => [item.id, item.text]));
  const answers = (assessment?.answers || []).map((a) => ({
    questionId: a.question_id,
    question: qMap.get(a.question_id) || a.question_id,
    conclusion: a.conclusion,
    status: a.status,
    confidence: a.confidence,
    actions: a.actions || [],
    evidence: (a.evidence || []).map((e) => ({
      text: e.text,
      ref: e.ref,
      actionUrl: actionUrlForRef(code, e.ref, e.text)
    }))
  }));

  const recommendations = (assessment?.recommendations || []).map((rec) => {
    const firstRef = Array.isArray(rec.refs) && rec.refs[0] ? rec.refs[0] : 'QUALITY';
    return {
      ...rec,
      actionUrl: actionUrlForRef(code, firstRef, `${rec.title} ${rec.why}`)
    };
  });

  return {
    id: row.id,
    code,
    locale: row.locale || 'vi',
    title: row.title || definition?.title || code,
    status: row.status,
    useSample: Boolean(row.use_sample),
    periodLabel: row.period_label || snapshot?.meta?.periodLabel || null,
    subjectLabel: row.subject_label || snapshot?.meta?.subjectLabel || null,
    companyName: snapshot?.meta?.companyName || null,
    hasPdf: Boolean(row.has_pdf),
    hasXlsx: Boolean(row.has_xlsx),
    aiProvider: row.ai_provider || null,
    aiModel: row.ai_model || null,
    removedAnswers: Array.isArray(row.guard_result?.removed) ? row.guard_result.removed.length : 0,
    reviewedBy: row.reviewed_by_name || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
    kpis: snapshot?.kpis || [],
    summary: (assessment?.summary || []).map((s) => ({
      statement: s.statement,
      status: s.status,
      refs: s.refs || [],
      actionUrl: actionUrlForRef(code, (s.refs || [])[0] || 'KPI-01', s.statement)
    })),
    answers,
    recommendations,
    quality: {
      l3PlusPct: q.l3PlusPct ?? null,
      evidencePct: q.evidencePct ?? null,
      verifiedPct: q.verifiedPct ?? null,
      assessedItems: q.assessedItems ?? 0,
      avgScore: q.avgScore ?? null,
      levels: q.levels || { L1: 0, L2: 0, L3: 0, L4: 0, L5: 0 },
      gaps
    },
    sheets: (snapshot?.sheets || []).map((s) => ({
      key: s.key,
      name: s.name,
      description: s.description,
      rowCount: (s.rows || []).length
    }))
  };
}

module.exports = { buildReportPreview, actionUrlForRef };
