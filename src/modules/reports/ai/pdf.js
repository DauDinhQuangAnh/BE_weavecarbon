/**
 * Dựng PDF báo cáo quản trị carbon chuẩn ấn phẩm doanh nghiệp (WeaveCarbon Executive Monograph):
 * bìa → tóm tắt điều hành & kiểm soát tài liệu → kiểm tra trước khi phát hành → dải A (phạm vi, căn cứ, phương pháp)
 * → dải B (số liệu chính, biểu đồ/bảng chuyên biệt, phân tích trọng tâm) → dải C (kế hoạch hành động, chất lượng dữ liệu, kết luận)
 * → dải D (phiên bản & truy vết, nguồn pháp lý / tiêu chuẩn, xác nhận & phê duyệt 3 cấp).
 * Mọi con số KPI, bảng, biểu đồ lấy trực tiếp từ snapshot (khớp 100% file Excel đi kèm).
 */
const path = require('path');
const PDFDocument = require('pdfkit');
const { fmt, fmtDate, fmtDay } = require('./format');
const { UI_EN } = require('./i18n/en');
const { issueChecks, countChecks, dataRowCount, LEVEL_LABEL } = require('./issueChecks');
const { analysisHeading, groupHeader, cleanActionText } = require('./analysisHeadings');

const FONT_DIR = path.join(__dirname, '..', '..', '..', 'assets', 'fonts');
const F = 'VN';
const FB = 'VN-Bold';

// Hệ thống màu & tỷ lệ chuẩn ấn phẩm quản trị ESG (emerald + brass + parchment).
const PX = 0.65;
const T = {
  spine: '#0F3D26',
  brand: '#145233',
  accent: '#B88A2E',
  ink: '#132619',
  para: '#3E4E42',
  muted: '#667569',
  muted2: '#4E6152',
  kicker: '#526856',
  h2: '#133C26',
  h3: '#21422C',
  eyebrow: '#2F6E4E',
  border: '#D8E5D4',
  rule: '#E3ECE0',
  card: '#F7FAF5',
  th: '#EEF4EC',
  band: '#143B26',
  bandText: '#CFE4D5',
  bandTile: '#95BA74',
  coverRule: '#C7D7C2',
  logo: '#0B6E52',
  pillBg: '#FEF3C7',
  pillText: '#92400E',
  draftBg: '#E6F0F8',
  draftText: '#1E4068',
  footer: '#647066',
  track: '#EAF0E8',
  refBg: '#ECF3EA'
};

// Màu nhãn và ô tổng theo mức kiểm tra (pass / warning / blocker / info).
const LEVEL_STYLE = {
  pass: { bg: '#DCFCE7', fg: '#166534', tile: '#F2FBF5', tileBorder: '#B7E6C7', bar: '#166534' },
  warning: { bg: '#FEF3C7', fg: '#92400E', tile: '#FFFDF2', tileBorder: '#F3D78D', bar: '#B45309' },
  blocker: { bg: '#FFE4E6', fg: '#9F1239', tile: '#FFF5F6', tileBorder: '#F3B8C0', bar: '#BE123C' },
  info: { bg: '#DBEAFE', fg: '#1E40AF', tile: '#F4F8FF', tileBorder: '#B9D4F4', bar: '#1D4ED8' }
};

// Bảng màu dùng chung cho các khối nội dung (đảm bảo đủ token onGreen cho thẻ KPI nền xanh đậm).
const C = {
  green: T.brand,
  onGreen: '#D7EDE0',
  olive: T.eyebrow,
  lime: T.bandTile,
  leaf: '#558749',
  pale: T.border,
  title: T.muted2,
  brown: '#8A4B14',
  body: T.ink,
  text2: T.para,
  muted: T.muted,
  rule: T.rule,
  card: T.card,
  cardBorder: T.border,
  note: '#F2F7F0',
  th: T.th,
  grid: T.border,
  zebra: '#FAFBF8'
};

const STATUS = {
  ok: { label: 'Ổn', color: LEVEL_STYLE.pass.fg, bg: LEVEL_STYLE.pass.bg, bar: '#166534' },
  watch: { label: 'Cần chú ý', color: LEVEL_STYLE.warning.fg, bg: LEVEL_STYLE.warning.bg, bar: '#B45309' },
  risk: { label: 'Rủi ro', color: LEVEL_STYLE.blocker.fg, bg: LEVEL_STYLE.blocker.bg, bar: '#BE123C' },
  missing: { label: 'Thiếu dữ liệu', color: T.muted2, bg: '#EEF2EA', bar: '#647066' }
};

const GROUP_EN = {
  'Định kỳ': 'Periodic',
  'Kiểm kê KNK': 'GHG inventory',
  'Sản phẩm & lô hàng': 'Products & shipments',
  'Thị trường & CBAM': 'Markets & CBAM',
  'Chuỗi cung ứng': 'Supply chain',
  'Đo lường & dữ liệu': 'Measurement & data'
};
const LEVEL = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const HORIZON = { '30d': 'Trong 30 ngày', quarter: 'Trong quý', year: 'Trong năm' };
const BANNER = 'Tài liệu quản trị nội bộ — chưa được xác minh độc lập';
const BANNER_EN = 'Internal management report — not independently verified';
const BAR_COLORS = [T.brand, T.eyebrow, '#558749', '#7EA868', '#A5C496', T.border, '#7FA88F', '#B9CDBF'];
const NUMBER_COLORS = [T.brand, T.eyebrow, '#558749', '#4F7A2A', '#6B8F3A'];

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 42;
const CW = PAGE_W - 2 * M;
const CONTENT_TOP = 48;
const CONTENT_BOTTOM = PAGE_H - 42;
// Logo dự án (FE/app/icon.svg): lá trắng + nét cuống trên ô bo góc #0B6E52.
const LEAF = 'M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z';
const LEAF_STEM = 'M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12';

