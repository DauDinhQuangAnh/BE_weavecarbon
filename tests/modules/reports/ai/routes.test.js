const express = require('express');
const { createAiReportsRouter } = require('../../../../src/modules/reports/ai/routes');
const { createAiReportService, createMemoryRepository } = require('../../../../src/modules/reports/ai/service');
const { runAssessment } = require('../../../../src/modules/reports/ai/provider');

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';

async function startApp() {
  const repository = createMemoryRepository();
  const tasks = [];
  const service = createAiReportService({
    repository,
    queue: { async enqueueWithReceipt(task) { tasks.push(task); return { accepted: true }; } },
    loadSource: async () => ({ ok: false, code: 'AI_REPORT_NO_DATA', message: 'Kỳ này chưa có dữ liệu hoạt động.' }),
    assessmentRunner: (args) => runAssessment({ ...args, provider: 'sample' })
  });
  const fakeAuth = (req, res, next) => {
    req.userId = 'user-1';
    req.companyId = req.headers['x-company'] === 'none' ? null : (req.headers['x-company'] || COMPANY_A);
    next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api/ai-reports', createAiReportsRouter({ service, middlewares: [fakeAuth] }));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/ai-reports`;
  const call = (path, { method = 'GET', body, company } = {}) => fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(company ? { 'x-company': company } : {}) }, body: body ? JSON.stringify(body) : undefined
  });
  return { server, call, service, tasks };
}

describe('AI reports routes', () => {
  let ctx;
  beforeAll(async () => { ctx = await startApp(); });
  afterAll(() => new Promise((resolve) => ctx.server.close(resolve)));

  test('GET /definitions lists all reports with params and questions', async () => {
    const res = await ctx.call('/definitions');
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.data.map((d) => d.code)).toEqual(['BC-01', 'BC-02', 'BC-03', 'BC-04', 'BC-05', 'BC-06', 'BC-07', 'BC-08', 'BC-09', 'BC-10', 'BC-11', 'BC-12', 'BC-13', 'BC-14', 'BC-15']);
    expect(json.data[0].questions.length).toBe(7);
    expect(json.data[0].params[0].key).toBe('period');
  });

  test('POST / validates the code', async () => {
    const res = await ctx.call('/', { method: 'POST', body: { code: 'BC-99' } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('AI_REPORT_UNKNOWN');
  });

  test('POST / returns 422 with Vietnamese message when the gate blocks', async () => {
    const res = await ctx.call('/', { method: 'POST', body: { code: 'BC-01', params: { period: '2026-11' }, useSample: false } });
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/chưa có dữ liệu/);
  });

  test('create → run → download with ASCII filename', async () => {
    const created = await ctx.call('/', { method: 'POST', body: { code: 'BC-01', params: { period: '2026-11' }, useSample: true } });
    expect(created.status).toBe(202);
    const { data } = await created.json();
    await ctx.service.runReport(data.id, COMPANY_A);
    const detail = await (await ctx.call(`/${data.id}`)).json();
    expect(detail.data.status).toBe('completed');
    const file = await ctx.call(`/${data.id}/files/xlsx`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toBe('attachment; filename="BC-01_Thang-11-2026_DEMO.xlsx"');
    expect(Buffer.from(await file.arrayBuffer()).slice(0, 2).toString()).toBe('PK');
    const list = await (await ctx.call('/')).json();
    expect(list.data.some((r) => r.id === data.id)).toBe(true);
  });

  test('file download is tenant scoped', async () => {
    const created = await (await ctx.call('/', { method: 'POST', body: { code: 'BC-09', useSample: true } })).json();
    await ctx.service.runReport(created.data.id, COMPANY_A);
    expect((await ctx.call(`/${created.data.id}/files/pdf`, { company: COMPANY_B })).status).toBe(404);
    expect((await ctx.call(`/${created.data.id}`, { company: COMPANY_B })).status).toBe(404);
  });

  test('unknown file kind is rejected', async () => {
    const created = await (await ctx.call('/', { method: 'POST', body: { code: 'BC-09', useSample: true } })).json();
    expect((await ctx.call(`/${created.data.id}/files/docx`)).status).toBe(400);
  });

  test('reassess and review endpoints', async () => {
    const created = await (await ctx.call('/', { method: 'POST', body: { code: 'BC-09', useSample: true } })).json();
    await ctx.service.runReport(created.data.id, COMPANY_A);
    const re = await ctx.call(`/${created.data.id}/reassess`, { method: 'POST' });
    expect(re.status).toBe(202);
    expect(ctx.tasks[ctx.tasks.length - 1].phase).toBe('assess');
    await ctx.service.runReport(created.data.id, COMPANY_A, { phase: 'assess' });
    const reviewed = await ctx.call(`/${created.data.id}/review`, { method: 'POST', body: { name: 'Lê Văn C' } });
    expect(reviewed.status).toBe(200);
    expect((await reviewed.json()).data.reviewedBy).toBe('Lê Văn C');
    expect((await ctx.call(`/${created.data.id}/review`, { method: 'POST', body: { name: '' } })).status).toBe(422);
  });

  test('user without an active company gets 403, not a server error', async () => {
    const res = await ctx.call('/', { method: 'POST', body: { code: 'BC-09', useSample: true }, company: 'none' });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('NO_COMPANY');
    expect((await ctx.call('/', { company: 'none' })).status).toBe(403);
  });

  test('malformed id returns 404', async () => {
    expect((await ctx.call('/not-a-uuid')).status).toBe(404);
  });
});
