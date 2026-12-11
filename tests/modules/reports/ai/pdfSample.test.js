/**
 * Bố cục theo mẫu WC-STEEL (spec 2026-12-09): khung trang, bìa, tổng quan, kiểm tra trước phát hành, dải A–D.
 */
const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const { renderPdf } = require('../../../../src/modules/reports/ai/pdf');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { assess } = require('../../../../src/modules/reports/ai/provider');
const { guardAssessment } = require('../../../../src/modules/reports/ai/guard');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { issueChecks, countChecks } = require('../../../../src/modules/reports/ai/issueChecks');

const META = { reportId: 'rep-1', snapshotSha256: 'b'.repeat(64), provider: 'sample', model: 'weavecarbon-sample-rules-v1', createdAt: '2026-12-04T10:00:00.000Z', status: 'completed', removedAnswers: 0 };
const PARAMS = { 'BC-01': { period: '2026-11' }, 'BC-03': { reportingYear: 2025 }, 'BC-08': { cnCode: '72085100' } };

async function render(code, { isSample = true, meta = {}, sourcePatch = null } = {}) {
  const definition = getDefinition(code);
  const params = PARAMS[code] || {};
  const sample = getSampleSource(code, params);
  let source = isSample ? sample : { ...sample, isSample: false, company: { ...(sample.company || {}), name: 'Công ty ABC' } };
  if (sourcePatch) source = sourcePatch(source);
  const snapshot = buildSnapshot(code, source, params);
  const pack = buildDataPack(definition, snapshot);
  const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
  const guarded = guardAssessment(definition, pack, assessment).assessment;
  const fullMeta = { ...META, ...meta };
  const buffer = await renderPdf(definition, snapshot, guarded, fullMeta);
  const pageTexts = [];
  await pdfParse(buffer, {
    pagerender: async (page) => {
      const content = await page.getTextContent();
      const text = content.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ');
      pageTexts.push(text);
      return text;
    }
  });
  return { definition, snapshot, assessment: guarded, meta: fullMeta, pageTexts, all: pageTexts.join(' ') };
}

