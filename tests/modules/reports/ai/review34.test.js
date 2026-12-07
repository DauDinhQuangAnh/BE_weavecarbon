/**
 * Sửa theo kiểm thử độc lập Đợt 3 & 4 (07/12/2026): mỗi mục 1–13 có test riêng.
 */
const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { sampleAssessment } = require('../../../../src/modules/reports/ai/sampleAssessment');
const { guardAssessment } = require('../../../../src/modules/reports/ai/guard');

const PARAMS = {
  'BC-06': { reportingYear: 2026 }, 'BC-07': {}, 'BC-08': { cnCode: '72085100' }, 'BC-11': {},
  'BC-12': { scenarioKind: 'historical', subjects: 'all' }, 'BC-13': {}, 'BC-14': { market: 'EU' }, 'BC-15': { period: '2026-11' }
};
const CODES = Object.keys(PARAMS);

function run(code, mutate) {
  const source = JSON.parse(JSON.stringify(getSampleSource(code, PARAMS[code])));
  if (mutate) mutate(source);
  const definition = getDefinition(code);
  const snapshot = buildSnapshot(code, source, PARAMS[code]);
  const pack = buildDataPack(definition, snapshot);
  const assessment = sampleAssessment(definition, pack);
  return { definition, snapshot, pack, assessment };
}
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const rowRef = (snapshot, key, pred) => sheet(snapshot, key).rows.find(pred).ref;
const ans = (assessment, id) => assessment.answers.find((a) => a.question_id === id);
const refsOf = (a) => a.evidence.map((e) => e.ref);

describe('Mục 1 — BC-08: tiền chất tính theo hệ số gói ngành không phải "số liệu thực tế"', () => {
  const { snapshot, assessment, definition } = run('BC-08');

  test('dòng tiền chất ghi rõ là hệ số gói ngành', () => {
    const rows = sheet(snapshot, 'HOATDONG').rows;
    expect(rows.find((r) => r.part === 'Tiền chất').dataSource).toBe('Hệ số gói ngành (chưa có số NCC tiền chất)');
    expect(rows.filter((r) => r.part !== 'Tiền chất').every((r) => r.dataSource === 'Số liệu thực tế của cơ sở')).toBe(true);
  });

  test('câu 2: không kết luận "chưa dùng giá trị mặc định", cần chú ý, nêu 36,9% từ tiền chất và dẫn đủ mã', () => {
    const q2 = ans(assessment, 'BC08-Q2');
    expect(q2.status).toBe('watch');
    expect(q2.conclusion).not.toMatch(/chưa dùng giá trị mặc định|toàn bộ/);
    expect(q2.conclusion).toMatch(/36,9%/);
    expect(q2.conclusion).toMatch(/hệ số gói ngành/);
    expect(refsOf(q2)).toEqual(expect.arrayContaining(['KPI-01', 'PHATTHAI-1', 'PHATTHAI-2', 'PHATTHAI-3', 'TIENCHAT-1']));
    expect(sheet(snapshot, 'PHATTHAI').rows[2].sharePct).toBe(36.9);
  });

  test('prompt: cấm kết luận toàn bộ là số thực tế khi còn tiền chất tính theo hệ số', () => {
    expect(definition.never.join(' ')).toMatch(/số liệu thực tế.*tiền chất/);
  });
});

describe('Mục 2 & 8 — BC-11: thang L1–L5 đúng chiều (L5 cao nhất) và chỉ tiêu chất lượng từ chứng từ thật', () => {
  const { snapshot } = run('BC-11');

  test('mức chất lượng theo nguồn số liệu: số của nhà cung cấp L4/L3, ước tính L2, hệ số thay thế L1', () => {
    const dql = Object.fromEntries(sheet(snapshot, 'DOPHU').rows.map((r) => [r.supplier, r.dql]));
    expect(dql).toMatchObject({ 'Dệt Nam Phong': 'L4', 'Bao bì Minh Phát': 'L3', 'Sợi Hòa Bình': 'L2', 'Nhuộm Sài Gòn': 'L1' });
  });

  test('khối chất lượng lấy đúng mức của số liệu nhà cung cấp; % L3 trở lên = phần số thật của nhà cung cấp', () => {
    expect(snapshot.quality.levels).toEqual({ L1: 1, L2: 1, L3: 1, L4: 1, L5: 0 });
    expect(snapshot.quality.l3PlusPct).toBe(50);
    const moreReal = run('BC-11', (s) => { s.suppliers[1].carbon = { ...s.suppliers[1].carbon, source_kind: 'supplier_specific', data_quality_level: 'L4', data_quality_score: 3.9 }; });
    expect(moreReal.snapshot.quality.l3PlusPct).toBe(75);
  });

  test('% có chứng từ = số liệu có chứng từ đính kèm; % đã xác nhận = điểm đã được chuyên gia rà soát', () => {
    expect(snapshot.quality.evidencePct).toBe(40);
    expect(snapshot.quality.verifiedPct).toBe(0);
  });
});

