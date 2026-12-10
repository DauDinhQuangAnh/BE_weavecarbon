/** Tests for Wave D: Interactive What-If Carbon Simulator. */
const express = require('express');
const { createAiReportService, createMemoryRepository } = require('../../../../src/modules/reports/ai/service');
const { createAiReportsRouter } = require('../../../../src/modules/reports/ai/routes');
const {
  runWhatIfSimulation,
  createWhatIfService,
  createMemorySimulationRepository
} = require('../../../../src/modules/reports/ai/whatIfService');

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';

describe('Wave D — Interactive What-If Carbon Simulator', () => {
  test('0% levers invariant: projected equals baseline exactly and is tagged hypothetical', () => {
    const res = runWhatIfSimulation({
      baseline: {
        scope1FuelTco2e: 300,
        scope2ElectricityTco2e: 700,
        materialsTco2e: 1000,
        transportTco2e: 200,
        annualQuotaTco2e: 950,
        mitigationTargetTco2e: 300,
        baselinePcfKgPerUnit: 10
      },
      levers: {
        solarElectricitySharePct: 0,
        recycledFiberSharePct: 0,
        seaRailShiftPct: 0,
        biomassBoilerShiftPct: 0
      }
    });
    expect(res.isHypothetical).toBe(true);
    expect(res.projected.totalTco2e).toBe(res.baseline.totalTco2e);
    expect(res.projected.reductionTco2e).toBe(0);
    expect(res.projected.reductionPct).toBe(0);
    expect(res.projected.pcfKgPerUnit).toBe(10);
  });

  test('positive levers reduce emissions deterministically and API persists + saves as KB scenario with tenant isolation', async () => {
    const reportService = createAiReportService({ repository: createMemoryRepository(), providerFor: () => 'sample' });
    const whatIfService = createWhatIfService({ repository: createMemorySimulationRepository() });
    const app = express();
    app.use(express.json());
    app.use('/api/ai-reports', createAiReportsRouter({
      service: reportService,
      whatIfService,
      middlewares: [(req, _res, next) => {
        req.userId = 'user-1';
        req.companyId = req.headers['x-company-id'] || COMPANY_A;
        next();
      }]
    }));
    const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}/api/ai-reports`;
    const call = (path, { method = 'GET', body, company } = {}) => fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(company ? { 'x-company-id': company } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });

    try {
      const t0 = Date.now();
      const simRes = await call('/workspace/simulations/what-if', {
        method: 'POST',
        body: {
          name: 'Lộ trình Điện mặt trời + Sợi tái chế 2027',
          save: true,
          levers: {
            solarElectricitySharePct: 50,
            recycledFiberSharePct: 40,
            seaRailShiftPct: 60,
            biomassBoilerShiftPct: 30
          }
        }
      });
      const elapsed = Date.now() - t0;
      expect(simRes.status).toBe(200);
      expect(elapsed).toBeLessThan(400);
      const data = (await simRes.json()).data;
      expect(data.isHypothetical).toBe(true);
      expect(data.projected.totalTco2e).toBeLessThan(data.baseline.totalTco2e);
      expect(data.projected.reductionTco2e).toBeGreaterThan(0);
      expect(data.projected.pcfKgPerUnit).toBeLessThan(data.baseline.pcfKgPerUnit);
      expect(data.saved.id).toBeTruthy();

      const listA = (await (await call('/workspace/simulations')).json()).data;
      expect(listA.length).toBe(1);

      // Cross-tenant isolation
      const listB = (await (await call('/workspace/simulations', { company: COMPANY_B })).json()).data;
      expect(listB.length).toBe(0);
      expect((await call(`/workspace/simulations/${data.saved.id}/save-as-scenario`, { method: 'POST', company: COMPANY_B })).status).toBe(404);

      // Save as scenario
      const savedScen = await (await call(`/workspace/simulations/${data.saved.id}/save-as-scenario`, { method: 'POST' })).json();
      expect(savedScen.data.scenarioReference).toMatch(/^KB-SIM-/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
