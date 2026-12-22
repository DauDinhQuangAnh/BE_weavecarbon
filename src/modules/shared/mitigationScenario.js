// Shared rules for simulation promotion and the mitigation operations API.
const { validateScenario } = require('../../services/mitigationOperationsControls');
const { MitigationOperationsService } = require('../../services/mitigationOperationsService');

async function createScenarioFromSimulation(client, companyId, userId, sim, initiativeId) {
  const result = await client.query(`SELECT i.* FROM mitigation_initiative_revisions i
    WHERE i.company_id=$1 AND i.id::text=$2 AND i.lifecycle_status NOT IN ('cancelled','completed')
      AND NOT EXISTS (SELECT 1 FROM mitigation_initiative_revisions newer
        WHERE newer.company_id=i.company_id AND newer.initiative_reference=i.initiative_reference
        AND newer.revision>i.revision) FOR SHARE`, [companyId, initiativeId]);
  const initiative = result.rows[0];
  if (!initiative) return { error: 'INITIATIVE_REQUIRED', status: 422, message: 'Chọn một sáng kiến còn hiệu lực của doanh nghiệp.' };
  const links = await client.query(`SELECT evidence_document_id FROM mitigation_initiative_evidence
    WHERE company_id=$1 AND initiative_id=$2 ORDER BY evidence_document_id`, [companyId, initiative.id]);
  const ids = links.rows.map((link) => link.evidence_document_id);
  const evidence = await new MitigationOperationsService(client).evidence(companyId, ids);
  if (!ids.length || evidence.length !== ids.length || !evidence.every((item) =>
    ['locked','third_party_verified'].includes(item.status) && item.fileSizeBytes > 0 && /^[a-f0-9]{64}$/i.test(item.checksumSha256))) {
    return { error: 'MITIGATION_EVIDENCE_NOT_CONTROLLED', status: 422, message: 'Sáng kiến cần chứng từ đã khóa và có mã kiểm tra hợp lệ.' };
  }
  const { value, errors } = validateScenario({
    initiativeId, scenarioReference: 'KB-SIM-' + sim.id.toUpperCase(),
    scenarioType: 'planned', periodStart: initiative.planned_start, periodEnd: initiative.planned_end,
    baselineEmissionsTco2e: sim.baseline.totalTco2e, projectedEmissionsTco2e: sim.projected.totalTco2e,
    annualProjection: [{ year: Number(String(initiative.planned_start).slice(0,4)), ...sim.projected }],
    assumptions: { isHypothetical: true, simulationId: sim.id, name: sim.name, baseline: sim.baseline },
    sensitivity: sim.levers, evidenceDocumentIds: ids
  });
  if (errors.length) return { error: 'MITIGATION_SCENARIO_INVALID', status: 422, message: errors.join(' ') };
  const saved = await client.query(`INSERT INTO mitigation_scenario_revisions
    (company_id,initiative_id,scenario_reference,revision,scenario_type,period_start,period_end,
     baseline_emissions_tco2e,projected_emissions_tco2e,expected_reduction_tco2e,
     annual_projection,assumptions,sensitivity,evidence_snapshot,scenario_sha256,created_by)
    VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id,scenario_reference`,
  [companyId,initiative.id,value.scenarioReference,value.scenarioType,value.periodStart,value.periodEnd,
    value.baselineEmissionsTco2e,value.projectedEmissionsTco2e,value.expectedReductionTco2e,
    JSON.stringify(value.annualProjection),JSON.stringify(value.assumptions),JSON.stringify(value.sensitivity),
    JSON.stringify(evidence),value.scenarioSha256,userId]);
  const scenario = saved.rows[0];
  await client.query(`INSERT INTO mitigation_scenario_evidence(company_id,scenario_id,evidence_document_id,created_by)
    SELECT $1,$2,unnest($3::uuid[]),$4`, [companyId,scenario.id,ids,userId]);
  return scenario;
}

module.exports = { createScenarioFromSimulation };
