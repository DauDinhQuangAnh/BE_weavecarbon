const { createAiReportService, createMemoryRepository } = require('../../../../src/modules/reports/ai/service');
const { AiUnavailableError, runAssessment } = require('../../../../src/modules/reports/ai/provider');

const COMPANY = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';

function setup({ runner, loadSource } = {}) {
  const repository = createMemoryRepository();
  const queue = { tasks: [], async enqueueWithReceipt(task) { this.tasks.push(task); return { accepted: true, id: `job-${this.tasks.length}` }; } };
  const calls = { runner: 0 };
  const sampleRunner = (args) => { calls.runner += 1; return runAssessment({ ...args, provider: 'sample' }); };
  const service = createAiReportService({
    repository,
    queue,
    db: {},
    loadSource: loadSource || (async () => ({ ok: false, code: 'AI_REPORT_NO_DATA', message: 'Kỳ này chưa có dữ liệu hoạt động.' })),
    assessmentRunner: runner ? (args) => { calls.runner += 1; return runner(args); } : sampleRunner,
    now: () => new Date('2026-12-04T10:00:00.000Z')
  });
  return { service, repository, queue, calls };
}

describe('AI report service', () => {
  test('happy path: queued → completed with both files and status history', async () => {
    const { service, repository, queue } = setup();
    const created = await service.createReport(COMPANY, USER, { code: 'BC-01', params: { period: '2026-11' }, useSample: true });
    expect(created.report.status).toBe('queued');
    expect(queue.tasks[0]).toMatchObject({ type: 'ai_report', reportId: created.report.id, companyId: COMPANY });

    await service.runReport(created.report.id, COMPANY);
    const report = await service.getReport(created.report.id, COMPANY);
    expect(report.status).toBe('completed');
    expect(report.hasXlsx).toBe(true);
    expect(report.hasPdf).toBe(true);
    expect(report.periodLabel).toBe('Tháng 11/2026');
    expect(repository.history(created.report.id)).toEqual(['queued', 'computing', 'data_ready', 'assessing', 'completed']);
    expect(report).not.toHaveProperty('xlsx');
    expect(report).not.toHaveProperty('snapshot');
  });

  test.each([
    ['BC-03', { reportingYear: 2025 }, 'Năm 2025'],
    ['BC-05', { includeTransport: 'yes' }, 'Lô LH-2026-118'],
    ['BC-10', { recipient: 'verifier' }, 'Gói lần 2 · gửi bên xác minh']
  ])('wave 2 %s with sample data runs end to end: completed, both files, nothing removed by the guard', async (code, params, periodLabel) => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code, params, useSample: true });
    await service.runReport(report.id, COMPANY);
    const after = await service.getReport(report.id, COMPANY);
    expect(after).toMatchObject({ status: 'completed', hasXlsx: true, hasPdf: true, periodLabel, removedAnswers: 0 });
    expect((await service.getFile(report.id, COMPANY, 'pdf')).buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  test.each([
    ['BC-06', { reportingYear: 2026 }, 'Năm 2026'],
    ['BC-07', {}, 'Tính đến 04/12/2026'],
    ['BC-08', { cnCode: '7208 51 00' }, '01/01/2026–30/06/2026'],
    ['BC-13', {}, 'Lô LH-2026-118'],
    ['BC-14', {}, 'Thị trường EU · 20/11/2026']
  ])('wave 3 %s with sample data runs end to end: completed, both files, nothing removed by the guard', async (code, params, periodLabel) => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code, params, useSample: true });
    await service.runReport(report.id, COMPANY);
    const after = await service.getReport(report.id, COMPANY);
    expect(after).toMatchObject({ status: 'completed', hasXlsx: true, hasPdf: true, periodLabel, removedAnswers: 0 });
    expect((await service.getFile(report.id, COMPANY, 'pdf')).buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  test.each([
    ['BC-11', {}, '01/07/2026–31/12/2026'],
    ['BC-12', {}, 'Quan trắc 1995–2024'],
    ['BC-15', { period: '2026-11' }, 'Tháng 11/2026']
  ])('wave 4 %s with sample data runs end to end: completed, both files, nothing removed by the guard', async (code, params, periodLabel) => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code, params, useSample: true });
    await service.runReport(report.id, COMPANY);
    const after = await service.getReport(report.id, COMPANY);
    expect(after).toMatchObject({ status: 'completed', hasXlsx: true, hasPdf: true, periodLabel, removedAnswers: 0 });
    expect((await service.getFile(report.id, COMPANY, 'pdf')).buffer.slice(0, 4).toString()).toBe('%PDF');
  });

  test('BC-15: the period is required before anything is queued', async () => {
    const { service, queue } = setup();
    expect(await service.createReport(COMPANY, USER, { code: 'BC-15', params: {}, useSample: true }))
      .toMatchObject({ blocked: true, code: 'AI_REPORT_INVALID_PARAMS', message: 'Kỳ báo cáo là bắt buộc.' });
    expect(queue.tasks).toHaveLength(0);
  });

  test('BC-08: a textile CN code is blocked with an explanation, even with sample data, and nothing is queued', async () => {
    const { service, queue } = setup();
    const result = await service.createReport(COMPANY, USER, { code: 'BC-08', params: { cnCode: '61091000' }, useSample: true });
    expect(result).toMatchObject({ blocked: true, code: 'AI_REPORT_CBAM_OUT_OF_SCOPE', message: expect.stringMatching(/dệt may/) });
    expect(queue.tasks).toHaveLength(0);
  });

  test('missing API key yields partial with xlsx', async () => {
    const { service } = setup({ runner: async () => { throw new AiUnavailableError('GEMINI_API_KEY chưa được cấu hình trên máy chủ.'); } });
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-09', params: { purpose: 'general' }, useSample: true });
    await service.runReport(report.id, COMPANY);
    const after = await service.getReport(report.id, COMPANY);
    expect(after.status).toBe('partial');
    expect(after.errorCode).toBe('AI_UNAVAILABLE');
    expect(after.hasXlsx).toBe(true);
    expect(after.hasPdf).toBe(false);
    expect((await service.getFile(report.id, COMPANY, 'xlsx')).buffer.length).toBeGreaterThan(1000);
    expect(await service.getFile(report.id, COMPANY, 'pdf')).toBeNull();
  });

  test('reassess turns partial into completed', async () => {
    let fail = true;
    const { service, queue } = setup({
      runner: async (args) => {
        if (fail) throw new AiUnavailableError('tạm thời lỗi');
        return runAssessment({ ...args, provider: 'sample' });
      }
    });
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-04', params: { mode: 'single' }, useSample: true });
    await service.runReport(report.id, COMPANY);
    fail = false;
    const again = await service.reassess(report.id, COMPANY);
    expect(again.report.status).toBe('assessing');
    const task = queue.tasks[queue.tasks.length - 1];
    expect(task.phase).toBe('assess');
    await service.runReport(task.reportId, task.companyId, { phase: task.phase });
    expect((await service.getReport(report.id, COMPANY)).status).toBe('completed');
  });

  test('identical snapshot reuses the previous assessment unless forced', async () => {
    const { service, calls } = setup();
    const a = await service.createReport(COMPANY, USER, { code: 'BC-01', params: { period: '2026-11' }, useSample: true });
    await service.runReport(a.report.id, COMPANY);
    const b = await service.createReport(COMPANY, USER, { code: 'BC-01', params: { period: '2026-11' }, useSample: true });
    await service.runReport(b.report.id, COMPANY);
    expect(calls.runner).toBe(1);
    expect((await service.getReport(b.report.id, COMPANY)).status).toBe('completed');
    await service.reassess(b.report.id, COMPANY);
    await service.runReport(b.report.id, COMPANY, { phase: 'assess' });
    expect(calls.runner).toBe(2);
  });

  test('real-data gate failure is returned as blocked and nothing is queued', async () => {
    const { service, queue } = setup();
    const result = await service.createReport(COMPANY, USER, { code: 'BC-01', params: { period: '2026-11' }, useSample: false });
    expect(result).toEqual({ blocked: true, code: 'AI_REPORT_NO_DATA', message: 'Kỳ này chưa có dữ liệu hoạt động.' });
    expect(queue.tasks).toHaveLength(0);
    expect(await service.listReports(COMPANY)).toHaveLength(0);
  });

  test('invalid params are rejected with a Vietnamese message', async () => {
    const { service } = setup();
    expect(await service.createReport(COMPANY, USER, { code: 'BC-02', params: {}, useSample: true }))
      .toMatchObject({ blocked: true, code: 'AI_REPORT_INVALID_PARAMS', message: expect.stringMatching(/Năm kiểm kê/) });
    expect(await service.createReport(COMPANY, USER, { code: 'BC-01', params: { period: '11-2026' }, useSample: true }))
      .toMatchObject({ code: 'AI_REPORT_INVALID_PARAMS' });
    expect(await service.createReport(COMPANY, USER, { code: 'BC-99', params: {}, useSample: true }))
      .toMatchObject({ code: 'AI_REPORT_UNKNOWN' });
  });

  test('reports and files are tenant scoped', async () => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-09', params: {}, useSample: true });
    await service.runReport(report.id, COMPANY);
    expect(await service.getReport(report.id, OTHER)).toBeNull();
    expect(await service.getFile(report.id, OTHER, 'pdf')).toBeNull();
    expect(await service.listReports(OTHER)).toEqual([]);
  });

  test('marking as reviewed stores the name and re-renders the PDF', async () => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-09', params: {}, useSample: true });
    await service.runReport(report.id, COMPANY);
    const before = await service.getFile(report.id, COMPANY, 'pdf');
    const reviewed = await service.markReviewed(report.id, COMPANY, { name: 'Trần Thị B' });
    expect(reviewed.report.reviewedBy).toBe('Trần Thị B');
    const after = await service.getFile(report.id, COMPANY, 'pdf');
    expect(after.buffer.equals(before.buffer)).toBe(false);
    expect(await service.markReviewed(report.id, COMPANY, { name: '' })).toMatchObject({ blocked: true });
  });

  test('download filename is ASCII and carries code, period and DEMO flag', async () => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-01', params: { period: '2026-11' }, useSample: true });
    await service.runReport(report.id, COMPANY);
    const file = await service.getFile(report.id, COMPANY, 'xlsx');
    expect(file.filename).toBe('BC-01_Thang-11-2026_DEMO.xlsx');
    expect(file.mime).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
});

