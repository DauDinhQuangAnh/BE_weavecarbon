/** Dựng file XLSX theo khung chung (spec §1.10): Tổng quan → các sheet số liệu → Nguồn & phương pháp. */
const ExcelJS = require('exceljs');
const { dataChecks, LEVEL_LABEL } = require('./issueChecks');
const { UI_EN } = require('./i18n/en');

const BRAND = 'FF1A7A4A';
const BRAND_LIGHT = 'FFE8F5EE';
const HEADER_FILL = 'FFDCEBE2';
const STATUS_FILL = { ok: 'FFE8F5EE', watch: 'FFFFF6E0', risk: 'FFFDECEA', missing: 'FFEEEEEE' };
const STATUS_LABEL = { ok: 'Ổn', watch: 'Cần chú ý', risk: 'Rủi ro', missing: 'Thiếu dữ liệu' };
const CHECK_FILL = { pass: 'FFDCFCE7', warning: 'FFFEF3C7', blocker: 'FFFFE4E6', info: 'FFDBEAFE' };
const CHECK_FONT = { pass: 'FF166534', warning: 'FF92400E', blocker: 'FF9F1239', info: 'FF1E40AF' };
const DATA_HEADER_ROW = 4;

function fill(argb) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function title(ws, text, { size = 14, color = BRAND } = {}) {
  const cell = ws.getCell('A1');
  cell.value = text;
  cell.font = { bold: true, size, color: { argb: color } };
}

function sectionHeader(ws, rowNumber, text, width = 6) {
  const row = ws.getRow(rowNumber);
  row.getCell(1).value = text;
  row.getCell(1).font = { bold: true, color: { argb: BRAND } };
  for (let c = 1; c <= width; c += 1) row.getCell(c).fill = fill(BRAND_LIGHT);
}

