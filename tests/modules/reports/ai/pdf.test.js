const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const { renderPdf } = require('../../../../src/modules/reports/ai/pdf');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { assess } = require('../../../../src/modules/reports/ai/provider');
const { guardAssessment } = require('../../../../src/modules/reports/ai/guard');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = {
  'BC-01': { period: '2026-11' },
  'BC-02': { reportingYear: 2025 },
  'BC-03': { reportingYear: 2025 },
  'BC-04': { mode: 'single' },
  'BC-05': { includeTransport: 'yes' },
  'BC-06': { reportingYear: 2026 },
  'BC-07': {},
  'BC-09': { purpose: 'general', asOf: '2026-12-04' },
  'BC-10': { recipient: 'buyer' },
  'BC-08': { cnCode: '72085100' },
  'BC-11': {},
  'BC-12': { scenarioKind: 'historical', subjects: 'all' },
  'BC-13': {},
  'BC-14': { market: 'EU' },
  'BC-15': { period: '2026-11' }
};
const META = { reportId: 'rep-1', snapshotSha256: 'b'.repeat(64), provider: 'sample', model: 'weavecarbon-sample-rules-v1', createdAt: '2026-12-04T10:00:00.000Z' };

async function render(code, { isSample = true, metaOverrides = {} } = {}) {
  const definition = getDefinition(code);
  const sample = getSampleSource(code, PARAMS[code]);
  const source = isSample ? sample : { ...sample, isSample: false, company: { name: 'Công ty ABC' } };
  const snapshot = buildSnapshot(code, source, PARAMS[code]);
  const pack = buildDataPack(definition, snapshot);
  const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
  const guarded = guardAssessment(definition, pack, assessment).assessment;
  const buffer = await renderPdf(definition, snapshot, guarded, { ...META, ...metaOverrides });
  const parsed = await pdfParse(buffer);
  return { buffer, text: parsed.text.replace(/\s+/g, ' '), pages: parsed.numpages, definition, guarded };
}

/**
 * Phần kết quả (sau dải B, trước dải D), bỏ dải A "Phạm vi…" — nơi được phép nêu "Báo cáo này không …".
 */
function bodyText(text) {
  const start = text.indexOf('Kết quả & nhận định');
  const end = text.lastIndexOf('Phụ lục & truy vết');
  return text.slice(start, end > start ? end : undefined);
}