describe('PDF theo mẫu WC-STEEL — khung trang', () => {
  test('đầu trang từ trang 2, chân trang có mã báo cáo và "Trang x/y"', async () => {
    const { pageTexts } = await render('BC-01');
    const n = pageTexts.length;
    pageTexts.forEach((text, i) => {
      expect(text).toContain(`Trang ${i + 1}/${n}`);
      expect(text).toContain('WC-BC-01-THANG-11-2026-DEMO');
      if (i > 0) expect(text).toContain('WEAVECARBON | BÁO CÁO QUẢN TRỊ ĐỊNH KỲ');
      expect(text).toContain('Tài liệu quản trị nội bộ');
      expect(text).not.toContain('BÁO CÁO CARBON AI');
    });
    expect(pageTexts.join(' ')).not.toMatch(/Page \d/);
  });

  test('bốn dải phần A–D theo đúng thứ tự', async () => {
    const { all } = await render('BC-01');
    const parts = ['Phạm vi, căn cứ & phương pháp', 'Kết quả & nhận định', 'Kế hoạch hành động, chất lượng dữ liệu & kết luận', 'Phụ lục & truy vết'];
    const positions = parts.map((p) => all.indexOf(p));
    positions.forEach((pos, i) => expect(pos).toBeGreaterThan(-1));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});

describe('PDF theo mẫu WC-STEEL — trang bìa', () => {
  test('logo + wordmark, viên trạng thái, tiêu đề, thẻ thông tin, 4 ô KPI, mục đích tài liệu', async () => {
    const { pageTexts, definition, snapshot } = await render('BC-03');
    const cover = pageTexts[0];
    for (const label of ['WeaveCarbon', 'INDUSTRIAL CARBON & CLIMATE DATA INFRASTRUCTURE', 'DỮ LIỆU MẪU — KHÔNG DÙNG ĐỂ NỘP', definition.title,
      'MÃ BÁO CÁO', 'WC-BC-03-NAM-2025-DEMO', 'KỲ BÁO CÁO', 'Năm 2025', 'NHÓM BÁO CÁO', 'Kiểm kê KNK', 'DOANH NGHIỆP', snapshot.meta.companyName,
      'TRẠNG THÁI PHÁT HÀNH', 'Chờ người duyệt', 'THỜI ĐIỂM TẠO', 'Mục đích tài liệu', definition.purpose, 'chưa thay thế xác minh độc lập']) {
      expect(cover).toContain(label);
    }
    for (const k of snapshot.kpis.slice(0, 4)) expect(cover).toContain(k.label.toUpperCase());
  });

  test('dữ liệu thật: viên "BẢN THẢO NỘI BỘ — CHƯA XÁC MINH ĐỘC LẬP"; đã duyệt thì ghi tên người duyệt', async () => {
    const { pageTexts } = await render('BC-03', { isSample: false, meta: { reviewedBy: 'Nguyễn Văn A', reviewedAt: '2026-12-05T08:00:00.000Z' } });
    expect(pageTexts[0]).toContain('BẢN THẢO NỘI BỘ — CHƯA XÁC MINH ĐỘC LẬP');
    expect(pageTexts[0]).not.toContain('DỮ LIỆU MẪU');
    expect(pageTexts[0]).toContain('Đã duyệt: Nguyễn Văn A');
  });

  test('tiêu đề và tên công ty rất dài vẫn nằm trong khung bìa, không đẩy nội dung sang trang 2', async () => {
    const longName = `Công ty Trách nhiệm Hữu hạn Một thành viên Dệt May Xuất khẩu Miền Nam Việt Nam ${'Chi nhánh '.repeat(4)}`.trim();
    const { pageTexts } = await render('BC-03', { isSample: false, sourcePatch: (src) => ({ ...src, company: { ...(src.company || {}), name: longName } }) });
    expect(pageTexts[0]).toContain('Mục đích tài liệu');
    expect(pageTexts[1]).not.toContain('Mục đích tài liệu');
  });
});

/** Mục lục trang 2: "n. Tiêu đề  trang". Trả về [{ number, title, page }]. */
function tocEntries(page2) {
  const idx = page2.indexOf('1. Đối tượng');
  const raw = idx >= 0 ? page2.slice(idx) : page2.slice(page2.indexOf('Cấu trúc báo cáo') + 'Cấu trúc báo cáo'.length);
  const toc = raw.split(/ WEAVECARBON \| | WC-BC-/)[0];
  const parts = toc.split(/(?:^| )(\d{1,2})\. /).slice(1);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = parts[i + 1].trim().match(/^(.*) (\d+)$/);
    if (m) out.push({ number: Number(parts[i]), title: m[1].trim(), page: Number(m[2]) });
  }
  return out;
}

describe('PDF theo mẫu WC-STEEL — tổng quan, kiểm tra, phụ lục', () => {
  test('trang 2: REPORT OVERVIEW, thẻ kiểm soát, 4 ô kiểm tra đúng số, mục lục trỏ đúng trang', async () => {
    const r = await render('BC-03');
    const page2 = r.pageTexts[1];
    for (const label of ['REPORT OVERVIEW', 'Tóm tắt báo cáo & kiểm soát tài liệu', 'MÃ BÁO CÁO', 'PHÂN LOẠI', 'File Excel đi kèm', 'Cấu trúc báo cáo']) {
      expect(page2).toContain(label);
    }
    const counts = countChecks(issueChecks({ snapshot: r.snapshot, assessment: r.assessment, status: 'completed', removedAnswers: 0 }));
    for (const level of ['pass', 'warning', 'blocker', 'info']) expect(page2).toContain(`${counts[level]} ${level.toUpperCase()}`);
    const entries = tocEntries(page2);
    expect(entries.length).toBeGreaterThanOrEqual(8);
    entries.forEach((e, i) => {
      expect(e.number).toBe(i + 1);
      expect(r.pageTexts[e.page - 1]).toContain(`${e.number}. ${e.title}`);
    });
    for (const title of ['Đối tượng, mục tiêu và phạm vi', 'Căn cứ & khung tham chiếu', 'Phương pháp', 'Số liệu chính', 'Phân tích trọng tâm & phát hiện chính', 'Kế hoạch hành động ưu tiên', 'Chất lượng dữ liệu', 'Kết luận', 'Thông tin phiên bản']) {
      expect(entries.map((e) => e.title)).toContain(title);
    }
  });

  test('trang 3: ISSUE READINESS với đủ 10 kiểm tra', async () => {
    const r = await render('BC-03');
    const page3 = r.pageTexts[2];
    expect(page3).toContain('ISSUE READINESS');
    expect(page3).toContain('Kiểm tra trước khi phát hành');
    const items = issueChecks({ snapshot: r.snapshot, assessment: r.assessment, status: 'completed', removedAnswers: 0 });
    for (const c of items) expect(page3).toContain(c.label);
  });

  test('báo cáo partial: ô BLOCKER = 1 và dòng "Độ phủ phân tích bắt buộc" là BLOCKER', async () => {
    const r = await render('BC-03', { meta: { status: 'partial' } });
    expect(r.pageTexts[1]).toContain('1 BLOCKER');
    expect(r.pageTexts[2]).toMatch(/Độ phủ phân tích bắt buộc BLOCKER/);
  });

  test('phần D: AUTHORITATIVE BASIS, nguồn pháp lý / tiêu chuẩn, khối ký duyệt 3 cấp và hai thẻ trạng thái', async () => {
    const { all } = await render('BC-08');
    const d = all.slice(all.lastIndexOf('Phụ lục & truy vết'));
    for (const label of ['Thông tin phiên bản', 'AUTHORITATIVE BASIS', 'Nguồn pháp lý / tiêu chuẩn', 'XÁC NHẬN & PHÊ DUYỆT NỘI BỘ', 'TRẠNG THÁI PHÁT HÀNH', 'YÊU CẦU TIẾP THEO', 'Người duyệt rà soát trước khi sử dụng ra bên ngoài; thực hiện xác minh độc lập khi áp dụng.']) {
      expect(d).toContain(label);
    }
  });
});

describe('PDF theo mẫu WC-STEEL — bản tiếng Anh (locale = en)', () => {
  const { localizeSnapshot } = require('../../../../src/modules/reports/ai/i18n/localize');

  async function renderEn(code) {
    const params = PARAMS[code] || {};
    const definition = getDefinition(code, 'en');
    const snapshot = localizeSnapshot(buildSnapshot(code, getSampleSource(code, params), params), 'en');
    const pack = buildDataPack(definition, snapshot);
    const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample', locale: 'en' });
    const guarded = guardAssessment(definition, pack, assessment).assessment;
    const buffer = await renderPdf(definition, snapshot, guarded, { ...META, locale: 'en' });
    const pageTexts = [];
    await pdfParse(buffer, { pagerender: async (page) => { const c = await page.getTextContent(); const t = c.items.map((i) => i.str).join(' ').replace(/\s+/g, ' '); pageTexts.push(t); return t; } });
    return { pageTexts, all: pageTexts.join(' '), snapshot, assessment: guarded };
  }

  test('nhãn bố cục mới đều bằng tiếng Anh: bìa, tổng quan, kiểm tra, dải A–D, đầu/chân trang', async () => {
    const r = await renderEn('BC-03');
    const n = r.pageTexts.length;
    r.pageTexts.forEach((text, i) => {
      expect(text).toContain(`Page ${i + 1}/${n}`);
      if (i > 0) expect(text).toContain('WEAVECARBON | GHG INVENTORY');
    });
    for (const label of ['SAMPLE DATA — NOT FOR FILING', 'REPORT ID', 'REPORTING PERIOD', 'REPORT GROUP', 'GHG inventory', 'ISSUE STATUS', 'Awaiting reviewer', 'Document purpose']) {
      expect(r.pageTexts[0]).toContain(label);
    }
    expect(r.pageTexts[1]).toContain('Report summary & document control');
    expect(r.pageTexts[1]).toContain('Report structure');
    expect(r.pageTexts[2]).toContain('Pre-issue checks');
    const items = issueChecks({ snapshot: r.snapshot, assessment: r.assessment, status: 'completed', removedAnswers: 0, locale: 'en' });
    for (const c of items) expect(r.pageTexts[2]).toContain(c.label);
    for (const band of ['Scope, basis & methodology', 'Results & findings', 'Action plan, data quality & conclusion', 'Annex & traceability', 'Legal / standards basis']) {
      expect(r.all).toContain(band);
    }
    for (const vi of ['Trang ', 'MÃ BÁO CÁO', 'Kiểm tra trước khi phát hành', 'Cấu trúc báo cáo', 'Phụ lục & truy vết', 'Mục đích tài liệu', 'Chờ người duyệt', 'BÁO CÁO CARBON AI']) {
      expect(r.all).not.toContain(vi);
    }
  });
});