function asciiSlug(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function changeText(k, locale = 'vi') {
  if (k.changePct === null || k.changePct === undefined || !Number.isFinite(Number(k.changePct))) return null;
  const up = locale === 'en' ? UI_EN.changeUp : 'Tăng';
  const down = locale === 'en' ? UI_EN.changeDown : 'Giảm';
  return `${Number(k.changePct) >= 0 ? up : down} ${fmt(Math.abs(k.changePct), 1, locale)}%`;
}

class Layout {
  constructor(doc, snapshot, locale = 'vi') {
    this.doc = doc;
    this.meta = snapshot.meta;
    this.locale = locale === 'en' ? 'en' : 'vi';
    this.en = this.locale === 'en';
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

  t(vi, en) {
    return this.en ? en : vi;
  }

  fmt(value, digits) {
    return fmt(value, digits, this.locale);
  }

  statusMeta(status) {
    const base = STATUS[status] || STATUS.missing;
    return this.en ? { ...base, label: UI_EN.status[status] || UI_EN.status.missing } : base;
  }

  levelLabel(lv) {
    return (this.en ? UI_EN.level[lv] : LEVEL[lv]) || '—';
  }

  horizonLabel(h) {
    return (this.en ? UI_EN.horizon[h] : HORIZON[h]) || h || '—';
  }

  pageNo() {
    return this.doc.bufferedPageRange().count;
  }

  newPage() {
    const { doc } = this;
    doc.addPage();
    doc.x = M;
    doc.y = CONTENT_TOP;
  }

  ensure(height) {
    if (this.doc.y + height > CONTENT_BOTTOM) this.newPage();
  }

  /**
   * Tiêu đề mục đánh số liên tục "n. …" (cỡ 15.15pt đậm, #133C26), luôn chừa đủ chỗ cho khối nội dung đầu tiên
   * để tuyệt đối không bị mồ côi tiêu đề ở đáy trang.
   */
  sectionTitle(text, { reserve = 74 } = {}) {
    const { doc } = this;
    const needed = 34 + reserve;
    if (doc.y > CONTENT_TOP + 4) {
      this.ensure(needed + 20);
      if (doc.y > CONTENT_TOP + 4) {
        doc.y += 8;
        this.rule(doc.y);
        doc.y += 14;
      }
    }
    const number = this.sections.length + 1;
    this.sections.push({ number, title: text, page: this.pageNo() });
    doc.font(FB).fontSize(21 * PX + 1.5).fillColor(T.h2).text(`${number}. ${text}`, M, doc.y, { width: CW });
    doc.y += 7;
  }

  pageTitle(text, opts) {
    this.sectionTitle(text, opts);
  }

  /** Tiêu đề cấp 2 luôn đi cùng ít nhất 2–3 dòng / đầu bảng bên dưới (keep-with-next). */
  h2(text, { size = 10.5, reserve = 52 } = {}) {
    const { doc } = this;
    this.ensure(20 + reserve);
    doc.font(FB).fontSize(size).fillColor(T.h3).text(text, M, doc.y, { width: CW });
    doc.y += 5;
  }

  /** Dòng nhãn nhỏ in hoa dẫn dắt mục. */
  eyebrow(text, x = M, y = this.doc.y) {
    const { doc } = this;
    doc.font(FB).fontSize(6.5).fillColor(T.eyebrow).text(text, x, y, { characterSpacing: 1.1, lineBreak: false });
    doc.y = y + 11;
  }

  /** Dải phần A–D: luôn mở sang trang mới sạch sẽ (trừ khi đã ở đầu trang), nền #143B26 + vạch nhấn đồng #B88A2E. */
  partBand(letter, title, subtitle, { reserve = 130, pageBreak = true } = {}) {
    const { doc } = this;
    const h = 48;
    if (pageBreak && doc.y > CONTENT_TOP + 4) {
      this.newPage();
    } else {
      this.ensure(h + 18 + reserve);
      if (doc.y > CONTENT_TOP + 4) doc.y += 10;
    }
    const x = M - 12;
    const w = CW + 24;
    const y = doc.y;
    doc.rect(x, y, w, h).fill(T.band);
    doc.rect(x, y, 4, h).fill(T.accent);
    doc.roundedRect(x + 18, y + 12, 24, 24, 5).fill(T.bandTile);
    doc.font(FB).fontSize(11).fillColor(T.ink).text(letter, x + 18, y + 17.5, { width: 24, align: 'center', lineBreak: false });
    doc.font(FB).fontSize(19 * PX + 0.5).fillColor('#FFFFFF').text(title, x + 52, y + 10, { width: w - 68, lineBreak: false, ellipsis: true });
    doc.font(F).fontSize(7.2).fillColor(T.bandText).text(subtitle, x + 52, y + 29, { width: w - 68, lineBreak: false, ellipsis: true });
    doc.x = M;
    doc.y = y + h + 16;
  }

  statusPill(level, x, y, label) {
    const { doc } = this;
    const st = LEVEL_STYLE[level] || LEVEL_STYLE.info;
    doc.font(FB).fontSize(6.5);
    const w = doc.widthOfString(label) + 12;
    doc.roundedRect(x, y, w, 12.5, 6).fill(st.bg);
    doc.fillColor(st.fg).text(label, x + 6, y + 2.9, { lineBreak: false });
    return w;
  }

  /** Nhãn mã tham chiếu kiểu badge tinh gọn (dùng trong Bức tranh chung & Phân tích trọng tâm). */
  refBadge(text, rightX, y, maxW = 84) {
    const { doc } = this;
    if (!text) return 0;
    doc.font(FB).fontSize(7.5);
    const lines = doc.heightOfString(text, { width: maxW - 10 });
    const single = lines <= 12;
    const boxW = single ? Math.min(maxW, doc.widthOfString(text) + 10) : maxW;
    const boxH = Math.max(13, lines + 4);
    const x = rightX - boxW;
    doc.roundedRect(x, y, boxW, boxH, 3.5).fill(T.refBg);
    doc.fillColor(T.brand).text(text, x + 5, y + 2.2, { width: boxW - 10, align: 'center' });
    return boxH;
  }

  /** Bốn ô tổng PASS / WARNING / BLOCKER / INFO có thanh nhấn màu trên đỉnh và chú thích ngắn. */
  checkTiles(counts, y = this.doc.y) {
    const { doc } = this;
    const gap = 7;
    const w = (CW - gap * 3) / 4;
    const h = 44;
    const sub = this.en
      ? { pass: 'Passed checks', warning: 'Review needed', blocker: 'Blocks release', info: 'Advisory note' }
      : { pass: 'Đạt kiểm tra', warning: 'Cần rà soát', blocker: 'Chặn phát hành', info: 'Lưu ý' };
    ['pass', 'warning', 'blocker', 'info'].forEach((level, i) => {
      const st = LEVEL_STYLE[level];
      const x = M + i * (w + gap);
      doc.roundedRect(x, y, w, h, 5).fillAndStroke(st.tile, st.tileBorder);
      doc.save();
      doc.roundedRect(x, y, w, h, 5).clip();
      doc.rect(x, y, w, 2.5).fill(st.bar);
      doc.restore();
      const numStr = String(counts[level] || 0);
      doc.font(FB).fontSize(14.5).fillColor(T.ink).text(numStr, x + 9, y + 7, { lineBreak: false });
      const numW = doc.widthOfString(numStr);
      doc.font(FB).fontSize(6.3).fillColor(st.fg).text(level.toUpperCase(), x + 9 + numW + 6, y + 12, { characterSpacing: 0.4, lineBreak: false });
      doc.font(F).fontSize(6.6).fillColor(T.muted).text(sub[level], x + 9, y + 28, { width: w - 16, lineBreak: false, ellipsis: true });
    });
    doc.lineWidth(0.75);
    doc.x = M;
    doc.y = y + h + 12;
  }

  /** Bảng hai cột "nhãn | giá trị" phong cách tối giản (viền ngang mềm, cột nhãn nền nhẹ). */
  factTable(rows, { x = M, width = CW, labelShare = 0.34, fontSize = 7.6 } = {}) {
    const { doc } = this;
    const lw = width * labelShare;
    const vw = width - lw;
    const pad = 5;
    for (let idx = 0; idx < rows.length; idx += 1) {
      const [label, value] = rows[idx];
      const text = value === null || value === undefined || value === '' ? '—' : String(value);
      doc.font(F).fontSize(fontSize);
      const h = Math.max(
        doc.heightOfString(text, { width: vw - 2 * pad }),
        doc.font(FB).fontSize(fontSize).heightOfString(String(label), { width: lw - 2 * pad })
      ) + 2 * pad;
      this.ensure(h);
      const y = doc.y;
      doc.rect(x, y, lw, h).fill(T.th);
      if (idx === 0) doc.moveTo(x, y).lineTo(x + width, y).lineWidth(0.6).strokeColor(T.border).stroke();
      doc.moveTo(x, y + h).lineTo(x + width, y + h).lineWidth(0.55).strokeColor(T.border).stroke();
      doc.font(FB).fontSize(fontSize).fillColor(T.h3).text(String(label), x + pad, y + pad, { width: lw - 2 * pad });
      doc.font(F).fontSize(fontSize).fillColor(T.ink).text(text, x + lw + pad, y + pad, { width: vw - 2 * pad });
      doc.y = y + h;
    }
    doc.lineWidth(0.75);
    doc.x = M;
    doc.y += 10;
  }

  para(text, { size = 9.75, color = C.body, bold = false, x = M, width = CW, after = 4 } = {}) {
    const { doc } = this;
    doc.font(bold ? FB : F).fontSize(size);
    this.ensure(doc.heightOfString(String(text), { width }) + after);
    doc.fillColor(color).text(String(text), x, doc.y, { width });
    doc.y += after;
  }

  bullet(text, { size = 9.5, color = C.body } = {}) {
    const { doc } = this;
    doc.font(F).fontSize(size);
    const h = doc.heightOfString(String(text), { width: CW - 12 });
    this.ensure(h + 4);
    const y = doc.y;
    doc.rect(M + 1, y + 4.5, 3.2, 3.2).fill(C.green);
    doc.font(F).fontSize(size).fillColor(color).text(String(text), M + 12, y, { width: CW - 12 });
    doc.y = Math.max(doc.y, y + h) + 3;
  }

  chip(status, x, y) {
    const s = this.statusMeta(status);
    const { doc } = this;
    doc.font(FB).fontSize(8);
    const w = doc.widthOfString(s.label) + 14;
    doc.roundedRect(x, y, w, 14.5, 7.25).fill(s.bg);
    doc.fillColor(s.color).text(s.label, x + 7, y + 3.2, { lineBreak: false });
    return w;
  }

  rule(y = this.doc.y) {
    this.doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.6).strokeColor(C.rule).stroke();
  }

  /** Bảng phong cách ấn phẩm doanh nghiệp: đầu bảng xanh nhạt + gạch chân xanh đậm, dòng phân cách ngang thanh lịch. */
  table(columns, rows, { size = 8.8, maxRows = 40 } = {}) {
    const { doc } = this;
    const total = columns.reduce((s, c) => s + c.width, 0);
    const cols = columns.map((c) => ({ ...c, w: (c.width / total) * CW }));
    const pad = 5.5;
    const measureHeader = () => {
      doc.font(FB).fontSize(size);
      return Math.max(...cols.map((c) => doc.heightOfString(c.label, { width: c.w - 2 * pad }))) + 2 * pad;
    };
    const header = () => {
      const h = measureHeader();
      const y = doc.y;
      doc.rect(M, y, CW, h).fill(C.th);
      let x = M;
      for (const c of cols) {
        doc.font(FB).fontSize(size).fillColor(T.h2).text(c.label, x + pad, y + pad, { width: c.w - 2 * pad, align: c.align || 'left' });
        x += c.w;
      }
      doc.moveTo(M, y + h).lineTo(M + CW, y + h).lineWidth(1.1).strokeColor(T.brand).stroke();
      doc.lineWidth(0.75);
      doc.y = y + h;
    };
    const shown = rows.slice(0, maxRows);
    const firstRowH = shown.length ? Math.max(...cols.map((c) => {
      const val = c.format ? c.format(shown[0][c.key], shown[0]) : (shown[0][c.key] === null || shown[0][c.key] === undefined ? '—' : String(shown[0][c.key]));
      doc.font(c.bold ? FB : F).fontSize(size);
      return doc.heightOfString(val, { width: c.w - 2 * pad });
    })) + 2 * pad : 22;
    this.ensure(measureHeader() + firstRowH + 8);
    header();
    if (!shown.length) {
      doc.y += 4;
      this.para(this.t('Không có dữ liệu cho mục này.', 'No records available for this section.'), { size: 9, color: C.muted });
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
      doc.moveTo(M, y + h).lineTo(M + CW, y + h).lineWidth(0.5).strokeColor(C.rule).stroke();
      doc.y = y + h;
    });
    doc.lineWidth(0.75);
    doc.x = M;
    if (rows.length > maxRows) {
      doc.y += 3;
      this.para(this.t(`… và ${rows.length - maxRows} dòng khác (xem file XLSX).`, `… and ${rows.length - maxRows} more rows (see XLSX file).`), { size: 9, color: C.muted });
    }
    doc.y += 10;
  }

  /** Thanh ngang có rãnh nền (track) giúp nhìn rõ tỷ lệ; nhãn tối đa 2 dòng, không tràn lề phải. */
  hbars(items, { unit = '', maxItems = 6 } = {}) {
    const { doc } = this;
    const list = items.filter((i) => i.value !== null && i.value !== undefined).slice(0, maxItems);
    if (!list.length) return;
    const max = Math.max(...list.map((i) => Number(i.value) || 0)) || 1;
    const labelW = 160;
    doc.font(FB).fontSize(9);
    const valueW = Math.max(...list.map((i) => doc.widthOfString(`${fmt(i.value)} ${unit}`)));
    const barMax = Math.max(40, CW - labelW - valueW - 14);
    const labelOpts = { width: labelW - 10, height: 24, ellipsis: true };
    list.forEach((item, index) => {
      doc.font(F).fontSize(9);
      const labelH = Math.min(24, doc.heightOfString(String(item.label), { width: labelW - 10 }));
      const rowH = Math.max(21, labelH + 8);
      this.ensure(rowH);
      const y = doc.y;
      doc.font(F).fontSize(9).fillColor(C.body).text(String(item.label), M, y + 2, labelOpts);
      doc.roundedRect(M + labelW, y + 2, barMax, 11, 3).fill(T.track);
      const w = Math.max(3, (Number(item.value) / max) * barMax);
      doc.roundedRect(M + labelW, y + 2, w, 11, 3).fill(BAR_COLORS[index % BAR_COLORS.length]);
      doc.font(FB).fontSize(9).fillColor(C.body).text(`${fmt(item.value)} ${unit}`, M + labelW + barMax + 8, y + 2.2, { width: valueW + 6, align: 'right', lineBreak: false });
      doc.x = M;
      doc.y = y + rowH;
    });
    doc.y += 8;
  }

  /**
   * Biểu đồ cột dọc đặt trong khung nền mềm, có lưới ngang tham chiếu, chú thích màu và nhãn giá trị thật
   * (chỉ in số thực có trong snapshot/XLSX, không bịa mốc trục giả).
   */
  vbars(items, { unit = '', note = null } = {}) {
    const { doc } = this;
    const list = items.map((i) => ({ ...i, v: Number(i.value) || 0, m: i.mark === null || i.mark === undefined ? null : Number(i.mark) }));
    if (!list.some((i) => i.v)) return;
    const hasMark = list.some((i) => i.m !== null);
    const panelH = 176;
    this.ensure(panelH + 14);
    const panelY = doc.y;
    doc.roundedRect(M, panelY, CW, panelH, 6).fillAndStroke('#FAFBF8', T.border);

    // Chú thích (legend) góc trên phải của khung biểu đồ.
    const legY = panelY + 9;
    let lx = M + CW - 12;
    const drawLegend = (label, color, line = false) => {
      doc.font(F).fontSize(7.5);
      const tw = doc.widthOfString(label);
      lx -= tw;
      doc.fillColor(T.muted2).text(label, lx, legY, { lineBreak: false });
      lx -= 14;
      if (line) {
        doc.moveTo(lx, legY + 4.5).lineTo(lx + 10, legY + 4.5).lineWidth(1.6).strokeColor(color).stroke();
      } else {
        doc.roundedRect(lx + 2, legY + 1, 7, 7, 1.5).fill(color);
      }
      lx -= 10;
    };
    if (hasMark) drawLegend(this.t('Hạn ngạch chia đều', 'Pro-rata quota'), C.brown, true);
    drawLegend(this.t('Các kỳ trước', 'Prior periods'), '#A9C7B5');
    drawLegend(this.t('Kỳ báo cáo', 'Reporting period'), C.green);
    doc.font(FB).fontSize(7.5).fillColor(T.muted).text(this.t(`Đơn vị: ${unit}`, `Unit: ${unit}`), M + 12, legY, { lineBreak: false });

    const padX = 14;
    const plotX = M + padX;
    const plotW = CW - 2 * padX;
    const top = panelY + 34;
    const height = 100;
    const rawMax = Math.max(...list.map((i) => Math.max(i.v, i.m || 0))) || 1;
    const max = rawMax * 1.15;
    const slot = plotW / list.length;
    const barW = Math.min(24, slot * 0.58);

    // Xác định cột đỉnh lịch sử (khác cột cuối) để gắn nhãn giá trị thật nếu đủ khoảng cách.
    const lastIdx = list.length - 1;
    let peakIdx = -1;
    let peakVal = -1;
    list.forEach((it, idx) => {
      if (idx < lastIdx && it.v > peakVal) { peakVal = it.v; peakIdx = idx; }
    });
    const showPeak = peakIdx >= 0 && lastIdx - peakIdx >= 2;
    const showFirst = list.length >= 6 && (!showPeak || peakIdx >= 2) && list[0].v > 0;

    // Thu thập tọa độ y của các nhãn số trên cột để không vẽ đường lưới ngang cắt qua chữ.
    const labelYs = [];
    list.forEach((item, i) => {
      const h = (item.v / max) * height;
      if (i === lastIdx) labelYs.push(top + height - h - 10);
      else if ((showPeak && i === peakIdx) || (showFirst && i === 0)) labelYs.push(top + height - h - 9);
    });

    // Đường lưới ngang mờ (tránh giao với nhãn giá trị trên đầu cột).
    for (const frac of [0.25, 0.5, 0.75]) {
      const gy = top + height - height * frac;
      if (labelYs.some((ly) => Math.abs(gy - ly) < 12)) continue;
      doc.moveTo(plotX, gy).lineTo(plotX + plotW, gy).lineWidth(0.45).strokeColor('#E3ECE0').stroke();
    }
    doc.moveTo(plotX, top + height).lineTo(plotX + plotW, top + height).lineWidth(0.8).strokeColor('#8FA395').stroke();

    list.forEach((item, i) => {
      const last = i === lastIdx;
      const h = (item.v / max) * height;
      const x = plotX + i * slot + (slot - barW) / 2;
      const barColor = last ? C.green : (showPeak && i === peakIdx ? '#6FA085' : '#A9C7B5');
      if (h > 0) doc.roundedRect(x, top + height - h, barW, h, 2).fill(barColor);
      if (item.m !== null) {
        const my = top + height - (item.m / max) * height;
        doc.moveTo(x - 3, my).lineTo(x + barW + 3, my).lineWidth(1.6).strokeColor(C.brown).stroke();
      }
      if (last) {
        doc.font(FB).fontSize(8.5).fillColor(C.green).text(fmt(item.v), plotX + i * slot - 10, top + height - h - 13, { width: slot + 20, align: 'center', lineBreak: false });
      } else if ((showPeak && i === peakIdx) || (showFirst && i === 0)) {
        doc.font(F).fontSize(7.5).fillColor(T.muted2).text(fmt(item.v), plotX + i * slot - 10, top + height - h - 12, { width: slot + 20, align: 'center', lineBreak: false });
      }
      doc.font(last ? FB : F).fontSize(7.5).fillColor(last ? C.body : C.muted).text(item.label, plotX + i * slot, top + height + 5, { width: slot, align: 'center', lineBreak: false });
    });

    doc.font(F).fontSize(8).fillColor(C.muted).text(
      note || this.t(`Cột xanh đậm là kỳ báo cáo (${fmt(list[lastIdx].v)} ${unit}).`, `Dark green bar denotes the reporting period (${fmt(list[lastIdx].v)} ${unit}).`),
      M + 12, panelY + panelH - 18, { width: CW - 24, lineBreak: false, ellipsis: true }
    );
    doc.lineWidth(0.75);
    doc.x = M;
    doc.y = panelY + panelH + 10;
  }

  /** Dòng thời gian theo thiết bị. */
  timeline(rows) {
    const { doc } = this;
    const rowH = 19;
    const labelW = 70;
    const statusW = 92;
    const barX = M + labelW;
    const barW = CW - labelW - statusW - 8;
    const statusColor = (v) => (['Mất kết nối', 'Lỗi cảm biến'].includes(v) ? STATUS.risk.color : (v === 'Cảnh báo' ? STATUS.watch.color : (v === 'Hoạt động' ? STATUS.ok.color : C.muted)));
    this.ensure(rowH * Math.min(rows.length, 3) + 20);
    doc.font(F).fontSize(8).fillColor(C.muted).text(this.t('Đầu kỳ', 'Period start'), barX, doc.y, { lineBreak: false });
    doc.text(this.t('Cuối kỳ', 'Period end'), barX, doc.y, { width: barW, align: 'right', lineBreak: false });
    doc.y += 12;
    rows.forEach((r) => {
      this.ensure(rowH);
      const y = doc.y;
      doc.font(FB).fontSize(9).fillColor(C.body).text(r.label, M, y + 3, { width: labelW - 6, lineBreak: false });
      doc.roundedRect(barX, y + 3, barW, 10, 2.5).fill('#E4E9E6');
      const [a0, a1] = r.active || [0, 0];
      if (a1 > a0) doc.roundedRect(barX + a0 * barW, y + 3, (a1 - a0) * barW, 10, 2.5).fill('#A9C7B5');
      (r.gaps || []).forEach(([g0, g1]) => doc.roundedRect(barX + g0 * barW, y + 3, Math.max(2, (g1 - g0) * barW), 10, 2).fill(STATUS.risk.color));
      doc.font(FB).fontSize(8.5).fillColor(statusColor(r.status)).text(r.status || '', barX + barW + 8, y + 4, { width: statusW, lineBreak: false });
      doc.y = y + rowH;
    });
    doc.y += 6;
  }
}

// ── Bìa ấn phẩm quản trị ─────────────────────────────────────────────
const COVER_INSET = 28;
const pxs = (px) => px * PX;