function buildOverview(wb, definition, snapshot, meta) {
  const en = meta?.locale === 'en';
  const ui = en ? UI_EN.xlsx : null;
  const statusLabels = en ? UI_EN.status : STATUS_LABEL;
  const ws = wb.addWorksheet(en ? ui.overviewSheet : 'Tổng quan', { properties: { tabColor: { argb: BRAND } } });
  ws.columns = [{ width: 38 }, { width: 18 }, { width: 22 }, { width: 16 }, { width: 14 }, { width: 16 }];
  const demo = snapshot.meta.isSample ? (en ? UI_EN.demoXlsxSuffix : ' — DEMO (dữ liệu mẫu)') : '';
  title(ws, `${definition.title.toUpperCase()}${demo}`, { size: 16 });
  ws.getCell('A2').value = `${snapshot.meta.companyName} · ${snapshot.meta.subjectLabel} · ${snapshot.meta.periodLabel}`;
  ws.getCell('A2').font = { color: { argb: 'FF555555' } };
  ws.getCell('A3').value = definition.purpose;
  ws.getCell('A3').font = { italic: true, color: { argb: 'FF555555' } };

  let r = 5;
  sectionHeader(ws, r, en ? ui.kpisHeader : 'CHỈ SỐ CHÍNH');
  r += 1;
  const head = ws.getRow(r);
  (en ? ui.kpiCols : ['Chỉ số', 'Giá trị', 'Đơn vị', 'Kỳ trước', 'Thay đổi (%)', 'Trạng thái']).forEach((h, i) => {
    head.getCell(i + 1).value = h;
    head.getCell(i + 1).font = { bold: true };
    head.getCell(i + 1).fill = fill(HEADER_FILL);
  });
  for (const k of snapshot.kpis) {
    r += 1;
    const row = ws.getRow(r);
    row.getCell(1).value = k.label;
    row.getCell(2).value = k.value;
    const kpiFmt = Number.isInteger(k.digits) ? `#,##0${k.digits > 0 ? `.${'0'.repeat(k.digits)}` : ''}` : '#,##0.00';
    row.getCell(2).numFmt = kpiFmt;
    row.getCell(2).font = { bold: true };
    row.getCell(3).value = k.unit;
    row.getCell(4).value = k.previous;
    row.getCell(4).numFmt = kpiFmt;
    row.getCell(5).value = k.changePct;
    row.getCell(5).numFmt = '+0.0;-0.0;0.0';
    row.getCell(6).value = statusLabels[k.status];
    row.getCell(6).fill = fill(STATUS_FILL[k.status]);
  }

  // Các số chất lượng dữ liệu in trong PDF (phần "Chất lượng dữ liệu & phạm vi", mã dẫn chứng QUALITY).
  const q = snapshot.quality || {};
  r += 2;
  sectionHeader(ws, r, en ? ui.qualityHeader : 'CHẤT LƯỢNG DỮ LIỆU (mã QUALITY)');
  const qualityRows = en
    ? [
        [ui.qualityRows.l3, q.l3PlusPct ?? null, '0.0'],
        [ui.qualityRows.ev, q.evidencePct ?? null, '0.0'],
        [ui.qualityRows.ver, q.verifiedPct ?? null, '0.0'],
        [ui.qualityRows.assessed, q.assessedItems ?? 0, '0'],
        ...['L1', 'L2', 'L3', 'L4', 'L5'].map((level) => [`${ui.qualityRows.levelPrefix} ${level}`, q.levels?.[level] ?? 0, '0']),
        [ui.qualityRows.avg, q.avgScore ?? null, '0.00'],
        [ui.qualityRows.gaps, (q.gaps || []).length, '0']
      ]
    : [
        ['Dữ liệu đạt mức L3 trở lên (%)', q.l3PlusPct ?? null, '0.0'],
        ['Số liệu có chứng từ (%)', q.evidencePct ?? null, '0.0'],
        ['Đã xác nhận hoặc đã duyệt (%)', q.verifiedPct ?? null, '0.0'],
        ['Số nhóm dữ liệu đã đánh giá', q.assessedItems ?? 0, '0'],
        ...['L1', 'L2', 'L3', 'L4', 'L5'].map((level) => [`Mức ${level}`, q.levels?.[level] ?? 0, '0']),
        ['Điểm chất lượng trung bình (1–5)', q.avgScore ?? null, '0.00'],
        ['Số khoảng trống dữ liệu', (q.gaps || []).length, '0']
      ];
  for (const [label, value, numFmt] of qualityRows) {
    r += 1;
    const row = ws.getRow(r);
    row.getCell(1).value = label;
    row.getCell(2).value = value;
    row.getCell(2).numFmt = numFmt;
    if (value === null) row.getCell(3).value = en ? ui.noData : 'Chưa có dữ liệu';
  }

  // Kiểm tra trước khi phát hành: 6 kiểm tra dữ liệu, trùng từng chữ với PDF (4 kiểm tra về AI chỉ có trong PDF).
  r += 2;
  sectionHeader(ws, r, en ? 'PRE-ISSUE CHECKS' : 'KIỂM TRA TRƯỚC KHI PHÁT HÀNH');
  r += 1;
  const checkHead = ws.getRow(r);
  (en ? ['Check', 'Status', 'Details'] : ['Kiểm tra', 'Trạng thái', 'Chi tiết']).forEach((h, i) => {
    checkHead.getCell(i + 1).value = h;
    checkHead.getCell(i + 1).font = { bold: true };
    checkHead.getCell(i + 1).fill = fill(HEADER_FILL);
  });
  for (const check of dataChecks(snapshot, { locale: en ? 'en' : 'vi' })) {
    r += 1;
    const row = ws.getRow(r);
    row.getCell(1).value = check.label;
    row.getCell(2).value = LEVEL_LABEL[check.level];
    row.getCell(2).font = { bold: true, color: { argb: CHECK_FONT[check.level] } };
    row.getCell(2).fill = fill(CHECK_FILL[check.level]);
    row.getCell(3).value = check.detail;
  }
  r += 1;
  ws.getRow(r).getCell(1).value = en
    ? '• 4 checks on the AI assessment (answers, Guard, confidence, verification) are in the PDF.'
    : '• 4 kiểm tra về nhận định AI (câu trả lời, Guard, độ tin cậy, xác minh) nằm trong bản PDF.';
  ws.getRow(r).getCell(1).font = { italic: true, color: { argb: 'FF555555' } };

  r += 2;
  sectionHeader(ws, r, en ? ui.contentsHeader : 'BÁO CÁO NÀY GỒM');
  r += 1;
  const listHead = ws.getRow(r);
  (en ? ui.contentsCols : ['Sheet', 'Nội dung', 'Dùng để']).forEach((h, i) => {
    listHead.getCell(i + 1).value = h;
    listHead.getCell(i + 1).font = { bold: true };
    listHead.getCell(i + 1).fill = fill(HEADER_FILL);
  });
  for (const s of snapshot.sheets) {
    r += 1;
    const row = ws.getRow(r);
    row.getCell(1).value = { text: `→ ${s.name}`, hyperlink: `#'${s.name}'!A1` };
    row.getCell(1).font = { color: { argb: 'FF0B5394' }, underline: true };
    row.getCell(2).value = s.description;
    row.getCell(3).value = s.purpose;
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
  }

  r += 2;
  sectionHeader(ws, r, en ? ui.howToHeader : 'CÁCH ĐỌC');
  const howTo = en ? ui.howToLines : [
    'Bảng "Chỉ số chính" cho bức tranh chung; màu xanh = ổn, vàng = cần chú ý, đỏ = rủi ro, xám = thiếu dữ liệu.',
    'Bấm tên sheet ở mục "Báo cáo này gồm" để mở chi tiết. Mỗi dòng có cột "Mã" để đối chiếu với bản đánh giá PDF.',
    'Mọi con số do hệ thống WeaveCarbon tính từ dữ liệu đã nhập; bản PDF chỉ diễn giải các con số này.'
  ];
  for (const line of howTo) { r += 1; ws.getRow(r).getCell(1).value = `• ${line}`; }

  r += 2;
  sectionHeader(ws, r, en ? ui.notesHeader : 'LƯU Ý');
  for (const note of definition.scopeNotes) { r += 1; ws.getRow(r).getCell(1).value = `• ${note}`; }
  if (snapshot.meta.isSample) {
    r += 1;
    ws.getRow(r).getCell(1).value = `• ${en ? ui.demoNote : 'Đây là DỮ LIỆU MẪU để dùng thử, không phản ánh doanh nghiệp thật.'}`;
  }

  r += 2;
  const footer = ws.getRow(r);
  footer.getCell(1).value = en
    ? ui.footer(definition.code, definition.version, meta.snapshotSha256, meta.reportId)
    : `Mã báo cáo ${definition.code} · Phiên bản ${definition.version} · Mã số liệu ${meta.snapshotSha256.slice(0, 16)}… · ID ${meta.reportId}`;
  footer.getCell(1).font = { size: 8, color: { argb: 'FF888888' } };
  ws.views = [{ showGridLines: false }];
}

