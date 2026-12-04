/**
 * Đọc dữ liệu nguồn từ database cho từng loại Báo cáo AI rồi kiểm tra điều kiện tạo (bước B1).
 * Mọi truy vấn đều lọc theo company_id = $1 để tách dữ liệu giữa các doanh nghiệp.
 */
const { checkGate } = require('./builders');
const { getDefinition } = require('./definitions');

const MAX_ROWS = 2000;

/** Chuẩn hóa kỳ hóa đơn về YYYY-MM (hoặc YYYY-Qn). */
function normalizePeriod(value) {
  const s = String(value || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-q[1-4]$/i.test(s)) return s.toUpperCase();
  const iso = s.match(/^(\d{4})-(\d{2})-\d{2}/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const my = s.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (my) return `${my[2]}-${my[1].padStart(2, '0')}`;
  return s;
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function companyOf(db, companyId) {
  const r = await db.query('SELECT name FROM companies WHERE id = $1', [companyId]);
  return { name: r.rows[0]?.name || '' };
}

async function latestDql(db, companyId, { subjectType = null, before = null } = {}) {
  const params = [companyId];
  let where = 'company_id = $1';
  if (subjectType) { params.push(subjectType); where += ` AND subject_type = $${params.length}`; }
  if (before) { params.push(before); where += ` AND created_at <= $${params.length}`; }
  const r = await db.query(`
    SELECT DISTINCT ON (subject_type, subject_reference)
      subject_type, subject_reference, data_quality_level, overall_score, temporal_score, geographic_score,
      technological_score, completeness_score, reliability_score, completeness_percent, created_at
    FROM industrial_dql_assessments
    WHERE ${where}
    ORDER BY subject_type, subject_reference, created_at DESC
    LIMIT 200`, params);
  return r.rows;
}

async function openGaps(db, companyId) {
  const r = await db.query(`
    SELECT data_group, required_for_audit, current_status, risk_level, required_action, owner, deadline, regulation_tag, created_at
    FROM data_gaps WHERE company_id = $1
    ORDER BY deadline NULLS LAST, created_at DESC LIMIT 200`, [companyId]);
  return r.rows;
}

async function loadBc01(db, companyId) {
  const [company, electricity, fuel, production, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`
      SELECT id, facility_name, billing_period, kwh, emission_factor_kg_per_kwh, emission_factor_source,
             scope2_co2e_kg, status, evidence_document_id
      FROM electricity_invoices WHERE company_id = $1 ORDER BY billing_period DESC LIMIT ${MAX_ROWS}`, [companyId]),
    db.query(`
      SELECT id, billing_period, fuel_type, quantity_liters, emission_factor_kg_per_liter, scope1_co2e_kg, status, evidence_document_id
      FROM fuel_invoices WHERE company_id = $1 ORDER BY billing_period DESC LIMIT ${MAX_ROWS}`, [companyId]),
    db.query(`
      SELECT to_char(COALESCE(published_at, created_at), 'YYYY-MM') AS period, SUM(total_quantity) AS quantity
      FROM product_batches WHERE company_id = $1 AND status <> 'archived'
      GROUP BY 1`, [companyId]),
    latestDql(db, companyId, { subjectType: 'activity' }),
    openGaps(db, companyId)
  ]);
  return {
    company,
    electricity: electricity.rows.map((r) => ({
      ...r, billing_period: normalizePeriod(r.billing_period), kwh: toNumber(r.kwh),
      emission_factor_kg_per_kwh: toNumber(r.emission_factor_kg_per_kwh), scope2_co2e_kg: toNumber(r.scope2_co2e_kg)
    })),
    fuel: fuel.rows.map((r) => ({
      ...r, billing_period: normalizePeriod(r.billing_period), quantity_liters: toNumber(r.quantity_liters),
      emission_factor_kg_per_liter: toNumber(r.emission_factor_kg_per_liter), scope1_co2e_kg: toNumber(r.scope1_co2e_kg)
    })),
    production: production.rows.filter((r) => toNumber(r.quantity) > 0).map((r) => ({ period: r.period, quantity: toNumber(r.quantity), unit: 'sản phẩm' })),
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified')
  };
}

