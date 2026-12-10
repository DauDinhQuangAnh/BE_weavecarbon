'use strict';

/** Định dạng số/ngày dùng chung cho PDF, XLSX và bộ kiểm tra phát hành (vi-VN mặc định, en-US khi locale = 'en'). */
const tag = (locale) => (locale === 'en' ? 'en-US' : 'vi-VN');

function fmt(value, digits, locale = 'vi') {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  const d = digits !== undefined ? digits : (Math.abs(n) >= 100 ? 1 : 2);
  return n.toLocaleString(tag(locale), { maximumFractionDigits: d, minimumFractionDigits: 0 });
}

function fmtDate(value, locale = 'vi') {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString(tag(locale), { timeZone: 'Asia/Ho_Chi_Minh' });
}

/** "2026-12-10" → "10/12/2026"; giữ nguyên chuỗi khác. */
function fmtDay(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (value ? String(value) : '—');
}

module.exports = { fmt, fmtDate, fmtDay };
