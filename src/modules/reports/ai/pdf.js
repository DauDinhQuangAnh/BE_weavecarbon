/**
 * Dựng PDF đánh giá theo khung chung (spec §1.11). KPI, bảng, biểu đồ lấy thẳng từ snapshot;
 * phần chữ (tóm tắt, hỏi & đáp, đề xuất) lấy từ kết quả AI đã qua Guard.
 */
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT_DIR = path.join(__dirname, '..', '..', '..', 'assets', 'fonts');
const F = 'VN';
const FB = 'VN-Bold';
const C = {
  brand: '#1a7a4a', brandLight: '#e8f5ee', dark: '#1a1a1a', muted: '#5b6770', line: '#d5ded9',
  amber: '#b7791f', amberLight: '#fff6e0', red: '#c62828', redLight: '#fdecea', grey: '#8a8f94', greyLight: '#f1f3f2'
};
const STATUS = {
  ok: { label: 'Ổn', color: C.brand, bg: C.brandLight },
  watch: { label: 'Cần chú ý', color: C.amber, bg: C.amberLight },
  risk: { label: 'Rủi ro', color: C.red, bg: C.redLight },
  missing: { label: 'Thiếu dữ liệu', color: C.grey, bg: C.greyLight }
};
const LEVEL = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const HORIZON = { '30d': '30 ngày', quarter: 'Trong quý', year: 'Trong năm' };
const BANNER = 'Đánh giá do AI tạo — chưa được xác minh độc lập';
const M = 48;

function fmt(value, digits) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  const d = digits !== undefined ? digits : (Math.abs(n) >= 100 ? 1 : 2);
  return n.toLocaleString('vi-VN', { maximumFractionDigits: d, minimumFractionDigits: 0 });
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

class Writer {
  constructor(doc) {
    this.doc = doc;
    this.width = doc.page.width - 2 * M;
    this.bottom = doc.page.height - 64;
  }

  ensure(height) {
    if (this.doc.y + height > this.bottom) {
      this.doc.addPage();
      this.doc.y = M;
    }
  }

  heading(text) {
    this.ensure(60);
    const { doc } = this;
    doc.moveDown(0.6);
    const y = doc.y;
    doc.rect(M, y, 4, 18).fill(C.brand);
    doc.fillColor(C.dark).font(FB).fontSize(14).text(text, M + 12, y + 1, { width: this.width - 12 });
    doc.y = y + 26;
  }

  sub(text) {
    this.ensure(30);
    this.doc.fillColor(C.brand).font(FB).fontSize(10.5).text(text, M, this.doc.y, { width: this.width });
    this.doc.moveDown(0.3);
  }

  para(text, { size = 9.5, color = C.dark, bold = false, indent = 0 } = {}) {
    const { doc } = this;
    doc.font(bold ? FB : F).fontSize(size);
    this.ensure(doc.heightOfString(String(text), { width: this.width - indent }) + 4);
    doc.fillColor(color).text(String(text), M + indent, doc.y, { width: this.width - indent });
  }

  bullet(text, { indent = 10, color = C.dark, size = 9.5 } = {}) {
    const { doc } = this;
    doc.font(F).fontSize(size);
    const h = doc.heightOfString(String(text), { width: this.width - indent - 10 });
    this.ensure(h + 4);
    const y = doc.y;
    doc.circle(M + indent + 2, y + 5, 1.6).fill(color === C.dark ? C.brand : color);
    doc.fillColor(color).text(String(text), M + indent + 10, y, { width: this.width - indent - 10 });
    doc.moveDown(0.15);
  }

  pill(status, x, y) {
    const s = STATUS[status] || STATUS.missing;
    const { doc } = this;
    doc.font(FB).fontSize(7.5);
    const w = doc.widthOfString(s.label) + 12;
    doc.roundedRect(x, y, w, 13, 6).fill(s.bg);
    doc.fillColor(s.color).text(s.label, x + 6, y + 3, { lineBreak: false });
    return w;
  }

