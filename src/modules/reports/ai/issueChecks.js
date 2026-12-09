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

function dataRowCount(snapshot) {
  return (snapshot && Array.isArray(snapshot.sheets) ? snapshot.sheets : [])
    .reduce((sum, sheet) => sum + (Array.isArray(sheet.rows) ? sheet.rows.length : 0), 0);
}

function pctCheck(id, label, value, min, what) {
  if (!isNum(value)) return check(id, label, 'info', `Chưa đánh giá ${what}.`);
  const text = `${fmt(value, 1)}% ${what}`;
  return Number(value) >= min
    ? check(id, label, 'pass', `${text}.`)
    : check(id, label, 'warning', `${text}, dưới ngưỡng ${min}%.`);
}

function dataChecks(snapshot) {
  const meta = (snapshot && snapshot.meta) || {};
  const quality = (snapshot && snapshot.quality) || {};
  const sheets = (snapshot && Array.isArray(snapshot.sheets)) ? snapshot.sheets : [];
  const rows = dataRowCount(snapshot);
  const subject = meta.subjectLabel || meta.companyName || '';
  const gaps = Array.isArray(quality.gaps) ? quality.gaps : [];
  const highGaps = gaps.filter((g) => g && g.risk === 'Cao');

  return [
    meta.periodLabel && subject
      ? check('scope', 'Đối tượng & kỳ báo cáo đã khóa', 'pass', `${subject} · ${meta.periodLabel}.`)
      : check('scope', 'Đối tượng & kỳ báo cáo đã khóa', 'blocker', 'Thiếu đối tượng hoặc kỳ báo cáo.'),
    rows > 0
      ? check('data', 'Dữ liệu đầu vào trong kỳ', 'pass', `${rows} dòng dữ liệu trong ${sheets.length} bảng.`)
      : check('data', 'Dữ liệu đầu vào trong kỳ', 'blocker', 'Không có dòng dữ liệu nào trong kỳ.'),
    pctCheck('evidence', 'Liên kết chứng từ', quality.evidencePct, EVIDENCE_MIN, 'số liệu có chứng từ'),
    pctCheck('verified', 'Dữ liệu đã xác nhận / đã duyệt', quality.verifiedPct, VERIFIED_MIN, 'số liệu đã xác nhận hoặc đã duyệt'),
    pctCheck('level', 'Dữ liệu mức L3 trở lên', quality.l3PlusPct, LEVEL_MIN, 'dữ liệu đạt mức L3 trở lên'),
    highGaps.length
      ? check('gaps', 'Khoảng trống dữ liệu trọng yếu', 'warning', `${highGaps.length} khoảng trống ảnh hưởng Cao trên tổng ${gaps.length}.`)
      : gaps.length
        ? check('gaps', 'Khoảng trống dữ liệu trọng yếu', 'info', `${gaps.length} khoảng trống, không có mức ảnh hưởng Cao.`)
        : check('gaps', 'Khoảng trống dữ liệu trọng yếu', 'pass', 'Không có khoảng trống dữ liệu.')
  ];
}

function issueChecks({ snapshot, assessment = null, status = null, removedAnswers = 0 } = {}) {
  const answers = assessment && Array.isArray(assessment.answers) ? assessment.answers : [];
  const cannot = assessment && Array.isArray(assessment.cannot_answer) ? assessment.cannot_answer : [];
  const conf = { high: 0, medium: 0, low: 0 };
  for (const a of answers) if (a && conf[a.confidence] !== undefined) conf[a.confidence] += 1;
  const removed = Number(removedAnswers) || 0;

  const answersCheck = status === 'partial' || !assessment
    ? check('answers', 'Câu trả lời AI đầy đủ', 'blocker', 'Nhận định AI chưa hoàn tất; chưa dùng báo cáo ra bên ngoài.')
    : cannot.length
      ? check('answers', 'Câu trả lời AI đầy đủ', 'warning', `${cannot.length} câu AI chưa trả lời được do thiếu dữ liệu.`)
      : check('answers', 'Câu trả lời AI đầy đủ', 'pass', `${answers.length} câu hỏi đều có câu trả lời kèm mã dẫn chứng.`);

  return [
    ...dataChecks(snapshot),
    answersCheck,
    removed > 0
      ? check('guard', 'Guard kiểm tra nội dung', 'warning', `Guard đã loại ${removed} câu trả lời vi phạm quy tắc.`)
      : check('guard', 'Guard kiểm tra nội dung', 'pass', 'Không có câu trả lời nào bị Guard loại.'),
    check('confidence', 'Độ tin cậy của đánh giá', conf.low > 0 ? 'warning' : 'pass',
      `${conf.high} cao · ${conf.medium} trung bình · ${conf.low} thấp`),
    check('verification', 'Trạng thái xác minh', 'info', 'AI đánh giá, chưa xác minh độc lập.')
  ];
}

function countChecks(items) {
  const counts = { pass: 0, warning: 0, blocker: 0, info: 0 };
  for (const item of items || []) if (counts[item.level] !== undefined) counts[item.level] += 1;
  return counts;
}

module.exports = { dataChecks, issueChecks, countChecks, dataRowCount, LEVEL_LABEL, EVIDENCE_MIN, VERIFIED_MIN, LEVEL_MIN };
