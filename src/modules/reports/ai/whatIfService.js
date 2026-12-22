/**
 * Wave D — Interactive What-If Carbon Simulator (Tasks 27-28).
 * Deterministic, read-only, non-mutating projection engine across 4 decarbonization levers.
 * Every output is explicitly tagged `isHypothetical: true` and NEVER mutates authoritative GHG totals.
 */
const crypto = require('crypto');

const round = (v, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(Number(v) * f) / f;
};

const clampPct = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(n, 0), 100);
};

const DEFAULT_BASELINE = {
  scope1FuelTco2e: 420,
  scope2ElectricityTco2e: 860,
  materialsTco2e: 1450,
  transportTco2e: 270,
  annualQuotaTco2e: 1150,
  mitigationTargetTco2e: 350,
  baselinePcfKgPerUnit: 8.4
};

/** Pure deterministic What-If calculation. Invariant: all levers = 0 => projected === baseline. */
function runWhatIfSimulation({ baseline = {}, levers = {} } = {}) {
  const b = {
    scope1FuelTco2e: Math.max(0, Number(baseline.scope1FuelTco2e ?? DEFAULT_BASELINE.scope1FuelTco2e) || 0),
    scope2ElectricityTco2e: Math.max(0, Number(baseline.scope2ElectricityTco2e ?? DEFAULT_BASELINE.scope2ElectricityTco2e) || 0),
    materialsTco2e: Math.max(0, Number(baseline.materialsTco2e ?? DEFAULT_BASELINE.materialsTco2e) || 0),
    transportTco2e: Math.max(0, Number(baseline.transportTco2e ?? DEFAULT_BASELINE.transportTco2e) || 0),
    annualQuotaTco2e: Math.max(0, Number(baseline.annualQuotaTco2e ?? DEFAULT_BASELINE.annualQuotaTco2e) || 0),
    mitigationTargetTco2e: Math.max(0, Number(baseline.mitigationTargetTco2e ?? DEFAULT_BASELINE.mitigationTargetTco2e) || 0),
    baselinePcfKgPerUnit: Math.max(0, Number(baseline.baselinePcfKgPerUnit ?? DEFAULT_BASELINE.baselinePcfKgPerUnit) || 0)
  };

  const lv = {
    solarElectricitySharePct: clampPct(levers.solarElectricitySharePct),
    recycledFiberSharePct: clampPct(levers.recycledFiberSharePct),
    seaRailShiftPct: clampPct(levers.seaRailShiftPct),
    biomassBoilerShiftPct: clampPct(levers.biomassBoilerShiftPct)
  };

  // Reduction coefficients (conservative IPCC / textile lifecycle ranges)
  const scope1Saved = b.scope1FuelTco2e * (lv.biomassBoilerShiftPct / 100) * 0.80;
  const scope2Saved = b.scope2ElectricityTco2e * (lv.solarElectricitySharePct / 100) * 0.90;
  const materialsSaved = b.materialsTco2e * (lv.recycledFiberSharePct / 100) * 0.45;
  const transportSaved = b.transportTco2e * (lv.seaRailShiftPct / 100) * 0.75;

  const baseScope12 = b.scope1FuelTco2e + b.scope2ElectricityTco2e;
  const projScope1 = b.scope1FuelTco2e - scope1Saved;
  const projScope2 = b.scope2ElectricityTco2e - scope2Saved;
  const projScope12 = projScope1 + projScope2;

  const baseTotal = baseScope12 + b.materialsTco2e + b.transportTco2e;
  const projMaterials = b.materialsTco2e - materialsSaved;
  const projTransport = b.transportTco2e - transportSaved;
  const projTotal = projScope12 + projMaterials + projTransport;

  const totalSaved = baseTotal - projTotal;
  const reductionPct = baseTotal > 0 ? (totalSaved / baseTotal) * 100 : 0;
  const pcfMultiplier = baseTotal > 0 ? projTotal / baseTotal : 1;
  const projPcf = b.baselinePcfKgPerUnit * pcfMultiplier;

  const baseQuotaDelta = baseScope12 - b.annualQuotaTco2e;
  const projQuotaDelta = projScope12 - b.annualQuotaTco2e;
  const targetRemaining = Math.max(0, b.mitigationTargetTco2e - totalSaved);

  return {
    isHypothetical: true,
    disclaimer: 'Mô phỏng giả định (What-If) — chỉ phục vụ hoạch định kịch bản, không thay đổi số liệu kiểm kê KNK chính thức.',
    levers: lv,
    baseline: {
      scope1FuelTco2e: round(b.scope1FuelTco2e),
      scope2ElectricityTco2e: round(b.scope2ElectricityTco2e),
      scope12Tco2e: round(baseScope12),
      materialsTco2e: round(b.materialsTco2e),
      transportTco2e: round(b.transportTco2e),
      totalTco2e: round(baseTotal),
      pcfKgPerUnit: round(b.baselinePcfKgPerUnit, 3),
      quotaDeltaTco2e: round(baseQuotaDelta),
      mitigationTargetTco2e: round(b.mitigationTargetTco2e)
    },
    projected: {
      scope1FuelTco2e: round(projScope1),
      scope2ElectricityTco2e: round(projScope2),
      scope12Tco2e: round(projScope12),
      materialsTco2e: round(projMaterials),
      transportTco2e: round(projTransport),
      totalTco2e: round(projTotal),
      reductionTco2e: round(totalSaved),
      reductionPct: round(reductionPct, 1),
      pcfKgPerUnit: round(projPcf, 3),
      quotaDeltaTco2e: round(projQuotaDelta),
      quotaStatus: projQuotaDelta <= 0 ? 'surplus' : 'deficit',
      targetRemainingTco2e: round(targetRemaining),
      targetAchieved: totalSaved >= b.mitigationTargetTco2e,
      breakdown: {
        solarSavedTco2e: round(scope2Saved),
        recycledFiberSavedTco2e: round(materialsSaved),
        seaRailSavedTco2e: round(transportSaved),
        biomassSavedTco2e: round(scope1Saved)
      }
    }
  };
}