  table(columns, rows, { size = 8.5, maxRows = 40 } = {}) {
    const { doc } = this;
    const total = columns.reduce((s, c) => s + c.width, 0);
    const scale = this.width / total;
    const cols = columns.map((c) => ({ ...c, w: c.width * scale }));
    const drawHeader = () => {
      const y = doc.y;
      doc.rect(M, y, this.width, 18).fill(C.brandLight);
      let x = M;
      doc.font(FB).fontSize(size).fillColor(C.brand);
      for (const c of cols) {
        doc.text(c.label, x + 4, y + 5, { width: c.w - 8, lineBreak: false, ellipsis: true, align: c.align || 'left' });
        x += c.w;
      }
      doc.y = y + 20;
    };
    this.ensure(40);
    drawHeader();
    const shown = rows.slice(0, maxRows);
    if (!shown.length) {
      this.para('Không có dữ liệu cho mục này.', { size: 8.5, color: C.muted });
    }
    shown.forEach((row, index) => {
      doc.font(F).fontSize(size);
      const cells = cols.map((c) => (c.format ? c.format(row[c.key], row) : (row[c.key] === null || row[c.key] === undefined ? '—' : String(row[c.key]))));
      const h = Math.max(...cells.map((text, i) => doc.heightOfString(text, { width: cols[i].w - 8 }))) + 8;
      if (doc.y + h > this.bottom) {
        doc.addPage();
        doc.y = M;
        drawHeader();
      }
      const y = doc.y;
      if (index % 2 === 1) doc.rect(M, y, this.width, h).fill('#fafbfa');
      let x = M;
      cells.forEach((text, i) => {
        const c = cols[i];
        const color = c.color ? c.color(row[c.key], row) : C.dark;
        doc.font(c.bold ? FB : F).fontSize(size).fillColor(color).text(text, x + 4, y + 4, { width: c.w - 8, align: c.align || 'left' });
        x += c.w;
      });
      doc.moveTo(M, y + h).lineTo(M + this.width, y + h).strokeColor(C.line).lineWidth(0.4).stroke();
      doc.y = y + h;
    });
    if (rows.length > maxRows) this.para(`… và ${rows.length - maxRows} dòng khác (xem file XLSX).`, { size: 8, color: C.muted });
    doc.moveDown(0.5);
  }

  hbars(items, { unit = '', maxItems = 6 } = {}) {
    const { doc } = this;
    const list = items.filter((i) => i.value !== null && i.value !== undefined).slice(0, maxItems);
    if (!list.length) return;
    const max = Math.max(...list.map((i) => Number(i.value) || 0)) || 1;
    const labelW = 170;
    // Chừa đủ chỗ cho nhãn giá trị dài nhất bên phải thanh để không tràn lề phải.
    doc.font(FB).fontSize(8.5);
    const valueW = Math.max(...list.map((i) => doc.widthOfString(`${fmt(i.value)} ${unit}`)));
    const barMax = Math.max(40, this.width - labelW - valueW - 10);
    const labelOpts = { width: labelW - 8, height: 24, ellipsis: true };
    for (const item of list) {
      // Nhãn dài xuống tối đa 2 dòng (cắt bằng "…"); hàng cao theo nhãn nên không bao giờ đè hàng dưới.
      doc.font(F).fontSize(8.5);
      const labelH = Math.min(24, doc.heightOfString(String(item.label), { width: labelW - 8 }));
      const rowH = Math.max(20, labelH + 8);
      this.ensure(rowH);
      const y = doc.y;
      doc.font(F).fontSize(8.5).fillColor(C.dark).text(String(item.label), M, y + 2, labelOpts);
      const w = Math.max(2, (Number(item.value) / max) * barMax);
      doc.rect(M + labelW, y + 2, w, 11).fill(C.brand);
      doc.font(FB).fontSize(8.5).fillColor(C.dark).text(`${fmt(item.value)} ${unit}`, M + labelW + w + 6, y + 2, { lineBreak: false });
      doc.x = M;
      doc.y = y + rowH;
    }
    doc.moveDown(0.4);
  }