describe('Mục 3 — dẫn chứng đủ cho mọi con số trong kết luận; trang 2 không cắt mất mã đang trích', () => {
  test('tóm tắt giữ tối đa 4 mã, đúng thứ tự dẫn chứng của câu trả lời', () => {
    for (const code of CODES) {
      const { assessment } = run(code);
      for (const s of assessment.summary) {
        const source = assessment.answers.find((a) => a.conclusion === s.statement);
        if (!source) continue;
        expect(s.refs).toEqual([...new Set(refsOf(source))].slice(0, 4));
      }
    }
  });

  test.each([
    ['BC-15', 'BC15-Q2', ['KPI-03', 'MATDL-3']],
    ['BC-15', 'BC15-Q1', ['KPI-01', 'KPI-02']],
    ['BC-06', 'BC06-Q1', ['KPI-01', 'KPI-02', 'KPI-03']],
    ['BC-07', 'BC07-Q1', ['KPI-04', 'MUCTIEU-5']],
    ['BC-13', 'BC13-Q1', ['DANHMUC-5', 'DANHMUC-6']],
    ['BC-13', 'BC13-Q3', ['KPI-03', 'TRUONG-3']],
    ['BC-14', 'BC14-Q1', ['KPI-01', 'KPI-02', 'YEUCAU-3', 'YEUCAU-5']],
    ['BC-12', 'BC12-Q3', ['KPI-04']],
    ['BC-11', 'BC11-Q2', ['KPI-03', 'NGUONSL-3']]
  ])('%s %s: mã đỡ con số nằm trong dẫn chứng và trong tóm tắt trang 2', (code, id, refs) => {
    const { assessment } = run(code);
    const a = ans(assessment, id);
    expect(refsOf(a)).toEqual(expect.arrayContaining(refs));
    const s = assessment.summary.find((x) => x.statement === a.conclusion);
    if (s) expect(s.refs).toEqual(expect.arrayContaining(refs));
  });

  test('Guard không gỡ câu nào của 8 báo cáo sau khi sửa', () => {
    for (const code of CODES) {
      const { assessment, pack, definition } = run(code);
      const guarded = guardAssessment(definition, pack, assessment);
      expect([code, guarded.removed]).toEqual([code, []]);
    }
  });
});

describe('Mục 4 — BC-13: hai chứng từ R03 phân biệt rõ; câu 1 nêu R05, R06 và chứng từ có thể đã cũ', () => {
  const { snapshot, assessment } = run('BC-13');
  test('nhãn vận đơn và phụ lục carbon khác nhau, đều thuộc nhóm R03 của hệ thống', () => {
    const labels = sheet(snapshot, 'DANHMUC').rows.map((r) => r.document);
    expect(labels).toContain('Vận đơn của hãng vận tải (R03)');
    expect(new Set(labels).size).toBe(labels.length);
    const { DOC_LABELS } = require('../../../../src/modules/reports/ai/builders/bc13');
    expect(DOC_LABELS.carbon_annex).toBe('Phụ lục carbon kèm vận đơn (R03)');
  });
  test('câu 1 nêu R05, R06 và chứng từ có thể đã cũ (KPI-05, DANHMUC-1)', () => {
    const q1 = ans(assessment, 'BC13-Q1');
    expect(q1.conclusion).toMatch(/R05/);
    expect(q1.conclusion).toMatch(/R06/);
    expect(q1.conclusion).toMatch(/cũ/);
    expect(refsOf(q1)).toEqual(expect.arrayContaining(['KPI-05', 'DANHMUC-1']));
  });
});