function fmtStamp(value, locale = 'vi') {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const time = d.toLocaleTimeString(locale === 'en' ? 'en-GB' : 'vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
  return `${time} ${fmtDate(value, locale)}`;
}

function kpiTiles(l, snapshot) {
  const tiles = (snapshot.kpis || []).slice(0, 4).map((k) => ({ label: k.label, value: l.fmt(k.value, k.digits), unit: k.unit || '' }));
  const q = snapshot.quality || {};
  const extra = [
    [l.t('Số liệu có chứng từ', UI_EN.evidenceLabel), q.evidencePct],
    [l.t('Đã xác nhận / đã duyệt', UI_EN.verifiedLabel), q.verifiedPct],
    [l.t('Dữ liệu mức L3 trở lên', UI_EN.l3PlusLabel), q.l3PlusPct]
  ].filter(([, v]) => v !== null && v !== undefined).map(([label, v]) => ({ label, value: `${l.fmt(v, 1)}%`, unit: '' }));
  return [...tiles, ...extra].slice(0, 4);
}

function cover(l, definition, snapshot, meta) {
  const { doc } = l;
  const sm = snapshot.meta;
  doc.addPage();
  const cx = COVER_INSET;
  const cy = COVER_INSET;
  const cw = PAGE_W - 2 * COVER_INSET;
  const ch = PAGE_H - 2 * COVER_INSET - 14;

  // Nền parchment-emerald + gáy xanh đậm bên trái + hình tròn mờ trang trí góc phải trên.
  const grad = doc.linearGradient(cx, cy, cx + cw, cy + ch);
  grad.stop(0, '#FAFBF8').stop(0.55, '#EFF5EC').stop(1, '#E3EEE0');
  doc.rect(cx, cy, cw, ch).fill(grad);
  doc.save();
  doc.rect(cx, cy, cw, ch).clip();
  doc.circle(cx + cw - pxs(45), cy + pxs(65), pxs(185)).fillOpacity(0.075).fill(T.brand);
  doc.circle(cx + cw - pxs(10), cy + ch - pxs(30), pxs(110)).fillOpacity(0.04).fill(T.accent);
  doc.restore();
  doc.fillOpacity(1);
  doc.rect(cx, cy, 5.5, ch).fill(T.spine);

  const x = cx + pxs(50);
  const w = cw - pxs(50) - pxs(44);
  let y = cy + pxs(54);

  // Thanh nhấn thương hiệu (xanh + đồng).
  doc.roundedRect(x, y, pxs(96), pxs(5.5), pxs(2.75)).fill(T.brand);
  doc.roundedRect(x + pxs(102), y, pxs(28), pxs(5.5), pxs(2.75)).fill(T.accent);
  y += pxs(5.5) + pxs(24);

  // Logo + wordmark bên trái; mã bộ báo cáo góc phải.
  const logoSize = 26;
  l.logo(x - 1.5, y - 2, logoSize);
  doc.font(FB).fontSize(pxs(31)).fillColor(T.brand).text('WeaveCarbon', x + logoSize + 5, y, { lineBreak: false });
  const codeBadge = definition.code || '';
  if (codeBadge) {
    doc.font(FB).fontSize(9);
    const bw = doc.widthOfString(codeBadge) + 18;
    doc.roundedRect(x + w - bw, y + 1, bw, 20, 4).fill(T.spine);
    doc.fillColor('#FFFFFF').text(codeBadge, x + w - bw, y + 5.5, { width: bw, align: 'center', lineBreak: false });
  }
  y += pxs(31) + 5;
  doc.font(F).fontSize(pxs(10)).fillColor(T.kicker).text('INDUSTRIAL CARBON & CLIMATE DATA INFRASTRUCTURE', x, y, { lineBreak: false, characterSpacing: 0.9 });
  y += pxs(10) + pxs(34);

  // Viên phân loại trạng thái phát hành.
  const pill = sm.isSample
    ? l.t('DỮ LIỆU MẪU — KHÔNG DÙNG ĐỂ NỘP', 'SAMPLE DATA — NOT FOR FILING')
    : l.t('BẢN THẢO NỘI BỘ — CHƯA XÁC MINH ĐỘC LẬP', 'INTERNAL DRAFT — NOT INDEPENDENTLY VERIFIED');
  doc.font(FB).fontSize(pxs(10.5));
  const pillW = doc.widthOfString(pill) + 2 * pxs(12);
  const pillH = pxs(10.5) + 2 * pxs(7);
  doc.roundedRect(x, y, pillW, pillH, pillH / 2).fill(sm.isSample ? T.pillBg : T.draftBg);
  doc.fillColor(sm.isSample ? T.pillText : T.draftText).text(pill, x + pxs(12), y + pxs(7), { lineBreak: false });
  y += pillH + pxs(20);

  // Tiêu đề chính đậm rõ nét + phụ đề.
  const titleW = Math.min(w, pxs(650));
  doc.font(FB).fontSize(pxs(37));
  doc.fillColor(T.ink).text(definition.title, x, y, { width: titleW, lineGap: -1.5 });
  y = doc.y + pxs(10);
  const subtitle = [sm.periodLabel, sm.subjectLabel, sm.companyName].filter(Boolean).join(' · ');
  doc.font(F).fontSize(pxs(15.5)).fillColor('#4A5D4F').text(subtitle, x, y, { width: w });
  y = doc.y + pxs(24);
  doc.moveTo(x, y).lineTo(x + 56, y).lineWidth(1.6).strokeColor(T.accent).stroke();
  doc.moveTo(x + 56, y).lineTo(x + w, y).lineWidth(0.6).strokeColor(T.coverRule).stroke();
  doc.lineWidth(0.75);
  y += pxs(22);

  // Lưới thông tin kiểm soát 2 cột × 3 hàng.
  const gap = pxs(10);
  const colW = (w - gap) / 2;
  const reviewed = reviewedText(l, meta);
  const group = definition.group ? l.t(definition.group, GROUP_EN[definition.group] || definition.group) : '—';
  const cards = [
    [l.t('MÃ BÁO CÁO', 'REPORT ID'), reportNumber(definition, snapshot)],
    [l.t('KỲ BÁO CÁO', 'REPORTING PERIOD'), sm.periodLabel || '—'],
    [l.t('NHÓM BÁO CÁO', 'REPORT GROUP'), group],
    [l.t('DOANH NGHIỆP', 'COMPANY'), sm.companyName || '—'],
    [l.t('TRẠNG THÁI PHÁT HÀNH', 'ISSUE STATUS'), reviewed],
    [l.t('THỜI ĐIỂM TẠO', 'GENERATED AT'), fmtStamp(meta.createdAt, l.locale)]
  ];
  const padX = pxs(12);
  const padY = pxs(10);
  for (let i = 0; i < cards.length; i += 2) {
    const pair = cards.slice(i, i + 2);
    const h = Math.max(...pair.map(([, v]) => doc.font(FB).fontSize(pxs(12) + 0.3).heightOfString(v, { width: colW - 2 * padX }))) + pxs(9) + 4 + 2 * padY;
    pair.forEach(([label, value], k) => {
      const bx = x + k * (colW + gap);
      doc.roundedRect(bx, y, colW, h, pxs(9)).fillOpacity(0.92).fill('#FFFFFF');
      doc.fillOpacity(1);
      doc.roundedRect(bx, y, colW, h, pxs(9)).lineWidth(0.6).stroke(T.border);
      doc.font(F).fontSize(pxs(8.8)).fillColor(T.muted).text(label, bx + padX, y + padY, { lineBreak: false });
      doc.font(FB).fontSize(pxs(12) + 0.3).fillColor(T.ink).text(value, bx + padX, y + padY + pxs(8.8) + 3.5, { width: colW - 2 * padX });
    });
    y += h + gap;
  }

  // 4 ô chỉ số chính nổi bật (ô đầu nền xanh đậm nổi bật, 3 ô sau viền đỉnh xanh).
  const tiles = kpiTiles(l, snapshot);
  if (tiles.length) {
    y += pxs(6);
    const tg = pxs(9);
    const tw = (w - tg * 3) / 4;
    const pad = pxs(12);
    const labelH = Math.max(...tiles.map((t) => doc.font(FB).fontSize(pxs(8.6)).heightOfString(t.label.toUpperCase(), { width: tw - 2 * pad })));
    const th = 2 * pad + labelH + 5 + pxs(22) + 4 + pxs(9);
    tiles.forEach((t, i) => {
      const bx = x + i * (tw + tg);
      const hero = i === 0;
      if (hero) {
        doc.roundedRect(bx, y, tw, th, pxs(9)).fill(T.brand);
      } else {
        doc.roundedRect(bx, y, tw, th, pxs(9)).fillAndStroke('#FFFFFF', T.border);
        doc.save();
        doc.roundedRect(bx, y, tw, th, pxs(9)).clip();
        doc.rect(bx, y, tw, 2.2).fill(T.eyebrow);
        doc.restore();
      }
      doc.font(FB).fontSize(pxs(8.6)).fillColor(hero ? C.onGreen : T.muted).text(t.label.toUpperCase(), bx + pad, y + pad, { width: tw - 2 * pad });
      doc.font(FB).fontSize(pxs(22)).fillColor(hero ? '#FFFFFF' : T.ink).text(t.value, bx + pad, y + pad + labelH + 4, { width: tw - 2 * pad, lineBreak: false, ellipsis: true });
      if (t.unit) doc.font(F).fontSize(pxs(9)).fillColor(hero ? C.onGreen : T.muted).text(t.unit, bx + pad, y + pad + labelH + 4 + pxs(22) + 3, { width: tw - 2 * pad, lineBreak: false, ellipsis: true });
    });
    y += th;
  }

  // Khối "Mục đích & phạm vi tài liệu" (văn phong doanh nghiệp chuẩn mực).
  y += pxs(26);
  const noteW = Math.min(w, pxs(700));
  const body = [
    definition.purpose,
    definition.audience ? `${l.t('Đối tượng sử dụng:', UI_EN.audiencePrefix)} ${definition.audience}` : null,
    l.t(
      'Số liệu trong báo cáo được tính toán xác định bởi hệ thống WeaveCarbon từ hồ sơ doanh nghiệp; phần diễn giải sử dụng công cụ phân tích tự động hỗ trợ đối chiếu và chưa thay thế xác minh độc lập. Mọi con số tra cứu trực tiếp trong file Excel cùng tên.',
      'All figures are deterministically calculated by WeaveCarbon from company records; narrative interpretation uses automated analysis to support review and does not replace independent verification. Every figure is traceable in the companion Excel workbook.'
    )
  ].filter(Boolean).join('\n');
  doc.font(F).fontSize(pxs(12));
  const bodyH = doc.heightOfString(body, { width: noteW - 2 * pxs(16) - 4 });
  const noteH = pxs(14) * 2 + pxs(12) + 5 + bodyH;
  const maxY = cy + ch - pxs(18);
  if (y + noteH > maxY) y = Math.max(y - (y + noteH - maxY), y - pxs(26) + 6);
  doc.rect(x, y, noteW, noteH).fillOpacity(0.8).fill('#FFFFFF');
  doc.fillOpacity(1);
  doc.rect(x, y, 3, noteH).fill(T.brand);
  doc.font(FB).fontSize(pxs(12) + 0.5).fillColor(T.ink).text(l.t('Mục đích tài liệu', 'Document purpose'), x + pxs(16), y + pxs(14), { lineBreak: false });
  doc.font(F).fontSize(pxs(12)).fillColor(T.para).text(body, x + pxs(16), y + pxs(14) + pxs(12) + 5, { width: noteW - 2 * pxs(16) - 4 });
  doc.x = M;
  return null;
}

const TOC_ROWS = 6;
const TOC_ROW_H = 17;

function plainTitle(l, text) {
  const { doc } = l;
  doc.font(FB).fontSize(21 * PX + 1.5).fillColor(T.h2).text(text, M, doc.y, { width: CW });
  doc.y += 6;
}

function intro(l, text, { width = CW, x = M, after = 5 } = {}) {
  const { doc } = l;
  doc.font(F).fontSize(8.5).fillColor(T.para).text(text, x, doc.y, { width, lineGap: 1.5 });
  doc.y += after;
}

function excelFileName(definition, snapshot, locale = 'vi') {
  return `${[definition.code, asciiSlug(snapshot.meta.periodLabel), snapshot.meta.isSample ? 'DEMO' : null, locale === 'en' ? 'EN' : null].filter(Boolean).join('_')}.xlsx`;
}

function reviewedText(l, meta) {
  return meta.reviewedBy ? `${l.t('Đã duyệt', 'Reviewed')}: ${meta.reviewedBy}` : l.t('Chờ người duyệt', 'Awaiting reviewer');
}

// ── Trang 2: Tóm tắt điều hành & kiểm soát tài liệu ──────────────────
function overviewPage(l, definition, snapshot, assessment, meta, checks) {
  const { doc } = l;
  const sm = snapshot.meta;
  l.newPage();
  l.eyebrow('REPORT OVERVIEW');
  plainTitle(l, l.t('Tóm tắt báo cáo & kiểm soát tài liệu', 'Report summary & document control'));
  const top = doc.y + 4;
  const gap = 14;
  const leftW = (CW - gap) * 0.60;
  const rightW = CW - gap - leftW;
  const rx = M + leftW + gap;

  // Cột trái: bối cảnh + khung nhận định điều hành nổi bật + bảng thông số.
  doc.y = top;
  intro(l, l.t(
    `${definition.title} cho ${sm.subjectLabel || sm.companyName || 'doanh nghiệp'}, kỳ ${sm.periodLabel || '—'}. ${definition.purpose}`,
    `${definition.title} for ${sm.subjectLabel || sm.companyName || 'the company'}, period ${sm.periodLabel || '—'}. ${definition.purpose}`
  ), { width: leftW, after: 7 });

  const headline = (assessment.summary || [])[0];
  if (headline && headline.statement) {
    const st = l.statusMeta(headline.status);
    doc.font(FB).fontSize(9.2);
    const sh = doc.heightOfString(headline.statement, { width: leftW - 22 });
    const boxH = sh + 28;
    const by = doc.y;
    doc.roundedRect(M, by, leftW, boxH, 5).fillAndStroke('#F3F8F1', T.border);
    doc.rect(M, by + 3, 3, boxH - 6).fill(st.bar);
    l.chip(headline.status, M + 10, by + 6);
    doc.font(FB).fontSize(9.2).fillColor(T.ink).text(headline.statement, M + 10, by + 23, { width: leftW - 20 });
    doc.y = by + boxH + 10;
  }

  const sheets = (snapshot.sheets || []).length;
  l.factTable([
    [l.t('Doanh nghiệp', 'Company'), sm.companyName],
    [l.t('Đối tượng', 'Reporting object'), sm.subjectLabel],
    [l.t('Kỳ', 'Period'), sm.previousPeriodLabel ? `${sm.periodLabel} (${l.t('so với', 'vs')} ${sm.previousPeriodLabel})` : sm.periodLabel],
    [l.t('Nguồn dữ liệu', 'Data source'), l.t(`${dataRowCount(snapshot)} dòng dữ liệu trong ${sheets} bảng của WeaveCarbon`, `${dataRowCount(snapshot)} data rows in ${sheets} WeaveCarbon tables`)],
    [l.t('File Excel đi kèm', 'Companion Excel file'), excelFileName(definition, snapshot, l.locale)]
  ], { width: leftW, labelShare: 0.34, fontSize: 7.2 });
  const leftBottom = doc.y;

  // Cột phải: Thẻ kiểm soát tài liệu + thanh mini chất lượng dữ liệu.
  const rows = [
    [l.t('MÃ BÁO CÁO', 'REPORT ID'), reportNumber(definition, snapshot), 6.6],
    [l.t('BÁO CÁO', 'REPORT'), `${definition.code} · ${definition.title}`, 7.5],
    [l.t('KỲ', 'PERIOD'), sm.periodLabel || '—', 7.5],
    [l.t('TRẠNG THÁI', 'STATUS'), reviewedText(l, meta), 7.5],
    [l.t('PHÂN LOẠI', 'CLASSIFICATION'), sm.isSample
      ? l.t('Báo cáo quản trị · DỮ LIỆU MẪU', 'Management report · SAMPLE DATA')
      : l.t('Báo cáo quản trị · Chưa xác minh độc lập', 'Management report · Not independently verified'), 7.3]
  ];
  const pad = 10;
  const innerW = rightW - 2 * pad;
  const heights = rows.map(([, v, fs]) => doc.font(FB).fontSize(fs).heightOfString(v, { width: innerW }) + 12);
  const q = snapshot.quality || {};
  const miniMetrics = [
    [l.t('Dữ liệu L3+', 'L3+ data'), q.l3PlusPct, C.green],
    [l.t('Có chứng từ', 'Evidenced'), q.evidencePct, C.olive],
    [l.t('Đã duyệt', 'Approved'), q.verifiedPct, '#8A5A00']
  ].filter(([, v]) => v !== null && v !== undefined);
  const miniH = miniMetrics.length ? 16 + miniMetrics.length * 17 : 0;
  const cardH = heights.reduce((a, b) => a + b, 0) + (rows.length - 1) * 7 + miniH + 2 * pad + (miniH ? 8 : 0);

  doc.roundedRect(rx, top, rightW, cardH, 7).fillAndStroke(T.card, T.border);
  doc.save();
  doc.roundedRect(rx, top, rightW, cardH, 7).clip();
  doc.rect(rx, top, rightW, 2.8).fill(T.brand);
  doc.restore();

  let y = top + pad + 2;
  rows.forEach(([label, value, fs], i) => {
    if (i > 0) doc.moveTo(rx + pad, y - 3.5).lineTo(rx + rightW - pad, y - 3.5).lineWidth(0.5).strokeColor('#E5ECE1').stroke();
    doc.font(F).fontSize(5.9).fillColor(T.muted).text(label, rx + pad, y, { lineBreak: false });
    doc.font(FB).fontSize(fs).fillColor(T.ink).text(value, rx + pad, y + 8, { width: innerW });
    y += heights[i] + 7;
  });

  if (miniMetrics.length) {
    doc.moveTo(rx + pad, y - 2).lineTo(rx + rightW - pad, y - 2).lineWidth(0.6).strokeColor(T.border).stroke();
    y += 4;
    doc.font(FB).fontSize(5.9).fillColor(T.eyebrow).text(l.t('ĐỘ SẴN SÀNG DỮ LIỆU', 'DATA READINESS'), rx + pad, y, { characterSpacing: 0.7, lineBreak: false });
    y += 11;
    miniMetrics.forEach(([label, val, barColor]) => {
      const pct = Math.max(0, Math.min(100, Number(val) || 0));
      doc.font(F).fontSize(7).fillColor(T.muted2).text(label, rx + pad, y, { width: innerW - 38, lineBreak: false });
      doc.font(FB).fontSize(7).fillColor(T.ink).text(`${l.fmt(val, 1)}%`, rx + rightW - pad - 38, y, { width: 38, align: 'right', lineBreak: false });
      doc.roundedRect(rx + pad, y + 10, innerW, 3.5, 1.75).fill('#DCE6DF');
      if (pct > 0) doc.roundedRect(rx + pad, y + 10, Math.max(3, (innerW * pct) / 100), 3.5, 1.75).fill(barColor);
      y += 17;
    });
  }
  doc.lineWidth(0.75);

  // 4 ô kiểm tra sẵn sàng phát hành.
  doc.y = Math.max(leftBottom, top + cardH) + 8;
  l.checkTiles(countChecks(checks));

  // Mục lục 2 cột có đường phân dòng thanh lịch.
  doc.y += 2;
  doc.font(FB).fontSize(9.5).fillColor(T.h2).text(l.t('Cấu trúc báo cáo', 'Report structure'), M, doc.y);
  doc.y += 6;
  const toc = { page: l.pageNo() - 1, top: doc.y };
  doc.y += TOC_ROWS * TOC_ROW_H + 14;

  // Hộp minh bạch & quy trình kiểm soát ở chân trang 2 (lấp đầy cân đối khoảng trống).
  const govY = Math.min(doc.y + 4, CONTENT_BOTTOM - 72);
  const govTitle = l.t('Nguyên tắc lập báo cáo & truy vết số liệu', 'Reporting governance & data traceability');
  const govText = l.t(
    '1) Toàn bộ số liệu định lượng (phát thải, cường độ, độ phủ chứng từ, bảng kiểm tra trước phát hành) được tính toán xác định bởi hệ thống WeaveCarbon từ snapshot dữ liệu đã khóa.\n2) Phần phân tích tổng hợp và khuyến nghị được hỗ trợ tự động nhằm giúp lãnh đạo và phụ trách ESG rà soát nhanh điểm trọng yếu, đối chiếu theo từng mã dòng trong file Excel đi kèm.\n3) Tài liệu này phục vụ quản trị nội bộ và chuẩn bị hồ sơ; không thay thế tuyên bố tuân thủ hay ý kiến xác minh độc lập của bên thứ ba.',
    '1) All quantitative figures (emissions, intensity, evidence coverage, pre-issue checks) are deterministically calculated by WeaveCarbon from the locked data snapshot.\n2) Narrative analysis and recommendations are automatically assisted to help leadership and ESG teams review key drivers, cross-referenced by row codes in the companion Excel file.\n3) This document supports internal management and dossier preparation; it does not constitute a compliance declaration or independent third-party assurance opinion.'
  );
  doc.font(F).fontSize(7.6);
  const gh = doc.heightOfString(govText, { width: CW - 24, lineGap: 1.6 });
  const boxH = gh + 26;
  if (govY + boxH <= CONTENT_BOTTOM) {
    doc.roundedRect(M, govY, CW, boxH, 5).fillAndStroke('#F7FAF5', T.border);
    doc.rect(M, govY + 3, 2.8, boxH - 6).fill(T.eyebrow);
    doc.font(FB).fontSize(8).fillColor(T.h3).text(govTitle, M + 12, govY + 8, { lineBreak: false });
    doc.font(F).fontSize(7.6).fillColor(T.para).text(govText, M + 12, govY + 20, { width: CW - 24, lineGap: 1.6 });
  }
  return toc;
}

/** Mục lục 2 cột: "n. Tiêu đề" + đường kẻ mờ + số trang đậm. */
function drawToc(doc, toc, sections) {
  doc.switchToPage(toc.page);
  const colGap = 20;
  const colW = (CW - colGap) / 2;
  const rows = Math.ceil(sections.length / 2);
  sections.forEach((sec, i) => {
    const col = i < rows ? 0 : 1;
    const row = i < rows ? i : i - rows;
    if (row >= TOC_ROWS) return;
    const x = M + col * (colW + colGap);
    const y = toc.top + row * TOC_ROW_H;
    doc.font(F).fontSize(8).fillColor(T.ink).text(`${sec.number}. ${sec.title}`, x, y, { width: colW - 26, lineBreak: false, ellipsis: true });
    doc.font(FB).fontSize(8).fillColor(T.brand).text(String(sec.page), x + colW - 24, y, { width: 24, align: 'right', lineBreak: false });
    doc.moveTo(x, y + TOC_ROW_H - 3).lineTo(x + colW, y + TOC_ROW_H - 3).lineWidth(0.45).strokeColor('#E6EFE3').stroke();
  });
  doc.lineWidth(0.75);
}

// ── Trang 3: Kiểm tra trước khi phát hành ────────────────────────────
function readinessPage(l, checks) {
  const { doc } = l;
  l.newPage();
  l.eyebrow('ISSUE READINESS');
  plainTitle(l, l.t('Kiểm tra trước khi phát hành', 'Pre-issue checks'));
  intro(l, l.t(
    'Bộ kiểm tra tự động theo quy tắc cố định trước khi phát hành, không làm thay đổi dữ liệu nguồn. BLOCKER: chưa phát hành ra bên ngoài; WARNING: cần rà soát trước khi phê duyệt.',
    'Deterministic pre-issue checks applied under fixed rules without altering source data. BLOCKER: do not issue externally; WARNING: review before sign-off.'
  ), { after: 8 });
  const w1 = CW * 0.29;
  const w2 = CW * 0.13;
  const w3 = CW - w1 - w2;
  const pad = 6;
  const header = () => {
    const y = doc.y;
    const h = 21;
    doc.rect(M, y, CW, h).fill(T.th);
    [[w1, l.t('Hạng mục kiểm tra', 'Check')], [w2, l.t('Trạng thái', 'Status')], [w3, l.t('Chi tiết đối chiếu', 'Details')]].reduce((x, [w, label]) => {
      doc.font(FB).fontSize(7.6).fillColor(T.h2).text(label, x + pad, y + 6, { width: w - 2 * pad, lineBreak: false });
      return x + w;
    }, M);
    doc.moveTo(M, y + h).lineTo(M + CW, y + h).lineWidth(1.1).strokeColor(T.brand).stroke();
    doc.lineWidth(0.75);
    doc.y = y + h;
  };
  header();
  checks.forEach((c, idx) => {
    doc.font(F).fontSize(7.6);
    const h = Math.max(doc.heightOfString(c.label, { width: w1 - 2 * pad }), doc.heightOfString(c.detail, { width: w3 - 2 * pad }), 13) + 2 * pad + 1;
    if (doc.y + h > CONTENT_BOTTOM) { l.newPage(); header(); }
    const y = doc.y;
    if (idx % 2 === 1) doc.rect(M, y, CW, h).fill(C.zebra);
    doc.font(FB).fontSize(7.6).fillColor(T.ink).text(c.label, M + pad, y + pad + 0.5, { width: w1 - 2 * pad });
    l.statusPill(c.level, M + w1 + pad, y + pad, LEVEL_LABEL[c.level]);
    doc.font(F).fontSize(7.6).fillColor(T.para).text(c.detail, M + w1 + w2 + pad, y + pad + 0.5, { width: w3 - 2 * pad });
    doc.moveTo(M, y + h).lineTo(M + CW, y + h).lineWidth(0.45).strokeColor(C.rule).stroke();
    doc.y = y + h;
  });
  doc.lineWidth(0.75);
  doc.x = M;
  doc.y += 14;

  // Khối tóm tắt quyết định phát hành & quy ước phân loại ở chân trang Kiểm tra (cân đối trang 3 trước khi sang Phần A).
  const counts = countChecks(checks);
  const verdictTone = counts.blocker ? LEVEL_STYLE.blocker : (counts.warning ? LEVEL_STYLE.warning : LEVEL_STYLE.pass);
  const verdictHeading = counts.blocker
    ? l.t('Kết luận cổng phát hành: CHƯA ĐỦ ĐIỀU KIỆN PHÁT HÀNH RA BÊN NGOÀI', 'Release gate verdict: NOT READY FOR EXTERNAL ISSUE')
    : (counts.warning
      ? l.t('Kết luận cổng phát hành: CÓ THỂ TRÌNH DUYỆT NỘI BỘ KÈM LƯU Ý RÀ SOÁT', 'Release gate verdict: READY FOR INTERNAL REVIEW WITH NOTES')
      : l.t('Kết luận cổng phát hành: ĐẠT TOÀN BỘ TIÊU CHÍ RÀ SOÁT NỘI BỘ', 'Release gate verdict: ALL INTERNAL READINESS CHECKS PASSED'));
  const verdictBody = counts.blocker
    ? l.t(`Hiện có ${counts.blocker} hạng mục BLOCKER cần khắc phục triệt để trước khi sử dụng báo cáo cho đối tác hoặc cơ quan quản lý.`,
      `${counts.blocker} BLOCKER item(s) must be resolved before issuing this report to external stakeholders or regulators.`)
    : (counts.warning
      ? l.t(`Không có hạng mục chặn (BLOCKER); còn ${counts.warning} cảnh báo (WARNING) cần phụ trách ESG đối chiếu trước khi ký duyệt chính thức.`,
        `No blocking items; ${counts.warning} WARNING item(s) should be reviewed by the ESG owner prior to formal sign-off.`)
      : l.t('Không ghi nhận hạng mục chặn hay cảnh báo trọng yếu; có thể trình người duyệt ký phát hành nội bộ.',
        'No blocking items or material warnings recorded; ready to route for internal sign-off.'));

  const vBodyH = doc.font(F).fontSize(8.2).heightOfString(verdictBody, { width: CW - 24 });
  const vBoxH = vBodyH + 28;
  const legendItems = [
    ['pass', l.t('Đạt tiêu chuẩn kiểm tra tự động của kỳ báo cáo.', 'Meets automated period readiness rule.')],
    ['warning', l.t('Cần rà soát, bổ sung chứng từ hoặc giải trình trước khi ký duyệt.', 'Requires review, evidence or explanation before sign-off.')],
    ['blocker', l.t('Thiếu điều kiện bắt buộc; không sử dụng báo cáo ra bên ngoài.', 'Mandatory prerequisite missing; do not issue externally.')],
    ['info', l.t('Thông tin tham chiếu hoặc phạm vi xác minh cần lưu ý.', 'Advisory reference or verification status note.')]
  ];
  const legendH = 22 + legendItems.length * 18 + 8;

  if (doc.y + vBoxH + legendH + 16 <= CONTENT_BOTTOM) {
    const vy = doc.y;
    doc.roundedRect(M, vy, CW, vBoxH, 5).fillAndStroke(verdictTone.tile, verdictTone.tileBorder);
    doc.rect(M, vy + 3, 3, vBoxH - 6).fill(verdictTone.bar);
    doc.font(FB).fontSize(8.2).fillColor(verdictTone.fg).text(verdictHeading, M + 12, vy + 8, { width: CW - 24 });
    doc.font(F).fontSize(8.2).fillColor(T.para).text(verdictBody, M + 12, vy + 21, { width: CW - 24 });
    doc.y = vy + vBoxH + 12;

    const ly = doc.y;
    doc.roundedRect(M, ly, CW, legendH, 5).fillAndStroke(T.card, T.border);
    doc.font(FB).fontSize(7.4).fillColor(T.eyebrow).text(l.t('QUY ƯỚC MỨC ĐÁNH GIÁ TRƯỚC PHÁT HÀNH', 'PRE-ISSUE CHECK LEVEL DEFINITIONS'), M + 12, ly + 8, { characterSpacing: 0.7, lineBreak: false });
    let ry = ly + 23;
    for (const [lv, desc] of legendItems) {
      l.statusPill(lv, M + 12, ry, LEVEL_LABEL[lv]);
      doc.font(F).fontSize(7.8).fillColor(T.para).text(desc, M + 76, ry + 1.5, { width: CW - 88, lineBreak: false, ellipsis: true });
      ry += 18;
    }
    doc.y = ly + legendH + 8;
  }
}

/** Không ngắt dòng giữa "Scope" và số, hay quanh dấu "+" (vd. "(Scope 1 + 2)" luôn đi liền). */
function keepTogether(label) {
  return String(label).replace(/Scope (\d)/g, 'Scope\u00A0$1').replace(/ \+ /g, '\u00A0+\u00A0');
}

// ── Mục 4: Số liệu chính (Bức tranh chung + Thẻ KPI) ─────────────────
function summaryPage(l, snapshot, assessment) {
  const { doc } = l;
  l.pageTitle(l.t('Số liệu chính', 'Key figures'), { reserve: 90 });
  l.h2(l.t('Bức tranh chung', UI_EN.bigPictureTitle), { reserve: 60 });
  const items = assessment.summary.length
    ? assessment.summary
    : [{ statement: l.t('Chưa có nhận định tự động. Xem các chỉ số bên dưới và file XLSX.', 'No automated findings yet. See key indicators below and the XLSX workbook.'), status: 'missing', refs: [] }];
  const textX = M + 72;
  const refW = 86;
  const textW = CW - 72 - refW - 10;
  items.forEach((s, i) => {
    const refs = (s.refs || []).slice(0, 4).join(', ');
    doc.font(F).fontSize(10);
    const textH = doc.heightOfString(s.statement, { width: textW });
    const refH = refs ? doc.font(FB).fontSize(7.5).heightOfString(refs, { width: refW - 10 }) + 6 : 0;
    const h = Math.max(16, textH, refH);
    l.ensure(h + 14);
    const y = doc.y;
    l.chip(s.status, M, y + 1);
    doc.font(F).fontSize(10).fillColor(C.body).text(s.statement, textX, y, { width: textW });
    if (refs) l.refBadge(refs, M + CW, y + 1, refW);
    doc.y = y + h + 6;
    if (i < items.length - 1) l.rule(doc.y);
    doc.y += 7;
  });
  doc.y += 6;

  l.h2(l.t('Chỉ số chính', UI_EN.kpisTitle), { reserve: 108 });
  const perRow = 3;
  const gap = 9;
  const cw = (CW - gap * (perRow - 1)) / perRow;
  const ch = 96;
  snapshot.kpis.forEach((k, i) => {
    const col = i % perRow;
    if (col === 0) l.ensure(ch + gap);
    const y = col === 0 ? doc.y : doc.y - ch - gap;
    const x = M + col * (cw + gap);
    const s = l.statusMeta(k.status);
    const primary = i === 0;
    if (primary) {
      doc.roundedRect(x, y, cw, ch, 6).fill(C.green);
    } else {
      doc.roundedRect(x, y, cw, ch, 6).fillAndStroke('#FFFFFF', C.cardBorder);
      doc.save();
      doc.roundedRect(x, y, cw, ch, 6).clip();
      doc.rect(x, y, cw, 2.5).fill(s.bar);
      doc.restore();
    }
    doc.font(FB).fontSize(9).fillColor(primary ? C.onGreen : C.title).text(keepTogether(k.label), x + 12, y + 10, { width: cw - 24, height: 24, ellipsis: true });
    const value = l.fmt(k.value, k.digits);
    doc.font(FB).fontSize(20.5);
    const vw = doc.widthOfString(value);
    doc.fillColor(primary ? '#FFFFFF' : C.body).text(value, x + 12, y + 36, { lineBreak: false });
    doc.font(F).fontSize(9.5);
    const unit = k.unit || '';
    const unitFits = vw + 6 + doc.widthOfString(unit) <= cw - 24;
    if (unitFits && unit) doc.fillColor(primary ? C.onGreen : C.title).text(unit, x + 12 + vw + 5, y + 44.5, { lineBreak: false });
    if (primary) {
      doc.moveTo(x + 12, y + 61).lineTo(x + cw - 12, y + 61).lineWidth(0.5).strokeColor('#2E6F4E').stroke();
      doc.lineWidth(0.75);
    }
    const ct = changeText(k, l.locale);
    const line = [unitFits ? null : unit, ct, s.label].filter(Boolean).join(' · ');
    doc.font(FB).fontSize(9).fillColor(primary ? '#FFFFFF' : s.color).text(line, x + 12, y + 65, { width: cw - 24, height: 24, ellipsis: true });
    doc.x = M;
    doc.y = y + ch + gap;
  });
  doc.y += 4;
}

// ── Mục 5: Số liệu & biểu đồ chuyên biệt của từng báo cáo ────────────
function specialBlock(l, snapshot) {
  const sp = snapshot.special || {};
  const code = snapshot.meta.code;
  if (code === 'BC-01') {
    l.pageTitle('Diễn biến phát thải', { reserve: 245 });
    l.h2('Phát thải 12 tháng (tCO₂e)', { reserve: 205 });
    l.vbars(sp.trend || [], { unit: 'tCO₂e' });
    l.h2('5 nguồn phát thải lớn nhất kỳ này', { reserve: 80 });
    l.hbars(sp.topSources || [], { unit: 'tCO₂e', maxItems: 5 });
    l.h2('Cường độ phát thải', { reserve: 75 });
    l.table([
      { key: 'item', label: 'Chỉ tiêu', width: 3 }, { key: 'unit', label: 'Đơn vị', width: 2.4 },
      { key: 'current', label: 'Kỳ này', width: 1.6, align: 'right', format: (v) => fmt(v, 4) },
      { key: 'previous', label: 'Kỳ trước', width: 1.6, align: 'right', format: (v) => fmt(v, 4) },
      { key: 'changePct', label: 'Thay đổi', width: 1.3, align: 'right', format: (v) => (v === null || v === undefined ? '—' : `${fmt(v, 1)}%`) }
    ], sp.intensity || []);
  } else if (code === 'BC-02') {
    l.pageTitle('Bảng kiểm Mẫu 06', { reserve: 100 });
    l.para('Bảng kiểm nội bộ các nhóm nội dung cần có để lập Mẫu 06. Bản in Mẫu 06 xuất riêng ở trang Kiểm kê Việt Nam.', { color: C.text2, size: 9.2, after: 8 });
    const color = (v) => (v === 'Đủ' ? STATUS.ok.color : (v === 'Thiếu' ? STATUS.risk.color : STATUS.watch.color));
    l.table([
      { key: 'item', label: 'Nhóm nội dung', width: 3.2 }, { key: 'status', label: 'Trạng thái', width: 1.3, bold: true, color },
      { key: 'note', label: 'Ghi chú', width: 4 }
    ], sp.checklist || []);
    l.h2('Phát thải theo nguồn', { reserve: 75 });
    l.table([
      { key: 'sourceReference', label: 'Mã nguồn', width: 1.6 }, { key: 'description', label: 'Mô tả', width: 3 },
      { key: 'scope', label: 'Phạm vi', width: 1.1 }, { key: 'tco2e', label: 'tCO₂e', width: 1.3, align: 'right', format: (v) => fmt(v, 2) },
      { key: 'evidence', label: 'Chứng từ', width: 1.4 }
    ], sp.sources || []);
  } else if (code === 'BC-04') {
    if ((sp.ranking || []).length) {
      l.pageTitle('Xếp hạng sản phẩm', { reserve: 100 });
      l.hbars(sp.ranking.map((r) => ({ label: `${r.sku} · ${r.name}`, value: r.perKg })), { unit: 'kgCO₂e/kg', maxItems: 8 });
      l.table([
        { key: 'sku', label: 'SKU', width: 1.4 }, { key: 'name', label: 'Sản phẩm', width: 2.8 },
        { key: 'totalKg', label: 'kgCO₂e/sp', width: 1.4, align: 'right', format: (v) => fmt(v, 2) },
        { key: 'perKg', label: 'kgCO₂e/kg', width: 1.4, align: 'right', format: (v) => fmt(v, 2) },
        { key: 'largestStage', label: 'Giai đoạn lớn nhất', width: 2 }
      ], sp.ranking);
    } else {
      l.pageTitle('Phát thải theo giai đoạn', { reserve: 100 });
      l.hbars(sp.stages || [], { unit: 'kgCO₂e/sp' });
      l.h2('Nguyên liệu đóng góp lớn nhất (ước tính theo tỷ lệ khối lượng)', { reserve: 75 });
      l.table([
        { key: 'material', label: 'Nguyên liệu', width: 2.6 }, { key: 'percentage', label: 'Tỷ lệ', width: 1.2, align: 'right', format: (v) => `${fmt(v, 1)}%` },
        { key: 'origin', label: 'Xuất xứ', width: 1.6 }, { key: 'estimatedKgco2e', label: 'kgCO₂e/sp', width: 1.6, align: 'right', format: (v) => fmt(v, 3) }
      ], sp.topMaterials || []);
    }
  } else if (code === 'BC-03') {
    const { doc } = l;
    l.pageTitle('Phát thải theo Scope', { reserve: 110 });
    l.hbars(sp.scopeBars || [], { unit: 'tCO₂e', maxItems: 4 });
    l.h2('So với năm cơ sở', { reserve: 80 });
    l.table([
      { key: 'item', label: 'Chỉ tiêu', width: 3 },
      { key: 'value', label: 'Giá trị', width: 1.3, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 1)) },
      { key: 'unit', label: 'Đơn vị', width: 0.9 }, { key: 'note', label: 'Ghi chú', width: 3.6 }
    ], sp.baseYear || []);
    l.h2('Phát thải sinh học, loại bỏ và bù trừ — báo cáo tách riêng, không trừ vào tổng', { reserve: 80 });
    l.table([
      { key: 'item', label: 'Khoản mục', width: 3.2 },
      { key: 'tco2e', label: 'tCO₂e', width: 1.3, align: 'right', format: (v) => fmt(v, 2) },
      { key: 'note', label: 'Cách trình bày', width: 4 }
    ], sp.separate || []);
    doc.y += 2;
  } else if (code === 'BC-05') {
    l.pageTitle('Vận chuyển theo chặng', { reserve: 100 });
    if ((sp.legs || []).length) l.hbars(sp.legs, { unit: 'kgCO₂e', maxItems: 8 });
    else l.para('Chưa có chặng vận chuyển nào được ghi cho lô này.', { color: C.text2 });
    l.h2('Sản xuất và vận chuyển (tCO₂e)', { reserve: 65 });
    l.hbars(sp.split || [], { unit: 'tCO₂e', maxItems: 2 });
    l.h2('Phân bổ theo sản phẩm', { reserve: 75 });
    l.table([
      { key: 'sku', label: 'Mã SP', width: 1.25 }, { key: 'name', label: 'Sản phẩm', width: 2.05 },
      { key: 'quantity', label: 'Số lượng', width: 1.0, align: 'right', format: (v) => fmt(v, 0) },
      { key: 'productionKg', label: 'Sản xuất (kgCO₂e)', width: 1.55, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 1)) },
      { key: 'transportKg', label: 'Vận chuyển (kgCO₂e)', width: 1.6, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 1)) },
      { key: 'perUnitKg', label: 'Mỗi SP (kgCO₂e)', width: 1.45, align: 'right', format: (v) => (v === null || v === undefined ? '—' : fmt(v, 2)) }
    ], sp.products || []);
  } else if (code === 'BC-10') {
    l.pageTitle('Độ phủ bằng chứng theo giai đoạn', { reserve: 110 });
    l.hbars((sp.stageCoverage || []).map((st) => ({ label: `${st.stage} (${st.covered}/${st.terms} mục tính)`, value: st.pct })), { unit: '%', maxItems: 6 });
    l.para('Tỷ lệ mục tính đã có chứng từ hoạt động và chứng từ hệ số (ghi kỳ, gắn đúng mục).', { color: C.muted, size: 8.8, after: 8 });
    l.h2('Bên nhận thường hỏi — gói đã có câu trả lời chưa?', { reserve: 80 });
    const color = (v) => (v === 'Đủ' ? STATUS.ok.color : (v === 'Thiếu' ? STATUS.risk.color : STATUS.watch.color));
    l.table([
      { key: 'request', label: 'Bên nhận cần', width: 3 }, { key: 'status', label: 'Trạng thái', width: 1.3, bold: true, color },
      { key: 'note', label: 'Ghi chú', width: 4.2 }
    ], sp.requests || []);
  } else if (code === 'BC-06') {
    l.pageTitle('Phát thải lũy kế so với hạn ngạch', { reserve: 245 });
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
      l.h2('Sáng kiến tính vào vị thế', { reserve: 75 });
      l.table([
        { key: 'initiative', label: 'Mã', width: 0.9 }, { key: 'title', label: 'Sáng kiến', width: 3.4 }, { key: 'status', label: 'Trạng thái', width: 1.6 },
        { key: 'reduction', label: 'Giảm dự kiến (tCO₂e)', width: 1.7, align: 'right', format: dash }
      ], sp.scenarios);
    }
  } else if (code === 'BC-07') {
    l.pageTitle('Lộ trình giảm phát thải', { reserve: 100 });
    l.hbars(sp.pathway || [], { unit: 'tCO₂e', maxItems: 3 });
    l.para('Phát thải cơ sở và sau giảm của các kịch bản "theo kế hoạch"; mức mục tiêu = phát thải cơ sở trừ tổng mục tiêu giảm.', { color: C.muted, size: 8.8, after: 8 });
    l.h2('Tiến độ sáng kiến', { reserve: 75 });
    const dash = (v) => (v === null || v === undefined ? '—' : fmt(v, 1));
    l.table([
      { key: 'reference', label: 'Mã', width: 1.15 }, { key: 'title', label: 'Sáng kiến', width: 2.7 }, { key: 'status', label: 'Trạng thái', width: 1.45 },
      { key: 'end', label: 'Kết thúc', width: 1.6 }, { key: 'target', label: 'Mục tiêu', width: 1.05, align: 'right', format: dash },
      { key: 'planned', label: 'Dự kiến', width: 1.0, align: 'right', format: dash }, { key: 'achieved', label: 'Có bằng chứng', width: 1.15, align: 'right', format: dash },
      { key: 'late', label: 'Tiến độ', width: 1.1, bold: true, color: (v) => (v ? STATUS.risk.color : C.body) }
    ], sp.initiatives || []);
    l.para('Đơn vị: tCO₂e.', { color: C.muted, size: 8.8 });
  } else if (code === 'BC-13') {
    l.pageTitle('Đối chiếu chéo chứng từ', { reserve: 95 });
    const dash = (v) => (v === null || v === undefined ? '—' : fmt(v, 0));
    const light = (v) => (v === 'Khớp' ? STATUS.ok.color : (v === 'Lệch' ? STATUS.risk.color : STATUS.watch.color));
    l.table([
      { key: 'indicator', label: 'Chỉ tiêu', width: 2.2 }, { key: 'a', label: 'Dòng hàng / hóa đơn', width: 1.6, align: 'right', format: dash },
      { key: 'b', label: 'Phiếu đóng gói / trị giá HQ', width: 1.8, align: 'right', format: dash }, { key: 'c', label: 'Vận đơn', width: 1.2, align: 'right', format: dash },
      { key: 'status', label: 'Kết quả', width: 1.4, bold: true, color: light }
    ], sp.checks || []);
    const notes = (sp.checks || []).filter((r) => r.note);
    for (const r of notes) l.bullet(`${r.indicator}: ${r.note}`);
    l.h2('Danh mục chứng từ', { reserve: 75 });
    l.table([
      { key: 'document', label: 'Chứng từ', width: 3.2 }, { key: 'required', label: 'Yêu cầu', width: 1.1 },
      { key: 'status', label: 'Trạng thái', width: 1.9, bold: true, color: (v) => (v === 'Đã phát hành' || v === 'Đã nhận' ? STATUS.ok.color : (v === 'Chưa tạo' || v === 'Chưa có' ? STATUS.risk.color : STATUS.watch.color)) },
      { key: 'review', label: 'Duyệt gần nhất', width: 1.4 }
    ], sp.documents || []);
  } else if (code === 'BC-14') {
    l.pageTitle('Ma trận yêu cầu', { reserve: 100 });
    l.para('Kết quả sàng lọc tự động, không phải kết luận pháp lý: mỗi yêu cầu cần chuyên gia xác nhận trước khi dùng.', { color: C.muted, size: 8.8 });
    l.doc.y += 4;
    const decisionColor = (v) => (v === 'Cần chuyên gia xác nhận' ? STATUS.risk.color : (v === 'Có khả năng áp dụng' ? STATUS.watch.color : C.muted));
    l.table([
      { key: 'requirement', label: 'Yêu cầu', width: 2.6 }, { key: 'decision', label: 'Khả năng áp dụng', width: 1.9, bold: true, color: decisionColor },
      { key: 'risk', label: 'Mức ảnh hưởng', width: 1.1 }, { key: 'evidence', label: 'Chứng cứ cần có', width: 3.2 }
    ], sp.requirements || []);
    l.h2('Trạng thái hồ sơ', { reserve: 75 });
    const docColor = (v) => (/^(Chưa có|Hết hạn|Bị từ chối)/.test(v) ? STATUS.risk.color : (/^Sắp hết hạn/.test(v) ? STATUS.watch.color : STATUS.ok.color));
    l.table([
      { key: 'document', label: 'Hồ sơ', width: 3.3 }, { key: 'required', label: 'Mức yêu cầu', width: 1.1 },
      { key: 'status', label: 'Trạng thái', width: 2.8, bold: true, color: docColor }, { key: 'validTo', label: 'Hiệu lực đến', width: 1.3 }
    ], sp.matrix || []);
    if ((sp.claims || []).length) {
      l.h2('Tuyên bố môi trường', { reserve: 75 });
      const claimColor = (v) => (/^Bị chặn|^Thiếu/.test(v) ? STATUS.risk.color : (/^Sẵn sàng/.test(v) ? STATUS.ok.color : STATUS.watch.color));
      l.table([
        { key: 'reference', label: 'Mã', width: 0.9 }, { key: 'text', label: 'Nội dung tuyên bố', width: 3.8 },
        { key: 'status', label: 'Trạng thái', width: 2.8, bold: true, color: claimColor }, { key: 'evidenceCount', label: 'Bằng chứng', width: 1.0, align: 'right' }
      ], sp.claims);
    }
  } else if (code === 'BC-08') {
    l.pageTitle('Sàng lọc phạm vi', { reserve: 100 });
    l.table([
      { key: 'item', label: 'Nội dung', width: 2.4 },
      { key: 'value', label: 'Kết quả', width: 5.6, bold: true, color: (v) => (v === sp.scopeLabel ? (sp.scopeLevel === 'heading' ? STATUS.ok.color : STATUS.watch.color) : C.body) }
    ], sp.screening || []);
    if (sp.scopeLevel === 'prefix') l.para('Mã chỉ khớp tiền tố: chưa khẳng định hàng thuộc phạm vi CBAM cho tới khi hải quan / pháp lý xác nhận.', { color: C.muted, size: 8.8 });
    l.h2('Phát thải nội hàm trên mỗi tấn', { reserve: 80 });
    const t3 = (v) => fmt(v, 3);
    l.table([
      { key: 'component', label: 'Thành phần', width: 3.4, bold: true },
      { key: 'tco2e', label: 'tCO₂e cả kỳ', width: 1.6, align: 'right', format: t3 },
      { key: 'perTonne', label: 'tCO₂e/tấn', width: 1.5, align: 'right', format: t3 },
      { key: 'sharePct', label: '% tổng nội hàm', width: 1.5, align: 'right', format: (v) => fmt(v, 1) }
    ], sp.emissions || []);
    l.para('Báo cáo không tính nghĩa vụ tài chính hay giá chứng chỉ CBAM.', { color: C.muted, size: 8.8 });
  } else if (code === 'BC-11') {
    l.pageTitle('Ma trận nhà cung cấp', { reserve: 100 });
    l.para('Hàng: mức phụ thuộc của sản xuất; cột: điểm carbon. Ngưỡng theo mô hình trọng số đã duyệt.', { color: C.muted, size: 8.8 });
    l.doc.y += 4;
    const cellColor = (strong) => (v) => (v ? (strong ? STATUS.risk.color : C.body) : C.muted);
    l.table([
      { key: 'dependency', label: '', width: 2.0, bold: true },
      { key: 'low', label: 'Carbon thấp', width: 2.2, color: cellColor(false) },
      { key: 'medium', label: 'Carbon trung bình', width: 2.2, color: cellColor(false) },
      { key: 'high', label: 'Carbon cao', width: 2.2, bold: true, color: cellColor(true) }
    ], sp.matrix || []);
    l.h2('Nhà cung cấp xếp theo điểm tổng', { reserve: 80 });
    const bandColor = (v) => (v === 'Cao' ? STATUS.risk.color : (v === 'Trung bình' ? STATUS.watch.color : STATUS.ok.color));
    l.table([
      { key: 'supplier', label: 'Nhà cung cấp', width: 2.4, bold: true }, { key: 'band', label: 'Mức ưu tiên', width: 1.3, bold: true, color: bandColor },
      { key: 'weightedScore', label: 'Điểm tổng', width: 1.0, align: 'right', format: (v) => fmt(v, 1) },
      { key: 'dependencyPct', label: '% sản xuất phụ thuộc', width: 1.4, align: 'right', format: (v) => fmt(v, 1) },
      { key: 'singleSource', label: 'Nguồn duy nhất', width: 1.1 }, { key: 'hazards', label: 'Hiểm họa khí hậu', width: 1.8 }
    ], sp.ranking || []);
  } else if (code === 'BC-12') {
    l.pageTitle('Bảng nhiệt địa điểm × hiểm họa', { reserve: 100 });
    l.para('Sàng lọc ban đầu — cần chuyên gia rà soát. Ô "—" là hiểm họa chưa được đánh giá tại địa điểm đó.', { color: C.muted, size: 8.8 });
    l.doc.y += 4;
    const bandColor = (v) => (v === 'Cao' ? STATUS.risk.color : (v === 'Trung bình' ? STATUS.watch.color : (v === 'Thấp' ? STATUS.ok.color : C.muted)));
    l.table([
      { key: 'location', label: 'Địa điểm', width: 3.0, bold: true }, { key: 'kind', label: 'Loại', width: 1.3 },
      { key: 'heat', label: 'Nắng nóng', width: 1.3, bold: true, color: bandColor }, { key: 'drought', label: 'Hạn hán', width: 1.3, bold: true, color: bandColor },
      { key: 'extreme_rainfall', label: 'Mưa cực đoan', width: 1.4, bold: true, color: bandColor }
    ], sp.heatmap || []);
    l.h2('Danh sách ưu tiên', { reserve: 80 });
    l.table([
      { key: 'rank', label: '#', width: 0.5, align: 'right' }, { key: 'location', label: 'Địa điểm', width: 3.0, bold: true },
      { key: 'hazard', label: 'Hiểm họa nặng nhất', width: 1.5 }, { key: 'band', label: 'Mức', width: 1.1, bold: true, color: bandColor },
      { key: 'score', label: 'Phơi nhiễm × tổn thương', width: 1.4, align: 'right' }, { key: 'dependencyPct', label: '% sản xuất phụ thuộc', width: 1.3, align: 'right', format: (v) => fmt(v, 1) }
    ], sp.priority || []);
  } else if (code === 'BC-15') {
    l.pageTitle('Dòng thời gian mất dữ liệu', { reserve: 110 });
    l.para('Xanh: thời gian thiết bị còn hiệu lực trong kỳ. Đỏ: không có gói dữ liệu nào — thiếu số đo, không coi là tiêu thụ bằng 0. Xám: trước khi đăng ký hoặc sau khi thu hồi.', { color: C.muted, size: 8.8 });
    l.doc.y += 4;
    l.timeline(sp.timeline || []);
    if ((sp.gapsTop || []).length) {
      l.h2('Khoảng mất dữ liệu dài nhất', { reserve: 80 });
      l.table([
        { key: 'device', label: 'Thiết bị', width: 0.9, bold: true }, { key: 'point', label: 'Điểm đo', width: 2.7 },
        { key: 'from', label: 'Từ', width: 1.7 }, { key: 'to', label: 'Đến', width: 1.7 }, { key: 'hours', label: 'Số giờ', width: 0.9, align: 'right', format: (v) => fmt(v, 1) }
      ], sp.gapsTop);
    }
  } else if (code === 'BC-09') {
    const { doc } = l;
    l.pageTitle('Mức sẵn sàng dữ liệu', { reserve: 100 });
    const pct = Math.max(0, Math.min(100, Number(sp.readinessPct) || 0));
    const y = doc.y + 2;
    const tone = pct >= 80 ? STATUS.ok : (pct >= 50 ? STATUS.watch : STATUS.risk);
    doc.roundedRect(M, y, CW, 20, 10).fill('#E8EDEA');
    doc.roundedRect(M, y, Math.max(30, (CW * pct) / 100), 20, 10).fill(tone.color);
    doc.font(FB).fontSize(9.5).fillColor('#FFFFFF').text(`${fmt(pct, 1)}%`, M + 10, y + 5, { lineBreak: false });
    doc.y = y + 30;
    l.para('Tỷ lệ khoảng trống đã được xác nhận trên tổng số khoảng trống của mục đích kiểm tra.', { color: C.muted, size: 8.8 });
    doc.y += 6;
    l.h2('Việc cần làm theo người phụ trách', { reserve: 80 });
    l.table([
      { key: 'owner', label: 'Người phụ trách', width: 2 }, { key: 'open', label: 'Còn mở', width: 0.9, align: 'right' },
      { key: 'overdue', label: 'Quá hạn', width: 0.9, align: 'right', color: (v) => (v ? STATUS.risk.color : C.body) },
      { key: 'items', label: 'Nội dung', width: 5, format: (v) => (v || []).join('; ') }
    ], sp.owners || []);
  }
}