  vbars(items, { unit = '' } = {}) {
    const { doc } = this;
    const list = items.map((i) => ({ ...i, v: Number(i.value) || 0 }));
    if (!list.some((i) => i.v)) return;
    const height = 120;
    this.ensure(height + 40);
    const top = doc.y + 6;
    const max = Math.max(...list.map((i) => i.v)) || 1;
    const slot = this.width / list.length;
    const barW = Math.min(26, slot * 0.6);
    doc.moveTo(M, top + height).lineTo(M + this.width, top + height).strokeColor(C.line).lineWidth(0.6).stroke();
    list.forEach((item, i) => {
      const h = (item.v / max) * height;
      const x = M + i * slot + (slot - barW) / 2;
      doc.rect(x, top + height - h, barW, h).fill(i === list.length - 1 ? C.amber : C.brand);
      doc.font(F).fontSize(7).fillColor(C.muted).text(item.label, M + i * slot, top + height + 4, { width: slot, align: 'center', lineBreak: false });
    });
    const last = list[list.length - 1];
    doc.font(F).fontSize(7.5).fillColor(C.muted).text(`Cột cuối (màu cam) là kỳ báo cáo: ${fmt(last.v)} ${unit}. Đơn vị: ${unit}.`, M, top + height + 18, { width: this.width });
    doc.y = top + height + 34;
  }
}

function cover(w, definition, snapshot, meta) {
  const { doc } = w;
  doc.rect(0, 0, doc.page.width, 150).fill(C.brand);
  doc.fillColor('#ffffff').font(FB).fontSize(11).text('WEAVECARBON · BÁO CÁO AI', M, 46, { characterSpacing: 1 });
  doc.font(F).fontSize(9.5).text(`${definition.code} · Phiên bản ${definition.version}`, M, 64);
  doc.fillColor(C.dark).font(FB).fontSize(24).text(definition.title, M, 190, { width: w.width });
  doc.moveDown(0.4);
  doc.font(F).fontSize(11.5).fillColor(C.muted).text(snapshot.meta.subjectLabel, { width: w.width });
  doc.text(snapshot.meta.periodLabel, { width: w.width });
  doc.text(snapshot.meta.companyName, { width: w.width });
  doc.moveDown(1.2);
  if (snapshot.meta.isSample) {
    const y = doc.y;
    doc.roundedRect(M, y, 210, 22, 4).fill(C.redLight);
    doc.fillColor(C.red).font(FB).fontSize(10).text('DEMO — DỮ LIỆU MẪU ĐỂ DÙNG THỬ', M + 10, y + 6, { lineBreak: false });
    doc.y = y + 34;
  }
  const y = doc.y;
  doc.roundedRect(M, y, w.width, 48, 6).fill(C.amberLight);
  doc.fillColor(C.amber).font(FB).fontSize(11).text(BANNER, M + 14, y + 10, { width: w.width - 28 });
  doc.font(F).fontSize(8.5).text('Số liệu do hệ thống WeaveCarbon tính; AI chỉ diễn giải. Không phải chứng nhận hay kết quả thẩm tra.', M + 14, y + 28, { width: w.width - 28 });
  doc.y = y + 64;
  w.sub('Báo cáo này để làm gì');
  w.para(definition.purpose);
  w.para(`Người đọc: ${definition.audience}`, { color: C.muted, size: 9 });
  doc.moveDown(0.8);
  w.sub('Cách đọc');
  w.bullet('Trang Tóm tắt cho bức tranh chung; đèn màu: xanh = ổn, vàng = cần chú ý, đỏ = rủi ro, xám = thiếu dữ liệu.');
  w.bullet('Phần Hỏi & đáp trả lời các câu hỏi cố định của loại báo cáo này; mỗi nhận định ghi mã tham chiếu tới file XLSX đi kèm.');
  w.bullet('Mọi con số chi tiết nằm trong file XLSX cùng tên.');
  doc.font(F).fontSize(8.5).fillColor(C.muted).text(`Ngày tạo: ${fmtDate(meta.createdAt)}`, M, doc.page.height - 110, { width: w.width });
}