describe('Mục 5 — BC-14: câu 3 đúng trọng tâm; câu 1, câu 2 đủ dẫn chứng', () => {
  const { snapshot, assessment } = run('BC-14');
  test('câu 3: bộ quy tắc chưa theo dõi quy định sắp hiệu lực (dẫn PP), tách riêng hồ sơ sắp hết hạn (HOSO-3)', () => {
    const q3 = ans(assessment, 'BC14-Q3');
    expect(q3.conclusion).toMatch(/quy định sắp hiệu lực/);
    expect(q3.conclusion).toMatch(/31\/12\/2026/);
    const ppRef = rowRef(snapshot, 'PP', (r) => /37\/2026/.test(r.value));
    expect(refsOf(q3)).toEqual(expect.arrayContaining([ppRef, 'HOSO-3']));
  });
  test('câu 2: hồ sơ đã có (HOSO-1, HOSO-3), bắt buộc còn thiếu (HOSO-2), khuyến nghị còn thiếu (HOSO-4)', () => {
    const q2 = ans(assessment, 'BC14-Q2');
    expect(refsOf(q2)).toEqual(expect.arrayContaining(['HOSO-1', 'HOSO-2', 'HOSO-3', 'HOSO-4']));
    expect(q2.conclusion).toMatch(/khuyến nghị/);
  });
});

describe('Mục 6 — BC-06: tín chỉ bản nháp được nêu rõ; câu 4 không "Ổn / Cao" khi chứng từ dưới 50%', () => {
  const { snapshot, assessment, definition } = run('BC-06');
  test('builder tính mức thiếu khi không tính tín chỉ chưa xác nhận', () => {
    const rows = Object.fromEntries(sheet(snapshot, 'DUPHONG').rows.map((r) => [r.item, r.value]));
    expect(rows['Tín chỉ chưa xác nhận (nháp / chưa có chứng từ / khác năm)']).toBe(40);
    expect(rows['Thiếu (+) / thừa (−) nếu giữ tốc độ, không tính tín chỉ chưa xác nhận']).toBe(52.4);
    expect(rows['Thiếu (+) / thừa (−) nếu đạt giảm dự kiến, không tính tín chỉ chưa xác nhận']).toBe(0.4);
  });
  test('câu 2 nêu tín chỉ nháp và mức thiếu 52,4 tCO₂e, dẫn VITHE-3', () => {
    const q2 = ans(assessment, 'BC06-Q2');
    expect(q2.conclusion).toMatch(/tín chỉ nháp/);
    expect(q2.conclusion).toMatch(/52,4/);
    expect(refsOf(q2)).toEqual(expect.arrayContaining(['VITHE-3']));
    expect(definition.never.join(' ')).toMatch(/tín chỉ/);
  });
  test('câu 4: chứng từ 33,3% → Cần chú ý, độ tin cậy Trung bình', () => {
    const q4 = ans(assessment, 'BC06-Q4');
    expect(snapshot.quality.evidencePct).toBe(33.3);
    expect(q4).toMatchObject({ status: 'watch', confidence: 'medium' });
  });
});

describe('Mục 7 — BC-07: % có chứng từ, KPI-05 và câu 3', () => {
  const { snapshot, assessment } = run('BC-07');
  test('% có chứng từ tính cả kịch bản và sáng kiến hoàn thành thiếu chứng từ theo dõi', () => {
    expect(snapshot.quality.evidencePct).toBe(71.4);
  });
  test('KPI-05 chỉ đếm sáng kiến đang thực hiện', () => {
    expect(snapshot.kpis.find((k) => k.id === 'KPI-05')).toMatchObject({ label: 'Sáng kiến đang thực hiện', value: 1 });
  });
  test('câu 3 nêu SK-04 đã hoàn thành nhưng chưa có kịch bản, chứng từ theo dõi', () => {
    const q3 = ans(assessment, 'BC07-Q3');
    expect(q3.conclusion).toMatch(/SK-04/);
    expect(refsOf(q3)).toEqual(expect.arrayContaining([rowRef(snapshot, 'SANGKIEN', (r) => r.reference === 'SK-04')]));
  });
});

describe('Mục 8 — "% có chứng từ" chỉ từ chứng từ thật (BC-12, BC-15); BC-12 mức chất lượng phù hợp sàng lọc thô', () => {
  test('BC-12 và BC-15 không có chứng từ đính kèm → để trống', () => {
    expect(run('BC-12').snapshot.quality.evidencePct).toBeNull();
    expect(run('BC-15').snapshot.quality.evidencePct).toBeNull();
  });
  test('BC-12 dữ liệu sàng lọc ERA5-Land thô ở mức L2', () => {
    const { snapshot } = run('BC-12');
    expect(snapshot.quality.levels.L2).toBe(1);
    expect(snapshot.quality.l3PlusPct).toBe(0);
  });
});