// ── Mục 6: Phân tích trọng tâm & phát hiện chính (Executive Cards) ──
function qaBlock(l, definition, assessment) {
  const { doc } = l;
  l.pageTitle(l.t('Phân tích trọng tâm & phát hiện chính', 'Key analysis & findings'), { reserve: 120 });
  const actionPrefix = l.t('Khuyến nghị:', 'Recommendation:');
  assessment.answers.forEach((a, index) => {
    const question = a.question || definition.questions.find((q) => q.id === a.question_id)?.text || a.question_id;
    const heading = analysisHeading(a.question_id, question, l.locale);
    const numTag = String(index + 1).padStart(2, '0');
    const st = l.statusMeta(a.status);
    const cleanedActions = (a.actions || []).map((act) => cleanActionText(act));
    const actionsText = cleanedActions.map((act) => `${actionPrefix} ${act}`).join('\n');

    doc.font(FB).fontSize(8);
    const chipW = doc.widthOfString(st.label) + 16;
    const headW = CW - 28 - chipW - 8;
    const headH = doc.font(FB).fontSize(11).heightOfString(heading, { width: headW });
    const scopeW = CW - 92;
    const scopeH = doc.font(F).fontSize(8).heightOfString(question, { width: scopeW });
    const muted = a.removed || a.unanswered;
    const bodyX = M + 12;
    const bodyW = CW - 12;
    const conclusionH = doc.font(muted ? F : FB).fontSize(10.25).heightOfString(a.conclusion || '', { width: bodyW }) + 6;
    const evidenceH = (a.evidence || []).reduce((t, e) => t + Math.max(14, doc.font(F).fontSize(9.2).heightOfString(e.text, { width: bodyW - 98 })) + 5, 0);
    const actionsH = actionsText ? doc.font(F).fontSize(9).heightOfString(actionsText, { width: bodyW - 22 }) + 18 : 0;
    const whole = Math.max(18, headH) + 3 + scopeH + 8 + conclusionH + evidenceH + actionsH + 14;
    l.ensure(whole <= CONTENT_BOTTOM - CONTENT_TOP ? whole : Math.max(18, headH) + scopeH + 96);

    // Hàng tiêu đề phân tích: số thứ tự (01..) + tiêu đề chuyên môn + nhãn trạng thái bên phải.
    const topY = doc.y;
    doc.roundedRect(M, topY + 0.5, 21, 15, 3.5).fill(T.band);
    doc.font(FB).fontSize(8).fillColor('#FFFFFF').text(numTag, M, topY + 3.8, { width: 21, align: 'center', lineBreak: false });
    doc.font(FB).fontSize(11).fillColor(T.h2).text(heading, M + 27, topY, { width: headW });
    l.chip(a.status, M + CW - chipW + 2, topY + 0.5);
    doc.y = topY + Math.max(17, headH) + 3;

    // Hàng tiêu chí kiểm tra (chữ mờ) + độ tin cậy bên phải.
    const sy = doc.y;
    doc.font(F).fontSize(8).fillColor(T.muted).text(question, M + 27, sy, { width: scopeW - 27 });
    doc.font(F).fontSize(7.6).fillColor(T.muted).text(
      `${l.t('Độ tin cậy:', UI_EN.confidencePrefix)} ${l.levelLabel(a.confidence || 'low')}`,
      M + CW - 88, sy, { width: 88, align: 'right', lineBreak: false }
    );
    doc.y = sy + Math.max(11, scopeH) + 7;

    // Khối nội dung kết luận & bằng chứng kèm vạch dọc màu theo trạng thái bên trái.
    const contentStartY = doc.y;
    doc.font(muted ? F : FB).fontSize(10.25).fillColor(muted ? C.muted : C.body).text(a.conclusion || '', bodyX, doc.y, { width: bodyW });
    doc.y += 5;

    for (const e of a.evidence || []) {
      doc.font(F).fontSize(9.2);
      const eh = doc.heightOfString(e.text, { width: bodyW - 96 });
      const rh = e.ref ? doc.font(FB).fontSize(7.5).heightOfString(e.ref, { width: 76 }) + 6 : 0;
      const rowH = Math.max(14, eh, rh);
      l.ensure(rowH + 5);
      const ey = doc.y;
      doc.rect(bodyX + 1, ey + 4.5, 3, 3).fill(C.green);
      doc.font(F).fontSize(9.2).fillColor(T.para).text(e.text, bodyX + 10, ey, { width: bodyW - 104 });
      if (e.ref) l.refBadge(e.ref, M + CW, ey, 84);
      doc.y = ey + rowH + 4;
    }

    const contentEndY = doc.y - 2;
    if (contentEndY > contentStartY) {
      doc.rect(M + 2, contentStartY, 2.5, contentEndY - contentStartY).fill(st.bar);
    }

    if (cleanedActions.length) {
      doc.font(F).fontSize(9);
      const ah = doc.heightOfString(actionsText, { width: bodyW - 22 });
      l.ensure(ah + 20);
      const by = doc.y + 4;
      doc.roundedRect(bodyX, by, bodyW, ah + 14, 4).fill('#F4F8F2');
      doc.rect(bodyX, by + 2, 2.2, ah + 10).fill(T.eyebrow);
      doc.font(F).fontSize(9).fillColor(C.body).text(actionsText, bodyX + 10, by + 7, { width: bodyW - 20 });
      doc.y = by + ah + 14;
    }

    doc.x = M;
    doc.y += 10;
    if (index < assessment.answers.length - 1) {
      l.rule(doc.y);
      doc.y += 12;
    }
  });
}