function summaryPage(w, snapshot, assessment) {
  w.doc.addPage();
  w.doc.y = M;
  w.heading('Tóm tắt');
  const { doc } = w;
  const items = assessment.summary.length ? assessment.summary : [{ statement: 'Chưa có nhận định tự động. Xem các chỉ số bên dưới và file XLSX.', status: 'missing', refs: [] }];
  for (const s of items) {
    doc.font(F).fontSize(10);
    const h = doc.heightOfString(s.statement, { width: w.width - 90 });
    w.ensure(h + 10);
    const y = doc.y;
    w.pill(s.status, M, y);
    doc.font(F).fontSize(10).fillColor(C.dark).text(s.statement, M + 82, y, { width: w.width - 82 });
    doc.x = M;
    doc.y = Math.max(doc.y, y + 14) + 6;
  }
  doc.moveDown(0.6);
  w.sub('Chỉ số chính');
  const perRow = 3;
  const gap = 8;
  const cw = (w.width - gap * (perRow - 1)) / perRow;
  const ch = 74;
  snapshot.kpis.forEach((k, i) => {
    if (i % perRow === 0) w.ensure(ch + 10);
    const col = i % perRow;
    const y = col === 0 ? doc.y : doc.y - ch - gap;
    const x = M + col * (cw + gap);
    const s = STATUS[k.status] || STATUS.missing;
    doc.roundedRect(x, y, cw, ch, 5).fill(C.greyLight);
    doc.rect(x, y, 3, ch).fill(s.color);
    doc.font(F).fontSize(7.8).fillColor(C.muted).text(k.label, x + 10, y + 7, { width: cw - 16, height: 20, ellipsis: true });
    doc.font(FB).fontSize(15).fillColor(C.dark).text(fmt(k.value), x + 10, y + 27, { width: cw - 16, lineBreak: false });
    const change = k.changePct === null ? '' : ` · ${k.changePct >= 0 ? 'tăng' : 'giảm'} ${fmt(Math.abs(k.changePct), 1)}% so với kỳ trước`;
    doc.font(F).fontSize(7.5).fillColor(C.muted).text(`${k.unit}${change}`, x + 10, y + 48, { width: cw - 16, height: 22, ellipsis: true });
    doc.y = y + ch + gap;
  });
}

