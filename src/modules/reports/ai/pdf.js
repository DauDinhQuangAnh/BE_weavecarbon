/**
 * Dựng PDF đánh giá theo khung chung (spec §1.11), trình bày theo mẫu WC-STEEL (spec 2026-12-09):
 * bìa → tóm tắt & kiểm soát tài liệu → kiểm tra trước khi phát hành → dải A (phạm vi, căn cứ, phương pháp)
 * → dải B (số liệu chính, khối riêng của báo cáo, hỏi & đáp) → dải C (đề xuất, chất lượng dữ liệu, kết luận)
 * → dải D (phiên bản, nguồn pháp lý / tiêu chuẩn). KPI, bảng, biểu đồ lấy thẳng từ snapshot; phần chữ
 * (tóm tắt, hỏi & đáp, đề xuất) lấy từ kết quả AI đã qua Guard; bảng kiểm tra do issueChecks tính.
 */
const path = require('path');
const PDFDocument = require('pdfkit');
const { fmt, fmtDate, fmtDay } = require('./format');
const { issueChecks } = require('./issueChecks');

const FONT_DIR = path.join(__dirname, '..', '..', '..', 'assets', 'fonts');
const F = 'VN';
const FB = 'VN-Bold';

// Token thị giác lấy từ CSS của mẫu WC-STEEL (spec 2026-12-09 §5.1). 1 px của mẫu ≈ PX pt.
const PX = 0.65;
const T = {
  brand: '#145233', ink: '#17260d', para: '#465641', muted: '#6b7665', muted2: '#52644e', kicker: '#5b6e58',
  h2: '#163d27', h3: '#28452e', eyebrow: '#3a7859', border: '#dce8d6', rule: '#e5ece1', card: '#f8faf5',
  th: '#f6f8f2', band: '#173d27', bandText: '#d7e5d5', bandTile: '#8fb56f', coverRule: '#cbd9c5',
  logo: '#0B6E52', pillBg: '#fef3c7', pillText: '#92400e', footer: '#646e60'
};
// Màu nhãn và ô tổng theo mức kiểm tra (pass / warning / blocker / info) của mẫu.
const LEVEL_STYLE = {
  pass: { bg: '#dcfce7', fg: '#166534', tile: '#ecfdf3', tileBorder: '#b7e6c7' },
  warning: { bg: '#fef3c7', fg: '#92400e', tile: '#fffbeb', tileBorder: '#f3d78d' },
  blocker: { bg: '#ffe4e6', fg: '#9f1239', tile: '#fff1f2', tileBorder: '#f3b8c0' },
  info: { bg: '#dbeafe', fg: '#1e40af', tile: '#eff6ff', tileBorder: '#b9d4f4' }
};
// Bảng màu dùng chung cho các khối nội dung, ánh xạ sang dải xanh của mẫu.
const C = {
  green: T.brand, olive: T.eyebrow, lime: T.bandTile, leaf: '#5b8a4a', pale: T.border,
  title: T.muted2, brown: '#8a4b14', body: T.ink, text2: T.para, muted: T.muted,
  rule: T.rule, card: T.card, cardBorder: T.border, note: '#f1f6ee',
  th: T.th, grid: T.border, zebra: '#fbfcf9'
};
const STATUS = {
  ok: { label: 'Ổn', color: LEVEL_STYLE.pass.fg, bg: LEVEL_STYLE.pass.bg },
  watch: { label: 'Cần chú ý', color: LEVEL_STYLE.warning.fg, bg: LEVEL_STYLE.warning.bg },
  risk: { label: 'Rủi ro', color: LEVEL_STYLE.blocker.fg, bg: LEVEL_STYLE.blocker.bg },
  missing: { label: 'Thiếu dữ liệu', color: T.muted2, bg: '#eef2ea' }
};
const HEADER_TEXT = 'WEAVECARBON | BÁO CÁO CARBON AI';
const LEVEL = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const HORIZON = { '30d': 'Trong 30 ngày', quarter: 'Trong quý', year: 'Trong năm' };
const BANNER = 'Đánh giá do AI tạo — chưa được xác minh độc lập';
const BAR_COLORS = [T.brand, T.eyebrow, T.bandTile, '#5b8a4a', '#b7d39a', T.border, '#7fa88f', '#b9cdbf'];
const NUMBER_COLORS = [T.brand, T.eyebrow, '#5b8a4a', '#4f7a2a', '#6b8f3a'];

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 42;
const CW = PAGE_W - 2 * M;
const CONTENT_TOP = 46;
const CONTENT_BOTTOM = PAGE_H - 40;
// Logo dự án (FE/app/icon.svg): lá trắng + nét cuống trên ô bo góc #0B6E52.
const LEAF = 'M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z';
const LEAF_STEM = 'M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12';

