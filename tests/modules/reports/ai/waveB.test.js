/** Tests for Wave B: Controlled Share Links, Auto Schedules, Proactive Alerts, Guided Workflows & Global Search. */
const express = require('express');
const { createAiReportService, createMemoryRepository } = require('../../../../src/modules/reports/ai/service');
const { createAiReportsRouter } = require('../../../../src/modules/reports/ai/routes');
const { createShareService, createMemoryShareRepository } = require('../../../../src/modules/reports/ai/sharesService');
const {
  createScheduleService,
  createMemoryScheduleRepository,
  computeSchedulePeriod,
  computeNextRunAt
} = require('../../../../src/modules/reports/ai/schedulesService');
const { createAlertService, createMemoryAlertRepository } = require('../../../../src/modules/reports/ai/alertsService');
const { createWorkspaceService, createMemoryGuidedRepository } = require('../../../../src/modules/reports/ai/workspaceService');

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';

async function startWaveBApp({ now = () => new Date() } = {}) {
  const reportRepository = createMemoryRepository();
  const reportService = createAiReportService({ repository: reportRepository, providerFor: () => 'sample', now });
  const shareService = createShareService({ shareRepository: createMemoryShareRepository(), reportRepository, reportService, now });
  const scheduleService = createScheduleService({ repository: createMemoryScheduleRepository(), reportService, now });
  const alertService = createAlertService({
    repository: createMemoryAlertRepository(),
    scanProvider: async (companyId) => ([
      {
        alert_type: 'evidence_expiring',
        severity: 'warning',
        title: 'Chứng từ ISO sắp hết hạn',
        message: 'Còn 12 ngày nữa hết hiệu lực.',
        action_url: '/evidence',
        dedupe_key: `expiring:${companyId}:doc1`,
        metadata: {}
      },
      {
        alert_type: 'weavenode_offline',
        severity: 'critical',
        title: 'WN-01 mất kết nối >24h',
        message: 'Kiểm tra thiết bị.',
        action_url: '/weavenode',
        dedupe_key: `offline:${companyId}:wn01`,
        metadata: {}
      }
    ])
  });
  const workspaceService = createWorkspaceService({
    guidedRepository: createMemoryGuidedRepository(),
    reportRepository
  });

  const app = express();
  app.use(express.json());
  app.use('/api/ai-reports', createAiReportsRouter({
    service: reportService,
    shareService,
    scheduleService,
    alertService,
    workspaceService,
    middlewares: [(req, _res, next) => {
      req.userId = 'user-1';
      req.companyId = req.headers['x-company-id'] || COMPANY_A;
      next();
    }]
  }));

  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/ai-reports`;
  const call = (path, { method = 'GET', body, company, headers = {} } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(company ? { 'x-company-id': company } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  return { server, call, reportService };
}

describe('Wave B — Shares, Schedules, Alerts, Guided Goals & Global Search', () => {
  test('share links: PIN brute-force 429 lockout, watermarked PDF download, maxDownloads=1, and instant revoke 410', async () => {
    const ctx = await startWaveBApp();
    try {
      const created = await ctx.reportService.createReport(COMPANY_A, 'user-1', {
        code: 'BC-01', params: { period: '2026-11' }, useSample: true, locale: 'en'
      });
      await ctx.reportService.runReport(created.report.id, COMPANY_A);
      const reportId = created.report.id;

      // 1. Create PIN-protected share for brute-force test
      const s1Res = await ctx.call(`/${reportId}/shares`, {
        method: 'POST',
        body: { recipientName: 'EU Buyer A', recipientType: 'buyer', pin: '2468', maxDownloads: 1 }
      });
      expect(s1Res.status).toBe(201);
      const s1 = (await s1Res.json()).data;
      expect(s1.token).toBeTruthy();
      expect(s1.hasPin).toBe(true);

      // Public GET without access token asks for PIN
      const lockedView = await (await ctx.call(`/public/shares/${s1.token}`)).json();
      expect(lockedView.data.pinRequired).toBe(true);

      // 5 failed PIN attempts -> 429 lockout
      for (let i = 1; i <= 4; i += 1) {
        expect((await ctx.call(`/public/shares/${s1.token}/verify-pin`, { method: 'POST', body: { pin: '0000' } })).status).toBe(403);
      }
      expect((await ctx.call(`/public/shares/${s1.token}/verify-pin`, { method: 'POST', body: { pin: '0000' } })).status).toBe(429);

      // 2. Fresh PIN share -> verify PIN, view, download watermarked PDF once, 2nd download blocked 410, then revoke
      const s2Res = await ctx.call(`/${reportId}/shares`, {
        method: 'POST',
        body: { recipientName: 'TÜV Verifier', recipientType: 'verifier', pin: '9988', maxDownloads: 1, watermarkText: 'FOR TUV ONLY' }
      });
      const s2 = (await s2Res.json()).data;
      const pinOk = await ctx.call(`/public/shares/${s2.token}/verify-pin`, { method: 'POST', body: { pin: '9988' } });
      expect(pinOk.status).toBe(200);
      const accessToken = (await pinOk.json()).data.accessToken;

      const pubView = await ctx.call(`/public/shares/${s2.token}`, { headers: { 'x-share-access-token': accessToken } });
      expect(pubView.status).toBe(200);
      const pubData = (await pubView.json()).data;
      expect(pubData.pinRequired).toBe(false);
      expect(pubData.disclaimer).toContain('not independently verified');
      expect(pubData.preview.kpis.length).toBeGreaterThan(0);

      // Download 1 succeeds with PDF buffer
      const dl1 = await ctx.call(`/public/shares/${s2.token}/download?format=pdf`, { headers: { 'x-share-access-token': accessToken } });
      expect(dl1.status).toBe(200);
      const buf = Buffer.from(await dl1.arrayBuffer());
      expect(buf.slice(0, 5).toString('utf8')).toBe('%PDF-');

      // Download 2 hits maxDownloads=1 -> 410
      const dl2 = await ctx.call(`/public/shares/${s2.token}/download?format=pdf`, { headers: { 'x-share-access-token': accessToken } });
      expect(dl2.status).toBe(410);

      // Revoke immediately blocks public access (410)
      expect((await ctx.call(`/${reportId}/shares/${s2.id}`, { method: 'DELETE' })).status).toBe(200);
      expect((await ctx.call(`/public/shares/${s2.token}`, { headers: { 'x-share-access-token': accessToken } })).status).toBe(410);

      // List shares shows audit events
      const list = (await (await ctx.call(`/${reportId}/shares`)).json()).data;
      expect(list.length).toBe(2);
      expect(list.find((x) => x.id === s2.id).recentEvents.length).toBeGreaterThan(0);
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });

  test('schedules: VN timezone day-01 boundary + CRUD + run-due triggers report creation', async () => {
    // 2026-11-01 00:30:00+07:00 is 2026-10-31 17:30:00Z in UTC!
    const nov1Vn = new Date('2026-10-31T17:30:00.000Z');
    expect(computeSchedulePeriod('monthly', nov1Vn)).toBe('2026-10');
    expect(computeSchedulePeriod('quarterly', nov1Vn)).toBe('2026-Q3');
    expect(computeNextRunAt('monthly', 5, nov1Vn)).toBe('2026-11-05T01:00:00.000Z'); // 08:00 VN

    const ctx = await startWaveBApp({ now: () => new Date('2026-12-05T02:00:00.000Z') });
    try {
      const createRes = await ctx.call('/schedules', {
        method: 'POST',
        body: {
          code: 'BC-01',
          locale: 'en',
          frequency: 'monthly',
          dayOfMonth: 5,
          useSample: true,
          recipients: ['esg@company.vn'],
          nextRunAt: '2026-12-05T01:00:00.000Z'
        }
      });
      expect(createRes.status).toBe(201);
      const sched = (await createRes.json()).data;

      const runRes = await ctx.call('/schedules/run-due', { method: 'POST' });
      expect(runRes.status).toBe(200);
      const runData = (await runRes.json()).data;
      expect(runData.checked).toBe(1);
      expect(runData.triggered[0].period).toBe('2026-11');
      expect(runData.triggered[0].reportId).toBeTruthy();

      expect((await ctx.call(`/schedules/${sched.id}`, { method: 'PATCH', body: { enabled: false } })).status).toBe(200);
      expect((await ctx.call(`/schedules/${sched.id}`, { method: 'DELETE' })).status).toBe(200);
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });

  test('alerts: idempotent dedupe scan, unreadCount, markRead and markAllRead', async () => {
    const ctx = await startWaveBApp();
    try {
      const scan1 = (await (await ctx.call('/alerts/scan', { method: 'POST' })).json()).data;
      expect(scan1.created).toBe(2);
      expect(scan1.unreadCount).toBe(2);

      // 2nd scan creates 0 duplicates
      const scan2 = (await (await ctx.call('/alerts/scan', { method: 'POST' })).json()).data;
      expect(scan2.created).toBe(0);
      expect(scan2.unreadCount).toBe(2);

      const feed = (await (await ctx.call('/alerts')).json()).data;
      expect(feed.items.length).toBe(2);
      const firstId = feed.items[0].id;

      await ctx.call(`/alerts/${firstId}/read`, { method: 'PATCH' });
      const afterOne = (await (await ctx.call('/alerts')).json()).data;
      expect(afterOne.unreadCount).toBe(1);

      await ctx.call('/alerts/read-all', { method: 'PATCH' });
      const afterAll = (await (await ctx.call('/alerts')).json()).data;
      expect(afterAll.unreadCount).toBe(0);
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });

  test('workspace: guided goals persistence + global Ctrl+K search with tenant isolation', async () => {
    const ctx = await startWaveBApp();
    try {
      const rA = await ctx.reportService.createReport(COMPANY_A, 'user-1', { code: 'BC-04', params: { mode: 'single' }, useSample: true });
      await ctx.reportService.runReport(rA.report.id, COMPANY_A);

      const g0 = (await (await ctx.call('/workspace/guided')).json()).data;
      expect(g0.activeGoal).toBe('mau06');
      expect(g0.availableGoals.length).toBe(4);

      const g1 = (await (await ctx.call('/workspace/guided', {
        method: 'PUT',
        body: { activeGoal: 'pcf_buyer', focusedMode: true, completedSteps: ['products', 'suppliers'] }
      })).json()).data;
      expect(g1.activeGoal).toBe('pcf_buyer');
      expect(g1.focusedMode).toBe(true);
      expect(g1.progressPct).toBe(50);

      const searchA = (await (await ctx.call('/workspace/search?q=BC-04')).json()).data;
      expect(searchA.items.some((i) => i.type === 'ai_report_definition')).toBe(true);
      expect(searchA.items.some((i) => i.id === `report:${rA.report.id}`)).toBe(true);

      // Tenant B cannot see Tenant A's report in search
      const searchB = (await (await ctx.call('/workspace/search?q=BC-04', { company: COMPANY_B })).json()).data;
      expect(searchB.items.some((i) => i.id === `report:${rA.report.id}`)).toBe(false);
    } finally {
      await new Promise((resolve) => ctx.server.close(resolve));
    }
  });
});