describe('Mục 9 — các ý trọng yếu trong câu trả lời', () => {
  test('BC-08 câu 3 nêu cả mục "Cần rà soát" (YEUCAU-1, YEUCAU-7)', () => {
    const q3 = ans(run('BC-08').assessment, 'BC08-Q3');
    expect(q3.conclusion).toMatch(/cần rà soát/);
    expect(refsOf(q3)).toEqual(expect.arrayContaining(['YEUCAU-1', 'YEUCAU-7']));
  });
  test('BC-11 câu 2 nhắc nhà cung cấp chưa có số liệu carbon (KPI-04, NGUONSL-4)', () => {
    const q2 = ans(run('BC-11').assessment, 'BC11-Q2');
    expect(q2.conclusion).toMatch(/chưa có số liệu/);
    expect(refsOf(q2)).toEqual(expect.arrayContaining(['KPI-04', 'NGUONSL-4']));
  });
  test('BC-11 câu 4 nêu thêm Nhuộm Sài Gòn (điểm khí hậu 81, nguồn duy nhất)', () => {
    const { snapshot, assessment } = run('BC-11');
    const q4 = ans(assessment, 'BC11-Q4');
    expect(q4.conclusion).toMatch(/Nhuộm Sài Gòn/);
    expect(q4.conclusion).toMatch(/81/);
    expect(refsOf(q4)).toEqual(expect.arrayContaining([rowRef(snapshot, 'NCC', (r) => r.supplier === 'Nhuộm Sài Gòn')]));
  });
  test('BC-12 câu 1 dẫn đủ 3 địa điểm mức cao', () => {
    const q1 = ans(run('BC-12').assessment, 'BC12-Q1');
    expect(refsOf(q1)).toEqual(expect.arrayContaining(['UUTIEN-1', 'UUTIEN-2', 'UUTIEN-3']));
  });
  test('BC-15 câu 1 nêu lý do cụ thể; builder ghi lý do và số gói chưa chấp nhận', () => {
    const { snapshot, assessment } = run('BC-15');
    const rows = Object.fromEntries(sheet(snapshot, 'THIETBI').rows.map((r) => [r.device, r]));
    expect(rows['WN-03']).toMatchObject({ notAccepted: 56, issues: 'Không có dữ liệu 24 giờ cuối kỳ; hiệu chuẩn hết hạn (31/10/2026); 56 gói chưa chấp nhận; firmware cũ (2.2.0)' });
    expect(rows['WN-02'].issues).toBe('Lệch giờ 95 giây (ngưỡng 60 giây)');
    const q1 = ans(assessment, 'BC15-Q1');
    expect(q1.conclusion).toMatch(/95 giây/);
    expect(q1.conclusion).toMatch(/hiệu chuẩn/);
  });
});

describe('Mục 10 — không trùng tiêu đề cột trong sheet XLSX', () => {
  const { buildWorkbook } = require('../../../../src/modules/reports/ai/xlsx');
  test.each(CODES)('%s', async (code) => {
    const { snapshot, definition } = run(code);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildWorkbook(definition, snapshot, { reportId: 'r-1', snapshotSha256: 'a'.repeat(64) }));
    for (const s of snapshot.sheets) {
      const headers = ['Mã', ...s.columns.map((c) => c.header)];
      expect([s.name, headers.length]).toEqual([s.name, new Set(headers).size]);
    }
    expect(wb.worksheets.length).toBeGreaterThan(1);
  });
});

describe('Mục 11 — việc nên làm và đề xuất dẫn thẳng mã GAP-n', () => {
  test.each(CODES)('%s', (code) => {
    const { snapshot, assessment } = run(code);
    const gapRefs = sheet(snapshot, 'GAP').rows.map((r) => r.ref);
    for (const r of assessment.recommendations) {
      expect(r.refs.length).toBeGreaterThan(0);
      expect(r.refs.every((ref) => gapRefs.includes(ref))).toBe(true);
    }
    const action = assessment.answers[assessment.answers.length - 1];
    if (action.actions.length) expect(refsOf(action).every((ref) => gapRefs.includes(ref))).toBe(true);
  });
});