function asciiSlug(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function changeText(k) {
  if (k.changePct === null || k.changePct === undefined || !Number.isFinite(Number(k.changePct))) return null;
  return `${Number(k.changePct) >= 0 ? 'Tăng' : 'Giảm'} ${fmt(Math.abs(k.changePct), 1)}%`;
}

class Layout {
  constructor(doc, snapshot) {
    this.doc = doc;
    this.meta = snapshot.meta;
    /** Các mục đánh số "n. …" theo thứ tự xuất hiện, kèm trang — dùng cho "Cấu trúc báo cáo". */
    this.sections = [];
  }

  /** Logo dự án: ô bo góc #0B6E52, lá trắng, nét cuống cùng màu ô (như FE/app/icon.svg). */
  logo(x, y, size) {
    const { doc } = this;
    const k = size / 512;
    doc.save();
    doc.translate(x, y).scale(k);
    doc.roundedRect(40, 40, 432, 432, 120).fill(T.logo);
    doc.translate(112, 112).scale(12);
    doc.path(LEAF).fill('#FFFFFF');
    doc.path(LEAF_STEM).lineWidth(2.4).lineCap('round').lineJoin('round').stroke(T.logo);
    doc.restore();
  }

  pageNo() {
    return this.doc.bufferedPageRange().count;
  }

  /** Trang nội dung mới; đầu/chân trang vẽ ở bước cuối (footers) khi đã biết tổng số trang. */
  newPage() {
    const { doc } = this;
    doc.addPage();
    doc.x = M;
    doc.y = CONTENT_TOP;
  }

  ensure(height) {
    if (this.doc.y + height > CONTENT_BOTTOM) this.newPage();
  }

  /** Tiêu đề mục đánh số liên tục "n. …" (h2 của mẫu: 21 px, #163d27), ngăn mục trước bằng đường kẻ. */
  sectionTitle(text) {
    const { doc } = this;
    if (doc.y > CONTENT_TOP + 4) {
      this.ensure(90);
      if (doc.y > CONTENT_TOP + 4) {
        doc.y += 6;
        this.rule(doc.y);
        doc.y += 14;
      }
    }
    const number = this.sections.length + 1;
    this.sections.push({ number, title: text, page: this.pageNo() });
    doc.font(F).fontSize(21 * PX + 1.5).fillColor(T.h2).text(`${number}. ${text}`, M, doc.y, { width: CW });
    doc.y += 7;
  }

  /** Mục nội dung (giữ tên hàm cũ cho các khối riêng của từng báo cáo). */
  pageTitle(text) {
    this.sectionTitle(text);
  }

  h2(text, { size = 10.5 } = {}) {
    const { doc } = this;
    this.ensure(46);
    doc.font(FB).fontSize(size).fillColor(T.h3).text(text, M, doc.y, { width: CW });
    doc.y += 5;
  }

  /** Dòng nhãn nhỏ in hoa (eyebrow của mẫu: 9 px đậm, giãn chữ .14em, #3a7859). */
  eyebrow(text, x = M, y = this.doc.y) {
    const { doc } = this;
    doc.font(FB).fontSize(6.5).fillColor(T.eyebrow).text(text, x, y, { characterSpacing: 1.1, lineBreak: false });
    doc.y = y + 11;
  }

  /** Dải phần A–D: nền #173d27, ô chữ cái #8fb56f, tiêu đề trắng, mô tả #d7e5d5. Luôn kèm chỗ cho mục đầu tiên. */
  partBand(letter, title, subtitle) {
    const { doc } = this;
    const h = 48;
    this.ensure(h + 120);
    if (doc.y > CONTENT_TOP + 4) doc.y += 10;
    const x = M - 12;
    const w = CW + 24;
    const y = doc.y;
    doc.rect(x, y, w, h).fill(T.band);
    doc.roundedRect(x + 16, y + 12, 22, 22, 6).fill(T.bandTile);
    doc.font(FB).fontSize(11).fillColor(T.ink).text(letter, x + 16, y + 17.5, { width: 22, align: 'center', lineBreak: false });
    doc.font(F).fontSize(19 * PX + 0.5).fillColor('#FFFFFF').text(title, x + 48, y + 10, { width: w - 64, lineBreak: false, ellipsis: true });
    doc.font(F).fontSize(7).fillColor(T.bandText).text(subtitle, x + 48, y + 29, { width: w - 64, lineBreak: false, ellipsis: true });
    doc.x = M;
    doc.y = y + h + 18;
  }

  /** Nhãn mức kiểm tra dạng viên thuốc (PASS / WARNING / BLOCKER / INFO). Trả về bề rộng. */
  statusPill(level, x, y, label) {
    const { doc } = this;
    const st = LEVEL_STYLE[level] || LEVEL_STYLE.info;
    doc.font(FB).fontSize(6.5);
    const w = doc.widthOfString(label) + 12;
    doc.roundedRect(x, y, w, 12, 6).fill(st.bg);
    doc.fillColor(st.fg).text(label, x + 6, y + 2.8, { lineBreak: false });
    return w;
  }

  /** Bốn ô tổng PASS / WARNING / BLOCKER / INFO của mẫu. */
  checkTiles(counts, y = this.doc.y) {
    const { doc } = this;
    const gap = 6;
    const w = (CW - gap * 3) / 4;
    const h = 40;
    ['pass', 'warning', 'blocker', 'info'].forEach((level, i) => {
      const st = LEVEL_STYLE[level];
      const x = M + i * (w + gap);
      doc.roundedRect(x, y, w, h, 6).fillAndStroke(st.tile, st.tileBorder);
      doc.font(FB).fontSize(14).fillColor(T.ink).text(String(counts[level] || 0), x + 9, y + 6, { lineBreak: false });
      doc.font(F).fontSize(6.2).fillColor(T.ink).text(level.toUpperCase(), x + 9, y + 26, { characterSpacing: 0.5, lineBreak: false });
    });
    doc.lineWidth(0.75);
    doc.x = M;
    doc.y = y + h + 12;
  }

  /** Bảng hai cột "nhãn | giá trị" của mẫu: cột nhãn nền #f6f8f2 chữ đậm, viền #dce8d6. */
  factTable(rows, { x = M, width = CW, labelShare = 0.34 } = {}) {
    const { doc } = this;
    const lw = width * labelShare;
    const vw = width - lw;
    const pad = 5;
    for (const [label, value] of rows) {
      const text = value === null || value === undefined || value === '' ? '—' : String(value);
      doc.font(F).fontSize(7.5);
      const h = Math.max(doc.heightOfString(text, { width: vw - 2 * pad }), doc.font(FB).heightOfString(String(label), { width: lw - 2 * pad })) + 2 * pad;
      this.ensure(h);
      const y = doc.y;
      doc.rect(x, y, lw, h).fill(T.th);
      doc.lineWidth(0.6).strokeColor(T.border).rect(x, y, width, h).stroke();
      doc.moveTo(x + lw, y).lineTo(x + lw, y + h).stroke();
      doc.font(FB).fontSize(7.5).fillColor(T.h3).text(String(label), x + pad, y + pad, { width: lw - 2 * pad });
      doc.font(F).fontSize(7.5).fillColor(T.ink).text(text, x + lw + pad, y + pad, { width: vw - 2 * pad });
      doc.y = y + h;
    }
    doc.x = M;
    doc.y += 10;
  }

  para(text, { size = 10, color = C.body, bold = false, x = M, width = CW, after = 4 } = {}) {
    const { doc } = this;
    doc.font(bold ? FB : F).fontSize(size);
    this.ensure(doc.heightOfString(String(text), { width }) + after);
    doc.fillColor(color).text(String(text), x, doc.y, { width });
    doc.y += after;
  }

  bullet(text, { size = 9.75, color = C.body } = {}) {
    const { doc } = this;
    doc.font(F).fontSize(size);
    const h = doc.heightOfString(String(text), { width: CW - 12 });
    this.ensure(h + 4);
    const y = doc.y;
    doc.rect(M + 1, y + 4.5, 3.4, 3.4).fill(C.green);
    doc.font(F).fontSize(size).fillColor(color).text(String(text), M + 12, y, { width: CW - 12 });
    doc.y = Math.max(doc.y, y + h) + 3;
  }

  chip(status, x, y) {
    const s = STATUS[status] || STATUS.missing;
    const { doc } = this;
    doc.font(FB).fontSize(8.5);
    const w = doc.widthOfString(s.label) + 14;
    doc.roundedRect(x, y, w, 15, 7.5).fill(s.bg);
    doc.fillColor(s.color).text(s.label, x + 7, y + 3.4, { lineBreak: false });
    return w;
  }

  rule(y = this.doc.y) {
    this.doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.75).strokeColor(C.rule).stroke();
  }

  /** Bảng: hàng tiêu đề nền xanh nhạt, lưới viền xanh, dòng xen màu; tiêu đề lặp lại khi sang trang. */
  table(columns, rows, { size = 9, maxRows = 40 } = {}) {
    const { doc } = this;
    const total = columns.reduce((s, c) => s + c.width, 0);
    const cols = columns.map((c) => ({ ...c, w: (c.width / total) * CW }));
    const pad = 5;
    const strokeRow = (y, h) => {
      doc.lineWidth(0.75).strokeColor(C.grid).rect(M, y, CW, h).stroke();
      let x = M;
      for (const c of cols.slice(0, -1)) { x += c.w; doc.moveTo(x, y).lineTo(x, y + h).stroke(); }
    };
    const header = () => {
      doc.font(FB).fontSize(size);
      const h = Math.max(...cols.map((c) => doc.heightOfString(c.label, { width: c.w - 2 * pad }))) + 2 * pad;
      const y = doc.y;
      doc.rect(M, y, CW, h).fill(C.th);
      let x = M;
      for (const c of cols) {
        doc.font(FB).fontSize(size).fillColor(C.body).text(c.label, x + pad, y + pad, { width: c.w - 2 * pad, align: c.align || 'left' });
        x += c.w;
      }
      strokeRow(y, h);
      doc.y = y + h;
    };
    this.ensure(48);
    header();
    const shown = rows.slice(0, maxRows);
    if (!shown.length) {
      doc.y += 4;
      this.para('Không có dữ liệu cho mục này.', { size: 9, color: C.muted });
      return;
    }
    shown.forEach((row, index) => {
      const cells = cols.map((c) => (c.format ? c.format(row[c.key], row) : (row[c.key] === null || row[c.key] === undefined ? '—' : String(row[c.key]))));
      const h = Math.max(...cells.map((text, i) => {
        doc.font(cols[i].bold ? FB : F).fontSize(size);
        return doc.heightOfString(text, { width: cols[i].w - 2 * pad });
      })) + 2 * pad;
      if (doc.y + h > CONTENT_BOTTOM) {
        this.newPage();
        header();
      }
      const y = doc.y;
      if (index % 2 === 1) doc.rect(M, y, CW, h).fill(C.zebra);
      let x = M;
      cells.forEach((text, i) => {
        const c = cols[i];
        const color = c.color ? c.color(row[c.key], row) : C.body;
        doc.font(c.bold ? FB : F).fontSize(size).fillColor(color).text(text, x + pad, y + pad, { width: c.w - 2 * pad, align: c.align || 'left' });
        x += c.w;
      });
      strokeRow(y, h);
      doc.y = y + h;
    });
    doc.x = M;
    if (rows.length > maxRows) {
      doc.y += 3;
      this.para(`… và ${rows.length - maxRows} dòng khác (xem file XLSX).`, { size: 9, color: C.muted });
    }
    doc.y += 10;
  }

  /** Thanh ngang: nhãn tối đa 2 dòng (cắt "…"), hàng cao theo nhãn nên không đè; chừa chỗ nhãn giá trị. */
  hbars(items, { unit = '', maxItems = 6 } = {}) {
    const { doc } = this;
    const list = items.filter((i) => i.value !== null && i.value !== undefined).slice(0, maxItems);
    if (!list.length) return;
    const max = Math.max(...list.map((i) => Number(i.value) || 0)) || 1;
    const labelW = 160;
    doc.font(FB).fontSize(9);
    const valueW = Math.max(...list.map((i) => doc.widthOfString(`${fmt(i.value)} ${unit}`)));
    const barMax = Math.max(40, CW - labelW - valueW - 10);
    const labelOpts = { width: labelW - 10, height: 24, ellipsis: true };
    list.forEach((item, index) => {
      doc.font(F).fontSize(9);
      const labelH = Math.min(24, doc.heightOfString(String(item.label), { width: labelW - 10 }));
      const rowH = Math.max(20, labelH + 8);
      this.ensure(rowH);
      const y = doc.y;
      doc.font(F).fontSize(9).fillColor(C.body).text(String(item.label), M, y + 2, labelOpts);
      const w = Math.max(2, (Number(item.value) / max) * barMax);
      doc.rect(M + labelW, y + 2, w, 11).fill(BAR_COLORS[index % BAR_COLORS.length]);
      doc.font(FB).fontSize(9).fillColor(C.body).text(`${fmt(item.value)} ${unit}`, M + labelW + w + 6, y + 2.5, { lineBreak: false });
      doc.x = M;
      doc.y = y + rowH;
    });
    doc.y += 8;
  }

  /** Cột dọc theo tháng; cột kỳ báo cáo (cuối) màu đậm kèm giá trị. */
  vbars(items, { unit = '', note = null } = {}) {
    const { doc } = this;
    const list = items.map((i) => ({ ...i, v: Number(i.value) || 0, m: i.mark === null || i.mark === undefined ? null : Number(i.mark) }));
    if (!list.some((i) => i.v)) return;
    const height = 120;
    this.ensure(height + 52);
    const top = doc.y + 14;
    const max = Math.max(...list.map((i) => Math.max(i.v, i.m || 0))) || 1;
    const slot = CW / list.length;
    const barW = Math.min(24, slot * 0.62);
    doc.moveTo(M, top + height).lineTo(M + CW, top + height).lineWidth(0.75).strokeColor('#9AA5A0').stroke();
    list.forEach((item, i) => {
      const last = i === list.length - 1;
      const h = (item.v / max) * height;
      const x = M + i * slot + (slot - barW) / 2;
      doc.rect(x, top + height - h, barW, h).fill(last ? C.green : '#A9C7B5');
      // Vạch mốc (vd. hạn ngạch chia đều tới tháng đó) vẽ ngang qua cột.
      if (item.m !== null) {
        const my = top + height - (item.m / max) * height;
        doc.moveTo(x - 3, my).lineTo(x + barW + 3, my).lineWidth(1.5).strokeColor(C.brown).stroke();
      }
      if (last) doc.font(FB).fontSize(9).fillColor(C.green).text(fmt(item.v), M + i * slot - 10, top + height - h - 13, { width: slot + 20, align: 'center', lineBreak: false });
      doc.font(last ? FB : F).fontSize(8).fillColor(last ? C.body : C.muted).text(item.label, M + i * slot, top + height + 5, { width: slot, align: 'center', lineBreak: false });
    });
    doc.font(F).fontSize(9).fillColor(C.muted).text(note || `Cột xanh đậm là kỳ báo cáo. Đơn vị: ${unit}.`, M, top + height + 20, { width: CW });
    doc.y = top + height + 38;
  }

  /** Dòng thời gian theo thiết bị: nền xám = ngoài thời gian hiệu lực, xanh = có hiệu lực, đỏ = không có dữ liệu. Phân số 0–1 của kỳ. */
  timeline(rows) {
    const { doc } = this;
    const rowH = 18;
    const labelW = 70;
    const statusW = 92;
    const barX = M + labelW;
    const barW = CW - labelW - statusW - 8;
    const statusColor = (v) => (['Mất kết nối', 'Lỗi cảm biến'].includes(v) ? STATUS.risk.color : (v === 'Cảnh báo' ? STATUS.watch.color : (v === 'Hoạt động' ? STATUS.ok.color : C.muted)));
    this.ensure(rowH * Math.min(rows.length, 3) + 20);
    doc.font(F).fontSize(8).fillColor(C.muted).text('Đầu kỳ', barX, doc.y, { lineBreak: false });
    doc.text('Cuối kỳ', barX, doc.y, { width: barW, align: 'right', lineBreak: false });
    doc.y += 12;
    rows.forEach((r) => {
      this.ensure(rowH);
      const y = doc.y;
      doc.font(FB).fontSize(9).fillColor(C.body).text(r.label, M, y + 3, { width: labelW - 6, lineBreak: false });
      doc.rect(barX, y + 3, barW, 10).fill('#E4E9E6');
      const [a0, a1] = r.active || [0, 0];
      if (a1 > a0) doc.rect(barX + a0 * barW, y + 3, (a1 - a0) * barW, 10).fill('#A9C7B5');
      (r.gaps || []).forEach(([g0, g1]) => doc.rect(barX + g0 * barW, y + 3, Math.max(1.5, (g1 - g0) * barW), 10).fill(STATUS.risk.color));
      doc.font(FB).fontSize(8.5).fillColor(statusColor(r.status)).text(r.status || '', barX + barW + 8, y + 4, { width: statusW, lineBreak: false });
      doc.y = y + rowH;
    });
    doc.y += 6;
  }
}