// ── Mục 7: Kế hoạch hành động ưu tiên ────────────────────────────────
function recommendationsBlock(l, assessment) {
  const { doc } = l;
  l.pageTitle(l.t('Kế hoạch hành động ưu tiên', 'Priority action plan'), { reserve: 100 });
  const recs = assessment.recommendations;
  if (!recs.length) {
    l.para(l.t('Chưa có khuyến nghị tự động. Xem phần khuyến nghị trong từng mục phân tích.', 'No automated recommendations yet. See recommendations within each analytical finding.'), { color: C.muted });
    return;
  }
  l.para(l.t(
    'Các hành động cải thiện được xếp hạng theo mức độ tác động và nguồn lực thực hiện, gắn mã truy vết trực tiếp với file Excel đi kèm.',
    'Improvement actions prioritized by impact and implementation effort, cross-referenced directly to the companion Excel workbook.'
  ), { size: 9.4, color: C.text2, after: 10 });

  recs.forEach((r, i) => {
    const innerX = M + 48;
    const innerW = CW - 48 - 14;
    doc.font(FB).fontSize(11);
    const th = doc.heightOfString(r.title, { width: innerW });
    doc.font(F).fontSize(9.2);
    const wh = r.why ? doc.heightOfString(r.why, { width: innerW }) : 0;
    const cardH = 12 + th + 4 + (wh ? wh + 6 : 0) + 15 + 12;
    l.ensure(cardH + 9);
    const y = doc.y;
    doc.roundedRect(M, y, CW, cardH, 6).fillAndStroke('#FFFFFF', C.cardBorder);
    doc.save();
    doc.roundedRect(M, y, CW, cardH, 6).clip();
    doc.rect(M, y, 3.2, cardH).fill(r.impact === 'high' ? LEVEL_STYLE.blocker.bar : T.brand);
    doc.restore();
    doc.circle(M + 26, y + 24, 11.5).fill(NUMBER_COLORS[i % NUMBER_COLORS.length]);
    doc.font(FB).fontSize(10.5).fillColor('#FFFFFF').text(String(i + 1), M + 14.5, y + 18.2, { width: 23, align: 'center', lineBreak: false });
    doc.font(FB).fontSize(11).fillColor(C.body).text(r.title, innerX, y + 12, { width: innerW });
    let cy = y + 12 + th + 4;
    if (wh) {
      doc.font(F).fontSize(9.2).fillColor(C.text2).text(r.why, innerX, cy, { width: innerW });
      cy += wh + 6;
    }
    let cx = innerX;
    const chips = [
      { text: `${l.t('Tác động:', UI_EN.impactLabel)} ${l.levelLabel(r.impact)}`, strong: r.impact === 'high' },
      { text: `${l.t('Công sức:', UI_EN.effortLabel)} ${l.levelLabel(r.effort)}` },
      { text: l.horizonLabel(r.horizon) }
    ];
    for (const c of chips) {
      doc.font(c.strong ? FB : F).fontSize(8.4);
      const w = doc.widthOfString(c.text) + 12;
      doc.roundedRect(cx, cy, w, 14.5, 3).fill(c.strong ? '#E6F2EC' : '#F1F4F0');
      doc.fillColor(c.strong ? C.green : C.text2).text(c.text, cx + 6, cy + 3, { lineBreak: false });
      cx += w + 5;
    }
    const refs = (r.refs || []).join(' · ');
    if (refs && cx < innerX + innerW - 44) {
      l.refBadge(refs, M + CW - 10, cy + 0.5, Math.min(86, innerX + innerW - cx - 6));
    }
    doc.x = M;
    doc.y = y + cardH + 8;
  });
  priorityMatrix(l, recs);
}