describe('renderPdf', () => {
  test.each(['BC-01', 'BC-02', 'BC-03', 'BC-04', 'BC-05', 'BC-06', 'BC-07', 'BC-08', 'BC-09', 'BC-10', 'BC-11', 'BC-12', 'BC-13', 'BC-14', 'BC-15'])('%s renders a 3–12 page PDF with Vietnamese text and governance footer', async (code) => {
    const { buffer, text, pages, definition } = await render(code);
    expect(buffer.slice(0, 4).toString()).toBe('%PDF');
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(pages).toBeLessThanOrEqual(12);
    expect(text).toContain('Tài liệu quản trị nội bộ');
    expect(text).toContain('chưa được xác minh độc lập');
    expect(text).toContain(definition.title);
    expect(text).toContain('DEMO');
  });

  test('every question text appears in the Q&A block', async () => {
    const { text, definition } = await render('BC-01');
    for (const q of definition.questions) expect(text).toContain(q.text.slice(0, 30));
    expect(text).toContain('Phát thải');
  });

  test('BC-03 special page: Scope chart, base-year table and the separate offsets / removals / biogenic block', async () => {
    const { text } = await render('BC-03');
    expect(text).toContain('Phát thải theo Scope');
    expect(text).toContain('So với năm cơ sở');
    expect(text).toContain('Phát thải sinh học, loại bỏ và bù trừ');
    expect(text).toContain('không trừ vào tổng');
    expect(text).toContain('Tín chỉ bù trừ đã hủy (offsets)');
  });

  test('BC-05 special page: legs with their emissions and the per-product allocation table', async () => {
    const { text } = await render('BC-05');
    expect(text).toContain('Vận chuyển theo chặng');
    expect(text).toContain('Đường biển: Cảng Cát Lái › Cảng Rotterdam');
    expect(text).toContain('Phân bổ theo sản phẩm');
    for (const header of ['Sản xuất (kgCO₂e)', 'Vận chuyển (kgCO₂e)', 'Mỗi SP (kgCO₂e)']) expect(text).toContain(header);
    expect(text).not.toMatch(/Sản xuất \(kg\)|Vận chuyển \(kg\)|Mỗi SP \(kg\)/);
    expect(text).toContain('QJ-DEN-02');
  });

  test('characters the PDF font lacks (→, ✓, ●…) are replaced, never dropped — in system text and in AI text', async () => {
    const { text } = await render('BC-05');
    expect(text).toContain('Bình Dương (VN) › Hamburg (DE)');
    const definition = getDefinition('BC-01');
    const snapshot = buildSnapshot('BC-01', getSampleSource('BC-01', PARAMS['BC-01']), PARAMS['BC-01']);
    const pack = buildDataPack(definition, snapshot);
    const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
    const guarded = guardAssessment(definition, pack, assessment).assessment;
    guarded.answers[0].conclusion = 'Điện → khí ✓ xong ● kiểm tra';
    const parsed = await pdfParse(await renderPdf(definition, snapshot, guarded, META));
    expect(parsed.text.replace(/\s+/g, ' ')).toContain('Điện › khí ✓ xong • kiểm tra'.replace('✓', '•'));
  });

  test('BC-10 special page: evidence coverage by stage and the recipient checklist', async () => {
    const { text } = await render('BC-10');
    expect(text).toContain('Độ phủ bằng chứng theo giai đoạn');
    expect(text).toContain('Vận chuyển & lưu kho');
    expect(text).toContain('Bên nhận thường hỏi');
    expect(text).toContain('Số PCF khớp lần tính mới nhất');
    // Cụm cấm chỉ được xuất hiện trong mục "Báo cáo này không…" ở cuối, không ở phần đánh giá.
    expect(bodyText(text)).not.toMatch(/đạt chuẩn thẩm tra|đủ điều kiện được chấp nhận/);
  });

  test('BC-06 special page: cumulative emissions against the pro-rata quota, initiatives in the position', async () => {
    const { text } = await render('BC-06');
    expect(text).toContain('Phát thải lũy kế so với hạn ngạch');
    expect(text).toContain('Hạn ngạch chia đều');
    expect(text).toContain('Sáng kiến tính vào vị thế');
  });

  test('BC-08 special page: scope screening and embedded emissions per tonne, never a financial figure', async () => {
    const { text } = await render('BC-08');
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toMatch(/Sàng lọc phạm vi/);
    expect(flat).toMatch(/cần hải quan \/ pháp lý rà soát/);
    expect(flat).toMatch(/Phát thải nội hàm trên mỗi tấn/);
    expect(flat).toMatch(/0,772/);
    // Ô KPI không làm tròn 0,297 thành 0,3 hay 0,772 thành 0,77.
    expect(flat).not.toMatch(/(^|\s)(0,3|0,77|0,29)(\s|$)/);
    expect(flat).not.toMatch(/EUR|€|giá chứng chỉ (là|:)/);
  });

  test('BC-11 special page: supplier grid by carbon and dependency, then the ranking', async () => {
    const { text } = await render('BC-11');
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toMatch(/Ma trận nhà cung cấp/);
    expect(flat).toMatch(/Carbon cao/);
    expect(flat).toMatch(/Phụ thuộc cao/);
    expect(flat).toMatch(/Bao bì Minh Phát, Phụ liệu Á Châu/);
    expect(flat).toMatch(/78,4/);
  });

  test('BC-12 special page: location × hazard heatmap and priority list, labelled as initial screening', async () => {
    const { text } = await render('BC-12');
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toMatch(/Bảng nhiệt địa điểm × hiểm họa/);
    expect(flat).toMatch(/Nắng nóng/);
    expect(flat).toMatch(/Mưa cực đoan/);
    expect(flat).toMatch(/sàng lọc ban đầu/i);
    expect(flat).toMatch(/Danh sách ưu tiên/);
  });

  test('BC-15 special page: data-loss timeline per device, never calling a gap zero consumption', async () => {
    const { text } = await render('BC-15');
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toMatch(/Dòng thời gian mất dữ liệu/);
    expect(flat).toMatch(/WN-03/);
    expect(flat).toMatch(/Mất kết nối/);
    expect(flat).toMatch(/không coi là tiêu thụ bằng 0/);
    expect(flat).toMatch(/Khoảng mất dữ liệu dài nhất/);
  });

  test('Bức tranh chung in đủ mã dẫn chứng của từng ý (tối đa 4), không cắt mã đang trích', async () => {
    const { text } = await render('BC-15');
    const overview = text.slice(text.indexOf('Bức tranh chung'), text.indexOf('Chỉ số chính'));
    for (const ref of ['KPI-01', 'KPI-02', 'THIETBI-3', 'THIETBI-2', 'KPI-03', 'MATDL-3']) expect(overview).toContain(ref);
  });

  test('BC-14 special page: requirement × dossier matrix, with the specialist-confirmation caveat', async () => {
    const { text } = await render('BC-14');
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toMatch(/Ma trận yêu cầu/);
    expect(flat).toMatch(/Có khả năng áp dụng/);
    expect(flat).toMatch(/Cần chuyên gia xác nhận/);
    expect(flat).toMatch(/Sắp hết hạn \(31\/12\/2026\)/);
    expect(flat).toMatch(/không phải kết luận pháp lý/);
  });

  test('BC-13 special page: cross-check table with match / mismatch lights and the document checklist', async () => {
    const { text } = await render('BC-13');
    expect(text).toContain('Đối chiếu chéo chứng từ');
    expect(text).toContain('Lệch');
    expect(text).toContain('Danh mục chứng từ');
    expect(text).toContain('Dữ liệu tờ khai nhập khẩu EU (R05)');
    expect(bodyText(text)).not.toMatch(/hợp lệ để thông quan/);
  });

  test('BC-07 special page: pathway to target and initiative progress table', async () => {
    const { text } = await render('BC-07');
    expect(text).toContain('Lộ trình giảm phát thải');
    expect(text).toContain('Mức nếu đạt mục tiêu');
    expect(text).toContain('Tiến độ sáng kiến');
    expect(text).toContain('Trễ hạn');
  });

  test('real data PDF has no DEMO mark', async () => {
    const { text } = await render('BC-09', { isSample: false });
    expect(text).not.toContain('DEMO');
  });

  test('hero KPI label uses light-on-dark color and closing cards are never truncated', async () => {
    const { text } = await render('BC-01');
    expect(text).toContain('Người duyệt rà soát trước khi sử dụng ra bên ngoài; thực hiện xác minh độc lập khi áp dụng.');
    expect(text).toContain('XÁC NHẬN & PHÊ DUYỆT NỘI BỘ');
    expect(text).not.toContain('BÁO CÁO CARBON AI');
  });

  test('version block shows model, hash and reviewed-by line', async () => {
    const { text } = await render('BC-01', { metaOverrides: { reviewedBy: 'Nguyễn Văn A', reviewedAt: '2026-12-05T00:00:00.000Z' } });
    expect(text).toContain('weavecarbon-sample-rules-v1');
    expect(text).toContain('b'.repeat(16));
    expect(text).toContain('Đã xem bởi');
    expect(text).toContain('Nguyễn Văn A');
  });

  test('a removed answer is shown with the fallback sentence', async () => {
    const definition = getDefinition('BC-01');
    const snapshot = buildSnapshot('BC-01', getSampleSource('BC-01', {}), PARAMS['BC-01']);
    const pack = buildDataPack(definition, snapshot);
    const raw = (await assess({ definition, dataPack: pack, provider: 'sample' })).assessment;
    raw.answers[0].conclusion = 'Đã đạt chuẩn.';
    const guarded = guardAssessment(definition, pack, raw).assessment;
    const parsed = await pdfParse(await renderPdf(definition, snapshot, guarded, META));
    expect(parsed.text.replace(/\s+/g, ' ')).toContain('Không tạo được nhận định tự động cho câu này.');
  });
});