async function loadBc02(db, companyId, params) {
  const year = Number(params.reportingYear);
  const caseParams = [companyId, year];
  let caseFilter = '';
  if (params.caseReference) { caseParams.push(String(params.caseReference)); caseFilter = ' AND c.case_reference = $3'; }
  const [company, caseRes] = await Promise.all([
    companyOf(db, companyId),
    db.query(`
      SELECT c.*, f.facility_reference, f.name AS facility_name
      FROM vn_mrv_case_revisions c
      JOIN industrial_facility_revisions f ON f.id = c.facility_revision_id AND f.company_id = c.company_id
      WHERE c.company_id = $1 AND c.reporting_year = $2${caseFilter}
      ORDER BY c.created_at DESC LIMIT 1`, caseParams)
  ]);
  const mrvCase = caseRes.rows[0] || null;
  if (!mrvCase) return { company, reportingYear: year, case: null };

  const [planRes, filingRes] = await Promise.all([
    db.query('SELECT * FROM vn_mrv_measurement_plan_revisions WHERE company_id = $1 AND case_id = $2 ORDER BY created_at DESC LIMIT 1', [companyId, mrvCase.id]),
    db.query('SELECT * FROM vn_mrv_filing_snapshots WHERE company_id = $1 AND case_id = $2 ORDER BY created_at DESC LIMIT 1', [companyId, mrvCase.id])
  ]);
  const plan = planRes.rows[0] || null;
  const filing = filingRes.rows[0] || null;
  const inventoryRes = filing
    ? await db.query('SELECT * FROM corporate_ghg_inventory_revisions WHERE company_id = $1 AND id = $2', [companyId, filing.corporate_inventory_id])
    : await db.query(`SELECT * FROM corporate_ghg_inventory_revisions WHERE company_id = $1 AND EXTRACT(YEAR FROM reporting_period_end) = $2
        ORDER BY created_at DESC LIMIT 1`, [companyId, year]);
  const inventory = inventoryRes.rows[0] || null;
  const previousRes = await db.query(`SELECT result_snapshot FROM corporate_ghg_inventory_revisions
    WHERE company_id = $1 AND EXTRACT(YEAR FROM reporting_period_end) = $2 ORDER BY created_at DESC LIMIT 1`, [companyId, year - 1]);
  const dqlIds = Array.isArray(plan?.dql_assessment_ids) ? plan.dql_assessment_ids : [];
  const dqlRes = dqlIds.length
    ? await db.query(`SELECT subject_type, subject_reference, data_quality_level, overall_score FROM industrial_dql_assessments
        WHERE company_id = $1 AND id = ANY($2::uuid[])`, [companyId, dqlIds])
    : { rows: await latestDql(db, companyId) };
  const evidence = [...(plan?.evidence_snapshot || []), ...(inventory?.evidence_snapshot || [])]
    .map((e) => ({ id: e.id, name: e.name || e.documentName || '', type: e.type || e.evidenceType || '', status: e.status || 'unknown' }));

  return {
    company,
    reportingYear: year,
    case: mrvCase,
    plan,
    inventory,
    previousInventory: previousRes.rows[0]?.result_snapshot ? { totals: previousRes.rows[0].result_snapshot.totals || {} } : null,
    filing,
    dqlRows: dqlRes.rows,
    evidence
  };
}

