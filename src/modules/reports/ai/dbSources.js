/**
 * Đọc dữ liệu nguồn từ database cho từng loại Báo cáo AI rồi kiểm tra điều kiện tạo (bước B1).
 * Mọi truy vấn đều lọc theo company_id = $1 để tách dữ liệu giữa các doanh nghiệp.
 */
const { checkGate } = require('./builders');
const { getDefinition } = require('./definitions');
const { resolveIndustrialActivityMapping, mergeActivitySources } = require('../../shared/corporateGhgActivity');
const { screenCnCode } = require('./builders/bc08');
const { periodWindow } = require('./builders/bc15');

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

/** Ngày (Date của pg hoặc chuỗi) → 'YYYY-MM-DD', theo giờ địa phương để không lệch một ngày. */
function isoDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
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

/** Loại nhiên liệu chuẩn của BC-01 từ activity_type tự do (lpg_kg, Diesel DO...). */
function fuelTypeOf(activityType) {
  const t = String(activityType || '').toLowerCase();
  if (t.includes('lpg') || t.includes('propane')) return 'lpg';
  if (t.includes('diesel') || /\bdo\b/.test(t)) return 'diesel';
  if (t.includes('natural_gas') || t.includes('natural gas')) return 'natural_gas';
  if (t.includes('coal') || t.includes('than')) return 'coal';
  if (t.includes('gasoline') || t.includes('petrol') || t.includes('xang') || t.includes('xăng')) return 'gasoline';
  if (t.includes('fuel_oil') || /\bfo\b/.test(t)) return 'fuel_oil';
  return t || 'other';
}

function unitOf(canonicalUnit) {
  const u = String(canonicalUnit || '').trim();
  return /^(l|lit|liter|litre|lít)$/i.test(u) ? 'lít' : u || 'đơn vị';
}

/**
 * Hoạt động Scope 1–2 đã duyệt (quyết định xem xét gần nhất = approved), cùng tiêu chí với Kiểm kê GHG.
 * Hệ số/Scope lấy theo đúng quy tắc của Kiểm kê GHG.
 */
async function loadApprovedActivities(db, companyId) {
  const result = await db.query(`
    SELECT activity.id, activity.activity_reference, activity.activity_type, activity.period_start, activity.period_end,
           to_char(activity.period_start AT TIME ZONE facility.timezone, 'YYYY-MM') AS period_month,
           activity.quantity, activity.canonical_unit, activity.raw_payload,
           facility.facility_reference, facility.name AS facility_name,
           COALESCE((SELECT array_agg(link.evidence_document_id::text ORDER BY link.evidence_document_id)
                     FROM industrial_activity_evidence link
                     WHERE link.activity_id = activity.id AND link.company_id = activity.company_id), ARRAY[]::text[]) AS evidence_document_ids
    FROM industrial_activity_records activity
    JOIN industrial_facility_revisions facility
      ON facility.id = activity.facility_revision_id AND facility.company_id = activity.company_id
    JOIN LATERAL (
      SELECT review.decision FROM industrial_activity_reviews review
      WHERE review.activity_id = activity.id AND review.company_id = activity.company_id
      ORDER BY review.created_at DESC, review.id DESC LIMIT 1
    ) latest_review ON latest_review.decision = 'approved'
    WHERE activity.company_id = $1
    ORDER BY activity.period_start DESC, activity.id LIMIT ${MAX_ROWS}`, [companyId]);
  const rows = [];
  for (const row of result.rows || []) {
    const raw = row.raw_payload && typeof row.raw_payload === 'object' ? row.raw_payload : {};
    const spec = resolveIndustrialActivityMapping({ ...row, raw_payload: raw });
    const qty = toNumber(row.quantity);
    if (!spec || qty === null || qty < 0 || !['scope1', 'scope2'].includes(spec.scope)) continue;
    const evidenceIds = (Array.isArray(row.evidence_document_ids) ? row.evidence_document_ids : []).filter(Boolean);
    rows.push({
      scope: spec.scope,
      evidenceDocumentIds: evidenceIds,
      source_type: 'activity',
      id: row.id,
      activity_reference: row.activity_reference,
      facility_name: row.facility_name || null,
      // Tháng theo lịch của CSDL (cùng múi giờ đã dùng khi lưu); Date của node-postgres là UTC và có thể lệch sang tháng trước.
      billing_period: row.period_month || normalizePeriod(row.period_start),
      activity_type: row.activity_type,
      quantity: qty,
      unit: unitOf(row.canonical_unit),
      factor: spec.emissionFactor,
      factor_source: spec.factorSource,
      co2e_kg: Number((qty * spec.emissionFactor).toFixed(6)),
      evidence_document_id: evidenceIds[0] || null
    });
  }
  return rows;
}

