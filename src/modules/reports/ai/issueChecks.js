'use strict';

/**
 * Kiểm tra trước khi phát hành (theo mẫu WC-STEEL): quy tắc cố định, không do AI.
 * 6 kiểm tra dữ liệu (dataChecks) có ngay từ snapshot nên dùng được cho sheet XLSX "KT";
 * 4 kiểm tra về nhận định AI chỉ có sau pha đánh giá và in trong PDF.
 */
const { fmt } = require('./format');

const LEVEL_LABEL = Object.freeze({ pass: 'PASS', warning: 'WARNING', blocker: 'BLOCKER', info: 'INFO' });
const EVIDENCE_MIN = 80;
const VERIFIED_MIN = 80;
const LEVEL_MIN = 60;

const check = (id, label, level, detail) => ({ id, label, level, detail });
const isNum = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
// Snapshot của báo cáo EN đã được dịch: mức ảnh hưởng "Cao" thành "High".
const HIGH_RISK = new Set(['Cao', 'High']);

const TEXT = {
  vi: {
    scope: 'Đối tượng & kỳ báo cáo đã khóa', scopeMissing: 'Thiếu đối tượng hoặc kỳ báo cáo.',
    data: 'Dữ liệu đầu vào trong kỳ', dataOk: (rows, sheets) => `${rows} dòng dữ liệu trong ${sheets} bảng.`, dataNone: 'Không có dòng dữ liệu nào trong kỳ.',
    evidence: 'Liên kết chứng từ', evidenceWhat: 'số liệu có chứng từ',
    verified: 'Dữ liệu đã xác nhận / đã duyệt', verifiedWhat: 'số liệu đã xác nhận hoặc đã duyệt',
    level: 'Dữ liệu mức L3 trở lên', levelWhat: 'dữ liệu đạt mức L3 trở lên',
    notAssessed: (what) => `Chưa đánh giá ${what}.`, below: (text, min) => `${text}, dưới ngưỡng ${min}%.`,
    gaps: 'Khoảng trống dữ liệu trọng yếu', gapsHigh: (high, all) => `${high} khoảng trống ảnh hưởng Cao trên tổng ${all}.`,
    gapsLow: (all) => `${all} khoảng trống, không có mức ảnh hưởng Cao.`, gapsNone: 'Không có khoảng trống dữ liệu.',
    answers: 'Độ phủ phân tích bắt buộc', answersBlocked: 'Chưa hoàn tất toàn bộ nội dung phân tích; chưa phát hành ra bên ngoài.',
    answersMissing: (n) => `${n} mục phân tích chưa đủ dữ liệu đầu vào.`, answersOk: (n) => `Đủ ${n} mục phân tích trọng tâm kèm mã đối chiếu Excel.`,
    guard: 'Kiểm soát nhất quán số liệu', guardRemoved: (n) => `Đã loại ${n} nhận định không khớp số liệu hoặc quy tắc báo cáo.`, guardOk: 'Tất cả nhận định khớp số liệu nguồn và quy tắc báo cáo.',
    confidence: 'Độ vững chắc phân tích', confidenceLine: (c) => `${c.high} cao · ${c.medium} trung bình · ${c.low} thấp`,
    verification: 'Trạng thái xác minh', verificationLine: 'Rà soát nội bộ — chưa xác minh độc lập.'
  },
  en: {
    scope: 'Reporting object & period locked', scopeMissing: 'Reporting object or period is missing.',
    data: 'Input data in period', dataOk: (rows, sheets) => `${rows} data rows in ${sheets} tables.`, dataNone: 'No data rows in this period.',
    evidence: 'Evidence linkage', evidenceWhat: 'of figures have evidence',
    verified: 'Data confirmed / approved', verifiedWhat: 'of figures confirmed or approved',
    level: 'Data at L3 or higher', levelWhat: 'of data at L3 or higher',
    notAssessed: () => 'Not assessed yet.', below: (text, min) => `${text}, below the ${min}% threshold.`,
    gaps: 'Material data gaps', gapsHigh: (high, all) => `${high} high-impact gaps out of ${all}.`,
    gapsLow: (all) => `${all} gaps, none high-impact.`, gapsNone: 'No data gaps.',
    answers: 'Required analysis coverage', answersBlocked: 'Analysis incomplete; do not use the report externally.',
    answersMissing: (n) => `${n} analytical items lack sufficient input data.`, answersOk: (n) => `All ${n} core analytical items completed with Excel references.`,
    guard: 'Data consistency control', guardRemoved: (n) => `Filtered ${n} statements that did not match source figures or policy.`, guardOk: 'All findings match source figures and reporting rules.',
    confidence: 'Analytical confidence', confidenceLine: (c) => `${c.high} high · ${c.medium} medium · ${c.low} low`,
    verification: 'Verification status', verificationLine: 'Internal review — not independently verified.'
  }
};