function specialBlock(w, snapshot) {
  const sp = snapshot.special || {};
  const code = snapshot.meta.code;
  w.doc.addPage();
  w.doc.y = M;
  if (code === 'BC-01') {
    w.heading('Diễn biến phát thải');
    w.sub('Phát thải 12 tháng (tCO₂e)');
    w.vbars(sp.trend || [], { unit: 'tCO₂e' });
    w.sub('5 nguồn phát thải lớn nhất kỳ này');
    w.hbars(sp.topSources || [], { unit: 'tCO₂e', maxItems: 5 });
    w.sub('Cường độ phát thải');
    w.table([
      { key: 'item', label: 'Chỉ tiêu', width: 3 }, { key: 'unit', label: 'Đơn vị', width: 2.4 },
      { key: 'current', label: 'Kỳ này', width: 1.6, align: 'right', format: (v) => fmt(v, 4) },
      { key: 'previous', label: 'Kỳ trước', width: 1.6, align: 'right', format: (v) => fmt(v, 4) },
      { key: 'changePct', label: 'Thay đổi', width: 1.2, align: 'right', format: (v) => (v === null ? '—' : `${fmt(v, 1)}%`) }
    ], sp.intensity || []);
  } else if (code === 'BC-02') {
    w.heading('Bảng kiểm Mẫu 06');
    w.para('Bảng kiểm nội bộ các nhóm nội dung cần có để lập Mẫu 06. Bản in Mẫu 06 xuất riêng ở trang Kiểm kê Việt Nam.', { color: C.muted, size: 9 });
    w.doc.moveDown(0.4);
    const color = (v) => (v === 'Đủ' ? C.brand : (v === 'Thiếu' ? C.red : C.amber));
    w.table([
      { key: 'item', label: 'Nhóm nội dung', width: 3.2 }, { key: 'status', label: 'Trạng thái', width: 1.3, bold: true, color },
      { key: 'note', label: 'Ghi chú', width: 4 }
    ], sp.checklist || []);
    w.sub('Phát thải theo nguồn');
    w.table([
      { key: 'sourceReference', label: 'Mã nguồn', width: 1.6 }, { key: 'description', label: 'Mô tả', width: 3 },
      { key: 'scope', label: 'Phạm vi', width: 1.1 }, { key: 'tco2e', label: 'tCO₂e', width: 1.3, align: 'right', format: (v) => fmt(v, 2) },
      { key: 'evidence', label: 'Chứng từ', width: 1.4 }
    ], sp.sources || []);
  } else if (code === 'BC-04') {
    if ((sp.ranking || []).length) {
      w.heading('Xếp hạng sản phẩm');
      w.hbars(sp.ranking.map((r) => ({ label: `${r.sku} · ${r.name}`, value: r.perKg })), { unit: 'kgCO₂e/kg', maxItems: 8 });
      w.table([
        { key: 'sku', label: 'SKU', width: 1.4 }, { key: 'name', label: 'Sản phẩm', width: 2.8 },
        { key: 'totalKg', label: 'kgCO₂e/sp', width: 1.4, align: 'right', format: (v) => fmt(v, 2) },
        { key: 'perKg', label: 'kgCO₂e/kg', width: 1.4, align: 'right', format: (v) => fmt(v, 2) },
        { key: 'largestStage', label: 'Giai đoạn lớn nhất', width: 2 }
      ], sp.ranking);
    } else {
      w.heading('Phát thải theo giai đoạn');
      w.hbars(sp.stages || [], { unit: 'kgCO₂e/sp' });
      w.sub('Nguyên liệu đóng góp lớn nhất (ước tính theo tỷ lệ khối lượng)');
      w.table([
        { key: 'material', label: 'Nguyên liệu', width: 2.6 }, { key: 'percentage', label: 'Tỷ lệ', width: 1.2, align: 'right', format: (v) => `${fmt(v, 1)}%` },
        { key: 'origin', label: 'Xuất xứ', width: 1.6 }, { key: 'estimatedKgco2e', label: 'kgCO₂e/sp', width: 1.6, align: 'right', format: (v) => fmt(v, 3) }
      ], sp.topMaterials || []);
    }
  } else if (code === 'BC-09') {
    w.heading('Mức sẵn sàng dữ liệu');
    const { doc } = w;
    const pct = Math.max(0, Math.min(100, Number(sp.readinessPct) || 0));
    const y = doc.y + 4;
    doc.roundedRect(M, y, w.width, 18, 9).fill(C.greyLight);
    doc.roundedRect(M, y, Math.max(18, (w.width * pct) / 100), 18, 9).fill(pct >= 80 ? C.brand : (pct >= 50 ? C.amber : C.red));
    doc.font(FB).fontSize(9).fillColor('#ffffff').text(`${fmt(pct, 1)}%`, M + 8, y + 5, { lineBreak: false });
    doc.y = y + 30;
    w.para('Tỷ lệ khoảng trống đã được xác nhận trên tổng số khoảng trống của mục đích kiểm tra.', { color: C.muted, size: 8.5 });
    w.sub('Việc cần làm theo người phụ trách');
    w.table([
      { key: 'owner', label: 'Người phụ trách', width: 2 }, { key: 'open', label: 'Còn mở', width: 0.9, align: 'right' },
      { key: 'overdue', label: 'Quá hạn', width: 0.9, align: 'right', color: (v) => (v ? C.red : C.dark) },
      { key: 'items', label: 'Nội dung', width: 5, format: (v) => (v || []).join('; ') }
    ], sp.owners || []);
  }
}