// ── Bìa ──────────────────────────────────────────────────────────────
function cover(l, definition, snapshot, meta, checks) { // eslint-disable-line no-unused-vars
  const { doc } = l;
  const sm = snapshot.meta;
  doc.addPage();
  l.logo(M, 26, 22.5);
  doc.font(FB).fontSize(15).fillColor(C.green).text('WeaveCarbon', M + 30, 29.5, { lineBreak: false });
  doc.font(FB).fontSize(9.75).fillColor(C.text2).text(sm.companyName || '', M + 190, 26, { width: CW - 190, align: 'right', lineBreak: false, ellipsis: true });
  if (sm.isSample) doc.font(F).fontSize(9).fillColor(C.muted).text('DEMO · dữ liệu mẫu, không phải số liệu thật', M + 190, 40, { width: CW - 190, align: 'right', lineBreak: false });

  const [k0, k1, k2] = snapshot.kpis;
  const bandTop = 70;
  const pad = 42;
  doc.font(FB).fontSize(34);
  const titleH = doc.heightOfString(definition.title, { width: CW - 4, lineGap: 1 });
  doc.font(F).fontSize(17);
  const periodText = [sm.periodLabel, sm.subjectLabel].filter(Boolean).join(' · ');
  const periodH = doc.heightOfString(periodText, { width: CW });
  const bandH = pad + 20 + 12 + titleH + 8 + periodH + 30 + 26 + 14 + 50 + 10 + 16 + 36;
  doc.rect(0, bandTop, PAGE_W, bandH).fill(C.green);

  let y = bandTop + pad;
  const chipText = `${definition.code} · BÁO CÁO AI`;
  doc.font(FB).fontSize(9);
  const chipW = doc.widthOfString(chipText, { characterSpacing: 0.9 }) + 20;
  doc.save().lineWidth(0.75).strokeOpacity(0.55).roundedRect(M, y, chipW, 20, 10).stroke('#FFFFFF').restore();
  doc.font(FB).fontSize(9).fillColor('#FFFFFF').text(chipText, M + 10, y + 5.5, { characterSpacing: 0.9, lineBreak: false });
  y += 32;
  doc.font(FB).fontSize(34).fillColor('#FFFFFF').text(definition.title, M, y, { width: CW - 4, lineGap: 1 });
  y += titleH + 8;
  doc.font(F).fontSize(17).fillColor(C.onGreen).text(periodText, M, y, { width: CW });
  y += periodH + 30;
  doc.save().lineWidth(0.75).strokeOpacity(0.3).moveTo(M, y).lineTo(M + CW, y).stroke('#FFFFFF').restore();
  y += 26;

  if (k0) {
    const rightW = 190;
    const leftW = CW - rightW - 20;
    doc.font(F).fontSize(10.5).fillColor(C.onGreen).text(k0.label, M, y, { width: leftW, lineBreak: false, ellipsis: true });
    const valueText = fmt(k0.value, k0.digits);
    doc.font(FB).fontSize(46);
    const vw = doc.widthOfString(valueText);
    doc.fillColor('#FFFFFF').text(valueText, M, y + 14, { lineBreak: false });
    doc.font(FB).fontSize(16).fillColor('#FFFFFF').text(k0.unit || '', M + vw + 8, y + 38, { width: leftW - vw - 8, lineBreak: false, ellipsis: true });
    const ch = changeText(k0);
    const changeLine = ch ? `${ch} so với ${sm.previousPeriodLabel || 'kỳ trước'}` : (STATUS[k0.status] || STATUS.missing).label;
    doc.font(F).fontSize(11).fillColor('#FFFFFF').text(changeLine, M, y + 72, { width: leftW, lineBreak: false, ellipsis: true });
    [k1, k2].filter(Boolean).forEach((k, i) => {
      const x = M + leftW + 20 + i * (rightW / 2);
      const w = rightW / 2 - 8;
      doc.font(F).fontSize(9).fillColor(C.onGreen).text(k.label, x, y + 14, { width: w, height: 24, ellipsis: true });
      doc.font(FB).fontSize(19).fillColor('#FFFFFF').text(fmt(k.value, k.digits), x, y + 40, { width: w, lineBreak: false, ellipsis: true });
      doc.font(F).fontSize(9).fillColor(C.onGreen).text(k.unit || '', x, y + 64, { width: w, lineBreak: false, ellipsis: true });
    });
  }
  const bandBottom = bandTop + bandH;
  [[0.6, C.olive], [0.3, C.lime], [0.1, C.pale]].reduce((x, [share, color]) => {
    doc.rect(x, bandBottom, PAGE_W * share, 6).fill(color);
    return x + PAGE_W * share;
  }, 0);

  // Hai cột: mục lục (điền số trang sau khi dựng xong) và thông tin báo cáo.
  y = bandBottom + 32;
  // Cột mục lục vừa đủ cho tiêu đề dài nhất (~160pt) + số trang; cột thông tin rộng hơn để tên file nằm 1 dòng.
  const colW = 205;
  const colGap = 28;
  const ix = M + colW + colGap;
  const infoW = CW - colW - colGap;
  doc.font(FB).fontSize(12).fillColor(C.green).text('Báo cáo này gồm', M, y, { width: colW });
  doc.font(FB).fontSize(12).fillColor(C.green).text('Thông tin báo cáo', ix, y, { width: infoW });
  const tocTop = y + 24;
  const info = [
    ['Doanh nghiệp', sm.companyName || '—'],
    ['Phạm vi', sm.subjectLabel || '—'],
    ['Kỳ báo cáo', sm.periodLabel || '—'],
    ['Ngày tạo', fmtDate(meta.createdAt)],
    ['File đi kèm', `${[definition.code, asciiSlug(sm.periodLabel), sm.isSample ? 'DEMO' : null].filter(Boolean).join('_')}.xlsx`]
  ];
  let iy = tocTop;
  const valueX = ix + 72;
  const valueW = infoW - 72;
  for (const [k, v] of info) {
    doc.font(F).fontSize(9.75).fillColor(C.muted).text(k, ix, iy, { width: 70, lineBreak: false });
    if (k === 'File đi kèm') {
      // Tên file giữ trên 1 dòng: thu nhỏ chữ tới 8pt; vẫn dài thì ngắt ở dấu "_" chứ không ở "-" hay ".".
      let size = 9.75;
      while (size > 8 && doc.fontSize(size).widthOfString(v) > valueW) size -= 0.25;
      const lines = doc.fontSize(size).widthOfString(v) <= valueW ? [v] : v.split(/(?<=_)/).reduce((acc, part) => {
        const last = acc.length - 1;
        if (last >= 0 && doc.widthOfString(acc[last] + part) <= valueW) acc[last] += part;
        else acc.push(part);
        return acc;
      }, []);
      lines.forEach((line, n) => doc.fillColor(C.body).text(line, valueX, iy + n * (size + 3), { lineBreak: false }));
      iy += lines.length * (size + 3) + 4.5;
      continue;
    }
    doc.font(F).fontSize(9.75);
    const h = doc.heightOfString(v, { width: valueW });
    doc.fillColor(C.body).text(v, valueX, iy, { width: valueW });
    iy += h + 7;
  }
  const tocBottom = tocTop + 4 * 29;
  y = Math.max(iy, tocBottom) + 18;

  doc.font(FB).fontSize(10).fillColor(C.body).text('Báo cáo này để làm gì', M, y, { width: CW });
  doc.font(F).fontSize(10).fillColor(C.text2).text(definition.purpose, M, doc.y + 3, { width: CW });
  if (definition.audience) doc.font(F).fontSize(9.75).fillColor(C.muted).text(`Người đọc: ${definition.audience}`, M, doc.y + 3, { width: CW });
  y = doc.y + 18;

  const noteText = 'Số liệu do hệ thống WeaveCarbon tính từ dữ liệu của doanh nghiệp; AI chỉ diễn giải. Không phải chứng nhận hay kết quả thẩm tra. Mọi con số trong báo cáo đều tra được trong file XLSX cùng tên.';
  doc.font(F).fontSize(9.75);
  const noteH = doc.heightOfString(noteText, { width: CW - 44 }) + 15;
  doc.roundedRect(M, y, CW, noteH + 26, 6).fill(C.note);
  doc.circle(M + 21, y + 21, 6.5).lineWidth(1.4).stroke(C.green);
  doc.font(FB).fontSize(8).fillColor(C.green).text('i', M + 19.5, y + 16.5, { lineBreak: false });
  doc.font(FB).fontSize(10).fillColor(C.body).text(BANNER, M + 36, y + 13, { width: CW - 50 });
  doc.font(F).fontSize(9.75).fillColor(C.text2).text(noteText, M + 36, y + 28, { width: CW - 50 });
  return { tocTop, tocX: M, tocW: colW };
}

function drawToc(doc, toc, entries) {
  let y = toc.tocTop;
  entries.forEach(([label, page], i) => {
    doc.font(F).fontSize(10.5).fillColor(C.body).text(`${i + 1}. ${label}`, toc.tocX, y + 4, { width: toc.tocW - 30, lineBreak: false, ellipsis: true });
    doc.font(F).fontSize(10.5).fillColor(C.muted).text(String(page), toc.tocX, y + 4, { width: toc.tocW, align: 'right', lineBreak: false });
    doc.moveTo(toc.tocX, y + 25).lineTo(toc.tocX + toc.tocW, y + 25).lineWidth(0.75).strokeColor(C.rule).stroke();
    y += 29;
  });
}