function buildDataSheet(wb, s, isSample, locale = 'vi') {
  const en = locale === 'en';
  const ui = en ? UI_EN.xlsx : null;
  const ws = wb.addWorksheet(s.name);
  const columns = [{ key: 'ref', header: en ? ui.refHeader : 'Mã' }, ...s.columns];
  ws.columns = columns.map((c) => ({ key: c.key, width: Math.min(Math.max(String(c.header).length + 4, c.key === 'ref' ? 12 : 14), 48) }));
  title(ws, `${s.name}${isSample ? ' — DEMO' : ''}`, { size: 13 });
  ws.getCell('A2').value = s.description;
  ws.getCell('A3').value = `${en ? ui.purposePrefix : 'Dùng để:'} ${s.purpose}`;
  ws.getCell('A2').font = { color: { argb: 'FF555555' } };
  ws.getCell('A3').font = { italic: true, color: { argb: 'FF555555' } };

  const header = ws.getRow(DATA_HEADER_ROW);
  columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true };
    cell.fill = fill(HEADER_FILL);
    cell.alignment = { wrapText: true, vertical: 'middle' };
  });

  if (!s.rows.length) {
    ws.getRow(DATA_HEADER_ROW + 1).getCell(1).value = en ? 'No records available in this report scope.' : 'Không có dữ liệu cho mục này trong phạm vi báo cáo.';
    ws.getRow(DATA_HEADER_ROW + 1).getCell(1).font = { italic: true, color: { argb: 'FF888888' } };
  }
  s.rows.forEach((row, index) => {
    const excelRow = ws.getRow(DATA_HEADER_ROW + 1 + index);
    columns.forEach((c, i) => {
      const cell = excelRow.getCell(i + 1);
      const value = row[c.key];
      cell.value = value === undefined ? null : value;
      if (typeof value === 'number' && c.numFmt) cell.numFmt = c.numFmt;
      if (typeof value === 'string' && value.length > 40) cell.alignment = { wrapText: true, vertical: 'top' };
    });
  });

  ws.views = [{ state: 'frozen', ySplit: DATA_HEADER_ROW, xSplit: 0 }];
  if (s.rows.length) {
    ws.autoFilter = { from: { row: DATA_HEADER_ROW, column: 1 }, to: { row: DATA_HEADER_ROW + s.rows.length, column: columns.length } };
  }
}

/**
 * @returns {Promise<Buffer>}
 */
async function buildWorkbook(definition, snapshot, meta = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WeaveCarbon';
  wb.title = definition.title;
  buildOverview(wb, definition, snapshot, meta);
  for (const s of snapshot.sheets) buildDataSheet(wb, s, snapshot.meta.isSample, meta.locale || 'vi');
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { buildWorkbook };