function qaBlock(w, definition, assessment) {
  w.doc.addPage();
  w.doc.y = M;
  w.heading('Hỏi & đáp');
  const { doc } = w;
  assessment.answers.forEach((a, index) => {
    const question = a.question || definition.questions.find((q) => q.id === a.question_id)?.text || a.question_id;
    w.ensure(90);
    const y = doc.y;
    doc.font(FB).fontSize(10.5).fillColor(C.dark).text(`${index + 1}. ${question}`, M, y, { width: w.width - 90 });
    const afterQuestion = doc.y;
    w.pill(a.status, M + w.width - 78, y);
    doc.x = M;
    doc.y = afterQuestion + 3;
    w.para(a.conclusion, { size: 10, bold: !a.removed && !a.unanswered, color: a.removed || a.unanswered ? C.muted : C.dark });
    if (a.evidence?.length) {
      doc.moveDown(0.15);
      for (const e of a.evidence) w.bullet(`${e.text}${e.ref ? ` [${e.ref}]` : ''}`, { color: C.muted, size: 8.8 });
    }
    if (a.actions?.length) for (const act of a.actions) w.bullet(`Nên làm: ${act}`, { size: 9 });
    w.para(`Mức tin cậy: ${LEVEL[a.confidence] || 'Thấp'}`, { size: 8, color: C.muted });
    doc.moveDown(0.3);
    doc.moveTo(M, doc.y).lineTo(M + w.width, doc.y).strokeColor(C.line).lineWidth(0.5).stroke();
    doc.moveDown(0.5);
  });
}

function recommendationsBlock(w, assessment) {
  w.heading('Đề xuất ưu tiên');
  if (!assessment.recommendations.length) {
    w.para('Chưa có đề xuất tự động. Xem mục "Việc nên làm" trong từng câu trả lời.', { color: C.muted });
    return;
  }
  w.table([
    { key: 'title', label: 'Việc nên làm', width: 3.2, bold: true }, { key: 'why', label: 'Vì sao', width: 3.4 },
    { key: 'impact', label: 'Tác động', width: 1.1, format: (v) => LEVEL[v] || v }, { key: 'effort', label: 'Công sức', width: 1.1, format: (v) => LEVEL[v] || v },
    { key: 'horizon', label: 'Thời hạn', width: 1.2, format: (v) => HORIZON[v] || v }
  ], assessment.recommendations, { size: 8.5 });
}

function qualityBlock(w, snapshot, assessment) {
  w.heading('Chất lượng dữ liệu');
  const q = snapshot.quality;
  const facts = [];
  if (q.assessedItems) facts.push(`Đã đánh giá ${q.assessedItems} nhóm dữ liệu: L1 ${q.levels.L1} · L2 ${q.levels.L2} · L3 ${q.levels.L3} · L4 ${q.levels.L4} · L5 ${q.levels.L5}.`);
  if (q.l3PlusPct !== null) facts.push(`${fmt(q.l3PlusPct, 1)}% đạt mức L3 trở lên.`);
  if (q.evidencePct !== null) facts.push(`${fmt(q.evidencePct, 1)}% số liệu có chứng từ.`);
  if (q.verifiedPct !== null) facts.push(`${fmt(q.verifiedPct, 1)}% đã được duyệt.`);
  if (!facts.length) facts.push('Chưa có đánh giá chất lượng dữ liệu.');
  for (const f of facts) w.bullet(f);
  w.doc.moveDown(0.3);
  if (q.gaps.length) {
    w.sub('Khoảng trống chính');
    w.table([
      { key: 'group', label: 'Nhóm dữ liệu', width: 3 }, { key: 'status', label: 'Trạng thái', width: 1.4 },
      { key: 'risk', label: 'Ảnh hưởng', width: 1.2 }, { key: 'action', label: 'Việc cần làm', width: 3 }
    ], q.gaps, { maxRows: 10 });
  }
  if (assessment.cannot_answer.length) {
    w.sub('Câu AI chưa trả lời được');
    for (const c of assessment.cannot_answer) w.bullet(`${c.question_id}: ${c.missing} ${c.how_to_fix}`.trim());
  }
  if (assessment.data_quality_notes.length) {
    w.sub('Ghi chú');
    for (const n of assessment.data_quality_notes) w.bullet(n);
  }
}