/** Không ngắt dòng giữa "Scope" và số, hay quanh dấu "+" (vd. "(Scope 1 + 2)" luôn đi liền). */
function keepTogether(label) {
  return String(label).replace(/Scope (\d)/g, 'Scope\u00A0$1').replace(/ \+ /g, '\u00A0+\u00A0');
}

// ── Tóm tắt ──────────────────────────────────────────────────────────
function summaryPage(l, snapshot, assessment) {
  const { doc } = l;
  l.pageTitle('Số liệu chính');
  l.h2('Bức tranh chung');
  const items = assessment.summary.length ? assessment.summary : [{ statement: 'Chưa có nhận định tự động. Xem các chỉ số bên dưới và file XLSX.', status: 'missing', refs: [] }];
  const textX = M + 74;
  const refW = 74;
  const textW = CW - 74 - refW - 8;
  items.forEach((s, i) => {
    const refs = (s.refs || []).slice(0, 4).join(', ');
    doc.font(F).fontSize(10.5);
    const textH = doc.heightOfString(s.statement, { width: textW });
    // Cột mã dẫn chứng có thể xuống 2 dòng: chiều cao hàng lấy theo cột cao hơn để đường kẻ không cắt chữ.
    const refH = refs ? doc.font(FB).fontSize(9).heightOfString(refs, { width: refW }) + 2 : 0;
    const h = Math.max(15, textH, refH);
    l.ensure(h + 14);
    const y = doc.y;
    l.chip(s.status, M, y + 1);
    doc.font(F).fontSize(10.5).fillColor(C.body).text(s.statement, textX, y, { width: textW });
    if (refs) doc.font(FB).fontSize(9).fillColor(C.green).text(refs, M + CW - refW, y + 2, { width: refW, align: 'right' });
    doc.y = y + h + 6;
    if (i < items.length - 1) l.rule(doc.y);
    doc.y += 7;
  });
  doc.y += 8;

  l.h2('Chỉ số chính');
  const perRow = 3;
  const gap = 9;
  const cw = (CW - gap * (perRow - 1)) / perRow;
  const ch = 96;
  snapshot.kpis.forEach((k, i) => {
    const col = i % perRow;
    if (col === 0) l.ensure(ch + gap);
    const y = col === 0 ? doc.y : doc.y - ch - gap;
    const x = M + col * (cw + gap);
    const s = STATUS[k.status] || STATUS.missing;
    const primary = i === 0;
    doc.roundedRect(x, y, cw, ch, 6).fill(primary ? C.green : C.card);
    doc.font(F).fontSize(9).fillColor(primary ? C.onGreen : C.title).text(keepTogether(k.label), x + 12, y + 10, { width: cw - 24, height: 24, ellipsis: true });
    const value = fmt(k.value, k.digits);
    doc.font(FB).fontSize(21);
    const vw = doc.widthOfString(value);
    doc.fillColor(primary ? '#FFFFFF' : C.body).text(value, x + 12, y + 36, { lineBreak: false });
    doc.font(F).fontSize(9.75);
    const unit = k.unit || '';
    const unitFits = vw + 6 + doc.widthOfString(unit) <= cw - 24;
    if (unitFits && unit) doc.fillColor(primary ? '#FFFFFF' : C.title).text(unit, x + 12 + vw + 5, y + 45, { lineBreak: false });
    const ct = changeText(k);
    const line = [unitFits ? null : unit, ct, s.label].filter(Boolean).join(' · ');
    doc.font(FB).fontSize(9).fillColor(primary ? '#FFFFFF' : s.color).text(line, x + 12, y + 65, { width: cw - 24, height: 24, ellipsis: true });
    doc.x = M;
    doc.y = y + ch + gap;
  });
  doc.y += 10;

  l.h2('Việc nên làm trước');
  const recs = assessment.recommendations.slice(0, 3);
  if (!recs.length) {
    l.para('Chưa có đề xuất tự động. Xem mục "Nên làm" trong từng câu trả lời.', { color: C.muted, size: 9.75 });
    return;
  }
  recs.forEach((r, i) => {
    doc.font(FB).fontSize(10.5);
    const th = doc.heightOfString(r.title, { width: CW - 26 });
    l.ensure(th + 24);
    const y = doc.y;
    doc.circle(M + 9, y + 8, 9).fill(NUMBER_COLORS[i]);
    doc.font(FB).fontSize(9).fillColor('#FFFFFF').text(String(i + 1), M, y + 3.5, { width: 18, align: 'center', lineBreak: false });
    doc.font(FB).fontSize(10.5).fillColor(C.body).text(r.title, M + 26, y, { width: CW - 26 });
    doc.font(F).fontSize(9).fillColor(C.title).text(`Tác động: ${LEVEL[r.impact] || '—'} · Công sức: ${LEVEL[r.effort] || '—'} · ${HORIZON[r.horizon] || r.horizon || ''}`, M + 26, doc.y + 2, { width: CW - 26 });
    doc.y += 9;
  });
}