async function loadBc04(db, companyId) {
  const [company, productsRes, previousRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`
      SELECT p.id, p.sku, p.name, p.category, p.weight_kg, p.total_co2e, p.materials_co2e, p.production_co2e,
             p.transport_co2e, p.packaging_co2e, p.data_confidence_score, p.status,
             ps.version AS snapshot_version, ps.calculated_at, ps.methodology_version, ps.factor_registry_version,
             ps.gwp_basis, ps.engine_version,
             COALESCE(ps.payload->'materials', ps.payload->'carbonInput'->'materials') AS payload_materials
      FROM products p
      INNER JOIN latest_product_assessment_snapshots ps ON ps.product_id = p.id AND ps.company_id = p.company_id
      WHERE p.company_id = $1 AND p.status <> 'archived'
      ORDER BY p.total_co2e DESC NULLS LAST LIMIT 200`, [companyId]),
    db.query(`
      SELECT DISTINCT ON (s.product_id) s.product_id, s.version, s.calculated_at, s.payload->'carbonResults'->'perProduct' AS per_product
      FROM product_assessment_snapshots s
      JOIN latest_product_assessment_snapshots l ON l.product_id = s.product_id
      WHERE s.company_id = $1 AND s.version < l.version
      ORDER BY s.product_id, s.version DESC`, [companyId]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const previousByProduct = new Map(previousRes.rows.map((r) => [String(r.product_id), r]));
  const products = productsRes.rows.map((p) => {
    const prev = previousByProduct.get(String(p.id));
    const per = prev?.per_product || null;
    return {
      id: p.id, sku: p.sku, name: p.name, category: p.category, status: p.status,
      weight_kg: toNumber(p.weight_kg), total_co2e: toNumber(p.total_co2e), materials_co2e: toNumber(p.materials_co2e),
      production_co2e: toNumber(p.production_co2e), transport_co2e: toNumber(p.transport_co2e), packaging_co2e: toNumber(p.packaging_co2e),
      data_confidence_score: toNumber(p.data_confidence_score),
      materials: Array.isArray(p.payload_materials) ? p.payload_materials : [],
      snapshot: {
        version: p.snapshot_version, calculated_at: p.calculated_at, methodology_version: p.methodology_version,
        factor_registry_version: p.factor_registry_version, gwp_basis: p.gwp_basis, engine_version: p.engine_version
      },
      previous: per ? {
        version: prev.version, calculated_at: prev.calculated_at, total_co2e: toNumber(per.total), materials_co2e: toNumber(per.materials),
        production_co2e: toNumber(per.production), transport_co2e: toNumber(per.transport), packaging_co2e: toNumber(per.packaging)
      } : null
    };
  });
  return {
    company, products, scenarios: [], dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && /pcf|14067|sản phẩm|bom|nguyên liệu/i.test(`${g.regulation_tag} ${g.data_group}`))
  };
}

async function loadBc09(db, companyId, params) {
  const asOf = String(params.asOf || new Date().toISOString()).slice(0, 10);
  const previousCutoff = new Date(new Date(`${asOf}T00:00:00Z`).getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const [company, gaps, dqlRows, previousDqlRows, evidence, factors] = await Promise.all([
    companyOf(db, companyId),
    openGaps(db, companyId),
    latestDql(db, companyId),
    latestDql(db, companyId, { before: previousCutoff }),
    db.query(`SELECT document_name, evidence_type, status, valid_from, uploaded_at FROM evidence_documents
      WHERE company_id = $1 ORDER BY uploaded_at DESC NULLS LAST LIMIT 50`, [companyId]),
    db.query(`
      SELECT 'Điện — ' || COALESCE(emission_factor_source, 'không rõ nguồn') AS name, emission_factor_kg_per_kwh AS value,
             'kg CO2e/kWh' AS unit, emission_factor_source AS source
      FROM electricity_invoices WHERE company_id = $1 GROUP BY emission_factor_source, emission_factor_kg_per_kwh
      UNION ALL
      SELECT 'Nhiên liệu — ' || fuel_type, emission_factor_kg_per_liter, 'kg CO2e/lít', NULL
      FROM fuel_invoices WHERE company_id = $1 GROUP BY fuel_type, emission_factor_kg_per_liter
      LIMIT 50`, [companyId])
  ]);
  return {
    company, asOf, dataGaps: gaps, dqlRows, previousDqlRows,
    evidence: evidence.rows,
    factors: factors.rows.map((f) => ({ name: f.name, value: toNumber(f.value), unit: f.unit, source: f.source || 'Không rõ', version: '', type: f.source ? 'published' : 'unknown' }))
  };
}

const LOADERS = { 'BC-01': loadBc01, 'BC-02': loadBc02, 'BC-04': loadBc04, 'BC-09': loadBc09 };

/**
 * Đọc dữ liệu thật cho một báo cáo. Trả về { ok:true, source } hoặc { ok:false, code, message } khi không đủ điều kiện tạo.
 */
async function loadSource(db, code, companyId, params = {}) {
  if (!getDefinition(code) || !LOADERS[code]) {
    return { ok: false, code: 'AI_REPORT_UNKNOWN', message: 'Loại báo cáo không tồn tại.' };
  }
  const source = { isSample: false, params: { ...params }, ...(await LOADERS[code](db, companyId, params)) };
  const gate = checkGate(code, source, params);
  if (!gate.ok) return gate;
  return { ok: true, source };
}

module.exports = { loadSource, normalizePeriod };