async function loadBc01(db, companyId) {
  const [company, electricity, fuel, activities, production, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`
      SELECT inv.id, inv.facility_name, inv.billing_period, inv.kwh, inv.emission_factor_kg_per_kwh, inv.emission_factor_source,
             inv.scope2_co2e_kg, inv.status, inv.evidence_document_id, ev.status AS evidence_status
      FROM electricity_invoices inv
      LEFT JOIN evidence_documents ev ON ev.id = inv.evidence_document_id AND ev.company_id = inv.company_id
      WHERE inv.company_id = $1 ORDER BY inv.billing_period DESC LIMIT ${MAX_ROWS}`, [companyId]),
    db.query(`
      SELECT inv.id, inv.billing_period, inv.fuel_type, COALESCE(inv.source_quantity,inv.quantity_liters) AS quantity_liters,
             inv.source_unit AS unit, COALESCE(inv.source_factor,inv.emission_factor_kg_per_liter) AS emission_factor_kg_per_liter, inv.scope1_co2e_kg,
             inv.status, inv.evidence_document_id, ev.status AS evidence_status
      FROM fuel_invoices inv
      LEFT JOIN evidence_documents ev ON ev.id = inv.evidence_document_id AND ev.company_id = inv.company_id
      WHERE inv.company_id = $1 ORDER BY inv.billing_period DESC LIMIT ${MAX_ROWS}`, [companyId]),
    loadApprovedActivities(db, companyId),
    db.query(`
      SELECT to_char(COALESCE(published_at, created_at), 'YYYY-MM') AS period, SUM(total_quantity) AS quantity
      FROM product_batches WHERE company_id = $1 AND status <> 'archived'
      GROUP BY 1`, [companyId]),
    latestDql(db, companyId, { subjectType: 'activity' }),
    openGaps(db, companyId)
  ]);
  const electricityInvoices = electricity.rows.map((r) => ({
    ...r, source_type: 'invoice', billing_period: normalizePeriod(r.billing_period), kwh: toNumber(r.kwh),
    emission_factor_kg_per_kwh: toNumber(r.emission_factor_kg_per_kwh), scope2_co2e_kg: toNumber(r.scope2_co2e_kg),
    scope: 'scope2', evidenceDocumentIds: r.evidence_document_id ? [r.evidence_document_id] : []
  }));
  const fuelInvoices = fuel.rows.map((r) => ({
    ...r, source_type: 'invoice', billing_period: normalizePeriod(r.billing_period), quantity_liters: toNumber(r.quantity_liters),
    emission_factor_kg_per_liter: toNumber(r.emission_factor_kg_per_liter), scope1_co2e_kg: toNumber(r.scope1_co2e_kg),
    scope: 'scope1', evidenceDocumentIds: r.evidence_document_id ? [r.evidence_document_id] : []
  }));
  // Cùng quy tắc Kiểm kê GHG: hóa đơn có chứng từ đã gắn với hoạt động đã duyệt cùng Scope thì chỉ tính theo hoạt động.
  const merged = mergeActivitySources([...electricityInvoices, ...fuelInvoices], activities);
  const strip = ({ scope, evidenceDocumentIds, ...rest }) => rest;
  const electricityRows = merged.filter((r) => r.scope === 'scope2').map((r) => (r.source_type === 'activity' ? {
    source_type: 'activity', id: r.id, facility_name: r.facility_name, billing_period: r.billing_period,
    kwh: r.unit.toLowerCase() === 'kwh' ? r.quantity : null, emission_factor_kg_per_kwh: r.factor, emission_factor_source: r.factor_source,
    scope2_co2e_kg: r.co2e_kg, status: 'verified', evidence_document_id: r.evidence_document_id, evidence_status: null
  } : strip(r)));
  const fuelRows = merged.filter((r) => r.scope === 'scope1').map((r) => (r.source_type === 'activity' ? {
    source_type: 'activity', id: r.id, billing_period: r.billing_period, fuel_type: fuelTypeOf(r.activity_type),
    quantity_liters: r.quantity, unit: r.unit, emission_factor_kg_per_liter: r.factor, scope1_co2e_kg: r.co2e_kg,
    status: 'verified', evidence_document_id: r.evidence_document_id, evidence_status: null
  } : strip(r)));
  return {
    company,
    electricity: electricityRows,
    fuel: fuelRows,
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

const GHG_GAP_PATTERN = /ghg|14064|scope|kiểm kê|doanh nghiệp/i;

async function loadBc03(db, companyId, params) {
  const year = Number(params.reportingYear);
  const invParams = [companyId, year];
  let refFilter = '';
  if (params.inventoryReference) { invParams.push(String(params.inventoryReference)); refFilter = ' AND inventory_reference = $3'; }
  const [company, inventoryRes, previousRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT * FROM corporate_ghg_inventory_revisions
      WHERE company_id = $1 AND EXTRACT(YEAR FROM reporting_period_end) = $2${refFilter}
      ORDER BY created_at DESC LIMIT 1`, invParams),
    db.query(`SELECT result_snapshot FROM corporate_ghg_inventory_revisions
      WHERE company_id = $1 AND EXTRACT(YEAR FROM reporting_period_end) = $2 ORDER BY created_at DESC LIMIT 1`, [companyId, year - 1]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const inventory = inventoryRes.rows[0] || null;
  if (!inventory) return { company, reportingYear: year, inventory: null };
  const reviewRes = await db.query(`SELECT decision, created_at FROM corporate_ghg_inventory_reviews
    WHERE company_id = $1 AND inventory_id = $2 ORDER BY created_at DESC LIMIT 1`, [companyId, inventory.id]);
  const previousTotals = previousRes.rows[0]?.result_snapshot?.totals || null;
  return {
    company,
    reportingYear: year,
    inventory,
    review: reviewRes.rows[0] || null,
    previousInventory: previousTotals ? { reportingYear: year - 1, totals: previousTotals } : null,
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && GHG_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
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

const SHIPMENT_GAP_PATTERN = /lô hàng|shipment|vận chuyển|vận đơn|logistic|pcf|b\/l/i;

async function loadBc05(db, companyId, params) {
  const shipmentParams = [companyId];
  let refFilter = '';
  if (params.shipmentReference) { shipmentParams.push(String(params.shipmentReference)); refFilter = ' AND reference_number = $2'; }
  const [company, shipmentRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT id, reference_number, origin_country, origin_city, destination_country, destination_city, status,
        total_weight_kg, total_distance_km, total_co2e, estimated_arrival, actual_arrival, created_at
      FROM shipments WHERE company_id = $1${refFilter} ORDER BY created_at DESC LIMIT 1`, shipmentParams),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const shipment = shipmentRes.rows[0] || null;
  if (!shipment) return { company, shipment: null };
  const [legsRes, linesRes] = await Promise.all([
    db.query(`SELECT l.leg_order, l.transport_mode, l.origin_location, l.destination_location, l.distance_km, l.co2e,
        l.emission_factor_used, l.carrier_name
      FROM shipment_legs l JOIN shipments s ON s.id = l.shipment_id
      WHERE s.company_id = $1 AND l.shipment_id = $2 ORDER BY l.leg_order`, [companyId, shipment.id]),
    db.query(`SELECT sp.product_id, p.sku, p.name, sp.quantity, sp.weight_kg, sp.allocated_co2e, p.weight_kg AS unit_weight_kg,
        p.materials_co2e, p.production_co2e, p.packaging_co2e, p.transport_co2e, p.data_confidence_score,
        ps.version AS snapshot_version, ps.calculated_at
      FROM shipment_products sp
      JOIN shipments s ON s.id = sp.shipment_id
      JOIN products p ON p.id = sp.product_id AND p.company_id = s.company_id
      LEFT JOIN latest_product_assessment_snapshots ps ON ps.product_id = p.id AND ps.company_id = p.company_id
      WHERE s.company_id = $1 AND sp.shipment_id = $2 ORDER BY p.sku`, [companyId, shipment.id])
  ]);
  const lines = linesRes.rows.map((r) => {
    const calculated = r.snapshot_version !== null && r.snapshot_version !== undefined || toNumber(r.materials_co2e) !== null;
    return {
      product_id: r.product_id, sku: r.sku, name: r.name, quantity: toNumber(r.quantity), weight_kg: toNumber(r.weight_kg),
      allocated_co2e: toNumber(r.allocated_co2e), unit_weight_kg: toNumber(r.unit_weight_kg),
      // Sản phẩm chưa có lần tính PCF: để trống (không coi là 0).
      materials_co2e: calculated ? toNumber(r.materials_co2e) : null, production_co2e: calculated ? toNumber(r.production_co2e) : null,
      packaging_co2e: calculated ? toNumber(r.packaging_co2e) : null, transport_co2e: toNumber(r.transport_co2e),
      data_confidence_score: toNumber(r.data_confidence_score), snapshot_version: r.snapshot_version ?? null, calculated_at: r.calculated_at || null
    };
  });
  const productIds = lines.map((l) => l.product_id).filter(Boolean);
  const previousRes = productIds.length
    ? await db.query(`SELECT s.reference_number, s.created_at, SUM(sp.quantity) AS quantity,
        SUM(sp.quantity * (COALESCE(p.materials_co2e, 0) + COALESCE(p.production_co2e, 0) + COALESCE(p.packaging_co2e, 0))) AS production_kg,
        MAX(s.total_co2e) AS transport_kg
      FROM shipments s
      JOIN shipment_products sp ON sp.shipment_id = s.id
      JOIN products p ON p.id = sp.product_id AND p.company_id = s.company_id
      WHERE s.company_id = $1 AND s.id <> $2 AND s.created_at < $3
        AND EXISTS (SELECT 1 FROM shipment_products x WHERE x.shipment_id = s.id AND x.product_id = ANY($4::uuid[]))
      GROUP BY s.id, s.reference_number, s.created_at ORDER BY s.created_at DESC LIMIT 5`, [companyId, shipment.id, shipment.created_at, productIds])
    : { rows: [] };
  return {
    company,
    shipment: { ...shipment, total_weight_kg: toNumber(shipment.total_weight_kg), total_distance_km: toNumber(shipment.total_distance_km), total_co2e: toNumber(shipment.total_co2e) },
    legs: legsRes.rows.map((l) => ({ ...l, distance_km: toNumber(l.distance_km), co2e: toNumber(l.co2e), emission_factor_used: toNumber(l.emission_factor_used) })),
    lines,
    previousShipments: previousRes.rows.map((p) => ({ reference_number: p.reference_number, created_at: p.created_at, quantity: toNumber(p.quantity),
      production_kg: toNumber(p.production_kg), transport_kg: toNumber(p.transport_kg) })),
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && SHIPMENT_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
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

const BUNDLE_GAP_PATTERN = /bằng chứng|evidence|audit|thẩm tra|xác minh|pcf|14067/i;

async function loadBc10(db, companyId, params) {
  const bundleParams = [companyId];
  let productFilter = '';
  if (params.productId) { bundleParams.push(String(params.productId)); productFilter = ' AND b.product_id = $2'; }
  const [company, bundleRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT b.id, b.version, b.status, b.product_id, b.manifest, b.file_size_bytes, b.created_at, b.completed_at,
        p.sku, p.name AS product_name
      FROM audit_bundles b JOIN products p ON p.id = b.product_id AND p.company_id = b.company_id
      WHERE b.company_id = $1 AND b.status = 'completed'${productFilter}
      ORDER BY b.completed_at DESC NULLS LAST, b.version DESC LIMIT 1`, bundleParams),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const bundle = bundleRes.rows[0] || null;
  if (!bundle) return { company, bundle: null };
  const evidenceIds = (bundle.manifest?.evidence || []).map((e) => e.evidenceDocumentId).filter(Boolean);
  const [snapshotRes, reviewsRes, issuanceRes, linksRes, assuranceRes, evidenceRes] = await Promise.all([
    db.query('SELECT version, calculated_at FROM latest_product_assessment_snapshots WHERE company_id = $1 AND product_id = $2', [companyId, bundle.product_id]),
    db.query(`SELECT decision, qa_exceptions, notes, reviewed_at FROM audit_bundle_reviews
      WHERE company_id = $1 AND audit_bundle_id = $2 ORDER BY reviewed_at DESC`, [companyId, bundle.id]),
    db.query('SELECT issued_at, criteria FROM audit_bundle_issuances WHERE company_id = $1 AND audit_bundle_id = $2', [companyId, bundle.id]),
    db.query(`SELECT label, expires_at, max_downloads, download_count, revoked_at, created_at FROM audit_bundle_share_links
      WHERE company_id = $1 AND audit_bundle_id = $2 ORDER BY created_at`, [companyId, bundle.id]),
    db.query(`SELECT outcome, provider_name, standard, statement_date, valid_to, recorded_at FROM audit_bundle_assurance_records
      WHERE company_id = $1 AND audit_bundle_id = $2 ORDER BY recorded_at DESC`, [companyId, bundle.id]),
    evidenceIds.length
      ? db.query('SELECT id, document_name, status, valid_to FROM evidence_documents WHERE company_id = $1 AND id = ANY($2::uuid[])', [companyId, evidenceIds])
      : { rows: [] }
  ]);
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    recipient: params.recipient === 'verifier' ? 'verifier' : 'buyer',
    bundle,
    currentSnapshot: snapshotRes.rows[0] || null,
    reviews: reviewsRes.rows,
    issuance: issuanceRes.rows[0] || null,
    shareLinks: linksRes.rows,
    assurance: assuranceRes.rows,
    evidenceStatus: evidenceRes.rows,
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && BUNDLE_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const MITIGATION_GAP_PATTERN = /giảm phát thải|sáng kiến|mitigation|kịch bản|hạn ngạch|allowance/i;

async function loadBc07(db, companyId) {
  const [company, initiativeRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT DISTINCT ON (i.initiative_reference) i.id, i.initiative_reference, i.revision, i.title, i.lifecycle_status, i.owner_name,
        i.baseline_year, i.target_reduction_tco2e, i.planned_start, i.planned_end, f.name AS facility_name
      FROM mitigation_initiative_revisions i
      LEFT JOIN industrial_facility_revisions f ON f.id = i.facility_revision_id AND f.company_id = i.company_id
      WHERE i.company_id = $1 ORDER BY i.initiative_reference, i.revision DESC`, [companyId]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const initiatives = initiativeRes.rows;
  if (!initiatives.length) return { company, initiatives: [], scenarios: [] };
  const ids = initiatives.map((i) => i.id);
  const [evidenceRes, scenarioRes] = await Promise.all([
    db.query(`SELECT initiative_id, array_agg(DISTINCT evidence_role) AS roles FROM mitigation_initiative_evidence
      WHERE company_id = $1 AND initiative_id = ANY($2::uuid[]) GROUP BY initiative_id`, [companyId, ids]),
    db.query(`SELECT DISTINCT ON (s.scenario_reference) i.initiative_reference, s.scenario_reference, s.revision, s.scenario_type, s.period_start, s.period_end,
        s.baseline_emissions_tco2e, s.projected_emissions_tco2e, s.expected_reduction_tco2e, jsonb_array_length(s.evidence_snapshot) AS evidence_count
      FROM mitigation_scenario_revisions s
      JOIN mitigation_initiative_revisions i ON i.id = s.initiative_id AND i.company_id = s.company_id
      WHERE s.company_id = $1 ORDER BY s.scenario_reference, s.revision DESC`, [companyId])
  ]);
  const rolesById = new Map(evidenceRes.rows.map((r) => [r.initiative_id, r.roles || []]));
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    initiatives: initiatives.map((i) => ({ ...i, target_reduction_tco2e: toNumber(i.target_reduction_tco2e), evidence_roles: rolesById.get(i.id) || [] })),
    scenarios: scenarioRes.rows.map((r) => ({ ...r, baseline_emissions_tco2e: toNumber(r.baseline_emissions_tco2e), projected_emissions_tco2e: toNumber(r.projected_emissions_tco2e),
      expected_reduction_tco2e: toNumber(r.expected_reduction_tco2e), evidence_count: toNumber(r.evidence_count) })),
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && MITIGATION_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

/** Scope 1 + Scope 2 theo lưới điện của một cơ sở, gom theo tháng (YYYY-MM) từ dòng hoạt động của bản kiểm kê. */
function monthlyFromActivity(activity, facilityReference) {
  const byMonth = new Map();
  let unknown = 0;
  for (const row of Array.isArray(activity) ? activity : []) {
    if ((row.facilityReference || row.facility_reference) !== facilityReference) continue;
    const method = row.accountingMethod || row.accounting_method;
    if (!(row.scope === 'scope1' || (row.scope === 'scope2' && method !== 'market_based'))) continue;
    const t = (toNumber(row.calculatedCo2eKg ?? row.calculated_co2e_kg) || 0) / 1000;
    const month = String(row.billingPeriod || row.billing_period || row.periodMonth || row.period_month || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(month)) byMonth.set(month, (byMonth.get(month) || 0) + t);
    else unknown += t;
  }
  return {
    monthly: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, tco2e]) => ({ month, tco2e: Number(tco2e.toFixed(4)) })),
    unknownMonthTco2e: Number(unknown.toFixed(4))
  };
}

async function loadBc06(db, companyId, params) {
  const year = Number(params.reportingYear);
  const [company, positionRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT p.*, f.facility_reference, f.name FROM allowance_position_snapshots p
      LEFT JOIN industrial_facility_revisions f ON f.id = p.facility_revision_id AND f.company_id = p.company_id
      WHERE p.company_id = $1 AND p.reporting_year = $2 ORDER BY p.created_at DESC LIMIT 1`, [companyId, year]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const position = positionRes.rows[0] || null;
  if (!position) return { company, reportingYear: year, position: null };
  const allocationIds = Array.isArray(position.allocation_ids) ? position.allocation_ids : [];
  const scenarioIds = Array.isArray(position.scenario_ids) ? position.scenario_ids : [];
  const [allocationRes, scenarioRes, inventoryRes] = await Promise.all([
    allocationIds.length ? db.query(`SELECT allocation_reference, revision, instrument_type, record_status, quantity_tco2e, vintage_year, external_reference,
        (evidence_document_id IS NOT NULL) AS has_evidence
      FROM allowance_allocation_revisions WHERE company_id = $1 AND id = ANY($2::uuid[]) ORDER BY instrument_type, allocation_reference`, [companyId, allocationIds]) : { rows: [] },
    scenarioIds.length ? db.query(`SELECT s.scenario_reference, s.scenario_type, s.expected_reduction_tco2e, jsonb_array_length(s.evidence_snapshot) AS evidence_count,
        i.initiative_reference, i.title AS initiative_title, i.lifecycle_status
      FROM mitigation_scenario_revisions s JOIN mitigation_initiative_revisions i ON i.id = s.initiative_id AND i.company_id = s.company_id
      WHERE s.company_id = $1 AND s.id = ANY($2::uuid[]) ORDER BY s.scenario_reference`, [companyId, scenarioIds]) : { rows: [] },
    db.query(`SELECT i.inventory_reference, i.reporting_period_start, i.reporting_period_end, i.activity_snapshot,
        (SELECT r.decision FROM corporate_ghg_inventory_reviews r WHERE r.inventory_id = i.id AND r.company_id = i.company_id ORDER BY r.created_at DESC LIMIT 1) AS review_decision
      FROM corporate_ghg_inventory_revisions i WHERE i.company_id = $1 AND i.id = $2`, [companyId, position.corporate_inventory_id])
  ]);
  const inventory = inventoryRes.rows[0] || null;
  const { monthly, unknownMonthTco2e } = monthlyFromActivity(inventory?.activity_snapshot, position.facility_reference);
  const n = (v) => toNumber(v);
  return {
    company,
    reportingYear: year,
    facility: { facility_reference: position.facility_reference, name: position.name },
    position: { ...position, gross_emissions_tco2e: n(position.gross_emissions_tco2e), authority_quota_tco2e: n(position.authority_quota_tco2e),
      internal_budget_tco2e: n(position.internal_budget_tco2e), credit_reference_tco2e: n(position.credit_reference_tco2e),
      planned_reduction_tco2e: n(position.planned_reduction_tco2e), projected_position_tco2e: n(position.projected_position_tco2e) },
    inventory: inventory ? { inventory_reference: inventory.inventory_reference, reporting_period_start: inventory.reporting_period_start,
      reporting_period_end: inventory.reporting_period_end, review_decision: inventory.review_decision } : null,
    allocations: allocationRes.rows.map((a) => ({ ...a, quantity_tco2e: n(a.quantity_tco2e) })),
    scenarios: scenarioRes.rows.map((s) => ({ ...s, expected_reduction_tco2e: n(s.expected_reduction_tco2e), evidence_count: n(s.evidence_count) })),
    monthly,
    unknownMonthTco2e,
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && MITIGATION_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const EXPORT_GAP_PATTERN = /xuất khẩu|hải quan|export|customs|chứng từ lô|vận đơn|hóa đơn thương mại|packing/i;

async function loadBc13(db, companyId, params) {
  const [company, shipmentRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    params.shipmentReference
      ? db.query('SELECT id, reference_number, destination_country, created_at FROM shipments WHERE company_id = $1 AND reference_number = $2 LIMIT 1', [companyId, String(params.shipmentReference)])
      : db.query(`SELECT s.id, s.reference_number, s.destination_country, s.created_at FROM shipments s
          JOIN shipment_export_profiles p ON p.shipment_id = s.id AND p.company_id = s.company_id
          WHERE s.company_id = $1 ORDER BY s.created_at DESC LIMIT 1`, [companyId]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const shipment = shipmentRes.rows[0] || null;
  if (!shipment) return { company, shipment: null };
  const args = [companyId, shipment.id];
  const [profileRes, linesRes, packagesRes, carrierRes, docsRes, reqRes, eventsRes] = await Promise.all([
    db.query(`SELECT target_market, invoice_number, invoice_date, incoterm_code, currency, customs_value_amount, freight_amount, insurance_amount,
        discount_amount, surcharge_amount, preferential_origin_claim, bill_of_lading_no, updated_at
      FROM shipment_export_profiles WHERE company_id = $1 AND shipment_id = $2`, args),
    db.query(`SELECT line_number, sku, goods_description, hs_code, hs_code_confirmed, quantity, unit_price, net_weight_kg, gross_weight_kg, updated_at
      FROM shipment_export_lines WHERE company_id = $1 AND shipment_id = $2 ORDER BY line_number`, args),
    // Cùng quy tắc với dịch vụ xuất khẩu: bỏ pallet; trọng lượng × số lượng trừ khi ghi theo tổng nhóm.
    db.query(`SELECT SUM(COALESCE(quantity, 0)) AS count,
        SUM(net_weight_kg * CASE WHEN weight_measurement_basis = 'group_total' THEN 1 ELSE COALESCE(quantity, 1) END) AS net_kg,
        SUM(gross_weight_kg * CASE WHEN weight_measurement_basis = 'group_total' THEN 1 ELSE COALESCE(quantity, 1) END) AS gross_kg
      FROM shipment_packages WHERE company_id = $1 AND shipment_id = $2 AND lower(COALESCE(package_type, '')) <> 'pallet'`, args),
    db.query(`SELECT document_type, document_number, status, package_count, gross_weight_kg, issue_date
      FROM shipment_carrier_documents WHERE company_id = $1 AND shipment_id = $2 ORDER BY version DESC`, args),
    db.query(`SELECT DISTINCT ON (d.document_type) d.document_type, d.version, d.status, d.created_at, d.issued_at,
        (SELECT array_agg(DISTINCT l->>'hsCode') FROM jsonb_array_elements(COALESCE(d.payload->'lines', '[]'::jsonb)) l) AS payload_hs_codes,
        (SELECT json_build_object('decision', r.decision, 'reviewer_role', r.reviewer_role, 'reviewed_at', r.reviewed_at)
           FROM export_document_reviews r WHERE r.export_document_id = d.id AND r.company_id = d.company_id ORDER BY r.reviewed_at DESC LIMIT 1) AS latest_review
      FROM export_documents d WHERE d.company_id = $1 AND d.shipment_id = $2 ORDER BY d.document_type, d.version DESC`, args),
    db.query(`SELECT * FROM (SELECT DISTINCT ON (document_type, requirement_code) document_type, requirement_code, status, field_path, message
        FROM export_requirement_results WHERE company_id = $1 AND shipment_id = $2 ORDER BY document_type, requirement_code, evaluated_at DESC) latest
      WHERE status IN ('missing', 'invalid')`, args),
    db.query(`SELECT event_type, source_type, occurred_at, message_text, external_reference
      FROM vn_customs_external_events WHERE company_id = $1 AND shipment_id = $2 ORDER BY occurred_at`, args)
  ]);
  const profile = profileRes.rows[0] || null;
  if (!profile) return { company, shipment, profile: null };
  const n = (v) => toNumber(v);
  const lines = linesRes.rows.map((l) => ({ ...l, quantity: n(l.quantity), unit_price: n(l.unit_price), net_weight_kg: n(l.net_weight_kg), gross_weight_kg: n(l.gross_weight_kg) }));
  const stamps = [profile.updated_at, ...lines.map((l) => l.updated_at)].filter(Boolean).map((v) => (v instanceof Date ? v.toISOString() : String(v))).sort();
  const pk = packagesRes.rows[0] || {};
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    shipment,
    profile: { ...profile, customs_value_amount: n(profile.customs_value_amount), freight_amount: n(profile.freight_amount), insurance_amount: n(profile.insurance_amount),
      discount_amount: n(profile.discount_amount), surcharge_amount: n(profile.surcharge_amount), updated_at: stamps[stamps.length - 1] || null },
    lines,
    packageSummary: { count: n(pk.count), netKg: n(pk.net_kg), grossKg: n(pk.gross_kg) },
    carrierDocuments: carrierRes.rows.map((c) => ({ ...c, package_count: n(c.package_count), gross_weight_kg: n(c.gross_weight_kg) })),
    documents: docsRes.rows,
    requirementResults: reqRes.rows,
    events: eventsRes.rows,
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && EXPORT_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const COMPLIANCE_GAP_PATTERN = /tuân thủ|compliance|gpsr|reach|nhãn|label|tuyên bố|claim|bao bì|packaging|thị trường/i;

async function loadBc14(db, companyId, params) {
  const market = String(params.market || 'EU').toUpperCase();
  const [company, productRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    params.productId
      ? db.query('SELECT id, sku, name FROM products WHERE company_id = $1 AND id = $2 LIMIT 1', [companyId, String(params.productId)])
      : db.query(`SELECT p.id, p.sku, p.name FROM shipment_export_lines l
          JOIN products p ON p.id = l.source_product_id AND p.company_id = l.company_id
          WHERE l.company_id = $1 ORDER BY l.created_at DESC LIMIT 1`, [companyId]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const productRow = productRes.rows[0] || null;
  if (!productRow) return { company, product: null };
  const [lineRes, scopeRes, catalogueRes, docsRes] = await Promise.all([
    // Lô hàng xuất khẩu gần nhất có sản phẩm này: nguồn mã HS, đánh giá khả năng áp dụng và tuyên bố môi trường.
    db.query(`SELECT l.shipment_id, l.hs_code, s.reference_number FROM shipment_export_lines l
        JOIN shipments s ON s.id = l.shipment_id AND s.company_id = l.company_id
        WHERE l.company_id = $1 AND l.source_product_id = $2 ORDER BY s.created_at DESC, l.line_number LIMIT 1`, [companyId, productRow.id]),
    db.query(`SELECT mps.hs_code FROM market_product_scope mps JOIN products p ON p.id = mps.product_id
        WHERE p.company_id = $1 AND mps.product_id = $2 AND COALESCE(mps.hs_code, '') <> '' ORDER BY mps.updated_at DESC LIMIT 1`, [companyId, productRow.id]),
    // Danh mục yêu cầu là bảng tham chiếu dùng chung cho mọi doanh nghiệp (không có company_id).
    db.query(`SELECT document_code, document_name, document_type, required, regulation_reference
        FROM compliance_document_requirements WHERE market_code = $1 AND is_active ORDER BY required DESC, document_code`, [market]),
    db.query(`SELECT DISTINCT ON (d.document_code) d.document_code, d.document_name, d.status, d.valid_from, d.valid_to
        FROM product_compliance_documents pcd JOIN compliance_documents d ON d.id = pcd.compliance_document_id AND d.company_id = pcd.company_id
        WHERE pcd.company_id = $1 AND pcd.product_id = $2 AND pcd.market_code = $3 ORDER BY d.document_code, d.updated_at DESC`, [companyId, productRow.id, market])
  ]);
  const line = lineRes.rows[0] || null;
  const hsCode = String(line?.hs_code || scopeRes.rows[0]?.hs_code || '').trim();
  const product = { ...productRow, hs_code: hsCode };
  let evaluation = null;
  let sources = [];
  let claims = [];
  if (line?.shipment_id) {
    const evalArgs = [companyId, line.shipment_id, ...(params.assessmentDate ? [params.assessmentDate] : [])];
    const [evalRes, claimsRes] = await Promise.all([
      db.query(`SELECT e.ruleset_version, e.ruleset_coverage, e.assessment_date, e.status, e.result_snapshot,
          (SELECT r.decision FROM compliance_applicability_reviews r WHERE r.evaluation_id = e.id AND r.company_id = e.company_id ORDER BY r.created_at DESC LIMIT 1) AS review_decision
        FROM compliance_applicability_evaluations e WHERE e.company_id = $1 AND e.shipment_id = $2${params.assessmentDate ? ' AND e.assessment_date <= $3' : ''}
        ORDER BY e.assessment_date DESC, e.created_at DESC LIMIT 1`, evalArgs),
      db.query(`SELECT DISTINCT ON (claim_reference) claim_reference, revision, automated_status,
          COALESCE(input_snapshot->>'exactClaimText', input_snapshot->>'exact_claim_text') AS exact_claim_text, communication_start, communication_end,
          jsonb_array_length(COALESCE(evidence_snapshot, '[]'::jsonb)) AS evidence_count
        FROM environmental_claim_dossiers WHERE company_id = $1 AND shipment_id = $2 ORDER BY claim_reference, revision DESC`, [companyId, line.shipment_id])
    ]);
    const e = evalRes.rows[0] || null;
    if (e) {
      const body = e.result_snapshot?.body || e.result_snapshot || {};
      evaluation = { ruleset_version: e.ruleset_version, ruleset_coverage: e.ruleset_coverage, assessment_date: isoDate(e.assessment_date), status: e.status,
        review_decision: e.review_decision || null, matches: Array.isArray(body.matches) ? body.matches : [], missingInputs: Array.isArray(body.missingInputs) ? body.missingInputs : [] };
      sources = (Array.isArray(body.sources) ? body.sources : []).map((x) => ({ id: x.id, title: x.title || x.id }));
    }
    claims = claimsRes.rows.map((c) => ({ ...c, communication_start: isoDate(c.communication_start), communication_end: isoDate(c.communication_end), evidence_count: toNumber(c.evidence_count) || 0 }));
  }
  return {
    company,
    asOf: params.assessmentDate || new Date().toISOString().slice(0, 10),
    market,
    product,
    shipment: line ? { reference_number: line.reference_number } : null,
    evaluation,
    sources,
    catalogue: catalogueRes.rows,
    productDocs: docsRes.rows.map((d) => ({ ...d, valid_from: isoDate(d.valid_from), valid_to: isoDate(d.valid_to) })),
    claims,
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && COMPLIANCE_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const CBAM_GAP_PATTERN = /cbam|phụ lục i|nội hàm|embedded|tiền chất|precursor|thẩm tra|ngành|industry/i;

/** 'YYYY' → cả năm; 'YYYY-Qn' → quý. */
function periodRange(period) {
  const m = /^(\d{4})(?:-Q([1-4]))?$/.exec(String(period || ''));
  if (!m) return null;
  if (!m[2]) return [`${m[1]}-01-01`, `${m[1]}-12-31`];
  const q = Number(m[2]);
  const pad = (n) => String(n).padStart(2, '0');
  const endDay = [31, 30, 30, 31][q - 1];
  return [`${m[1]}-${pad(q * 3 - 2)}-01`, `${m[1]}-${pad(q * 3)}-${endDay}`];
}

async function loadBc08(db, companyId, params) {
  const screen = screenCnCode(params.cnCode);
  const base = { cnCode: screen.code, importerName: params.importerName || null };
  if (!screen.inScope || !screen.packId) return { company: null, ...base, pilot: null };
  const range = periodRange(params.period);
  const [company, pilotRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT ps.study_reference, ps.revision, ps.pack_id, ps.pack_version, ps.pack_approval_status, ps.period_start, ps.period_end, ps.status,
        ps.input_snapshot, ps.result_snapshot, ps.evidence_snapshot, f.facility_reference, f.name AS facility_name, f.country_code, pr.name AS process_name, pr.process_type
      FROM industry_pack_pilot_snapshots ps
      LEFT JOIN industrial_facility_revisions f ON f.id = ps.facility_revision_id AND f.company_id = ps.company_id
      LEFT JOIN industrial_process_revisions pr ON pr.id = ps.process_revision_id AND pr.company_id = ps.company_id
      WHERE ps.company_id = $1 AND ps.pack_id = $2${range ? ' AND ps.period_start <= $4::date AND ps.period_end >= $3::date' : ''}
      ORDER BY ps.period_end DESC, ps.created_at DESC LIMIT 1`, [companyId, screen.packId, ...(range || [])]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const row = pilotRes.rows[0] || null;
  const result = row?.result_snapshot || {};
  const pilot = row ? {
    study_reference: row.study_reference, revision: row.revision, pack_id: row.pack_id, pack_version: row.pack_version, pack_approval_status: row.pack_approval_status,
    period_start: isoDate(row.period_start), period_end: isoDate(row.period_end), status: result.status || row.status,
    facility: { facility_reference: row.facility_reference || null, name: row.facility_name || null, country_code: row.country_code || null },
    process: { name: row.process_name || null, process_type: row.process_type || null },
    output_tonnes: toNumber(row.input_snapshot?.outputTonnes),
    lines: (Array.isArray(result.lines) ? result.lines : []).map((l) => ({ category: l.category, sourceReference: l.sourceReference, activityQuantity: toNumber(l.activityQuantity),
      activityUnit: l.activityUnit, kgCo2e: l.kgCo2e === null || l.kgCo2e === undefined ? null : toNumber(l.kgCo2e), isProxy: Boolean(l.factorSnapshot?.isProxy) })),
    evidence: (Array.isArray(row.evidence_snapshot) ? row.evidence_snapshot : []).map((e) => ({ status: e.status }))
  } : null;
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    ...base,
    pilot,
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && CBAM_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const SUPPLIER_GAP_PATTERN = /nhà cung cấp|supplier|scope 3|chuỗi cung ứng|trọng yếu|criticality/i;

async function loadBc11(db, companyId, params) {
  const [company, modelRes] = await Promise.all([
    companyOf(db, companyId),
    params.modelReference
      ? db.query(`SELECT id, model_reference, revision, carbon_weight_percent, climate_weight_percent, dependency_weight_percent, medium_threshold, high_threshold,
            normalization_policy, rationale, approval_status
          FROM carbon_climate_criticality_model_revisions WHERE company_id = $1 AND model_reference = $2 AND approval_status = 'approved'
          ORDER BY revision DESC LIMIT 1`, [companyId, params.modelReference])
      : db.query(`SELECT id, model_reference, revision, carbon_weight_percent, climate_weight_percent, dependency_weight_percent, medium_threshold, high_threshold,
            normalization_policy, rationale, approval_status
          FROM carbon_climate_criticality_model_revisions WHERE company_id = $1 AND approval_status = 'approved'
          ORDER BY created_at DESC, revision DESC LIMIT 1`, [companyId])
  ]);
  const m = modelRes.rows[0] || null;
  if (!m) return { company, model: null, suppliers: [] };
  const range = periodRange(params.period);
  const [scoreRes, requestRes, gaps] = await Promise.all([
    db.query(`SELECT DISTINCT ON (sr.supplier_reference) sr.supplier_reference, sr.legal_name, sr.trading_name, sr.country_code, sr.supplier_tier AS tier,
        rel.procurement_category AS category, rel.material_or_service AS material, rel.spend_percent, rel.production_dependency_percent, rel.single_source, rel.dependent_sku_count,
        c.normalized_carbon_score AS carbon_score, c.normalized_climate_score AS climate_score, c.normalized_dependency_score AS dependency_score, c.weighted_score, c.priority_band,
        c.assessment_period_start AS period_start, c.assessment_period_end AS period_end, c.review_status,
        (SELECT array_agg(DISTINCT cm.hazard_type) FROM carbon_climate_criticality_climate_members cm WHERE cm.criticality_snapshot_id = c.id AND cm.company_id = c.company_id) AS hazards,
        cs.gross_kg_co2e, cs.source_kind, cs.data_quality_level, (cs.evidence_document_id IS NOT NULL) AS carbon_has_evidence
      FROM carbon_climate_criticality_snapshots c
      JOIN industrial_supplier_revisions sr ON sr.id = c.supplier_revision_id AND sr.company_id = c.company_id
      LEFT JOIN industrial_supplier_relationship_revisions rel ON rel.id = c.relationship_revision_id AND rel.company_id = c.company_id
      LEFT JOIN carbon_climate_subject_carbon_snapshots cs ON cs.id = c.carbon_snapshot_id AND cs.company_id = c.company_id
      WHERE c.company_id = $1 AND c.subject_kind = 'supplier' AND c.model_revision_id = $2${range ? ' AND c.assessment_period_start <= $4::date AND c.assessment_period_end >= $3::date' : ''}
      ORDER BY sr.supplier_reference, c.assessment_period_end DESC, c.created_at DESC`, [companyId, m.id, ...(range || [])]),
    db.query(`SELECT supplier_name, material_supplied, required_data, deadline, status, sent_at
      FROM supplier_requests WHERE company_id = $1 ORDER BY created_at DESC LIMIT 500`, [companyId]),
    openGaps(db, companyId)
  ]);
  const suppliers = scoreRes.rows.map((r) => ({
    supplier_reference: r.supplier_reference, name: String(r.trading_name || '').trim() || r.legal_name, legal_name: r.legal_name, country_code: r.country_code, tier: r.tier,
    category: r.category || '', material: r.material || '', spend_percent: toNumber(r.spend_percent), production_dependency_percent: toNumber(r.production_dependency_percent),
    single_source: Boolean(r.single_source), dependent_sku_count: r.dependent_sku_count === null || r.dependent_sku_count === undefined ? null : Number(r.dependent_sku_count),
    carbon_score: toNumber(r.carbon_score), climate_score: toNumber(r.climate_score), dependency_score: toNumber(r.dependency_score), weighted_score: toNumber(r.weighted_score),
    priority_band: r.priority_band, period_start: isoDate(r.period_start), period_end: isoDate(r.period_end), review_status: r.review_status,
    hazards: Array.isArray(r.hazards) ? r.hazards.filter(Boolean) : [],
    carbon: r.gross_kg_co2e === null || r.gross_kg_co2e === undefined ? null : { gross_kg_co2e: toNumber(r.gross_kg_co2e), source_kind: r.source_kind,
      data_quality_level: r.data_quality_level, data_quality_score: null, has_evidence: Boolean(r.carbon_has_evidence) }
  }));
  // Yêu cầu dữ liệu ghép với nhà cung cấp theo tên (tên giao dịch hoặc tên pháp lý), không phân biệt hoa thường.
  const byName = new Map();
  for (const s of suppliers) for (const n of [s.name, s.legal_name]) if (n) byName.set(String(n).trim().toLowerCase(), s.name);
  const requests = requestRes.rows.filter((r) => byName.has(String(r.supplier_name || '').trim().toLowerCase()))
    .map((r) => ({ ...r, supplier_name: byName.get(String(r.supplier_name).trim().toLowerCase()), deadline: isoDate(r.deadline), sent_at: isoDate(r.sent_at) }));
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    model: { ...m, carbon_weight_percent: toNumber(m.carbon_weight_percent), climate_weight_percent: toNumber(m.climate_weight_percent),
      dependency_weight_percent: toNumber(m.dependency_weight_percent), medium_threshold: toNumber(m.medium_threshold), high_threshold: toNumber(m.high_threshold) },
    suppliers,
    requests,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && SUPPLIER_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const CLIMATE_GAP_PATTERN = /khí hậu|climate|hiểm họa|hazard|ngập|nắng nóng|hạn hán|địa điểm|tọa độ/i;
const CLIMATE_COLUMNS = `a.hazard_type, a.scenario_kind, a.scenario_reference, a.scenario_name, a.horizon_start, a.horizon_end, a.source_kind, a.dataset_identifier, a.dataset_version,
        a.spatial_resolution, a.temporal_resolution, a.model_name, a.hazard_metric, a.metric_value, a.metric_unit, a.uncertainty_notes, a.exposure_rating, a.vulnerability_rating,
        a.priority_band, a.rating_rationale, a.screening_status`;

function climateAssessment(r) {
  return {
    hazard_type: r.hazard_type, scenario_kind: r.scenario_kind, scenario_reference: r.scenario_reference, scenario_name: r.scenario_name,
    horizon_start: isoDate(r.horizon_start), horizon_end: isoDate(r.horizon_end), source_kind: r.source_kind, dataset_identifier: r.dataset_identifier,
    dataset_version: r.dataset_version, spatial_resolution: r.spatial_resolution, temporal_resolution: r.temporal_resolution, model_name: r.model_name,
    hazard_metric: r.hazard_metric, metric_value: toNumber(r.metric_value), metric_unit: r.metric_unit, uncertainty_notes: r.uncertainty_notes,
    exposure_rating: Number(r.exposure_rating), vulnerability_rating: Number(r.vulnerability_rating), priority_band: r.priority_band,
    rating_rationale: r.rating_rationale, screening_status: r.screening_status
  };
}

async function loadBc12(db, companyId, params) {
  const scenarioKind = params.scenarioKind || 'historical';
  const subjects = params.subjects || 'all';
  const empty = { rows: [] };
  const [company, facilityRes, supplierRes, dqlRows, gaps] = await Promise.all([
    companyOf(db, companyId),
    subjects === 'suppliers' ? empty : db.query(`SELECT DISTINCT ON (f.facility_reference, a.hazard_type) f.facility_reference, f.name, f.country_code,
        l.precision_meters, l.location_basis, a.business_dependency_percent, ${CLIMATE_COLUMNS}
      FROM climate_risk_assessments a
      JOIN industrial_facility_revisions f ON f.id = a.facility_revision_id AND f.company_id = a.company_id
      LEFT JOIN climate_risk_location_revisions l ON l.id = a.location_revision_id AND l.company_id = a.company_id
      WHERE a.company_id = $1 AND a.scenario_kind = $2
      ORDER BY f.facility_reference, a.hazard_type, a.created_at DESC`, [companyId, scenarioKind]),
    subjects === 'facilities' ? empty : db.query(`SELECT DISTINCT ON (sr.supplier_reference, ss.site_reference, a.hazard_type) sr.supplier_reference,
        COALESCE(NULLIF(TRIM(sr.trading_name), ''), sr.legal_name) AS supplier_name, ss.site_reference, ss.site_name, ss.country_code, ss.precision_meters, ss.location_basis,
        (SELECT max(rel.production_dependency_percent) FROM industrial_supplier_relationship_revisions rel
          WHERE rel.company_id = a.company_id AND rel.supplier_revision_id = a.supplier_revision_id) AS dependency,
        ${CLIMATE_COLUMNS}
      FROM industrial_supplier_climate_assessments a
      JOIN industrial_supplier_revisions sr ON sr.id = a.supplier_revision_id AND sr.company_id = a.company_id
      JOIN industrial_supplier_site_revisions ss ON ss.id = a.site_revision_id AND ss.company_id = a.company_id
      WHERE a.company_id = $1 AND a.scenario_kind = $2
      ORDER BY sr.supplier_reference, ss.site_reference, a.hazard_type, a.created_at DESC`, [companyId, scenarioKind]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const locations = new Map();
  const add = (key, base, r, dependency) => {
    const loc = locations.get(key) || { ...base, dependencyPct: null, assessments: [] };
    const dep = toNumber(dependency);
    if (dep !== null && (loc.dependencyPct === null || dep > loc.dependencyPct)) loc.dependencyPct = dep;
    loc.assessments.push(climateAssessment(r));
    locations.set(key, loc);
  };
  for (const r of facilityRes.rows) {
    add(`f:${r.facility_reference}`, { kind: 'facility', reference: r.facility_reference, name: r.name, country_code: r.country_code,
      precision_meters: r.precision_meters === null || r.precision_meters === undefined ? null : Number(r.precision_meters), location_basis: r.location_basis || null }, r, r.business_dependency_percent);
  }
  for (const r of supplierRes.rows) {
    add(`s:${r.supplier_reference}:${r.site_reference}`, { kind: 'supplier', reference: r.supplier_reference, name: `${r.supplier_name} — ${r.site_name}`, country_code: r.country_code,
      precision_meters: r.precision_meters === null || r.precision_meters === undefined ? null : Number(r.precision_meters), location_basis: r.location_basis || null }, r, r.dependency);
  }
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    scenarioKind,
    locations: [...locations.values()],
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && CLIMATE_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const METER_GAP_PATTERN = /weavenode|đồng hồ|meter|thiết bị|hiệu chuẩn|calibration|đo lường|measurement/i;

async function loadBc15(db, companyId, params) {
  const win = periodWindow(params.period);
  const filters = [];
  const args = [companyId, win.end, win.start];
  if (params.facilityReference) { args.push(params.facilityReference); filters.push(`AND f.facility_reference = $${args.length}`); }
  if (params.deviceReference) { args.push(params.deviceReference); filters.push(`AND d.device_reference = $${args.length}`); }
  const [company, deviceRes] = await Promise.all([
    companyOf(db, companyId),
    db.query(`SELECT d.id, d.device_reference, d.created_at AS registered_at,
        (SELECT min(e.created_at) FROM weavenode_device_events e WHERE e.company_id = d.company_id AND e.device_id = d.id AND e.event_type = 'revoked') AS revoked_at,
        p.measurement_point_reference AS point_reference, p.metadata->>'name' AS point_name, p.measurement_type, p.canonical_unit, p.sampling_interval_seconds,
        p.calibration_status, p.calibration_due_on, f.facility_reference, f.name AS facility_name,
        EXISTS (SELECT 1 FROM industrial_meter_hierarchy_revisions h
          JOIN industrial_measurement_point_revisions cp ON cp.id = h.child_measurement_point_revision_id AND cp.company_id = h.company_id
          WHERE h.company_id = d.company_id AND cp.measurement_point_reference = p.measurement_point_reference
            AND (h.effective_to IS NULL OR h.effective_to > $3::timestamptz)) AS is_child
      FROM weavenode_devices d
      LEFT JOIN industrial_measurement_point_revisions p ON p.id = d.measurement_point_revision_id AND p.company_id = d.company_id
      LEFT JOIN industrial_facility_revisions f ON f.id = p.facility_revision_id AND f.company_id = d.company_id
      WHERE d.company_id = $1 AND d.created_at < $2::timestamptz
        AND NOT EXISTS (SELECT 1 FROM weavenode_device_events x WHERE x.company_id = d.company_id AND x.device_id = d.id AND x.event_type = 'revoked' AND x.created_at <= $3::timestamptz)
        ${filters.join(' ')}
      ORDER BY d.device_reference`, args)
  ]);
  const deviceRows = deviceRes.rows;
  if (!deviceRows.length) return { company, period: params.period, devices: [] };
  const ids = deviceRows.map((d) => d.id);
  const iso = (v) => (v instanceof Date ? v.toISOString() : (v ? new Date(v).toISOString() : null));
  const [islandRes, countRes, healthRes, reconRes, invoiceRes, updateRes, dqlRows, gaps] = await Promise.all([
    // Gộp các khoảng phủ của gói dữ liệu (gaps-and-islands) ngay trong SQL.
    db.query(`WITH pk AS (
        SELECT device_id, greatest((payload->>'periodStart')::timestamptz, $3::timestamptz) AS s, least((payload->>'periodEnd')::timestamptz, $4::timestamptz) AS e
        FROM weavenode_packets
        WHERE company_id = $1 AND device_id = ANY($2::uuid[])
          AND (payload->>'periodEnd')::timestamptz > $3::timestamptz AND (payload->>'periodStart')::timestamptz < $4::timestamptz
      ), o AS (
        SELECT device_id, s, e, max(e) OVER (PARTITION BY device_id ORDER BY s, e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_end FROM pk
      ), g AS (
        SELECT device_id, s, e, sum(CASE WHEN prev_end IS NULL OR s > prev_end THEN 1 ELSE 0 END) OVER (PARTITION BY device_id ORDER BY s, e) AS grp FROM o
      )
      SELECT device_id, min(s) AS s, max(e) AS e FROM g GROUP BY device_id, grp ORDER BY device_id, min(s)`, [companyId, ids, win.start, win.end]),
    db.query(`SELECT pk.device_id, to_char((pk.payload->>'periodStart')::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS month,
        count(*) AS received, count(a.id) AS accepted, sum((pk.payload->>'quantity')::numeric) AS quantity
      FROM weavenode_packets pk
      LEFT JOIN weavenode_packet_acceptances a ON a.packet_id = pk.id AND a.company_id = pk.company_id
      WHERE pk.company_id = $1 AND pk.device_id = ANY($2::uuid[])
        AND (pk.payload->>'periodStart')::timestamptz >= $3::timestamptz AND (pk.payload->>'periodStart')::timestamptz < $4::timestamptz
      GROUP BY pk.device_id, month`, [companyId, ids, win.start, win.end]),
    db.query(`SELECT DISTINCT ON (device_id) device_id, sensor_status, firmware_version, clock_drift_seconds, buffer_depth, fault_codes, server_received_at AS reported_at
      FROM weavenode_health_reports WHERE company_id = $1 AND device_id = ANY($2::uuid[]) AND server_received_at < $3::timestamptz
      ORDER BY device_id, server_received_at DESC`, [companyId, ids, win.end]),
    db.query(`SELECT DISTINCT ON (r.facility_revision_id, r.parent_measurement_point_revision_id, r.period_start) f.name AS facility_name,
        COALESCE(pp.metadata->>'name', pp.measurement_point_reference) AS parent_point, r.period_start, r.period_end, r.canonical_unit AS unit,
        r.parent_quantity, r.child_quantity, r.difference_quantity, r.difference_percent, r.tolerance_percent, r.status
      FROM industrial_meter_reconciliation_snapshots r
      JOIN industrial_facility_revisions f ON f.id = r.facility_revision_id AND f.company_id = r.company_id
      LEFT JOIN industrial_measurement_point_revisions pp ON pp.id = r.parent_measurement_point_revision_id AND pp.company_id = r.company_id
      WHERE r.company_id = $1 AND r.period_start < $3::timestamptz AND r.period_end > $2::timestamptz
      ORDER BY r.facility_revision_id, r.parent_measurement_point_revision_id, r.period_start, r.created_at DESC`, [companyId, win.start, win.end]),
    db.query(`SELECT facility_name, billing_period, kwh FROM electricity_invoices
      WHERE company_id = $1 AND billing_period = ANY($2::text[]) AND status <> 'rejected'`, [companyId, win.months]),
    db.query(`SELECT DISTINCT ON (u.update_reference) d.device_reference, u.update_kind, u.target_version, u.rollout_stage, u.created_at, u.reason
      FROM weavenode_update_revisions u JOIN weavenode_devices d ON d.id = u.device_id AND d.company_id = u.company_id
      WHERE u.company_id = $1 AND u.device_id = ANY($2::uuid[]) AND u.created_at < $3::timestamptz
      ORDER BY u.update_reference, u.revision DESC`, [companyId, ids, win.end]),
    latestDql(db, companyId),
    openGaps(db, companyId)
  ]);
  const facilityNames = new Set(deviceRows.map((d) => String(d.facility_name || '').trim().toLowerCase()).filter(Boolean));
  const devices = deviceRows.map((d) => {
    const counts = countRes.rows.filter((c) => c.device_id === d.id);
    const h = healthRes.rows.find((x) => x.device_id === d.id) || null;
    return {
      device_reference: d.device_reference, point_reference: d.point_reference, point_name: d.point_name || null, facility_reference: d.facility_reference, facility_name: d.facility_name,
      measurement_type: d.measurement_type, canonical_unit: d.canonical_unit, sampling_interval_seconds: d.sampling_interval_seconds === null || d.sampling_interval_seconds === undefined ? null : Number(d.sampling_interval_seconds),
      calibration_status: d.calibration_status, calibration_due_on: isoDate(d.calibration_due_on), registered_at: iso(d.registered_at), revoked_at: iso(d.revoked_at),
      is_child: Boolean(d.is_child),
      islands: islandRes.rows.filter((r) => r.device_id === d.id).map((r) => [iso(r.s), iso(r.e)]),
      packets_received: counts.reduce((a, c) => a + Number(c.received), 0), packets_accepted: counts.reduce((a, c) => a + Number(c.accepted), 0),
      monthly: Object.fromEntries(counts.map((c) => [c.month, toNumber(c.quantity)])),
      health: h ? { sensor_status: h.sensor_status, firmware_version: h.firmware_version, clock_drift_seconds: toNumber(h.clock_drift_seconds), buffer_depth: h.buffer_depth,
        fault_codes: h.fault_codes || [], reported_at: iso(h.reported_at) } : null
    };
  });
  return {
    company,
    asOf: new Date().toISOString().slice(0, 10),
    period: params.period,
    devices,
    reconciliations: reconRes.rows.filter((r) => facilityNames.has(String(r.facility_name || '').trim().toLowerCase())).map((r) => ({
      facility_name: r.facility_name, parent_point: r.parent_point, period_start: iso(r.period_start), period_end: iso(r.period_end), unit: r.unit,
      parent_quantity: toNumber(r.parent_quantity), child_quantity: toNumber(r.child_quantity), difference_quantity: toNumber(r.difference_quantity),
      difference_percent: toNumber(r.difference_percent), tolerance_percent: toNumber(r.tolerance_percent), status: r.status })),
    invoices: invoiceRes.rows.map((r) => ({ facility_name: r.facility_name, billing_period: r.billing_period, kwh: toNumber(r.kwh) })),
    updates: updateRes.rows.map((u) => ({ ...u, created_at: iso(u.created_at) })),
    dqlRows,
    dataGaps: gaps.filter((g) => g.current_status !== 'verified' && METER_GAP_PATTERN.test(`${g.regulation_tag || ''} ${g.data_group || ''}`))
  };
}

const LOADERS = { 'BC-01': loadBc01, 'BC-02': loadBc02, 'BC-03': loadBc03, 'BC-04': loadBc04, 'BC-05': loadBc05, 'BC-06': loadBc06, 'BC-07': loadBc07, 'BC-08': loadBc08, 'BC-09': loadBc09, 'BC-10': loadBc10, 'BC-11': loadBc11, 'BC-12': loadBc12, 'BC-13': loadBc13, 'BC-14': loadBc14, 'BC-15': loadBc15 };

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