// ── Số liệu riêng của từng báo cáo ───────────────────────────────────
function specialBlock(l, snapshot) {
  const sp = snapshot.special || {};
  const code = snapshot.meta.code;
  if (code === 'BC-01') {
    l.pageTitle('Diễn biến phát thải');
    l.h2('Phát thải 12 tháng (tCO₂e)');
    l.vbars(sp.trend || [], { unit: 'tCO₂e' });
    l.h2('5 nguồn phát thải lớn nhất kỳ này');
    l.hbars(sp.topSources || [], { unit: 'tCO₂e', maxItems: 5 });
    l.h2('Cường độ phát thải');
    l.table([
      { key: 'item', label: 'Chỉ tiêu', width: 3 }, { key: 'unit', label: 'Đơn vị', width: 2.4 },
      { key: 'current', label: 'Kỳ này', width: 1.6, align: 'right', format: (v) => fmt(v, 4) },
      { key: 'previous', label: 'Kỳ trước', width: 1.6, align: 'right', format: (v) => fmt(v, 4) },
      { key: 'changePct', label: 'Thay đổi', width: 1.3, align: 'right', format: (v) => (v === null || v === undefined ? '—' : `${fmt(v, 1)}%`) }
    ], sp.intensity || []);
  } else if (code === 'BC-02') {
    l.pageTitle('Bảng kiểm Mẫu 06');
    l.para('Bảng kiểm nội bộ các nhóm nội dung cần có để lập Mẫu 06. Bản in Mẫu 06 xuất riêng ở trang Kiểm kê Việt Nam.', { color: C.text2, size: 9.75, after: 10 });
    const color = (v) => (v === 'Đủ' ? STATUS.ok.color : (v === 'Thiếu' ? STATUS.risk.color : STATUS.watch.color));
    l.table([
      { key: 'item', label: 'Nhóm nội dung', width: 3.2 }, { key: 'status', label: 'Trạng thái', width: 1.3, bold: true, color },
      { key: 'note', label: 'Ghi chú', width: 4 }
    ], sp.checklist || []);
    l.h2('Phát thải theo nguồn');
    l.table([
      { key: 'sourceReference', label: 'Mã nguồn', width: 1.6 }, { key: 'description', label: 'Mô tả', width: 3 },
      { key: 'scope', label: 'Phạm vi', width: 1.1 }, { key: 'tco2e', label: 'tCO₂e', width: 1.3, align: 'right', format: (v) => fmt(v, 2) },
      { key: 'evidence', label: 'Chứng từ', width: 1.4 }
    ], sp.sources || []);
  } else if (code === 'BC-04') {
    if ((sp.ranking || []).length) {
      l.pageTitle('Xếp hạng sản phẩm');
      l.hbars(sp.ranking.map((r) => ({ label: `${r.sku} · ${r.name}`, value: r.perKg })), { unit: 'kgCO₂e/kg', maxItems: 8 });
      l.table([
        { key: 'sku', label: 'SKU', width: 1.4 }, { key: 'name', label: 'Sản phẩm', width: 2.8 },
        { key: 'totalKg', label: 'kgCO₂e/sp', width: 1.4, align: 'right', format: (v) => fmt(v, 2) },
        { key: 'perKg', label: 'kgCO₂e/kg', width: 1.4, align: 'right', format: (v) => fmt(v, 2) },
        { key: 'largestStage', label: 'Giai đoạn lớn nhất', width: 2 }
      ], sp.ranking);
    } else {
      l.pageTitle('Phát thải theo giai đoạn');
      l.hbars(sp.stages || [], { unit: 'kgCO₂e/sp' });
      l.h2('Nguyên liệu đóng góp lớn nhất (ước tính theo tỷ lệ khối lượng)');
      l.table([
        { key: 'material', label: 'Nguyên liệu', width: 2.6 }, { key: 'percentage', label: 'Tỷ lệ', width: 1.2, align: 'right', format: (v) => `${fmt(v, 1)}%` },
        { key: 'origin', label: 'Xuất xứ', width: 1.6 }, { key: 'estimatedKgco2e', label: 'kgCO₂e/sp', width: 1.6, align: 'right', format: (v) => fmt(v, 3) }
      ], sp.topMaterials || []);
    }
  } else if (code === 'BC-03') {
    const { doc } = l;
    l.pageTitle('Phát thải theo Scope');
    l.hbars(sp.scopeBars || [], { unit: 'tCO₂e', maxItems: 4 });
    l.h2('So với năm cơ sở');
    l.table([
      { key: 'item', label: 'Chỉ tiêu', width: 3 },
      { key: 'value', label: 'Giá trị', width: 1.3, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 1)) },
      { key: 'unit', label: 'Đơn vị', width: 0.9 }, { key: 'note', label: 'Ghi chú', width: 3.6 }
    ], sp.baseYear || []);
    l.h2('Phát thải sinh học, loại bỏ và bù trừ — báo cáo tách riêng, không trừ vào tổng');
    l.table([
      { key: 'item', label: 'Khoản mục', width: 3.2 },
      { key: 'tco2e', label: 'tCO₂e', width: 1.3, align: 'right', format: (v) => fmt(v, 2) },
      { key: 'note', label: 'Cách trình bày', width: 4 }
    ], sp.separate || []);
    doc.y += 2;
  } else if (code === 'BC-05') {
    l.pageTitle('Vận chuyển theo chặng');
    if ((sp.legs || []).length) l.hbars(sp.legs, { unit: 'kgCO₂e', maxItems: 8 });
    else l.para('Chưa có chặng vận chuyển nào được ghi cho lô này.', { color: C.text2 });
    l.h2('Sản xuất và vận chuyển (tCO₂e)');
    l.hbars(sp.split || [], { unit: 'tCO₂e', maxItems: 2 });
    l.h2('Phân bổ theo sản phẩm');
    l.table([
      { key: 'sku', label: 'Mã SP', width: 1.25 }, { key: 'name', label: 'Sản phẩm', width: 2.05 },
      { key: 'quantity', label: 'Số lượng', width: 1.0, align: 'right', format: (v) => fmt(v, 0) },
      { key: 'productionKg', label: 'Sản xuất (kgCO₂e)', width: 1.55, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 1)) },
      { key: 'transportKg', label: 'Vận chuyển (kgCO₂e)', width: 1.6, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 1)) },
      { key: 'perUnitKg', label: 'Mỗi SP (kgCO₂e)', width: 1.45, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 2)) }
    ], sp.products || []);
  } else if (code === 'BC-10') {
    l.pageTitle('Độ phủ bằng chứng theo giai đoạn');
    l.hbars((sp.stageCoverage || []).map((st) => ({ label: `${st.stage} (${st.covered}/${st.terms} mục tính)`, value: st.pct })), { unit: '%', maxItems: 6 });
    l.para('Tỷ lệ mục tính đã có chứng từ hoạt động và chứng từ hệ số (ghi kỳ, gắn đúng mục).', { color: C.muted, size: 9, after: 8 });
    l.h2('Bên nhận thường hỏi — gói đã có câu trả lời chưa?');
    const color = (v) => (v === 'Đủ' ? STATUS.ok.color : (v === 'Thiếu' ? STATUS.risk.color : STATUS.watch.color));
    l.table([
      { key: 'request', label: 'Bên nhận cần', width: 3 }, { key: 'status', label: 'Trạng thái', width: 1.3, bold: true, color },
      { key: 'note', label: 'Ghi chú', width: 4.2 }
    ], sp.requests || []);
  } else if (code === 'BC-06') {
    l.pageTitle('Phát thải lũy kế so với hạn ngạch');
    const months = sp.months || [];
    if (months.length) {
      l.vbars(months.map((m) => ({ label: m.month.slice(0, 2), value: m.cumulative, mark: m.quotaLine })),
        { unit: 'tCO₂e', note: 'Cột: phát thải lũy kế theo tháng; vạch nâu: hạn ngạch chia đều tới tháng đó. Đơn vị: tCO₂e.' });
    } else l.para('Chưa có dữ liệu phát thải theo tháng.', { color: C.text2 });
    const dash = (v) => (v === null || v === undefined ? '—' : fmt(v, 1));
    l.table([
      { key: 'month', label: 'Tháng', width: 1.2 }, { key: 'tco2e', label: 'Phát thải', width: 1.4, align: 'right', format: dash },
      { key: 'cumulative', label: 'Lũy kế', width: 1.4, align: 'right', format: dash }, { key: 'quotaLine', label: 'Hạn ngạch chia đều', width: 1.8, align: 'right', format: dash },
      { key: 'overLine', label: 'So với đường hạn ngạch', width: 1.8, bold: true, color: (v) => (v ? STATUS.risk.color : C.body) }
    ], months);
    if ((sp.scenarios || []).length) {
      l.h2('Sáng kiến tính vào vị thế');
      l.table([
        { key: 'initiative', label: 'Mã', width: 0.9 }, { key: 'title', label: 'Sáng kiến', width: 3.4 }, { key: 'status', label: 'Trạng thái', width: 1.6 },
        { key: 'reduction', label: 'Giảm dự kiến (tCO₂e)', width: 1.7, align: 'right', format: dash }
      ], sp.scenarios);
    }
  } else if (code === 'BC-07') {
    l.pageTitle('Lộ trình giảm phát thải');
    l.hbars(sp.pathway || [], { unit: 'tCO₂e', maxItems: 3 });
    l.para('Phát thải cơ sở và sau giảm của các kịch bản "theo kế hoạch"; mức mục tiêu = phát thải cơ sở trừ tổng mục tiêu giảm.', { color: C.muted, size: 9, after: 8 });
    l.h2('Tiến độ sáng kiến');
    const dash = (v) => (v === null || v === undefined ? '—' : fmt(v, 1));
    l.table([
      { key: 'reference', label: 'Mã', width: 1.15 }, { key: 'title', label: 'Sáng kiến', width: 2.7 }, { key: 'status', label: 'Trạng thái', width: 1.45 },
      { key: 'end', label: 'Kết thúc', width: 1.6 }, { key: 'target', label: 'Mục tiêu', width: 1.05, align: 'right', format: dash },
      { key: 'planned', label: 'Dự kiến', width: 1.0, align: 'right', format: dash }, { key: 'achieved', label: 'Có bằng chứng', width: 1.15, align: 'right', format: dash },
      { key: 'late', label: 'Tiến độ', width: 1.1, bold: true, color: (v) => (v ? STATUS.risk.color : C.body) }
    ], sp.initiatives || []);
    l.para('Đơn vị: tCO₂e.', { color: C.muted, size: 9 });
  } else if (code === 'BC-13') {
    l.pageTitle('Đối chiếu chéo chứng từ');
    const dash = (v) => (v === null || v === undefined ? '—' : fmt(v, 0));
    const light = (v) => (v === 'Khớp' ? STATUS.ok.color : (v === 'Lệch' ? STATUS.risk.color : STATUS.watch.color));
    l.table([
      { key: 'indicator', label: 'Chỉ tiêu', width: 2.2 }, { key: 'a', label: 'Dòng hàng / hóa đơn', width: 1.6, align: 'right', format: dash },
      { key: 'b', label: 'Phiếu đóng gói / trị giá HQ', width: 1.8, align: 'right', format: dash }, { key: 'c', label: 'Vận đơn', width: 1.2, align: 'right', format: dash },
      { key: 'status', label: 'Kết quả', width: 1.4, bold: true, color: light }
    ], sp.checks || []);
    const notes = (sp.checks || []).filter((r) => r.note);
    for (const r of notes) l.bullet(`${r.indicator}: ${r.note}`);
    l.h2('Danh mục chứng từ');
    l.table([
      { key: 'document', label: 'Chứng từ', width: 3.2 }, { key: 'required', label: 'Yêu cầu', width: 1.1 },
      { key: 'status', label: 'Trạng thái', width: 1.9, bold: true, color: (v) => (v === 'Đã phát hành' || v === 'Đã nhận' ? STATUS.ok.color : (v === 'Chưa tạo' || v === 'Chưa có' ? STATUS.risk.color : STATUS.watch.color)) },
      { key: 'review', label: 'Duyệt gần nhất', width: 1.4 }
    ], sp.documents || []);
  } else if (code === 'BC-14') {
    l.pageTitle('Ma trận yêu cầu');
    l.para('Kết quả sàng lọc tự động, không phải kết luận pháp lý: mỗi yêu cầu cần chuyên gia xác nhận trước khi dùng.', { color: C.muted, size: 9 });
    l.doc.y += 4;
    const decisionColor = (v) => (v === 'Cần chuyên gia xác nhận' ? STATUS.risk.color : (v === 'Có khả năng áp dụng' ? STATUS.watch.color : C.muted));
    l.table([
      { key: 'requirement', label: 'Yêu cầu', width: 2.6 }, { key: 'decision', label: 'Khả năng áp dụng', width: 1.9, bold: true, color: decisionColor },
      { key: 'risk', label: 'Mức ảnh hưởng', width: 1.1 }, { key: 'evidence', label: 'Chứng cứ cần có', width: 3.2 }
    ], sp.requirements || []);
    l.h2('Trạng thái hồ sơ');
    const docColor = (v) => (/^(Chưa có|Hết hạn|Bị từ chối)/.test(v) ? STATUS.risk.color : (/^Sắp hết hạn/.test(v) ? STATUS.watch.color : STATUS.ok.color));
    l.table([
      { key: 'document', label: 'Hồ sơ', width: 3.3 }, { key: 'required', label: 'Mức yêu cầu', width: 1.1 },
      { key: 'status', label: 'Trạng thái', width: 2.8, bold: true, color: docColor }, { key: 'validTo', label: 'Hiệu lực đến', width: 1.3 }
    ], sp.matrix || []);
    if ((sp.claims || []).length) {
      l.h2('Tuyên bố môi trường');
      const claimColor = (v) => (/^Bị chặn|^Thiếu/.test(v) ? STATUS.risk.color : (/^Sẵn sàng/.test(v) ? STATUS.ok.color : STATUS.watch.color));
      l.table([
        { key: 'reference', label: 'Mã', width: 0.9 }, { key: 'text', label: 'Nội dung tuyên bố', width: 3.8 },
        { key: 'status', label: 'Trạng thái', width: 2.8, bold: true, color: claimColor }, { key: 'evidenceCount', label: 'Bằng chứng', width: 1.0, align: 'right' }
      ], sp.claims);
    }
  } else if (code === 'BC-08') {
    l.pageTitle('Sàng lọc phạm vi');
    l.table([
      { key: 'item', label: 'Nội dung', width: 2.4 },
      { key: 'value', label: 'Kết quả', width: 5.6, bold: true, color: (v) => (v === sp.scopeLabel ? (sp.scopeLevel === 'heading' ? STATUS.ok.color : STATUS.watch.color) : C.body) }
    ], sp.screening || []);
    if (sp.scopeLevel === 'prefix') l.para('Mã chỉ khớp tiền tố: chưa khẳng định hàng thuộc phạm vi CBAM cho tới khi hải quan / pháp lý xác nhận.', { color: C.muted, size: 9 });
    l.h2('Phát thải nội hàm trên mỗi tấn');
    const t3 = (v) => fmt(v, 3);
    l.table([
      { key: 'component', label: 'Thành phần', width: 3.4, bold: true },
      { key: 'tco2e', label: 'tCO₂e cả kỳ', width: 1.6, align: 'right', format: t3 },
      { key: 'perTonne', label: 'tCO₂e/tấn', width: 1.5, align: 'right', format: t3 },
      { key: 'sharePct', label: '% tổng nội hàm', width: 1.5, align: 'right', format: (v) => fmt(v, 1) }
    ], sp.emissions || []);
    l.para('Báo cáo không tính nghĩa vụ tài chính hay giá chứng chỉ CBAM.', { color: C.muted, size: 9 });
  } else if (code === 'BC-11') {
    l.pageTitle('Ma trận nhà cung cấp');
    l.para('Hàng: mức phụ thuộc của sản xuất; cột: điểm carbon. Ngưỡng theo mô hình trọng số đã duyệt.', { color: C.muted, size: 9 });
    l.doc.y += 4;
    const cellColor = (strong) => (v) => (v ? (strong ? STATUS.risk.color : C.body) : C.muted);
    l.table([
      { key: 'dependency', label: '', width: 2.0, bold: true },
      { key: 'low', label: 'Carbon thấp', width: 2.2, color: cellColor(false) },
      { key: 'medium', label: 'Carbon trung bình', width: 2.2, color: cellColor(false) },
      { key: 'high', label: 'Carbon cao', width: 2.2, bold: true, color: cellColor(true) }
    ], sp.matrix || []);
    l.h2('Nhà cung cấp xếp theo điểm tổng');
    const bandColor = (v) => (v === 'Cao' ? STATUS.risk.color : (v === 'Trung bình' ? STATUS.watch.color : STATUS.ok.color));
    l.table([
      { key: 'supplier', label: 'Nhà cung cấp', width: 2.4, bold: true }, { key: 'band', label: 'Mức ưu tiên', width: 1.3, bold: true, color: bandColor },
      { key: 'weightedScore', label: 'Điểm tổng', width: 1.0, align: 'right', format: (v) => fmt(v, 1) },
      { key: 'dependencyPct', label: '% sản xuất phụ thuộc', width: 1.4, align: 'right', format: (v) => fmt(v, 1) },
      { key: 'singleSource', label: 'Nguồn duy nhất', width: 1.1 }, { key: 'hazards', label: 'Hiểm họa khí hậu', width: 1.8 }
    ], sp.ranking || []);
  } else if (code === 'BC-12') {
    l.pageTitle('Bảng nhiệt địa điểm × hiểm họa');
    l.para('Sàng lọc ban đầu — cần chuyên gia rà soát. Ô "—" là hiểm họa chưa được đánh giá tại địa điểm đó.', { color: C.muted, size: 9 });
    l.doc.y += 4;
    const bandColor = (v) => (v === 'Cao' ? STATUS.risk.color : (v === 'Trung bình' ? STATUS.watch.color : (v === 'Thấp' ? STATUS.ok.color : C.muted)));
    l.table([
      { key: 'location', label: 'Địa điểm', width: 3.0, bold: true }, { key: 'kind', label: 'Loại', width: 1.3 },
      { key: 'heat', label: 'Nắng nóng', width: 1.3, bold: true, color: bandColor }, { key: 'drought', label: 'Hạn hán', width: 1.3, bold: true, color: bandColor },
      { key: 'extreme_rainfall', label: 'Mưa cực đoan', width: 1.4, bold: true, color: bandColor }
    ], sp.heatmap || []);
    l.h2('Danh sách ưu tiên');
    l.table([
      { key: 'rank', label: '#', width: 0.5, align: 'right' }, { key: 'location', label: 'Địa điểm', width: 3.0, bold: true },
      { key: 'hazard', label: 'Hiểm họa nặng nhất', width: 1.5 }, { key: 'band', label: 'Mức', width: 1.1, bold: true, color: bandColor },
      { key: 'score', label: 'Phơi nhiễm × tổn thương', width: 1.4, align: 'right' }, { key: 'dependencyPct', label: '% sản xuất phụ thuộc', width: 1.3, align: 'right', format: (v) => fmt(v, 1) }
    ], sp.priority || []);
  } else if (code === 'BC-15') {
    l.pageTitle('Dòng thời gian mất dữ liệu');
    l.para('Xanh: thời gian thiết bị còn hiệu lực trong kỳ. Đỏ: không có gói dữ liệu nào — thiếu số đo, không coi là tiêu thụ bằng 0. Xám: trước khi đăng ký hoặc sau khi thu hồi.', { color: C.muted, size: 9 });
    l.doc.y += 4;
    l.timeline(sp.timeline || []);
    if ((sp.gapsTop || []).length) {
      l.h2('Khoảng mất dữ liệu dài nhất');
      l.table([
        { key: 'device', label: 'Thiết bị', width: 0.9, bold: true }, { key: 'point', label: 'Điểm đo', width: 2.7 },
        { key: 'from', label: 'Từ', width: 1.7 }, { key: 'to', label: 'Đến', width: 1.7 }, { key: 'hours', label: 'Số giờ', width: 0.9, align: 'right', format: (v) => fmt(v, 1) }
      ], sp.gapsTop);
    }
  } else if (code === 'BC-09') {
    const { doc } = l;
    l.pageTitle('Mức sẵn sàng dữ liệu');
    const pct = Math.max(0, Math.min(100, Number(sp.readinessPct) || 0));
    const y = doc.y + 2;
    const tone = pct >= 80 ? STATUS.ok : (pct >= 50 ? STATUS.watch : STATUS.risk);
    doc.roundedRect(M, y, CW, 20, 10).fill('#E8EDEA');
    doc.roundedRect(M, y, Math.max(30, (CW * pct) / 100), 20, 10).fill(tone.color);
    doc.font(FB).fontSize(9.75).fillColor('#FFFFFF').text(`${fmt(pct, 1)}%`, M + 10, y + 5, { lineBreak: false });
    doc.y = y + 30;
    l.para('Tỷ lệ khoảng trống đã được xác nhận trên tổng số khoảng trống của mục đích kiểm tra.', { color: C.muted, size: 9 });
    doc.y += 6;
    l.h2('Việc cần làm theo người phụ trách');
    l.table([
      { key: 'owner', label: 'Người phụ trách', width: 2 }, { key: 'open', label: 'Còn mở', width: 0.9, align: 'right' },
      { key: 'overdue', label: 'Quá hạn', width: 0.9, align: 'right', color: (v) => (v ? STATUS.risk.color : C.body) },
      { key: 'items', label: 'Nội dung', width: 5, format: (v) => (v || []).join('; ') }
    ], sp.owners || []);
  }
}