describe('Mục 12 — BC-07 không có tên cá nhân trong cột Phụ trách', () => {
  test('dùng tên bộ phận', () => {
    const owners = sheet(run('BC-07').snapshot, 'SANGKIEN').rows.map((r) => r.owner);
    expect(owners).toEqual(expect.arrayContaining(['Phòng Kỹ thuật', 'Bộ phận Cơ điện']));
    expect(owners.join(' ')).not.toMatch(/Trần|Lê Hoa|Phạm/);
  });
});

describe('Mục 13 — BC-12 chỉ nêu CMIP6 khi chạy kịch bản dự phóng', () => {
  test('quan trắc: không có CMIP6; dự phóng: có', () => {
    const refs = (snapshot) => sheet(snapshot, 'PP').rows.filter((r) => r.item === 'Khung tham chiếu').map((r) => r.value);
    expect(refs(run('BC-12').snapshot).join(' ')).not.toMatch(/CMIP6/);
    const projection = buildSnapshot('BC-12', getSampleSource('BC-12', {}), { scenarioKind: 'projection', subjects: 'all' });
    expect(refs(projection).join(' ')).toMatch(/CMIP6/);
  });
});

describe('Kiểm thử lại — mục 1: BC-12 PDF in "Khung tham chiếu" giống sheet Nguồn & phương pháp', () => {
  const pdfParse = require('pdf-parse/lib/pdf-parse.js');
  const { renderPdf } = require('../../../../src/modules/reports/ai/pdf');
  const META = { reportId: 'r', snapshotSha256: 'b'.repeat(64), provider: 'sample', model: 'm', createdAt: '2026-12-04T10:00:00.000Z' };
  async function pdfText(params) {
    const definition = getDefinition('BC-12');
    const snapshot = buildSnapshot('BC-12', getSampleSource('BC-12', params), params);
    const pack = buildDataPack(definition, snapshot);
    const guarded = guardAssessment(definition, pack, sampleAssessment(definition, pack)).assessment;
    return (await pdfParse(await renderPdf(definition, snapshot, guarded, META))).text.replace(/\s+/g, ' ');
  }
  test('kịch bản quan trắc: không in CMIP6; vẫn in ERA5-Land và TCFD', async () => {
    const text = await pdfText({ scenarioKind: 'historical', subjects: 'all' });
    expect(text).not.toMatch(/CMIP6/);
    expect(text).toMatch(/ERA5-Land \(Copernicus\)/);
    expect(text).toMatch(/TCFD — rủi ro vật lý/);
  });
  test('kịch bản dự phóng: có CMIP6', async () => {
    expect(await pdfText({ scenarioKind: 'projection', subjects: 'all' })).toMatch(/CMIP6/);
  });
});

describe('Kiểm thử lại — mục 2: confidenceFrom không trả "high" khi chứng từ hoặc phần đã xác nhận dưới 50%', () => {
  const { confidenceFrom } = require('../../../../src/modules/reports/ai/sampleAssessment');
  test.each([
    [{ l3PlusPct: 100, evidencePct: 33.3, verifiedPct: 33.3 }, 'medium'],
    [{ l3PlusPct: 100, evidencePct: 80, verifiedPct: 25 }, 'medium'],
    [{ l3PlusPct: 100, evidencePct: 49.9, verifiedPct: null }, 'medium'],
    [{ l3PlusPct: 100, evidencePct: 50, verifiedPct: 66.7 }, 'high'],
    [{ l3PlusPct: 100, evidencePct: null, verifiedPct: null }, 'high'],
    [{ l3PlusPct: 70, evidencePct: 10, verifiedPct: 10 }, 'medium'],
    [{ l3PlusPct: 40, evidencePct: 90, verifiedPct: 90 }, 'low'],
    [{ l3PlusPct: null, evidencePct: 90, verifiedPct: 90 }, 'low']
  ])('%j → %s', (quality, expected) => {
    expect(confidenceFrom(quality)).toBe(expected);
  });
  test('BC-06: câu 5 không cao hơn câu 4', () => {
    const { assessment } = run('BC-06');
    expect(ans(assessment, 'BC06-Q4').confidence).toBe('medium');
    expect(ans(assessment, 'BC06-Q5').confidence).toBe('medium');
  });
});