/** Ma trận tác động × công sức: hàng trên = tác động cao, cột trái = ít công sức. */
function priorityMatrix(l, recs) {
  const { doc } = l;
  const cellH = 62;
  l.ensure(2 * cellH + 54);
  doc.y += 8;
  const y = doc.y;
  const textW = 178;
  doc.font(FB).fontSize(11).fillColor(C.green).text(l.t('Thứ tự ưu tiên triển khai', UI_EN.priorityMatrixTitle), M, y, { width: textW });
  doc.font(F).fontSize(9.2).fillColor(C.text2).text(l.t('Ưu tiên thực hiện trước các việc tác động cao, ít công sức (ô trên bên trái). Số trong vòng tròn tương ứng thứ tự kế hoạch ở trên.', UI_EN.priorityMatrixNote), M, doc.y + 5, { width: textW });
  const gx = M + textW + 22;
  const labelW = 58;
  const cellW = (M + CW - gx - labelW - 6) / 2;
  const fills = [['#E8F4EC', '#F7FAF5'], ['#F7FAF5', '#FAFBFA']];
  const quadHints = l.en
    ? [['Quick wins', 'Major projects'], ['Fill-ins', 'Monitor']]
    : [['Làm ngay', 'Lập kế hoạch'], ['Bổ sung nhanh', 'Theo dõi']];
  const rows = l.en ? [UI_EN.highImpact, UI_EN.medLowImpact] : ['Tác động cao', 'Tác động vừa / thấp'];
  rows.forEach((label, r) => {
    const ry = y + r * (cellH + 4);
    doc.font(FB).fontSize(8.5).fillColor(C.title).text(label, gx, ry + cellH / 2 - 10, { width: labelW - 4 });
    [0, 1].forEach((c) => {
      const cx = gx + labelW + c * (cellW + 4);
      doc.roundedRect(cx, ry, cellW, cellH, 5).fillAndStroke(fills[r][c], T.border);
      doc.font(F).fontSize(6.6).fillColor(T.muted).text(quadHints[r][c], cx + 6, ry + 5, { lineBreak: false });
      const inCell = recs.map((rec, i) => ({ rec, i })).filter(({ rec }) => (rec.impact === 'high' ? 0 : 1) === r && (rec.effort === 'low' ? 0 : 1) === c);
      const shown = inCell.slice(0, 5);
      const startX = cx + cellW / 2 - (shown.length * 25 - 4) / 2;
      shown.forEach(({ i }, k) => {
        const dx = startX + k * 25 + 10.5;
        doc.circle(dx, ry + cellH / 2 + 4, 10.5).fill(NUMBER_COLORS[i % NUMBER_COLORS.length]);
        doc.font(FB).fontSize(9.2).fillColor('#FFFFFF').text(String(i + 1), dx - 10.5, ry + cellH / 2 - 1, { width: 21, align: 'center', lineBreak: false });
      });
      if (inCell.length > shown.length) doc.font(F).fontSize(8.5).fillColor(C.title).text(`+${inCell.length - shown.length}`, cx + cellW - 22, ry + cellH - 14, { lineBreak: false });
    });
  });
  const ly = y + 2 * cellH + 8;
  (l.en ? [UI_EN.lowEffort, UI_EN.moreEffort] : ['Ít công sức', 'Nhiều công sức hơn']).forEach((label, c) => {
    doc.font(FB).fontSize(8.5).fillColor(C.title).text(label, gx + labelW + c * (cellW + 4), ly, { width: cellW, align: 'center', lineBreak: false });
  });
  doc.x = M;
  doc.y = Math.max(doc.y, ly + 18);
}