// ── Trang chuyển chương ──────────────────────────────────────────────
function dividerPage(l, definition, { number, title, intro, items }) {
  const { doc } = l;
  doc.addPage();
  const bandH = 405;
  doc.rect(0, 0, PAGE_W, bandH).fill(C.olive);
  doc.font(FB).fontSize(9).fillColor(C.onOlive).text('WeaveCarbon', M, 28, { lineBreak: false });
  doc.font(F).fontSize(9).fillColor(C.onOlive).text(`${definition.code} · ${definition.title}`, M + 120, 28, { width: CW - 120, align: 'right', lineBreak: false, ellipsis: true });
  doc.font(F).fontSize(12);
  const introH = doc.heightOfString(intro, { width: 390 });
  const introY = bandH - 42 - introH;
  const titleY = introY - 12 - 40;
  doc.font(FB).fontSize(72).fillColor(C.olivePale).text(number, M, titleY - 14 - 72, { lineBreak: false });
  doc.font(FB).fontSize(33).fillColor('#FFFFFF').text(title, M, titleY, { width: CW, lineBreak: false, ellipsis: true });
  doc.font(F).fontSize(12).fillColor(C.onOlive).text(intro, M, introY, { width: 390 });
  [[0.6, C.green], [0.3, C.lime], [0.1, C.pale]].reduce((x, [share, color]) => {
    doc.rect(x, bandH, PAGE_W * share, 6).fill(color);
    return x + PAGE_W * share;
  }, 0);
  doc.font(FB).fontSize(12).fillColor(C.green).text('Trong phần này', M, bandH + 36, { width: CW });
  let y = doc.y + 6;
  items.forEach((text, i) => {
    doc.font(F).fontSize(10.5);
    const h = doc.heightOfString(text, { width: CW - 26 });
    if (y + h + 16 > CONTENT_BOTTOM) return;
    doc.font(FB).fontSize(10.5).fillColor(C.olive).text(String(i + 1), M, y + 7, { lineBreak: false });
    doc.font(F).fontSize(10.5).fillColor(C.body).text(text, M + 26, y + 7, { width: CW - 26 });
    y += h + 15;
    if (i < items.length - 1) l.rule(y);
  });
}

// ── Hỏi & đáp ────────────────────────────────────────────────────────
function qaBlock(l, definition, assessment) {
  const { doc } = l;
  l.pageTitle('Câu hỏi & trả lời');
  assessment.answers.forEach((a, index) => {
    const question = a.question || definition.questions.find((q) => q.id === a.question_id)?.text || a.question_id;
    doc.font(FB).fontSize(12.75);
    const qh = doc.heightOfString(question, { width: CW });
    // Giữ cả câu (tiêu đề, kết luận, dẫn chứng, ô "Nên làm") trên cùng một trang khi vừa một trang.
    const actionsText = (a.actions || []).map((act) => `Nên làm: ${act}`).join('\n');
    const muted0 = a.removed || a.unanswered;
    const conclusionH = doc.font(muted0 ? F : FB).fontSize(11.25).heightOfString(a.conclusion || '', { width: CW }) + 6;
    const evidenceH = (a.evidence || []).reduce((t, e) => t + doc.font(F).fontSize(9.75).heightOfString(e.text, { width: CW - 96 }) + 4, 0);
    const actionsH = actionsText ? doc.font(F).fontSize(9.75).heightOfString(actionsText, { width: CW - 24 }) + 20 : 0;
    const whole = 14 + qh + 5 + 22 + conclusionH + evidenceH + actionsH;
    l.ensure(whole <= CONTENT_BOTTOM - CONTENT_TOP ? whole : qh + 90);
    doc.font(FB).fontSize(9).fillColor(C.brown).text(`CÂU ${index + 1}`, M, doc.y, { characterSpacing: 0.6 });
    doc.y += 3;
    doc.font(FB).fontSize(12.75).fillColor(C.green).text(question, M, doc.y, { width: CW });
    doc.y += 5;
    const y = doc.y;
    const cw = l.chip(a.status, M, y);
    doc.font(F).fontSize(9).fillColor(C.title).text(`Độ tin cậy: ${LEVEL[a.confidence] || 'Thấp'}`, M + cw + 8, y + 3, { lineBreak: false });
    doc.x = M;
    doc.y = y + 22;
    const muted = a.removed || a.unanswered;
    l.para(a.conclusion, { size: 11.25, bold: !muted, color: muted ? C.muted : C.body, after: 6 });
    for (const e of a.evidence || []) {
      doc.font(F).fontSize(9.75);
      const h = doc.heightOfString(e.text, { width: CW - 96 });
      l.ensure(h + 6);
      const ey = doc.y;
      doc.rect(M + 1, ey + 4.5, 3.4, 3.4).fill(C.green);
      doc.font(F).fontSize(9.75).fillColor(C.body).text(e.text, M + 12, ey, { width: CW - 96 });
      if (e.ref) doc.font(FB).fontSize(9).fillColor(C.green).text(e.ref, M + CW - 82, ey + 1, { width: 82, align: 'right', height: 24, ellipsis: true });
      doc.y = ey + h + 4;
    }
    if (a.actions?.length) {
      const text = a.actions.map((act) => `Nên làm: ${act}`).join('\n');
      doc.font(F).fontSize(9.75);
      const h = doc.heightOfString(text, { width: CW - 24 });
      l.ensure(h + 22);
      const by = doc.y + 4;
      doc.roundedRect(M, by, CW, h + 16, 5).fill(C.card);
      doc.font(F).fontSize(9.75).fillColor(C.body).text(text, M + 12, by + 8, { width: CW - 24 });
      doc.y = by + h + 16;
    }
    doc.y += 12;
    if (index < assessment.answers.length - 1) {
      l.rule(doc.y);
      doc.y += 14;
    }
  });
}