describe('chi tiết báo cáo kèm kiểm tra trước phát hành', () => {
  const { countChecks } = require('../../../../src/modules/reports/ai/issueChecks');

  test('báo cáo hoàn tất trả checks (10 dòng) và scan tính từ snapshot đã lưu; danh sách không kèm', async () => {
    const { service, repository } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-03', params: { reportingYear: 2025 }, useSample: true });
    await service.runReport(report.id, COMPANY);
    const detail = await service.getReport(report.id, COMPANY);
    expect(detail.status).toBe('completed');
    expect(detail.checks.items).toHaveLength(10);
    const { pass, warning, blocker, info } = detail.checks;
    expect({ pass, warning, blocker, info }).toEqual(countChecks(detail.checks.items));
    const row = await repository.findById(report.id, COMPANY);
    expect(detail.scan).toEqual({
      dataRows: row.snapshot.sheets.reduce((n, sh) => n + sh.rows.length, 0),
      sheets: row.snapshot.sheets.length,
      evidencePct: row.snapshot.quality.evidencePct
    });
    const [listed] = await service.listReports(COMPANY);
    expect(listed.checks).toBeUndefined();
  });

  test('báo cáo chưa có snapshot trả checks và scan là null', async () => {
    const { service } = setup();
    const { report } = await service.createReport(COMPANY, USER, { code: 'BC-03', params: { reportingYear: 2025 }, useSample: true });
    const detail = await service.getReport(report.id, COMPANY);
    expect(detail.checks).toBeNull();
    expect(detail.scan).toBeNull();
  });
});

describe('in-flight limit', () => {
  test('refuses a new report while 5 are still running for the company', async () => {
    const repository = createMemoryRepository();
    const service = createAiReportService({ repository, queue: { enqueueWithReceipt: async () => ({}) } });
    for (let i = 0; i < 5; i += 1) {
      const ok = await service.createReport('company-x', 'u', { code: 'BC-09', params: {}, useSample: true });
      expect(ok.report).toBeTruthy();
    }
    const sixth = await service.createReport('company-x', 'u', { code: 'BC-09', params: {}, useSample: true });
    expect(sixth).toMatchObject({ blocked: true, code: 'AI_REPORT_TOO_MANY_RUNNING' });
    expect(sixth.message).toMatch(/đang chạy/);
    const other = await service.createReport('company-y', 'u', { code: 'BC-09', params: {}, useSample: true });
    expect(other.report).toBeTruthy();
  });
});