// ── Mục 8: Chất lượng dữ liệu ────────────────────────────────────────
function qualityBlock(l, snapshot, assessment) {
  const { doc } = l;
  l.pageTitle(l.t('Chất lượng dữ liệu', 'Data quality'), { reserve: 115 });
  const { en, locale } = l;
  const q = snapshot.quality;
  const facts = [];
  if (q.l3PlusPct !== null && q.l3PlusPct !== undefined) facts.push(en ? `${fmt(q.l3PlusPct, 1, locale)}% at L3 or higher` : `${fmt(q.l3PlusPct, 1)}% dữ liệu đạt mức L3 trở lên`);
  if (q.evidencePct !== null && q.evidencePct !== undefined) facts.push(en ? `${fmt(q.evidencePct, 1, locale)}% with supporting evidence` : `${fmt(q.evidencePct, 1)}% số liệu có chứng từ`);
  if (q.verifiedPct !== null && q.verifiedPct !== undefined) facts.push(en ? `${fmt(q.verifiedPct, 1, locale)}% confirmed or approved` : `${fmt(q.verifiedPct, 1)}% đã xác nhận hoặc đã duyệt`);
  l.para(facts.length ? `${facts.join(', ')}.` : (en ? UI_EN.noQualityLine : 'Chưa có đánh giá chất lượng dữ liệu.'), { size: 10.5, bold: true, after: 10 });

  const tiles = [
    { label: en ? UI_EN.l3PlusLabel : 'Dữ liệu đạt mức L3 trở lên', v: q.l3PlusPct, color: C.green },
    { label: en ? UI_EN.evidenceLabel : 'Số liệu có chứng từ', v: q.evidencePct, color: C.olive },
    { label: en ? UI_EN.verifiedLabel : 'Đã xác nhận hoặc đã duyệt', v: q.verifiedPct, color: '#8A5A00' }
  ];
  const tw = (CW - 18) / 3;
  const th = 70;
  l.ensure(th + 12);
  const ty = doc.y;
  tiles.forEach((t, i) => {
    const x = M + i * (tw + 9);
    doc.roundedRect(x, ty, tw, th, 6).fillAndStroke('#FFFFFF', T.border);
    doc.save();
    doc.roundedRect(x, ty, tw, th, 6).clip();
    doc.rect(x, ty, tw, 2.2).fill(t.color);
    doc.restore();
    doc.font(F).fontSize(8.8).fillColor(C.title).text(t.label, x + 12, ty + 10, { width: tw - 24, lineBreak: false, ellipsis: true });
    doc.font(FB).fontSize(19).fillColor(C.body).text(t.v === null || t.v === undefined ? '—' : `${fmt(t.v, 1, locale)}%`, x + 12, ty + 26, { lineBreak: false });
    doc.roundedRect(x + 12, ty + 54, tw - 24, 4.5, 2).fill('#DCE6E0');
    const pct = Math.max(0, Math.min(100, Number(t.v) || 0));
    if (pct > 0) doc.roundedRect(x + 12, ty + 54, Math.max(4, ((tw - 24) * pct) / 100), 4.5, 2).fill(t.color);
  });
  doc.y = ty + th + 8;
  if (q.assessedItems) {
    l.para(en ? UI_EN.assessedLine(q.assessedItems, q.levels) : `Đã đánh giá ${q.assessedItems} nhóm dữ liệu: L1 ${q.levels.L1} · L2 ${q.levels.L2} · L3 ${q.levels.L3} · L4 ${q.levels.L4} · L5 ${q.levels.L5}.`, { size: 8.8, color: C.muted, after: 10 });
  }
  doc.y += 4;

  if (q.gaps.length) {
    l.h2(en ? UI_EN.gapsTitle : 'Khoảng trống cần bổ sung', { size: 10.8, reserve: 75 });
    const riskColor = (v) => (['Cao', 'High'].includes(v) ? STATUS.risk.color : (['Trung bình', 'Medium'].includes(v) ? STATUS.watch.color : C.body));
    const gh = en ? UI_EN.gapHeaders : { group: 'Khoảng trống', status: 'Trạng thái', risk: 'Ảnh hưởng', action: 'Việc cần làm', deadline: 'Hạn' };
    l.table([
      { key: 'group', label: gh.group, width: 3 }, { key: 'status', label: gh.status, width: 1.2 },
      { key: 'risk', label: gh.risk, width: 1.2, bold: true, color: riskColor },
      { key: 'action', label: gh.action, width: 3 },
      { key: 'deadline', label: gh.deadline, width: 1.3, align: 'right', format: (v) => (v ? fmtDay(v) : '—') }
    ], q.gaps, { maxRows: 10 });
  }
  if (assessment.cannot_answer.length) {
    l.h2(en ? 'Analytical items lacking input data' : 'Hạng mục thiếu dữ liệu đầu vào', { size: 10.5, reserve: 40 });
    for (const c of assessment.cannot_answer) l.bullet(`${c.question_id}: ${c.missing} ${c.how_to_fix}`.trim());
    doc.y += 6;
  }
  if (assessment.data_quality_notes.length) {
    l.h2(en ? UI_EN.qualityNotesTitle : 'Ghi chú về dữ liệu', { size: 10.5, reserve: 40 });
    for (const n of assessment.data_quality_notes) l.bullet(n);
    doc.y += 6;
  }
}

/** Khung tham chiếu lấy từ sheet PP của chính báo cáo để PDF luôn khớp XLSX. */
function referencesFor(definition, snapshot) {
  const pp = (snapshot?.sheets || []).find((s) => s.key === 'PP');
  const fromSheet = pp ? pp.rows.filter((r) => ['Khung tham chiếu', 'Reference framework'].includes(r.item)).map((r) => r.value).filter(Boolean) : [];
  return fromSheet.length ? fromSheet : (definition.references || []);
}

const REFERENCE_INFO = [
  ['Regulation (EU) 2023/956', 'https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A32023R0956'],
  ['Implementing Regulation (EU) 2023/1773', 'https://eur-lex.europa.eu/eli/reg_impl/2023/1773/oj'],
  ['GHG Protocol Corporate Standard', 'https://ghgprotocol.org/corporate-standard'],
  ['GHG Protocol Scope 2 Guidance', 'https://ghgprotocol.org/scope-2-guidance'],
  ['GHG Protocol Scope 3 Standard', 'https://ghgprotocol.org/corporate-value-chain-scope-3-standard'],
  ['GHG Protocol Product Standard', 'https://ghgprotocol.org/product-standard'],
  ['ISO 14064-1:2018', 'https://www.iso.org/standard/66453.html'],
  ['ISO 14067:2018', 'https://www.iso.org/standard/71206.html']
];

const REFERENCE_KIND = {
  legal: ['Văn bản pháp lý', 'Legal instrument'],
  iso: ['Tiêu chuẩn quốc tế', 'International standard'],
  guidance: ['Chuẩn mực / hướng dẫn', 'Standard / guidance'],
  data: ['Nguồn dữ liệu / phương pháp', 'Data source / method']
};

function referenceInfo(ref, locale = 'vi') {
  const text = String(ref);
  const key = /Regulation|Nghị định|Thông tư|Quyết định|Hiệp định|Customs Code|Decree|Circular|Decision/i.test(text) ? 'legal'
    : (/\bISO\b/.test(text) ? 'iso' : (/GHG Protocol|GLEC|TCFD|Incoterms/i.test(text) ? 'guidance' : 'data'));
  const kind = REFERENCE_KIND[key][locale === 'en' ? 1 : 0];
  const hit = REFERENCE_INFO.find(([prefix]) => text.startsWith(prefix));
  return { label: text, kind, url: hit ? hit[1] : null };
}

function methodRows(snapshot) {
  const pp = (snapshot.sheets || []).find((sh) => sh.key === 'PP');
  const skip = ['Khung tham chiếu', 'Phạm vi & giới hạn', 'Reference framework', 'Scope & limitations'];
  return pp ? pp.rows.filter((r) => r.item && !skip.includes(r.item)).map((r) => [r.item, r.value]) : [];
}

/** Dải A: đối tượng & phạm vi, căn cứ & khung tham chiếu, phương pháp. */
function scopeBlock(l, definition, snapshot) {
  const { doc } = l;
  const sm = snapshot.meta;
  l.sectionTitle(l.t('Đối tượng, mục tiêu và phạm vi', 'Reporting object, objective and scope'), { reserve: 110 });
  intro(l, l.t(
    'Báo cáo dựng từ snapshot dữ liệu đã khóa của WeaveCarbon cho đúng đối tượng và kỳ dưới đây; dữ liệu ngoài phạm vi không bị xóa mà chỉ không đưa vào báo cáo này.',
    'The report is built from a locked WeaveCarbon data snapshot for the exact object and period below; out-of-scope data is not deleted, only excluded from this report.'
  ), { after: 5 });
  l.factTable([
    [l.t('Doanh nghiệp', 'Company'), sm.companyName],
    [l.t('Đối tượng / phạm vi', 'Object / scope'), sm.subjectLabel],
    [l.t('Kỳ báo cáo', 'Reporting period'), sm.periodLabel],
    [l.t('Kỳ so sánh', 'Comparison period'), sm.previousPeriodLabel],
    [l.t('Mục tiêu', 'Objective'), definition.purpose],
    [l.t('Đối tượng sử dụng', 'Audience'), definition.audience]
  ].filter(([, v]) => v));

  const notes = definition.scopeNotes || [];
  if (notes.length) {
    l.h2(l.t('Phạm vi & phương pháp', UI_EN.scopeMethodTitle), { size: 9.5, reserve: 40 });
    for (const n of notes) l.bullet(n, { size: 8.6 });
    doc.y += 4;
  }

  const never = (definition.never || []).map((n) => n.charAt(0).toLowerCase() + n.slice(1).replace(/\.$/, ''));
  if (never.length) {
    const body = l.t(`Tài liệu này không ${never.join('; ')}.`, `This document does not ${never.join('; ')}.`);
    const bh = doc.font(F).fontSize(8.5).heightOfString(body, { width: CW - 20 });
    l.ensure(bh + 32);
    const by = doc.y + 2;
    doc.roundedRect(M, by, CW, bh + 24, 5).fillAndStroke('#F7FAF5', T.border);
    doc.rect(M, by + 3, 2.5, bh + 18).fill(T.muted2);
    doc.font(FB).fontSize(8.8).fillColor(T.h3).text(l.t('Giới hạn phạm vi & điều kiện sử dụng', 'Scope limitations & conditions of use'), M + 10, by + 6, { lineBreak: false });
    doc.font(F).fontSize(8.4).fillColor(C.text2).text(body, M + 10, by + 18, { width: CW - 20 });
    doc.y = by + bh + 30;
  }

  l.sectionTitle(l.t('Căn cứ & khung tham chiếu', 'Basis & reference frameworks'), { reserve: 75 });
  intro(l, l.t('Các khung dưới đây xác định cấu trúc và nguyên tắc tính toán của báo cáo. Đường dẫn chuẩn đầy đủ nằm ở phần D.', 'These frameworks define the structure and calculation basis of the report. Full reference links are listed in Part D.'), { after: 5 });
  const refs = (definition.references || []).map((ref) => referenceInfo(ref, l.locale));
  if (refs.length) l.factTable(refs.map((r) => [r.label, r.kind]), { labelShare: 0.56 });
  else intro(l, l.t('Theo khung tham chiếu ghi trong file Excel đi kèm.', 'See the reference frameworks in the companion Excel file.'));

  l.sectionTitle(l.t('Phương pháp', 'Methodology'), { reserve: 85 });
  intro(l, l.t(
    'Nguyên tắc chung: dữ liệu hoạt động × hệ số phát thải, quy đổi sang CO₂e theo hệ số GWP đã khóa trong snapshot. Toàn bộ phép tính được hệ thống WeaveCarbon thực hiện xác định và lưu vết đầy đủ trong file Excel đi kèm.',
    'General rule: activity data × emission factor, converted to CO₂e using GWP values locked in the snapshot. All calculations are deterministically executed by WeaveCarbon and fully traceable in the companion Excel workbook.'
  ), { after: 5 });
  const rows = methodRows(snapshot);
  if (rows.length) l.factTable(rows.slice(0, 14));
  doc.x = M;
}

function versionLayout(doc, definition, meta, locale = 'vi') {
  const en = locale === 'en';
  const items = [
    [en ? 'Report specification' : 'Bộ định nghĩa & phiên bản', en
      ? `${definition.code} · spec ${definition.version} · criteria ${definition.questionSetVersion}`
      : `${definition.code} · định nghĩa ${definition.version} · bộ tiêu chí ${definition.questionSetVersion}`],
    [en ? 'Analytical engine' : 'Cấu hình phân tích', `${meta.provider || '—'} · ${meta.model || '—'}`],
    [en ? UI_EN.metaLabels.created : 'Ngày tạo báo cáo', fmtStamp(meta.createdAt, locale)],
    [en ? UI_EN.reportIdLabel : 'ID báo cáo', meta.reportId || '—'],
    [en ? UI_EN.shaLabel : 'Mã kiểm tra số liệu (SHA-256)', meta.snapshotSha256 || '—'],
    [en ? UI_EN.reviewedByLabel : 'Đã xem bởi', meta.reviewedBy
      ? `${meta.reviewedBy} — ${en ? '' : 'ngày '}${fmtDate(meta.reviewedAt, locale)}`
      : (en ? 'Pending internal review' : 'Chờ rà soát nội bộ')]
  ];
  const cols = 2;
  const gap = 14;
  const colW = (CW - 26 - gap * (cols - 1)) / cols;
  const heights = items.map(([, v]) => {
    doc.font(FB).fontSize(8.4);
    return 11 + doc.heightOfString(v, { width: colW });
  });
  const starts = items.map((_, i) => i).filter((i) => i % cols === 0);
  const rowsH = starts.map((i) => Math.max(...heights.slice(i, i + cols)) + 8);
  const boxH = rowsH.reduce((a, b) => a + b, 0) + 16;
  return { items, cols, gap, colW, starts, rowsH, boxH, height: boxH + 34 };
}