// ── Đề xuất ──────────────────────────────────────────────────────────
function recommendationsBlock(l, assessment) {
  const { doc } = l;
  l.pageTitle('Đề xuất ưu tiên');
  const recs = assessment.recommendations;
  if (!recs.length) {
    l.para('Chưa có đề xuất tự động. Xem mục "Nên làm" trong từng câu trả lời.', { color: C.muted });
    return;
  }
  l.para('AI đề xuất từ chính số liệu của báo cáo, xếp theo tác động. Mỗi việc ghi rõ lý do và mã số liệu để kiểm tra lại.', { size: 10.5, color: C.text2, after: 12 });
  recs.forEach((r, i) => {
    const innerX = M + 50;
    const innerW = CW - 50 - 15;
    doc.font(FB).fontSize(12);
    const th = doc.heightOfString(r.title, { width: innerW });
    doc.font(F).fontSize(9.75);
    const wh = r.why ? doc.heightOfString(r.why, { width: innerW }) : 0;
    const cardH = 14 + th + 5 + (wh ? wh + 7 : 0) + 15 + 14;
    l.ensure(cardH + 9);
    const y = doc.y;
    doc.roundedRect(M, y, CW, cardH, 7).lineWidth(0.75).stroke(C.cardBorder);
    doc.circle(M + 27, y + 27, 12.75).fill(NUMBER_COLORS[i % NUMBER_COLORS.length]);
    doc.font(FB).fontSize(11).fillColor('#FFFFFF').text(String(i + 1), M + 14, y + 21, { width: 26, align: 'center', lineBreak: false });
    doc.font(FB).fontSize(12).fillColor(C.body).text(r.title, innerX, y + 14, { width: innerW });
    let cy = y + 14 + th + 5;
    if (wh) {
      doc.font(F).fontSize(9.75).fillColor(C.text2).text(r.why, innerX, cy, { width: innerW });
      cy += wh + 7;
    }
    let cx = innerX;
    const chips = [
      { text: `Tác động: ${LEVEL[r.impact] || '—'}`, strong: r.impact === 'high' },
      { text: `Công sức: ${LEVEL[r.effort] || '—'}` },
      { text: HORIZON[r.horizon] || r.horizon || '—' }
    ];
    for (const c of chips) {
      doc.font(c.strong ? FB : F).fontSize(9);
      const w = doc.widthOfString(c.text) + 12;
      doc.roundedRect(cx, cy, w, 15, 3).fill(c.strong ? '#E6F2EC' : '#F1F3F2');
      doc.fillColor(c.strong ? C.green : C.text2).text(c.text, cx + 6, cy + 3, { lineBreak: false });
      cx += w + 5;
    }
    const refs = (r.refs || []).join(' · ');
    if (refs && cx < innerX + innerW - 40) doc.font(FB).fontSize(9).fillColor(C.green).text(refs, cx + 4, cy + 3, { width: innerX + innerW - cx - 4, lineBreak: false, ellipsis: true });
    doc.x = M;
    doc.y = y + cardH + 9;
  });
  priorityMatrix(l, recs);
}

/** Ma trận tác động × công sức: hàng trên = tác động cao, cột trái = ít công sức. */
function priorityMatrix(l, recs) {
  const { doc } = l;
  const cellH = 64;
  l.ensure(2 * cellH + 50);
  doc.y += 8;
  const y = doc.y;
  const textW = 180;
  doc.font(FB).fontSize(11.25).fillColor(C.green).text('Thứ tự ưu tiên', M, y, { width: textW });
  doc.font(F).fontSize(9.75).fillColor(C.text2).text('Làm trước những việc tác động cao mà ít công sức (ô trên bên trái). Số trong ô là số thứ tự đề xuất ở trên.', M, doc.y + 5, { width: textW });
  const gx = M + textW + 24;
  const labelW = 58;
  const cellW = (M + CW - gx - labelW - 6) / 2;
  const fills = [['#E6F2EC', C.card], [C.card, '#FAFBFA']];
  const rows = ['Tác động cao', 'Tác động vừa / thấp'];
  rows.forEach((label, r) => {
    const ry = y + r * (cellH + 3);
    doc.font(FB).fontSize(9).fillColor(C.title).text(label, gx, ry + cellH / 2 - 11, { width: labelW - 4 });
    [0, 1].forEach((c) => {
      const cx = gx + labelW + c * (cellW + 3);
      doc.roundedRect(cx, ry, cellW, cellH, 5).fill(fills[r][c]);
      const inCell = recs.map((rec, i) => ({ rec, i })).filter(({ rec }) => (rec.impact === 'high' ? 0 : 1) === r && (rec.effort === 'low' ? 0 : 1) === c);
      const shown = inCell.slice(0, 5);
      const startX = cx + cellW / 2 - (shown.length * 26 - 4) / 2;
      shown.forEach(({ i }, k) => {
        const dx = startX + k * 26 + 11;
        doc.circle(dx, ry + cellH / 2, 11).fill(NUMBER_COLORS[i % NUMBER_COLORS.length]);
        doc.font(FB).fontSize(9.75).fillColor('#FFFFFF').text(String(i + 1), dx - 11, ry + cellH / 2 - 5.5, { width: 22, align: 'center', lineBreak: false });
      });
      if (inCell.length > shown.length) doc.font(F).fontSize(9).fillColor(C.title).text(`+${inCell.length - shown.length}`, cx + cellW - 24, ry + cellH - 16, { lineBreak: false });
    });
  });
  const ly = y + 2 * cellH + 3 + 5;
  ['Ít công sức', 'Nhiều công sức hơn'].forEach((label, c) => {
    doc.font(FB).fontSize(9).fillColor(C.title).text(label, gx + labelW + c * (cellW + 3), ly, { width: cellW, align: 'center', lineBreak: false });
  });
  doc.x = M;
  doc.y = Math.max(doc.y, ly + 18);
}

// ── Chất lượng dữ liệu, phạm vi & phiên bản ──────────────────────────
function qualityBlock(l, snapshot, assessment) {
  const { doc } = l;
  l.pageTitle('Chất lượng dữ liệu');
  const q = snapshot.quality;
  const facts = [];
  if (q.l3PlusPct !== null && q.l3PlusPct !== undefined) facts.push(`${fmt(q.l3PlusPct, 1)}% dữ liệu đạt mức L3 trở lên`);
  if (q.evidencePct !== null && q.evidencePct !== undefined) facts.push(`${fmt(q.evidencePct, 1)}% số liệu có chứng từ`);
  if (q.verifiedPct !== null && q.verifiedPct !== undefined) facts.push(`${fmt(q.verifiedPct, 1)}% đã xác nhận hoặc đã duyệt`);
  l.para(facts.length ? `${facts.join(', ')}.` : 'Chưa có đánh giá chất lượng dữ liệu.', { size: 11.25, bold: true, after: 12 });

  const tiles = [
    { label: 'Dữ liệu đạt mức L3 trở lên', v: q.l3PlusPct, color: C.green },
    { label: 'Số liệu có chứng từ', v: q.evidencePct, color: C.olive },
    { label: 'Đã xác nhận hoặc đã duyệt', v: q.verifiedPct, color: '#8A5A00' }
  ];
  const tw = (CW - 18) / 3;
  const th = 70;
  l.ensure(th + 12);
  const ty = doc.y;
  tiles.forEach((t, i) => {
    const x = M + i * (tw + 9);
    doc.roundedRect(x, ty, tw, th, 6).fill(C.card);
    doc.font(F).fontSize(9).fillColor(C.title).text(t.label, x + 12, ty + 10, { width: tw - 24, lineBreak: false, ellipsis: true });
    doc.font(FB).fontSize(19.5).fillColor(C.body).text(t.v === null || t.v === undefined ? '—' : `${fmt(t.v, 1)}%`, x + 12, ty + 26, { lineBreak: false });
    doc.roundedRect(x + 12, ty + 54, tw - 24, 4.5, 2).fill('#DCE6E0');
    const pct = Math.max(0, Math.min(100, Number(t.v) || 0));
    if (pct > 0) doc.roundedRect(x + 12, ty + 54, Math.max(4, ((tw - 24) * pct) / 100), 4.5, 2).fill(t.color);
  });
  doc.y = ty + th + 8;
  if (q.assessedItems) {
    l.para(`Đã đánh giá ${q.assessedItems} nhóm dữ liệu: L1 ${q.levels.L1} · L2 ${q.levels.L2} · L3 ${q.levels.L3} · L4 ${q.levels.L4} · L5 ${q.levels.L5}.`, { size: 9, color: C.muted, after: 10 });
  }
  doc.y += 6;

  if (q.gaps.length) {
    l.h2('Khoảng trống cần bổ sung', { size: 11.25 });
    const riskColor = (v) => (v === 'Cao' ? STATUS.risk.color : (v === 'Trung bình' ? STATUS.watch.color : C.body));
    l.table([
      { key: 'group', label: 'Khoảng trống', width: 3 }, { key: 'status', label: 'Trạng thái', width: 1.2 },
      { key: 'risk', label: 'Ảnh hưởng', width: 1.2, bold: true, color: riskColor },
      { key: 'action', label: 'Việc cần làm', width: 3 },
      { key: 'deadline', label: 'Hạn', width: 1.3, align: 'right', format: (v) => (v ? fmtDay(v) : '—') }
    ], q.gaps, { maxRows: 10 });
  }
  if (assessment.cannot_answer.length) {
    l.h2('Câu AI chưa trả lời được', { size: 11.25 });
    for (const c of assessment.cannot_answer) l.bullet(`${c.question_id}: ${c.missing} ${c.how_to_fix}`.trim());
    doc.y += 6;
  }
  if (assessment.data_quality_notes.length) {
    l.h2('Ghi chú về dữ liệu', { size: 11.25 });
    for (const n of assessment.data_quality_notes) l.bullet(n);
    doc.y += 6;
  }
}

