const ExcelJS = require('exceljs');
const { buildWorkbook } = require('../../../../src/modules/reports/ai/xlsx');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { dataChecks, LEVEL_LABEL } = require('../../../../src/modules/reports/ai/issueChecks');

async function workbookFor(code, params, sourceOverride = null) {
  const source = sourceOverride || getSampleSource(code, params);
  const snapshot = buildSnapshot(code, source, params);
  const buffer = await buildWorkbook(getDefinition(code), snapshot, { reportId: 'r-1', snapshotSha256: 'a'.repeat(64) });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return { wb, snapshot, buffer };
}

describe('buildWorkbook', () => {
  test.each([
    ['BC-01', { period: '2026-11' }],
    ['BC-02', { reportingYear: 2025 }],
    ['BC-03', { reportingYear: 2025 }],
    ['BC-04', { mode: 'portfolio' }],
    ['BC-05', { includeTransport: 'yes' }],
    ['BC-06', { reportingYear: 2026 }],
    ['BC-07', {}],
    ['BC-09', { purpose: 'general', asOf: '2026-12-04' }],
    ['BC-10', { recipient: 'buyer' }],
    ['BC-08', { cnCode: '72085100' }],
    ['BC-11', {}],
    ['BC-12', { scenarioKind: 'historical', subjects: 'all' }],
    ['BC-13', {}],
    ['BC-14', { market: 'EU' }],
    ['BC-15', { period: '2026-11' }]
  ])('%s: Tổng quan first, method sheet last, at most 8 sheets', async (code, params) => {
    const { wb, snapshot, buffer } = await workbookFor(code, params);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    const names = wb.worksheets.map((ws) => ws.name);
    expect(names[0]).toBe('Tổng quan');
    expect(names[names.length - 1]).toBe('Nguồn & phương pháp');
    expect(names.length).toBeLessThanOrEqual(8);
    expect(names.slice(1)).toEqual(snapshot.sheets.map((s) => s.name));
  });

  test('overview marks sample data with DEMO and lists every sheet with a link', async () => {
    const { wb, snapshot } = await workbookFor('BC-01', { period: '2026-11' });
    const ws = wb.getWorksheet('Tổng quan');
    expect(String(ws.getCell('A1').value)).toContain('DEMO');
    const links = [];
    ws.eachRow((row) => row.eachCell((cell) => {
      if (cell.value && typeof cell.value === 'object' && cell.value.hyperlink) links.push(cell.value.hyperlink);
    }));
    for (const s of snapshot.sheets) expect(links).toContain(`#'${s.name}'!A1`);
  });

  test('KPI values are stored as numbers', async () => {
    const { wb, snapshot } = await workbookFor('BC-01', { period: '2026-11' });
    const ws = wb.getWorksheet('Tổng quan');
    const numbers = [];
    ws.eachRow((row) => row.eachCell((cell) => { if (typeof cell.value === 'number') numbers.push(cell.value); }));
    expect(numbers).toContain(snapshot.kpis[0].value);
  });

  test('data sheet has frozen header with units and numeric cells', async () => {
    const { wb } = await workbookFor('BC-01', { period: '2026-11' });
    const ws = wb.getWorksheet('Theo nguồn & Scope');
    expect(ws.views[0].state).toBe('frozen');
    const headerValues = ws.getRow(ws.views[0].ySplit).values.filter(Boolean);
    expect(headerValues).toContain('Phát thải (tCO₂e)');
    const tCol = headerValues.indexOf('Phát thải (tCO₂e)') + 1;
    expect(typeof ws.getRow(ws.views[0].ySplit + 1).getCell(tCol).value).toBe('number');
  });

  test('real data workbook has no DEMO mark', async () => {
    const source = { ...getSampleSource('BC-09', {}), isSample: false };
    const { wb } = await workbookFor('BC-09', { purpose: 'general', asOf: '2026-12-04' }, source);
    expect(String(wb.getWorksheet('Tổng quan').getCell('A1').value)).not.toContain('DEMO');
  });

  test('empty sheet shows a friendly note instead of a blank table', async () => {
    const { wb } = await workbookFor('BC-04', { mode: 'single', productId: 'sample-p2' });
    const ws = wb.getWorksheet('So với lần trước');
    const text = [];
    ws.eachRow((row) => row.eachCell((c) => text.push(String(c.value))));
    expect(text.join(' ')).toMatch(/Không có dữ liệu/);
  });

  test.each([
    ['BC-03', { reportingYear: 2025 }],
    ['BC-10', { recipient: 'buyer' }],
    ['BC-08', { cnCode: '72085100' }],
    ['BC-11', {}],
    ['BC-12', { scenarioKind: 'historical', subjects: 'all' }],
    ['BC-13', {}],
    ['BC-14', { market: 'EU' }],
    ['BC-15', { period: '2026-11' }]
  ])('%s: Tổng quan carries the data-quality figures printed in the PDF (QUALITY)', async (code, params) => {
    const { wb, snapshot } = await workbookFor(code, params);
    const ws = wb.getWorksheet('Tổng quan');
    const rows = {};
    ws.eachRow((row) => { if (typeof row.getCell(1).value === 'string') rows[row.getCell(1).value] = row.getCell(2).value; });
    const q = snapshot.quality;
    expect(rows['Dữ liệu đạt mức L3 trở lên (%)']).toBe(q.l3PlusPct);
    expect(rows['Số liệu có chứng từ (%)']).toBe(q.evidencePct);
    expect(rows['Đã xác nhận hoặc đã duyệt (%)']).toBe(q.verifiedPct);
    expect(rows['Số nhóm dữ liệu đã đánh giá']).toBe(q.assessedItems);
    expect(['L1', 'L2', 'L3', 'L4', 'L5'].map((l) => rows[`Mức ${l}`])).toEqual(['L1', 'L2', 'L3', 'L4', 'L5'].map((l) => q.levels[l]));
    let found = false;
    ws.eachRow((row) => { if (row.getCell(1).value === 'CHẤT LƯỢNG DỮ LIỆU (mã QUALITY)') found = true; });
    expect(found).toBe(true);
  });
});

