const { getDefinition } = require('../definitions');
const { GLOSSARY, GAP_STATUS_LABELS, RISK_LABELS, num, round, kpi, sheet, qualityFrom, methodSheet, formatDateVi } = require('./common');

const PURPOSE_LABELS = { general: 'Chung', mau06: 'Chuẩn bị Mẫu 06', pcf: 'Chuẩn bị PCF', buyer: 'Chuẩn bị gói cho buyer' };
const DUE_SOON_DAYS = 14;
const FACTOR_TYPE_LABELS = { published: 'Công bố chính thức', self_declared: 'Tự khai', estimated: 'Ước tính' };

const PURPOSE_PATTERNS = {
  mau06: /mau06|mẫu 06|06\/2022|13\/2024|42\/2026|119\/2025|83\/2026|kiểm kê|mrv|14064|17\/2022|38\/2023/i,
  pcf: /pcf|14067|sản phẩm|product/i,
  buyer: /buyer|cbam|\beu\b|khách hàng|xuất khẩu|scope 3/i
};

function matchesPurpose(tag, purpose) {
  if (purpose === 'general') return true;
  const value = String(tag || '');
  return value === purpose || PURPOSE_PATTERNS[purpose].test(value);
}

function daysBetween(a, b) {
  return Math.round((new Date(`${String(b).slice(0, 10)}T00:00:00Z`) - new Date(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000);
}

function gate() {
  return { ok: true };
}

function avg(rows) {
  const scores = rows.map((r) => num(r.overall_score)).filter((v) => v !== null);
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
}

function build(source, params) {
  const definition = getDefinition('BC-09');
  const purpose = PURPOSE_LABELS[params.purpose] ? params.purpose : 'general';
  const asOf = String(params.asOf || source.asOf || new Date().toISOString()).slice(0, 10);
  const allGaps = source.dataGaps || [];
  const gaps = allGaps.filter((g) => matchesPurpose(g.regulation_tag, purpose));

  const gapRows = gaps
    .map((g) => {
      const open = g.current_status !== 'verified';
      const days = g.deadline ? daysBetween(asOf, g.deadline) : null;
      let timing = 'Không có hạn';
      if (!open) timing = 'Đã xong';
      else if (days !== null && days < 0) timing = `Quá hạn ${-days} ngày`;
      else if (days !== null && days <= DUE_SOON_DAYS) timing = `Còn ${days} ngày`;
      else if (days !== null) timing = 'Trong hạn';
      return {
        group: g.data_group, status: GAP_STATUS_LABELS[g.current_status] || g.current_status, risk: RISK_LABELS[g.risk_level] || g.risk_level,
        action: g.required_action || '', owner: g.owner || '', deadline: g.deadline ? String(g.deadline).slice(0, 10) : null,
        timing, forAudit: g.required_for_audit ? 'Có' : 'Không', open, overdue: open && days !== null && days < 0, dueSoon: open && days !== null && days >= 0 && days <= DUE_SOON_DAYS,
        estimated: ['proxy', 'self_declared'].includes(g.current_status)
      };
    })
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.dueSoon) - Number(a.dueSoon) || ({ Cao: 0, 'Trung bình': 1, Thấp: 2 }[a.risk] ?? 3) - ({ Cao: 0, 'Trung bình': 1, Thấp: 2 }[b.risk] ?? 3));

  const openCount = gapRows.filter((g) => g.open).length;
  const overdueCount = gapRows.filter((g) => g.overdue).length;
  const readiness = gapRows.length ? ((gapRows.length - openCount) / gapRows.length) * 100 : 100;

  const dqlRows = source.dqlRows || [];
  const dqlSheetRows = dqlRows.map((r) => ({
    subject: r.subject_reference, level: r.data_quality_level, score: num(r.overall_score),
    temporal: num(r.temporal_score), geographic: num(r.geographic_score), technological: num(r.technological_score),
    completeness: num(r.completeness_score), reliability: num(r.reliability_score), completenessPct: num(r.completeness_percent)
  })).sort((a, b) => (a.score ?? 0) - (b.score ?? 0));

  const factorRows = (source.factors || []).map((f) => ({
    name: f.name, value: num(f.value), unit: f.unit, source: f.source, version: f.version, type: FACTOR_TYPE_LABELS[f.type] || f.type
  }));
  const pendingEvidence = (source.evidence || []).filter((e) => e.status !== 'verified');
  const evidenceRows = (source.evidence || []).map((e) => ({
    name: e.document_name, type: e.evidence_type, status: e.status === 'verified' ? 'Đã duyệt' : 'Chờ duyệt',
    uploadedAt: e.uploaded_at ? String(e.uploaded_at).slice(0, 10) : null
  }));

  const quality = qualityFrom({
    dqlRows,
    evidencePct: (source.evidence || []).length ? (((source.evidence || []).length - pendingEvidence.length) / (source.evidence || []).length) * 100 : null,
    gaps: gapRows.filter((g) => g.open).map((g) => ({ group: g.group, status: g.status, risk: g.risk, action: g.action, deadline: g.deadline }))
  });
  const currentAvg = avg(dqlRows);
  const previousAvg = avg(source.previousDqlRows || []);

  const kpis = [
    kpi('KPI-01', `Mức sẵn sàng (${PURPOSE_LABELS[purpose]})`, readiness, '% khoảng trống đã xử lý', { status: readiness >= 80 ? 'ok' : (readiness >= 50 ? 'watch' : 'risk') }),
    kpi('KPI-02', 'Khoảng trống còn mở', openCount, 'mục', { status: openCount ? 'watch' : 'ok' }),
    kpi('KPI-03', 'Việc quá hạn', overdueCount, 'mục', { status: overdueCount ? 'risk' : 'ok' }),
    kpi('KPI-04', 'Điểm chất lượng dữ liệu trung bình', currentAvg, 'điểm (1–5)', { previous: previousAvg, higherIsWorse: false }),
    kpi('KPI-05', 'Dữ liệu đạt mức L3 trở lên', quality.l3PlusPct, '%', { status: quality.l3PlusPct === null ? 'missing' : (quality.l3PlusPct >= 80 ? 'ok' : (quality.l3PlusPct >= 60 ? 'watch' : 'risk')) }),
    kpi('KPI-06', 'Chứng từ chờ duyệt', pendingEvidence.length, 'chứng từ', { status: pendingEvidence.length ? 'watch' : 'ok' })
  ];

  const sheets = [
    sheet('GAP', 'Khoảng trống', `Khoảng trống dữ liệu — mục đích: ${PURPOSE_LABELS[purpose]}. Xếp: quá hạn, sắp đến hạn, mức ảnh hưởng.`, 'Biết việc gì cần làm, ai làm, hạn khi nào.', [
      { key: 'group', header: 'Nhóm dữ liệu' }, { key: 'status', header: 'Trạng thái' }, { key: 'risk', header: 'Mức ảnh hưởng' },
      { key: 'action', header: 'Việc cần làm' }, { key: 'owner', header: 'Người phụ trách' }, { key: 'deadline', header: 'Hạn' },
      { key: 'timing', header: 'Tình trạng hạn' }, { key: 'forAudit', header: 'Cần cho thẩm tra' }
    ], gapRows.map(({ open, overdue, dueSoon, estimated, ...rest }) => rest)),
    sheet('DQL', 'Chất lượng dữ liệu', 'Điểm chất lượng theo 5 tiêu chí (1 thấp – 5 cao), xếp từ thấp đến cao.', 'Biết dữ liệu nào yếu nhất.', [
      { key: 'subject', header: 'Dữ liệu' }, { key: 'level', header: 'Mức' }, { key: 'score', header: 'Điểm chung', numFmt: '0.00' },
      { key: 'temporal', header: 'Thời gian' }, { key: 'geographic', header: 'Địa lý' }, { key: 'technological', header: 'Công nghệ' },
      { key: 'completeness', header: 'Độ đầy đủ' }, { key: 'reliability', header: 'Độ tin cậy' }, { key: 'completenessPct', header: 'Đầy đủ (%)', numFmt: '0' }
    ], dqlSheetRows),
    sheet('HESO', 'Hệ số đang dùng', 'Hệ số phát thải đang dùng, nguồn và loại.', 'Thấy hệ số nào là tự khai hoặc ước tính.', [
      { key: 'name', header: 'Hệ số' }, { key: 'value', header: 'Giá trị', numFmt: '0.0000' }, { key: 'unit', header: 'Đơn vị' },
      { key: 'source', header: 'Nguồn' }, { key: 'version', header: 'Phiên bản' }, { key: 'type', header: 'Loại' }
    ], factorRows),
    sheet('CHUNGTU', 'Chứng từ', 'Chứng từ gần đây và trạng thái duyệt.', 'Biết chứng từ nào cần duyệt.', [
      { key: 'name', header: 'Chứng từ' }, { key: 'type', header: 'Loại' }, { key: 'status', header: 'Trạng thái' }, { key: 'uploadedAt', header: 'Ngày tải' }
    ], evidenceRows),
    methodSheet(definition, [
      { item: 'Tính đến ngày', value: formatDateVi(asOf) },
      { item: 'Mục đích kiểm tra', value: PURPOSE_LABELS[purpose] },
      { item: 'Mức sẵn sàng', value: 'Tỷ lệ khoảng trống đã xác nhận trên tổng số khoảng trống của mục đích đã chọn.' },
      { item: 'Sắp đến hạn', value: `Còn ${DUE_SOON_DAYS} ngày trở xuống.` },
      { item: 'So sánh', value: 'Điểm chất lượng trung bình so với lần đánh giá trước (khoảng 1 tháng).' }
    ])
  ];

  const ownerMap = new Map();
  for (const g of gapRows.filter((x) => x.open)) {
    const key = g.owner || 'Chưa giao';
    const item = ownerMap.get(key) || { owner: key, open: 0, overdue: 0, items: [] };
    item.open += 1;
    if (g.overdue) item.overdue += 1;
    item.items.push(g.group);
    ownerMap.set(key, item);
  }

  return {
    meta: {
      code: 'BC-09', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `Mục đích: ${PURPOSE_LABELS[purpose]}`, periodLabel: `Tính đến ${formatDateVi(asOf)}`,
      previousPeriodLabel: 'Lần đánh giá trước', isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { dueSoonDays: DUE_SOON_DAYS, readinessOkPct: 80 },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never },
    glossary: GLOSSARY,
    special: {
      readinessPct: round(readiness, 1),
      owners: [...ownerMap.values()],
      estimated: gapRows.filter((g) => g.estimated).map((g) => ({ group: g.group, status: g.status, action: g.action }))
    }
  };
}

module.exports = { build, gate };