/**
 * Khung tham chiếu lấy từ sheet "Nguồn & phương pháp" (PP) của chính báo cáo, để PDF luôn khớp XLSX
 * (vd. BC-12 chỉ nêu CMIP6 khi chạy dự phóng); chỉ dùng định nghĩa khi sheet PP không có dòng nào.
 */
function referencesFor(definition, snapshot) {
  const pp = (snapshot?.sheets || []).find((s) => s.key === 'PP');
  const fromSheet = pp ? pp.rows.filter((r) => r.item === 'Khung tham chiếu').map((r) => r.value).filter(Boolean) : [];
  return fromSheet.length ? fromSheet : (definition.references || []);
}

function scopeGroups(definition) {
  const never = (definition.never || []).map((n) => n.charAt(0).toLowerCase() + n.slice(1).replace(/\.$/, ''));
  return [
    ['Phạm vi', definition.scopeNotes || []],
    ['Khung tham chiếu', definition.references || []],
    ['Báo cáo này không', never.length ? [`${never.join('; ')}.`] : []]
  ].filter(([, list]) => list.length);
}

const SCOPE_LABEL_W = 104;

/** Chiều cao phần phạm vi (cùng phép đo với scopeBlock) để giữ phạm vi + phiên bản trên cùng một trang. */
function scopeHeight(doc, definition) {
  const textW = CW - SCOPE_LABEL_W - 10;
  let h = 46;
  for (const [, list] of scopeGroups(definition)) {
    for (const text of list) {
      doc.font(F).fontSize(9);
      h += doc.heightOfString(text, { width: textW }) + 5;
    }
    h += 3;
  }
  return h + 8;
}

function scopeBlock(l, definition) {
  const { doc } = l;
  l.sectionTitle('Đối tượng, mục tiêu và phạm vi');
  l.h2('Phạm vi & phương pháp');
  const groups = scopeGroups(definition);
  const labelW = SCOPE_LABEL_W;
  const textW = CW - labelW - 10;
  for (const [label, list] of groups) {
    list.forEach((text, i) => {
      doc.font(F).fontSize(9);
      const h = doc.heightOfString(text, { width: textW });
      l.ensure(h + 6);
      const y = doc.y;
      if (i === 0) doc.font(FB).fontSize(9).fillColor(C.body).text(label, M, y, { width: labelW });
      doc.font(F).fontSize(9).fillColor(label === 'Báo cáo này không' ? C.text2 : C.body).text(text, M + labelW + 10, y, { width: textW });
      doc.y = y + h + 5;
    });
    doc.y += 3;
  }
  doc.y += 8;
}

function versionLayout(doc, definition, meta) {
  const reviewed = meta.reviewedBy ? `${meta.reviewedBy} — ngày ${fmtDate(meta.reviewedAt)}` : '........................   Ngày: ...........';
  const items = [
    ['Bộ câu hỏi', `${definition.code} · định nghĩa ${definition.version} · câu hỏi ${definition.questionSetVersion}`],
    ['Mô hình đánh giá', `${meta.provider || '—'} · ${meta.model || '—'}`],
    ['Ngày tạo', fmtDate(meta.createdAt)],
    ['ID báo cáo', meta.reportId || '—'],
    ['Mã kiểm tra số liệu (SHA-256)', meta.snapshotSha256 || '—'],
    ['Đã xem bởi', reviewed]
  ];
  // Hai cột rộng để tên mô hình, mã báo cáo không bị ngắt giữa chừng.
  const cols = 2;
  const gap = 14;
  const colW = (CW - 26 - gap * (cols - 1)) / cols;
  const heights = items.map(([, v]) => {
    doc.font(FB).fontSize(9);
    return 12 + doc.heightOfString(v, { width: colW });
  });
  const starts = items.map((_, i) => i).filter((i) => i % cols === 0);
  const rowsH = starts.map((i) => Math.max(...heights.slice(i, i + cols)) + 9);
  const boxH = rowsH.reduce((a, b) => a + b, 0) + 17;
  return { items, cols, gap, colW, starts, rowsH, boxH, height: boxH + 34 };
}

function versionBlock(l, definition, meta) {
  const { doc } = l;
  const { items, cols, gap, colW, starts, rowsH, boxH } = versionLayout(doc, definition, meta);
  l.ensure(boxH + 90);
  l.sectionTitle('Thông tin phiên bản');
  const y = doc.y;
  doc.roundedRect(M, y, CW, boxH, 6).fill(C.card);
  let ry = y + 12;
  starts.forEach((start, r) => {
    for (let c = 0; c < cols; c += 1) {
      const [k, v] = items[start + c];
      const x = M + 13 + c * (colW + gap);
      doc.font(F).fontSize(9).fillColor(C.title).text(k, x, ry, { width: colW, lineBreak: false, ellipsis: true });
      doc.font(FB).fontSize(9).fillColor(C.body).text(v, x, ry + 12, { width: colW });
    }
    ry += rowsH[r];
  });
  doc.x = M;
  doc.y = y + boxH + 10;
}

/** Mã báo cáo kiểu mẫu (WC-…): mã báo cáo + kỳ, thêm DEMO với dữ liệu mẫu. */
function reportNumber(definition, snapshot) {
  const parts = ['WC', definition.code, asciiSlug(snapshot.meta.periodLabel).toUpperCase(), snapshot.meta.isSample ? 'DEMO' : null];
  return parts.filter(Boolean).join('-');
}

/**
 * Đầu trang (từ trang 2) "WEAVECARBON | BÁO CÁO CARBON AI" và chân trang (mã báo cáo · câu cảnh báo AI · Trang x/y),
 * như mẫu; câu BANNER vẫn có trên mọi trang.
 */
function footers(doc, definition, snapshot) {
  const range = doc.bufferedPageRange();
  const number = reportNumber(definition, snapshot);
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    if (i > range.start) {
      doc.font(FB).fontSize(7.5).fillColor(T.brand).text(HEADER_TEXT, M, 17, { lineBreak: false });
      doc.moveTo(M, 28).lineTo(PAGE_W - M, 28).lineWidth(0.6).strokeColor(T.border).stroke();
    }
    const y = PAGE_H - 22;
    doc.moveTo(M, y - 7).lineTo(PAGE_W - M, y - 7).lineWidth(0.6).strokeColor(T.border).stroke();
    doc.font(F).fontSize(7).fillColor(T.footer);
    doc.text(number, M, y, { width: 190, lineBreak: false, ellipsis: true });
    doc.text(BANNER, M + 190, y, { width: CW - 190 - 60, align: 'center', lineBreak: false, ellipsis: true });
    doc.text(`Trang ${i + 1}/${range.count}`, PAGE_W - M - 60, y, { width: 60, align: 'right', lineBreak: false });
  }
}

/**
 * @returns {Promise<Buffer>}
 */
/**
 * Font BeVietnamPro không có một số ký tự (mũi tên, dấu tích, chấm tròn…) — pdfkit sẽ bỏ trống chúng.
 * Thay bằng ký tự gần nghĩa có trong font, áp cho mọi chữ (của hệ thống và của AI) và cho cả phép đo chữ.
 */
const GLYPH_FALLBACKS = [
  [/[→⇒⟶➔➜▸►]/g, '›'], [/[←⇐⟵◂◄]/g, '‹'], [/[✓✔☑]/g, '•'], [/[✗✘☒]/g, '×'],
  [/[●○■□▪▫★☆◆◇]/g, '•'], [/′/g, "'"], [/″/g, '"']
];

function pdfSafe(text) {
  if (typeof text !== 'string') return text;
  return GLYPH_FALLBACKS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

function withGlyphFallbacks(doc) {
  for (const method of ['text', 'widthOfString', 'heightOfString']) {
    const original = doc[method].bind(doc);
    doc[method] = (value, ...rest) => original(pdfSafe(value), ...rest);
  }
  return doc;
}

function renderPdf(definition, snapshot, assessment, meta) {
  return new Promise((resolve, reject) => {
    const doc = withGlyphFallbacks(new PDFDocument({ size: 'A4', autoFirstPage: false, margins: { top: 0, bottom: 0, left: M, right: M }, bufferPages: true, info: { Title: definition.title, Author: 'WeaveCarbon' } }));
    doc.registerFont(F, path.join(FONT_DIR, 'BeVietnamPro-Regular.ttf'));
    doc.registerFont(FB, path.join(FONT_DIR, 'BeVietnamPro-Bold.ttf'));
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const l = new Layout(doc, snapshot);
      const checks = issueChecks({ snapshot, assessment, status: meta.status || 'completed', removedAnswers: meta.removedAnswers || 0 });
      const toc = cover(l, definition, snapshot, meta, checks);
      const scoped = { ...definition, references: referencesFor(definition, snapshot) };

      l.newPage();
      l.partBand('A', 'Phạm vi, căn cứ & phương pháp', 'Xác định đúng đối tượng, khung tham chiếu và cách tính trước khi đọc kết quả.');
      scopeBlock(l, scoped, snapshot);

      l.partBand('B', 'Kết quả & nhận định', 'Số liệu luôn đi kèm chất lượng dữ liệu, chứng từ và mã dẫn chứng để tra lại trong file Excel.');
      summaryPage(l, snapshot, assessment);
      specialBlock(l, snapshot);
      qaBlock(l, definition, assessment);

      l.partBand('C', 'Đề xuất, chất lượng dữ liệu & kết luận', 'Chuyển kết quả thành việc cần làm và nêu rõ giới hạn trước khi dùng báo cáo.');
      recommendationsBlock(l, assessment);
      qualityBlock(l, snapshot, assessment);

      l.partBand('D', 'Phụ lục & truy vết', 'Giữ đường dẫn từ kết quả về số liệu, hệ số, chứng từ và căn cứ áp dụng.');
      versionBlock(l, definition, meta);
      doc.switchToPage(0);
      drawToc(doc, toc, l.sections.slice(0, 4).map((sec) => [sec.title, sec.page]));
      footers(doc, definition, snapshot);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { renderPdf, BANNER, pdfSafe };