function dataRowCount(snapshot) {
  return (snapshot && Array.isArray(snapshot.sheets) ? snapshot.sheets : [])
    .reduce((sum, sheet) => sum + (Array.isArray(sheet.rows) ? sheet.rows.length : 0), 0);
}

function pctCheck(t, locale, id, value, min, what) {
  const label = t[id];
  if (!isNum(value)) return check(id, label, 'info', t.notAssessed(what));
  const text = `${fmt(value, 1, locale)}% ${what}`;
  return Number(value) >= min ? check(id, label, 'pass', `${text}.`) : check(id, label, 'warning', t.below(text, min));
}

function dataChecks(snapshot, { locale = 'vi' } = {}) {
  const lc = locale === 'en' ? 'en' : 'vi';
  const t = TEXT[lc];
  const meta = (snapshot && snapshot.meta) || {};
  const quality = (snapshot && snapshot.quality) || {};
  const sheets = (snapshot && Array.isArray(snapshot.sheets)) ? snapshot.sheets : [];
  const rows = dataRowCount(snapshot);
  const subject = meta.subjectLabel || meta.companyName || '';
  const gaps = Array.isArray(quality.gaps) ? quality.gaps : [];
  const highGaps = gaps.filter((g) => g && HIGH_RISK.has(g.risk));

  return [
    meta.periodLabel && subject
      ? check('scope', t.scope, 'pass', `${subject} · ${meta.periodLabel}.`)
      : check('scope', t.scope, 'blocker', t.scopeMissing),
    rows > 0 ? check('data', t.data, 'pass', t.dataOk(rows, sheets.length)) : check('data', t.data, 'blocker', t.dataNone),
    pctCheck(t, lc, 'evidence', quality.evidencePct, EVIDENCE_MIN, t.evidenceWhat),
    pctCheck(t, lc, 'verified', quality.verifiedPct, VERIFIED_MIN, t.verifiedWhat),
    pctCheck(t, lc, 'level', quality.l3PlusPct, LEVEL_MIN, t.levelWhat),
    highGaps.length
      ? check('gaps', t.gaps, 'warning', t.gapsHigh(highGaps.length, gaps.length))
      : (gaps.length ? check('gaps', t.gaps, 'info', t.gapsLow(gaps.length)) : check('gaps', t.gaps, 'pass', t.gapsNone))
  ];
}

function issueChecks({ snapshot, assessment = null, status = null, removedAnswers = 0, locale = 'vi' } = {}) {
  const lc = locale === 'en' ? 'en' : 'vi';
  const t = TEXT[lc];
  const answers = assessment && Array.isArray(assessment.answers) ? assessment.answers : [];
  const cannot = assessment && Array.isArray(assessment.cannot_answer) ? assessment.cannot_answer : [];
  const conf = { high: 0, medium: 0, low: 0 };
  for (const a of answers) if (a && conf[a.confidence] !== undefined) conf[a.confidence] += 1;
  const removed = Number(removedAnswers) || 0;

  const answersCheck = status === 'partial' || !assessment
    ? check('answers', t.answers, 'blocker', t.answersBlocked)
    : (cannot.length ? check('answers', t.answers, 'warning', t.answersMissing(cannot.length)) : check('answers', t.answers, 'pass', t.answersOk(answers.length)));

  return [
    ...dataChecks(snapshot, { locale: lc }),
    answersCheck,
    removed > 0 ? check('guard', t.guard, 'warning', t.guardRemoved(removed)) : check('guard', t.guard, 'pass', t.guardOk),
    check('confidence', t.confidence, conf.low > 0 ? 'warning' : 'pass', t.confidenceLine(conf)),
    check('verification', t.verification, 'info', t.verificationLine)
  ];
}

function countChecks(items) {
  const counts = { pass: 0, warning: 0, blocker: 0, info: 0 };
  for (const item of items || []) if (counts[item.level] !== undefined) counts[item.level] += 1;
  return counts;
}

module.exports = { dataChecks, issueChecks, countChecks, dataRowCount, LEVEL_LABEL, EVIDENCE_MIN, VERIFIED_MIN, LEVEL_MIN };