function createPgSimulationRepository(db) {
  return {
    async saveScenario(companyId, simId, userId, initiativeId) {
      const { transaction, audit } = require('./workspaceWrites');
      const { createScenarioFromSimulation } = require('../../shared/mitigationScenario');
      return transaction(db, async (client) => {
        const locked = await client.query('SELECT * FROM what_if_simulations WHERE id=$1 AND company_id=$2 FOR UPDATE', [simId, companyId]);
        const sim = locked.rows[0];
        if (!sim) return null;
        // Legacy simulations may contain an unbacked UUID. Only reuse a real linked revision.
        if (sim.saved_scenario_id) {
          const prior = await client.query('SELECT scenario_reference FROM mitigation_scenario_revisions WHERE company_id=$1 AND id=$2',
            [companyId, sim.saved_scenario_id]);
          if (prior.rows[0]) return { simulation: publicSimulation(sim), scenarioReference: prior.rows[0].scenario_reference };
        }
        const scenario = await createScenarioFromSimulation(client, companyId, userId, sim, initiativeId);
        if (scenario.error) return scenario;
        const updated = await createPgSimulationRepository(client).markSavedScenario(simId, companyId, scenario.id);
        await audit(client, companyId, userId, 'scenario.revision_created', scenario.id, 'What-If ' + sim.id);
        return { simulation: publicSimulation(updated), scenarioReference: scenario.scenario_reference };
      });
    },
    async insert(row) {
      const r = await db.query(`
        INSERT INTO what_if_simulations (company_id, created_by, name, base_report_id, levers, baseline, projected)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb)
        RETURNING *`,
      [
        row.company_id, row.created_by, row.name, row.base_report_id || null,
        JSON.stringify(row.levers), JSON.stringify(row.baseline), JSON.stringify(row.projected)
      ]);
      return r.rows[0];
    },
    async list(companyId, limit = 30) {
      const r = await db.query('SELECT * FROM what_if_simulations WHERE company_id = $1 ORDER BY created_at DESC LIMIT $2', [companyId, limit]);
      return r.rows;
    },
    async findById(id, companyId) {
      const r = await db.query('SELECT * FROM what_if_simulations WHERE id = $1 AND company_id = $2', [id, companyId]);
      return r.rows[0] || null;
    },
    async markSavedScenario(id, companyId, scenarioId) {
      const r = await db.query(
        'UPDATE what_if_simulations SET saved_scenario_id = $3 WHERE id = $1 AND company_id = $2 RETURNING *',
        [id, companyId, scenarioId]
      );
      return r.rows[0] || null;
    }
  };
}

function createMemorySimulationRepository() {
  const rows = new Map();
  const scenarios = new Map();
  return {
    async saveScenario(companyId, simId) {
      const sim = rows.get(simId);
      if (!sim || sim.company_id !== companyId) return null;
      if (!sim.saved_scenario_id) {
        sim.saved_scenario_id = crypto.randomUUID();
        scenarios.set(sim.saved_scenario_id, { companyId, simId, reference: 'KB-SIM-' + simId.toUpperCase() });
      }
      return { simulation: publicSimulation(sim), scenarioReference: scenarios.get(sim.saved_scenario_id).reference };
    },
    async insert(row) {
      const full = { id: crypto.randomUUID(), saved_scenario_id: null, created_at: new Date().toISOString(), ...row };
      rows.set(full.id, full);
      return { ...full };
    },
    async list(companyId, limit = 30) {
      return [...rows.values()].filter((r) => r.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
    },
    async findById(id, companyId) {
      const found = rows.get(id);
      return found && found.company_id === companyId ? { ...found } : null;
    },
    async markSavedScenario(id, companyId, scenarioId) {
      const found = rows.get(id);
      if (!found || found.company_id !== companyId) return null;
      found.saved_scenario_id = scenarioId;
      return { ...found };
    }
  };
}

function publicSimulation(s) {
  return {
    id: s.id,
    name: s.name,
    isHypothetical: true,
    levers: s.levers || {},
    baseline: s.baseline || {},
    projected: s.projected || {},
    savedScenarioId: s.saved_scenario_id || null,
    createdAt: s.created_at
  };
}

function createWhatIfService({ repository }) {
  return {
    async simulate(companyId, userId, input = {}) {
      const result = runWhatIfSimulation({ baseline: input.baseline || {}, levers: input.levers || {} });
      if (input.save) {
        const name = String(input.name || `Kịch bản giả định ${new Date().toISOString().slice(0, 10)}`).trim().slice(0, 150);
        const saved = await repository.insert({
          company_id: companyId,
          created_by: userId || null,
          name,
          base_report_id: input.baseReportId || null,
          levers: result.levers,
          baseline: result.baseline,
          projected: result.projected
        });
        return { ...result, saved: publicSimulation(saved) };
      }
      return result;
    },

    async list(companyId) {
      return (await repository.list(companyId, 30)).map(publicSimulation);
    },

    async saveAsScenario(companyId, simId, userId, input = {}) {
      return repository.saveScenario(companyId, simId, userId, input.initiativeId);
    }
  };
}

module.exports = {
  runWhatIfSimulation,
  createWhatIfService,
  createPgSimulationRepository,
  createMemorySimulationRepository,
  DEFAULT_BASELINE
};