describe('KPI number format', () => {
  test('a KPI with 3 decimal digits keeps them in the overview sheet; others keep 2', async () => {
    const { wb } = await workbookFor('BC-08', { cnCode: '72085100' });
    const ws = wb.worksheets[0];
    const formatOf = (label) => { let f = null; ws.eachRow((row) => { if (row.getCell(1).value === label) f = row.getCell(2).numFmt; }); return f; };
    expect(formatOf('Phát thải nội hàm trên mỗi tấn')).toBe('#,##0.000');
    expect(formatOf('Sản lượng của kỳ')).toBe('#,##0.00');
  });

  test('Tổng quan có mục "KIỂM TRA TRƯỚC KHI PHÁT HÀNH" đúng 6 kiểm tra dữ liệu, ghi chú 4 kiểm tra AI ở PDF', async () => {
    const { wb, snapshot } = await workbookFor('BC-03', { reportingYear: 2025 });
    const ws = wb.getWorksheet('Tổng quan');
    let headerRow = null;
    ws.eachRow((row, n) => { if (String(row.getCell(1).value || '') === 'KIỂM TRA TRƯỚC KHI PHÁT HÀNH') headerRow = n; });
    expect(headerRow).not.toBeNull();
    expect([1, 2, 3].map((c) => ws.getRow(headerRow + 1).getCell(c).value)).toEqual(['Kiểm tra', 'Trạng thái', 'Chi tiết']);
    const expected = dataChecks(snapshot);
    expected.forEach((check, i) => {
      const row = ws.getRow(headerRow + 2 + i);
      expect([row.getCell(1).value, row.getCell(2).value, row.getCell(3).value]).toEqual([check.label, LEVEL_LABEL[check.level], check.detail]);
    });
    expect(String(ws.getRow(headerRow + 2 + expected.length).getCell(1).value)).toMatch(/4 kiểm tra về nhận định AI.*PDF/);
  });

  test('bản tiếng Anh: mục "PRE-ISSUE CHECKS" trong sheet Overview dùng nhãn tiếng Anh', async () => {
    const { localizeSnapshot } = require('../../../../src/modules/reports/ai/i18n/localize');
    const definition = getDefinition('BC-03', 'en');
    const snapshot = localizeSnapshot(buildSnapshot('BC-03', getSampleSource('BC-03', { reportingYear: 2025 }), { reportingYear: 2025 }), 'en');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbook(definition, snapshot, { reportId: 'rep-1', snapshotSha256: 'a'.repeat(64), locale: 'en' }));
    const ws = wb.getWorksheet('Overview');
    let headerRow = null;
    ws.eachRow((row, n) => { if (String(row.getCell(1).value || '') === 'PRE-ISSUE CHECKS') headerRow = n; });
    expect(headerRow).not.toBeNull();
    expect([1, 2, 3].map((c) => ws.getRow(headerRow + 1).getCell(c).value)).toEqual(['Check', 'Status', 'Details']);
    expect(ws.getRow(headerRow + 2).getCell(1).value).toBe(dataChecks(snapshot, { locale: 'en' })[0].label);
  });
});