function scopeBlock(w, definition) {
  w.heading('Phạm vi & giới hạn');
  for (const n of definition.scopeNotes) w.bullet(n);
  w.sub('Khung tham chiếu');
  for (const r of definition.references) w.bullet(r);
  w.sub('Báo cáo này không');
  for (const n of definition.never) w.bullet(n.charAt(0).toLowerCase() + n.slice(1), { color: C.muted });
  w.doc.moveDown(0.3);
  w.para('Kết quả do AI diễn giải từ số liệu hệ thống; chỉ trở thành kết quả được xác minh khi một bên độc lập có năng lực đánh giá theo phạm vi tương ứng.', { size: 8.5, color: C.muted });
}

function versionBlock(w, definition, meta) {
  w.ensure(210);
  w.heading('Thông tin phiên bản');
  const rows = [
    { k: 'Mã báo cáo', v: `${definition.code} — ${definition.title}` },
    { k: 'Phiên bản định nghĩa / bộ câu hỏi', v: `${definition.version} / ${definition.questionSetVersion}` },
    { k: 'Mô hình đánh giá', v: `${meta.provider || '—'} · ${meta.model || '—'}` },
    { k: 'Mã băm số liệu (SHA-256)', v: meta.snapshotSha256 || '—' },
    { k: 'ID báo cáo', v: meta.reportId || '—' },
    { k: 'Ngày tạo', v: fmtDate(meta.createdAt) }
  ];
  w.table([{ key: 'k', label: 'Mục', width: 2.6, bold: true }, { key: 'v', label: 'Giá trị', width: 6 }], rows, { size: 8.5 });
  const reviewed = meta.reviewedBy ? `${meta.reviewedBy} — ngày ${fmtDate(meta.reviewedAt)}` : '................................................   Ngày: ..................';
  w.para(`Đã xem bởi: ${reviewed}`, { size: 10, bold: true });
}

function footers(doc, definition, snapshot) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const y = doc.page.height - 40;
    doc.moveTo(M, y - 6).lineTo(doc.page.width - M, y - 6).strokeColor(C.line).lineWidth(0.5).stroke();
    const text = `${definition.title} · ${snapshot.meta.periodLabel} · Trang ${i + 1}/${range.count} · Đánh giá do AI tạo${snapshot.meta.isSample ? ' · DEMO' : ''}`;
    doc.font(F).fontSize(7.5).fillColor(C.muted).text(text, M, y, { width: doc.page.width - 2 * M, align: 'center', lineBreak: false });
  }
}

/**
 * @returns {Promise<Buffer>}
 */
function renderPdf(definition, snapshot, assessment, meta) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: M, bottom: 30, left: M, right: M }, bufferPages: true, info: { Title: definition.title, Author: 'WeaveCarbon' } });
    doc.registerFont(F, path.join(FONT_DIR, 'BeVietnamPro-Regular.ttf'));
    doc.registerFont(FB, path.join(FONT_DIR, 'BeVietnamPro-Bold.ttf'));
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const w = new Writer(doc);
      cover(w, definition, snapshot, meta);
      summaryPage(w, snapshot, assessment);
      specialBlock(w, snapshot);
      qaBlock(w, definition, assessment);
      recommendationsBlock(w, assessment);
      qualityBlock(w, snapshot, assessment);
      scopeBlock(w, definition);
      versionBlock(w, definition, meta);
      footers(doc, definition, snapshot);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { renderPdf, BANNER };
