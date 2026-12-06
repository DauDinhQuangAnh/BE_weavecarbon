/** Hàm dùng chung cho các bộ dựng snapshot. Mọi phép tính số đều nằm ở đây hoặc trong builder — không ở AI. */

const METHOD_SHEET = 'Nguồn & phương pháp';
const GAP_SHEET = 'Khoảng trống dữ liệu';

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value, digits = 4) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sum(rows, pick) {
  return rows.reduce((total, row) => total + (num(pick(row)) || 0), 0);
}

function changePct(value, previous) {
  if (value === null || previous === null || previous === undefined || previous === 0) return null;
  return round(((value - previous) / Math.abs(previous)) * 100, 1);
}

function kpi(id, label, value, unit, { previous = null, status = null, ref = null, higherIsWorse = true, digits = null } = {}) {
  const cleanValue = value === null ? null : round(value);
  const cleanPrevious = previous === null ? null : round(previous);
  const pct = changePct(cleanValue, cleanPrevious);
  let resolved = status;
  if (!resolved) {
    if (cleanValue === null) resolved = 'missing';
    else if (pct === null) resolved = 'ok';
    else if (higherIsWorse ? pct > 15 : pct < -15) resolved = 'risk';
    else if (higherIsWorse ? pct > 5 : pct < -5) resolved = 'watch';
    else resolved = 'ok';
  }
  // digits: số chữ số thập phân khi hiển thị (PDF, XLSX); để trống = cách mặc định.
  return { id, label, value: cleanValue, unit, previous: cleanPrevious, changePct: pct, status: resolved, ref: ref || id, ...(digits !== null ? { digits } : {}) };
}

/** Tạo sheet; mỗi dòng được gắn mã tham chiếu `<key>-<n>` để AI và người đọc truy ngược. */
function sheet(key, name, description, purpose, columns, rows) {
  return {
    key, name, description, purpose, columns,
    rows: rows.map((row, index) => ({ ref: `${key}-${index + 1}`, ...row }))
  };
}

function qualityFrom({ dqlRows = [], evidencePct = null, verifiedPct = null, gaps = [] }) {
  const levels = { L1: 0, L2: 0, L3: 0, L4: 0, L5: 0 };
  for (const row of dqlRows) {
    if (levels[row.data_quality_level] !== undefined) levels[row.data_quality_level] += 1;
  }
  const scores = dqlRows.map((row) => num(row.overall_score)).filter((v) => v !== null);
  const total = Object.values(levels).reduce((a, b) => a + b, 0);
  return {
    levels,
    assessedItems: total,
    avgScore: scores.length ? round(scores.reduce((a, b) => a + b, 0) / scores.length, 2) : null,
    l3PlusPct: total ? round(((levels.L3 + levels.L4 + levels.L5) / total) * 100, 1) : null,
    evidencePct: evidencePct === null ? null : round(evidencePct, 1),
    verifiedPct: verifiedPct === null ? null : round(verifiedPct, 1),
    gaps
  };
}

const GAP_STATUS_LABELS = {
  missing: 'Thiếu', proxy: 'Ước tính', self_declared: 'Tự khai', uploaded: 'Đã tải, chờ xác nhận', verified: 'Đã xác nhận'
};
const RISK_LABELS = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };

function gapFromRow(row) {
  return {
    group: row.data_group,
    status: GAP_STATUS_LABELS[row.current_status] || row.current_status || 'Không rõ',
    risk: RISK_LABELS[row.risk_level] || row.risk_level || 'Không rõ',
    action: row.required_action || '',
    deadline: row.deadline ? String(row.deadline).slice(0, 10) : null
  };
}

function gapSheet(gaps) {
  return sheet('GAP', GAP_SHEET, 'Dữ liệu còn thiếu hoặc chưa đủ tin cậy cho báo cáo này.', 'Biết cần bổ sung gì để báo cáo chắc chắn hơn.', [
    { key: 'group', header: 'Nhóm dữ liệu' },
    { key: 'status', header: 'Trạng thái' },
    { key: 'risk', header: 'Mức ảnh hưởng' },
    { key: 'action', header: 'Việc cần làm' },
    { key: 'deadline', header: 'Hạn' }
  ], gaps);
}

function methodSheet(definition, items) {
  const rows = [
    ...items,
    ...definition.references.map((reference) => ({ item: 'Khung tham chiếu', value: reference })),
    ...definition.scopeNotes.map((note) => ({ item: 'Phạm vi & giới hạn', value: note }))
  ];
  return sheet('PP', METHOD_SHEET, 'Cách tính, nguồn hệ số, giả định và giới hạn của báo cáo.', 'Kiểm tra lại cách ra con số.', [
    { key: 'item', header: 'Mục' },
    { key: 'value', header: 'Nội dung' }
  ], rows);
}

function formatMonthLabel(period) {
  const [year, month] = period.split('-');
  return `Tháng ${Number(month)}/${year}`;
}

function formatDateVi(date) {
  if (!date) return '';
  const [y, m, d] = String(date).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

const GLOSSARY = [
  { term: 'tCO₂e', meaning: 'Tấn CO₂ tương đương — đơn vị quy đổi mọi khí nhà kính về CO₂.' },
  { term: 'Scope 1', meaning: 'Phát thải trực tiếp từ đốt nhiên liệu tại cơ sở.' },
  { term: 'Scope 2', meaning: 'Phát thải từ điện mua vào.' },
  { term: 'Mức chất lượng L1–L5', meaning: 'Thang chất lượng dữ liệu của WeaveCarbon; L1 thấp nhất, L5 cao nhất.' }
];

module.exports = {
  METHOD_SHEET, GAP_SHEET, GLOSSARY, GAP_STATUS_LABELS, RISK_LABELS,
  num, round, sum, changePct, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatMonthLabel, formatDateVi
};