/** Mục 9: Kết luận điều hành (trong khung callout, không mồ côi tiêu đề). */
function conclusionBlock(l, assessment, checks) {
  const { doc } = l;
  const counts = countChecks(checks);
  const headline = (assessment.summary || [])[0];
  const next = counts.blocker
    ? l.t(`Còn ${counts.blocker} mục chặn trong bảng kiểm tra trước khi phát hành: chưa sử dụng báo cáo ra bên ngoài cho tới khi xử lý xong.`,
      `${counts.blocker} blocking items remain in the pre-issue checks: do not use the report externally until resolved.`)
    : (counts.warning
      ? l.t(`Không có mục chặn phát hành; còn ${counts.warning} mục cần rà soát. Báo cáo có thể trình người duyệt nội bộ kèm các lưu ý này.`,
        `No blocking items; ${counts.warning} items require review. The report may proceed to internal sign-off with these notes.`)
      : l.t('Không có mục chặn hay mục cần rà soát. Báo cáo sẵn sàng chuyển người duyệt nội bộ.', 'No blocking or review items. The report is ready for internal sign-off.'));
  const footerNote = `${next} ${l.t(BANNER, BANNER_EN)}.`;
  const h1 = headline && headline.statement ? doc.font(FB).fontSize(9.8).heightOfString(headline.statement, { width: CW - 24 }) + 6 : 0;
  const h2 = doc.font(F).fontSize(9).heightOfString(footerNote, { width: CW - 24 });
  const boxH = h1 + h2 + 20;

  l.sectionTitle(l.t('Kết luận', 'Conclusion'), { reserve: boxH + 10 });
  const y = doc.y;
  const tone = counts.blocker ? LEVEL_STYLE.blocker.bar : (counts.warning ? LEVEL_STYLE.warning.bar : LEVEL_STYLE.pass.bar);
  doc.roundedRect(M, y, CW, boxH, 6).fillAndStroke('#F4F8F2', T.border);
  doc.rect(M, y + 3, 3.2, boxH - 6).fill(tone);
  let cy = y + 10;
  if (headline && headline.statement) {
    doc.font(FB).fontSize(9.8).fillColor(T.ink).text(headline.statement, M + 13, cy, { width: CW - 24 });
    cy += h1;
  }
  doc.font(F).fontSize(9).fillColor(T.para).text(footerNote, M + 13, cy, { width: CW - 24 });
  doc.x = M;
  doc.y = y + boxH + 10;
}

/** Khối xác nhận & phê duyệt 3 cấp + 2 thẻ trạng thái tự động giãn chiều cao (không bao giờ cắt cụt chữ). */
function signOffAndStatusBlock(l, meta) {
  const { doc } = l;
  const gap = 8;
  const cardW = (CW - gap) / 2;
  const statusItems = [
    [
      l.t('TRẠNG THÁI PHÁT HÀNH', 'RELEASE STATUS'),
      meta.reviewedBy ? reviewedText(l, meta) : l.t('Chờ người duyệt nội bộ · Chưa xác minh độc lập', 'Awaiting internal reviewer · Not independently verified')
    ],
    [
      l.t('YÊU CẦU TIẾP THEO', 'NEXT REQUIREMENT'),
      l.t('Người duyệt rà soát trước khi sử dụng ra bên ngoài; thực hiện xác minh độc lập khi áp dụng.', 'Reviewer sign-off required before external use; obtain independent verification where applicable.')
    ]
  ];
  const textH = Math.max(...statusItems.map(([, v]) => doc.font(FB).fontSize(7.4).heightOfString(v, { width: cardW - 18 })));
  const statusCardH = Math.max(38, textH + 24);
  const signBoxH = 74;
  l.ensure(signBoxH + statusCardH + 26);

  // Khối Xác nhận & Phê duyệt 3 cột.
  doc.y += 4;
  l.eyebrow(l.t('XÁC NHẬN & PHÊ DUYỆT NỘI BỘ', 'INTERNAL SIGN-OFF & APPROVAL'));
  const sy = doc.y;
  const colGap = 8;
  const colW = (CW - 2 * colGap) / 3;
  const roles = l.en
    ? [
      ['Prepared by', 'Data / Operations Owner', null],
      ['ESG Reviewer', meta.reviewedBy ? `${meta.reviewedBy} (${fmtDate(meta.reviewedAt, l.locale)})` : 'ESG Lead / Internal QA', Boolean(meta.reviewedBy)],
      ['Approved by', 'Executive Management', null]
    ]
    : [
      ['Người lập báo cáo', 'Phụ trách số liệu / vận hành', null],
      ['Người rà soát ESG', meta.reviewedBy ? `${meta.reviewedBy} (${fmtDate(meta.reviewedAt, l.locale)})` : 'Phụ trách ESG / kiểm soát nội bộ', Boolean(meta.reviewedBy)],
      ['Lãnh đạo phê duyệt', 'Ban giám đốc / Đại diện pháp luật', null]
    ];

  roles.forEach(([title, sub, signed], i) => {
    const bx = M + i * (colW + colGap);
    doc.roundedRect(bx, sy, colW, signBoxH, 5).fillAndStroke('#FFFFFF', T.border);
    doc.font(FB).fontSize(7.8).fillColor(T.h2).text(title, bx + 9, sy + 8, { width: colW - 18, lineBreak: false });
    doc.font(signed ? FB : F).fontSize(7.1).fillColor(signed ? T.brand : T.muted).text(sub, bx + 9, sy + 20, { width: colW - 18, height: 18, ellipsis: true });
    doc.moveTo(bx + 9, sy + 52).lineTo(bx + colW - 9, sy + 52).lineWidth(0.5).strokeColor('#CBD6C8').stroke();
    doc.font(F).fontSize(6.8).fillColor(T.muted).text(l.t('Ký tên & Ngày: ____ / ____ / ______', 'Signature & Date: ____ / ____ / ______'), bx + 9, sy + 57, { width: colW - 18, lineBreak: false });
  });
  doc.lineWidth(0.75);
  doc.y = sy + signBoxH + 10;

  // Hai thẻ trạng thái với chiều cao tự động theo nội dung (tuyệt đối không cắt cụt "…").
  const y = doc.y;
  statusItems.forEach(([label, value], i) => {
    const x = M + i * (cardW + gap);
    doc.roundedRect(x, y, cardW, statusCardH, 6).fillAndStroke(T.card, T.border);
    doc.font(FB).fontSize(6).fillColor(T.muted).text(label, x + 9, y + 8, { lineBreak: false });
    doc.font(FB).fontSize(7.4).fillColor(T.ink).text(value, x + 9, y + 18, { width: cardW - 18 });
  });
  doc.lineWidth(0.75);
  doc.x = M;
  doc.y = y + statusCardH + 8;
}

/** Dải D: "AUTHORITATIVE BASIS · Nguồn pháp lý / tiêu chuẩn" + Khối ký duyệt & trạng thái. */
function referencesAnnex(l, definition, meta) {
  const { doc } = l;
  const refs = (definition.references || []).map((ref) => referenceInfo(ref, l.locale));
  const refsEstH = 54 + refs.reduce((sum, r) => sum + 28 + (r.url ? 9 : 0), 0);
  l.ensure(Math.min(refsEstH, 160));
  doc.y += 8;
  l.eyebrow('AUTHORITATIVE BASIS');
  plainTitle(l, l.t('Nguồn pháp lý / tiêu chuẩn', 'Legal / standards basis'));
  intro(l, l.t(
    'Các nguồn dưới đây xác định cấu trúc và phạm vi áp dụng của báo cáo. Dữ liệu doanh nghiệp vẫn cần được rà soát theo kỳ và phạm vi thực tế.',
    'The sources below define the structure and applicability of the report. Company records must still be reviewed for the actual period and scope.'
  ), { after: 6 });
  for (const r of refs) {
    const h = 12 + 10 + (r.url ? 9 : 0) + 6;
    l.ensure(h);
    const y = doc.y;
    doc.rect(M, y + 1, 2, h - 7).fill(T.eyebrow);
    doc.font(FB).fontSize(8.2).fillColor(T.ink).text(r.label, M + 8, y, { width: CW - 8, lineBreak: false, ellipsis: true });
    doc.font(F).fontSize(7.2).fillColor(T.muted2).text(r.kind, M + 8, y + 11, { width: CW - 8, lineBreak: false });
    if (r.url) doc.font(F).fontSize(6).fillColor('#6E7C70').text(r.url, M + 8, y + 21, { width: CW - 8, lineBreak: false, ellipsis: true });
    doc.moveTo(M, y + h - 3).lineTo(M + CW, y + h - 3).lineWidth(0.45).strokeColor('#E9F0E6').stroke();
    doc.y = y + h;
  }
  doc.y += 6;
  signOffAndStatusBlock(l, meta);
}

function versionBlock(l, definition, meta) {
  const { doc } = l;
  const { items, cols, gap, colW, starts, rowsH, boxH } = versionLayout(doc, definition, meta, l.locale);
  l.ensure(boxH + 46);
  l.sectionTitle(l.t('Thông tin phiên bản', UI_EN.versionTitle), { reserve: boxH + 10 });
  const y = doc.y;
  doc.roundedRect(M, y, CW, boxH, 6).fillAndStroke(C.card, T.border);
  let ry = y + 11;
  starts.forEach((start, r) => {
    for (let c = 0; c < cols; c += 1) {
      const [k, v] = items[start + c];
      const x = M + 13 + c * (colW + gap);
      doc.font(F).fontSize(8.2).fillColor(C.title).text(k, x, ry, { width: colW, lineBreak: false, ellipsis: true });
      doc.font(FB).fontSize(8.4).fillColor(C.body).text(v, x, ry + 11, { width: colW });
    }
    ry += rowsH[r];
  });
  doc.x = M;
  doc.y = y + boxH + 8;
}

function reportNumber(definition, snapshot) {
  const parts = ['WC', definition.code, asciiSlug(snapshot.meta.periodLabel).toUpperCase(), snapshot.meta.isSample ? 'DEMO' : null];
  return parts.filter(Boolean).join('-');
}

/**
 * Đầu trang hai vế (từ trang 2): "WEAVECARBON | <NHÓM BÁO CÁO>" bên trái, "<MÃ> · <KỲ>" bên phải;
 * chân trang: mã báo cáo · ghi chú quản trị nội bộ · Trang x/y.
 */
function footers(doc, definition, snapshot, { locale = 'vi', watermark = null } = {}) {
  const en = locale === 'en';
  const range = doc.bufferedPageRange();
  const number = reportNumber(definition, snapshot);
  const leftHeader = `WEAVECARBON | ${groupHeader(definition.group, locale)}`;
  const rightHeader = [definition.code, snapshot.meta.periodLabel].filter(Boolean).join(' · ');
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    if (watermark) {
      doc.save();
      doc.translate(PAGE_W / 2, PAGE_H / 2).rotate(-35);
      doc.fillOpacity(0.10).font(FB).fontSize(26).fillColor('#1A1A1A')
        .text(String(watermark), -260, -16, { width: 520, align: 'center', lineBreak: false });
      doc.restore();
    }
    if (i > range.start) {
      doc.font(FB).fontSize(7.4).fillColor(T.brand).text(leftHeader, M, 17, { width: CW * 0.65, lineBreak: false, ellipsis: true });
      doc.font(F).fontSize(7.2).fillColor(T.muted).text(rightHeader, M + CW * 0.65, 17.2, { width: CW * 0.35, align: 'right', lineBreak: false, ellipsis: true });
      doc.moveTo(M, 28.5).lineTo(M + 36, 28.5).lineWidth(1.2).strokeColor(T.accent).stroke();
      doc.moveTo(M + 36, 28.5).lineTo(PAGE_W - M, 28.5).lineWidth(0.55).strokeColor(T.border).stroke();
    }
    const y = PAGE_H - 22;
    doc.moveTo(M, y - 7).lineTo(PAGE_W - M, y - 7).lineWidth(0.55).strokeColor(T.border).stroke();
    doc.font(F).fontSize(6.9).fillColor(T.footer);
    doc.text(number, M, y, { width: 185, lineBreak: false, ellipsis: true });
    doc.text(en ? BANNER_EN : BANNER, M + 185, y, { width: CW - 185 - 58, align: 'center', lineBreak: false, ellipsis: true });
    doc.text(`${en ? 'Page' : 'Trang'} ${i + 1}/${range.count}`, PAGE_W - M - 58, y, { width: 58, align: 'right', lineBreak: false });
  }
}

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

function renderPdf(definition, snapshot, assessment, meta = {}) {
  const locale = meta.locale === 'en' ? 'en' : 'vi';
  return new Promise((resolve, reject) => {
    const doc = withGlyphFallbacks(new PDFDocument({ size: 'A4', autoFirstPage: false, margins: { top: 0, bottom: 0, left: M, right: M }, bufferPages: true, info: { Title: definition.title, Author: 'WeaveCarbon' } }));
    doc.registerFont(F, path.join(FONT_DIR, 'BeVietnamPro-Regular.ttf'));
    doc.registerFont(FB, path.join(FONT_DIR, 'BeVietnamPro-Bold.ttf'));
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const l = new Layout(doc, snapshot, locale);
      const checks = issueChecks({ snapshot, assessment, status: meta.status || 'completed', removedAnswers: meta.removedAnswers || 0, locale });
      cover(l, definition, snapshot, meta);
      const scoped = { ...definition, references: referencesFor(definition, snapshot) };
      const toc = overviewPage(l, definition, snapshot, assessment, meta, checks);
      readinessPage(l, checks);

      l.partBand('A', l.t('Phạm vi, căn cứ & phương pháp', 'Scope, basis & methodology'), l.t('Xác định đối tượng, khung tham chiếu và nguyên tắc tính toán trước khi đọc kết quả.', 'Confirm the reporting object, reference frameworks and calculation basis before reading results.'));
      scopeBlock(l, scoped, snapshot);

      l.partBand('B', l.t('Kết quả & nhận định', 'Results & findings'), l.t('Số liệu định lượng đi kèm chất lượng dữ liệu, chứng từ và mã đối chiếu trực tiếp trong file Excel.', 'Quantitative results paired with data quality, evidence and reference codes traceable in Excel.'));
      summaryPage(l, snapshot, assessment);
      specialBlock(l, snapshot);
      qaBlock(l, definition, assessment);

      l.partBand('C', l.t('Kế hoạch hành động, chất lượng dữ liệu & kết luận', 'Action plan, data quality & conclusion'), l.t('Chuyển phát hiện thành ưu tiên triển khai và nêu rõ điều kiện phát hành báo cáo.', 'Turn findings into prioritized actions and define conditions for report release.'));
      recommendationsBlock(l, assessment);
      qualityBlock(l, snapshot, assessment);
      conclusionBlock(l, assessment, checks);

      const dVersionH = versionLayout(doc, definition, meta, locale).boxH + 64;
      const dRefsCount = (scoped.references || []).length;
      const dReserve = Math.min(CONTENT_BOTTOM - CONTENT_TOP - 68, dVersionH + 76 + dRefsCount * 40 + 190);
      l.partBand('D', l.t('Phụ lục & truy vết', 'Annex & traceability'), l.t('Lưu vết đầy đủ từ kết quả về phiên bản số liệu, căn cứ pháp lý và phê duyệt nội bộ.', 'Maintains full traceability from results to data snapshot, legal basis and internal sign-off.'), { reserve: dReserve });
      versionBlock(l, definition, meta);
      referencesAnnex(l, scoped, meta);
      drawToc(doc, toc, l.sections);
      footers(doc, definition, snapshot, { locale, watermark: meta.watermark || null });
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { renderPdf, BANNER, BANNER_EN, pdfSafe };
