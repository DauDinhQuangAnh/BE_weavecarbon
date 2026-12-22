const { loadSource, normalizePeriod } = require('../../../../src/modules/reports/ai/dbSources');

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';

function fakeDb(tables) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      const match = Object.keys(tables).find((name) => new RegExp(`\\b${name}\\b`).test(sql));
      const rows = match ? (typeof tables[match] === 'function' ? tables[match](sql, params) : tables[match]) : [];
      return { rows };
    }
  };
}

describe('normalizePeriod', () => {
  test.each([
    ['2026-11', '2026-11'], ['11/2026', '2026-11'], ['2026-11-30', '2026-11'], ['3/2026', '2026-03'], ['2026-q2', '2026-Q2']
  ])('%s → %s', (input, expected) => {
    expect(normalizePeriod(input)).toBe(expected);
  });
});

describe('loadSource', () => {
  test('blocks when period has no activity rows', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], electricity_invoices: [], fuel_invoices: [] });
    const result = await loadSource(db, 'BC-01', COMPANY_ID, { period: '2026-11' });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('AI_REPORT_NO_DATA');
  });

  test('BC-01 maps invoice rows into a source and normalises periods', async () => {
    const db = fakeDb({
      companies: [{ name: 'ACME' }],
      electricity_invoices: [{ facility_name: 'F1', billing_period: '11/2026', kwh: '1000', emission_factor_kg_per_kwh: '0.6592', scope2_co2e_kg: '659.2', status: 'verified', evidence_document_id: 'e1' }],
      fuel_invoices: [{ billing_period: '2026-11', fuel_type: 'diesel', quantity_liters: '10', emission_factor_kg_per_liter: '2.68', scope1_co2e_kg: '26.8', status: 'pending', evidence_document_id: null }]
    });
    const result = await loadSource(db, 'BC-01', COMPANY_ID, { period: '2026-11' });
    expect(result.ok).toBe(true);
    expect(result.source.company.name).toBe('ACME');
    expect(result.source.isSample).toBe(false);
    expect(result.source.electricity[0].billing_period).toBe('2026-11');
  });

  test('every query is scoped by company_id = $1', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], data_gaps: [], industrial_dql_assessments: [], evidence_documents: [] });
    await loadSource(db, 'BC-09', COMPANY_ID, { purpose: 'general' });
    expect(db.calls.length).toBeGreaterThan(2);
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('BC-02 without a case is blocked', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], vn_mrv_case_revisions: [] });
    const result = await loadSource(db, 'BC-02', COMPANY_ID, { reportingYear: 2025 });
    expect(result.code).toBe('AI_REPORT_NO_CASE');
  });

  test('BC-04 reads materials and previous totals from snapshot payloads', async () => {
    const db = fakeDb({
      companies: [{ name: 'ACME' }],
      product_assessment_snapshots: (sql) => (/version\s*</.test(sql)
        ? [{ product_id: 'p1', version: 1, calculated_at: '2026-01-01', per_product: { materials: 1, production: 1, transport: 0.5, packaging: 0.1, total: 2.6 } }]
        : []),
      products: [{ id: 'p1', sku: 'S1', name: 'Tee', weight_kg: '0.2', total_co2e: '3', materials_co2e: '2', production_co2e: '0.6', transport_co2e: '0.3', packaging_co2e: '0.1', data_confidence_score: '70', snapshot_version: 2, calculated_at: '2026-02-01', payload_materials: [{ materialType: 'cotton', percentage: 100 }] }]
    });
    const result = await loadSource(db, 'BC-04', COMPANY_ID, { mode: 'single' });
    expect(result.ok).toBe(true);
    const product = result.source.products[0];
    expect(product.materials[0].materialType).toBe('cotton');
    expect(product.previous.total_co2e).toBe(2.6);
    expect(product.total_co2e).toBe(3);
  });

  test('unknown report code is rejected', async () => {
    const result = await loadSource(fakeDb({}), 'BC-99', COMPANY_ID, {});
    expect(result.ok).toBe(false);
  });
});

describe('BC-01 approved Scope 1/2 activities (sync with GHG inventory)', () => {
  const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
  const kpiOf = (snap, id) => snap.kpis.find((k) => k.id === id).value;
  const elInvoice = { id: 'inv-e1', facility_name: 'F1', billing_period: '2026-11', kwh: '1000', emission_factor_kg_per_kwh: '0.6592', scope2_co2e_kg: '659.2', status: 'uploaded', evidence_document_id: 'ev-1', evidence_status: 'uploaded' };
  const dieselInvoice = { id: 'inv-f1', billing_period: '2026-11', fuel_type: 'diesel', quantity_liters: '100', emission_factor_kg_per_liter: '2.68', scope1_co2e_kg: '268', status: 'uploaded', evidence_document_id: null, evidence_status: null };
  const activity = (overrides) => ({
    id: 'act-1', activity_reference: 'ACT-1', activity_type: 'lpg', period_start: '2026-11-01', period_month: '2026-11', period_end: '2026-11-30',
    quantity: '100', canonical_unit: 'kg', raw_payload: {}, facility_reference: 'FAC-1', facility_name: 'F1', evidence_document_ids: ['ev-9'], ...overrides
  });
  const load = async (activities, invoices = {}) => {
    const db = fakeDb({
      companies: [{ name: 'ACME' }],
      electricity_invoices: invoices.electricity || [elInvoice],
      fuel_invoices: invoices.fuel || [dieselInvoice],
      industrial_activity_records: activities
    });
    const result = await loadSource(db, 'BC-01', COMPANY_ID, { period: '2026-11' });
    expect(result.ok).toBe(true);
    return { db, source: result.source, snap: buildSnapshot('BC-01', result.source, { period: '2026-11' }) };
  };

  test('only approved activities are read (latest review decision = approved), scoped to the company', async () => {
    const { db } = await load([]);
    const sql = db.calls.find((c) => /industrial_activity_records/.test(c.sql));
    expect(sql.sql).toMatch(/industrial_activity_reviews/);
    expect(sql.sql).toMatch(/decision = 'approved'/);
    expect(sql.params[0]).toBe(COMPANY_ID);
  });

  test('adds an LPG activity that exists only in industrial_activity_records (kg, GHG default factor 2.939)', async () => {
    const { snap, source } = await load([activity()]);
    const lpg = source.fuel.find((r) => r.fuel_type === 'lpg');
    expect(lpg).toMatchObject({ quantity_liters: 100, unit: 'kg', status: 'verified', evidence_document_id: 'ev-9' });
    expect(lpg.scope1_co2e_kg).toBeCloseTo(293.9, 6);
    expect(kpiOf(snap, 'KPI-02')).toBeCloseTo((268 + 293.9) / 1000, 4);
    expect(kpiOf(snap, 'KPI-01')).toBeCloseTo((268 + 293.9 + 659.2) / 1000, 4);
    const nguon = snap.sheets.find((s) => s.key === 'NGUON').rows;
    expect(nguon.find((r) => /LPG/.test(r.source))).toMatchObject({ activityUnit: 'kg' });
  });

  test('an invoice whose evidence is linked to an approved activity of the same scope is counted once', async () => {
    const { snap, source } = await load([activity({ activity_type: 'electricity', canonical_unit: 'kWh', quantity: '1000', evidence_document_ids: ['ev-1'] })]);
    expect(source.electricity).toHaveLength(1);
    expect(source.electricity[0].source_type).toBe('activity');
    expect(kpiOf(snap, 'KPI-03')).toBeCloseTo(0.6592, 4);
    expect(kpiOf(snap, 'KPI-01')).toBeCloseTo((659.2 + 268) / 1000, 4);
  });

  test('same evidence but a different scope is not treated as a duplicate', async () => {
    const { snap } = await load([activity({ evidence_document_ids: ['ev-1'] })]);
    expect(kpiOf(snap, 'KPI-03')).toBeCloseTo(0.6592, 4);
    expect(kpiOf(snap, 'KPI-02')).toBeCloseTo((268 + 293.9) / 1000, 4);
  });

  test('verifiedPct counts verified invoices, invoices with locked/verified evidence, and approved activities', async () => {
    const lockedEvidence = { ...elInvoice, evidence_status: 'locked' };
    const { snap } = await load([activity()], { electricity: [lockedEvidence], fuel: [dieselInvoice] });
    expect(snap.quality.verifiedPct).toBeCloseTo(66.7, 1);
    const { snap: none } = await load([], { electricity: [elInvoice], fuel: [dieselInvoice] });
    expect(none.quality.verifiedPct).toBe(0);
  });

  test('the activity month comes from the database calendar month, not a UTC-shifted Date', async () => {
    // "2026-11-01 00:00 +07" arrives from node-postgres as 2026-10-31T17:00Z; SQL to_char gives the stored calendar month.
    const { source, db } = await load([activity({ period_start: new Date('2026-10-31T17:00:00.000Z'), period_month: '2026-11' })]);
    expect(source.fuel.find((r) => r.fuel_type === 'lpg').billing_period).toBe('2026-11');
    expect(db.calls.find((c) => /industrial_activity_records/.test(c.sql)).sql).toMatch(/to_char\(activity\.period_start AT TIME ZONE facility\.timezone, 'YYYY-MM'\) AS period_month/);
  });

  test('PP-8 describes invoices plus approved Scope 1–2 activities', async () => {
    const { snap } = await load([]);
    const pp8 = snap.sheets.find((s) => s.key === 'PP').rows.find((r) => r.ref === 'PP-8');
    expect(pp8.value).toMatch(/hoạt động Scope 1–2 đã duyệt/);
    expect(pp8.value).toMatch(/hóa đơn điện\/nhiên liệu/);
  });
});

describe('BC-03 corporate inventory loader', () => {
  const inventory = {
    id: 'inv-1', inventory_reference: 'GHG-2025', revision: 2, reporting_period_start: '2025-01-01', reporting_period_end: '2025-12-31',
    input_snapshot: { organizationalBoundary: { approach: 'operational_control' }, facilities: [] }, activity_snapshot: [],
    result_snapshot: { totals: { scope1KgCo2e: 1000, scope2LocationBasedKgCo2e: 2000, grossScope1AndLocationScope2KgCo2e: 3000 }, findings: [] },
    evidence_snapshot: []
  };

  test('reads the latest inventory of the year, its latest review and the previous year totals — all scoped to the company', async () => {
    const db = fakeDb({
      companies: [{ name: 'ACME' }],
      corporate_ghg_inventory_reviews: [{ decision: 'approved_for_internal_report', created_at: '2026-11-30' }],
      corporate_ghg_inventory_revisions: (sql, params) => (params[1] === 2024 ? [{ result_snapshot: { totals: { grossScope1AndLocationScope2KgCo2e: 2500 } } }] : [inventory]),
      industrial_dql_assessments: [],
      data_gaps: [
        { data_group: 'Số liệu Scope 3 nhà cung cấp', current_status: 'proxy', regulation_tag: 'ghg_protocol' },
        { data_group: 'Nhãn sợi', current_status: 'missing', regulation_tag: 'textile_label' },
        { data_group: 'Kiểm kê doanh nghiệp — hóa đơn điện', current_status: 'verified', regulation_tag: 'iso14064' }
      ]
    });
    const result = await loadSource(db, 'BC-03', COMPANY_ID, { reportingYear: 2025 });
    expect(result.ok).toBe(true);
    expect(result.source.inventory.inventory_reference).toBe('GHG-2025');
    expect(result.source.review.decision).toBe('approved_for_internal_report');
    expect(result.source.previousInventory).toEqual({ reportingYear: 2024, totals: { grossScope1AndLocationScope2KgCo2e: 2500 } });
    expect(result.source.dataGaps.map((g) => g.data_group)).toEqual(['Số liệu Scope 3 nhà cung cấp']);
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
    const reviewCall = db.calls.find((c) => /corporate_ghg_inventory_reviews/.test(c.sql));
    expect(reviewCall.params[1]).toBe('inv-1');
  });

  test('filters by inventory reference when given', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], corporate_ghg_inventory_revisions: [inventory] });
    await loadSource(db, 'BC-03', COMPANY_ID, { reportingYear: 2025, inventoryReference: 'GHG-2025' });
    const call = db.calls.find((c) => /corporate_ghg_inventory_revisions/.test(c.sql) && c.params[1] === 2025);
    expect(call.sql).toMatch(/inventory_reference = \$3/);
    expect(call.params[2]).toBe('GHG-2025');
  });

  test('blocked when the year has no inventory', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], corporate_ghg_inventory_revisions: [] });
    const result = await loadSource(db, 'BC-03', COMPANY_ID, { reportingYear: 2025 });
    expect(result).toMatchObject({ ok: false, code: 'AI_REPORT_NO_INVENTORY' });
  });
});

describe('BC-05 shipment loader', () => {
  const shipment = { id: 'sh-1', reference_number: 'LH-1', total_weight_kg: '100', created_at: '2026-11-01T00:00:00Z' };
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    shipment_legs: [{ leg_order: 1, transport_mode: 'sea', distance_km: '100', co2e: '1.5', emission_factor_used: '0.015' }],
    shipment_products: (sql) => (/previous|<>\s*\$2/i.test(sql)
      ? [{ reference_number: 'LH-0', created_at: '2026-10-01', quantity: '10', production_kg: '40', transport_kg: '2' }]
      : [{ product_id: 'p1', sku: 'A', name: 'Áo', quantity: '10', weight_kg: '2', allocated_co2e: '1.5', materials_co2e: '3', production_co2e: '1', packaging_co2e: '0.1' }]),
    shipments: [shipment],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('latest shipment by default; by reference when given; every query scoped to the company', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-05', COMPANY_ID, { includeTransport: 'yes' });
    expect(result.ok).toBe(true);
    expect(result.source.shipment.reference_number).toBe('LH-1');
    expect(result.source.lines[0]).toMatchObject({ quantity: 10, materials_co2e: 3, allocated_co2e: 1.5 });
    expect(result.source.legs[0]).toMatchObject({ distance_km: 100, co2e: 1.5 });
    expect(result.source.previousShipments[0]).toMatchObject({ quantity: 10, production_kg: 40, transport_kg: 2 });
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
    const db2 = fakeDb(tables());
    await loadSource(db2, 'BC-05', COMPANY_ID, { shipmentReference: 'LH-1' });
    expect(db2.calls.find((c) => /FROM shipments/.test(c.sql)).sql).toMatch(/reference_number = \$2/);
  });

  test('blocked when there is no shipment', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], shipments: [] });
    expect(await loadSource(db, 'BC-05', COMPANY_ID, {})).toMatchObject({ ok: false, code: 'AI_REPORT_NO_SHIPMENT' });
  });
});

describe('BC-10 evidence bundle loader', () => {
  const bundle = { id: 'b-1', version: 2, product_id: 'p-1', sku: 'A', product_name: 'Áo', manifest: { evidence: [{ evidenceDocumentId: 'e-1' }], termEvidenceCoverage: { terms: [] }, calculation: { version: 2 } } };
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    audit_bundle_reviews: [{ decision: 'approved', reviewed_at: '2026-11-02' }],
    audit_bundle_issuances: [{ issued_at: '2026-11-03', criteria: 'ISO' }],
    audit_bundle_share_links: [{ label: 'L', expires_at: '2027-01-01' }],
    audit_bundle_assurance_records: [],
    audit_bundles: [bundle],
    latest_product_assessment_snapshots: [{ version: 3, calculated_at: '2026-11-18' }],
    evidence_documents: [{ id: 'e-1', document_name: 'BOM', status: 'locked', valid_to: null }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('reads the latest completed bundle (optionally for one product) with its history, scoped to the company', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-10', COMPANY_ID, { recipient: 'buyer' });
    expect(result.ok).toBe(true);
    expect(result.source).toMatchObject({ recipient: 'buyer', currentSnapshot: { version: 3 }, issuance: { criteria: 'ISO' } });
    expect(result.source.evidenceStatus[0]).toMatchObject({ id: 'e-1', status: 'locked' });
    expect(result.source.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const bundleCall = db.calls.find((c) => /FROM audit_bundles/.test(c.sql));
    expect(bundleCall.sql).toMatch(/status = 'completed'/);
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
    const db2 = fakeDb(tables());
    await loadSource(db2, 'BC-10', COMPANY_ID, { productId: 'p-1', recipient: 'verifier' });
    const call2 = db2.calls.find((c) => /FROM audit_bundles/.test(c.sql));
    expect(call2.sql).toMatch(/product_id = \$2/);
    expect(call2.params[1]).toBe('p-1');
  });

  test('blocked when there is no completed bundle', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], audit_bundles: [] });
    expect(await loadSource(db, 'BC-10', COMPANY_ID, {})).toMatchObject({ ok: false, code: 'AI_REPORT_NO_BUNDLE' });
  });
});

describe('BC-07 mitigation loader', () => {
  test('latest revision of each initiative and scenario, with evidence roles — scoped to the company', async () => {
    const db = fakeDb({
      companies: [{ name: 'ACME' }],
      mitigation_initiative_evidence: [{ initiative_id: 'i-1', roles: ['monitoring'] }],
      mitigation_scenario_revisions: [{ initiative_reference: 'SK-1', scenario_reference: 'KB-1', scenario_type: 'planned', baseline_emissions_tco2e: '10', projected_emissions_tco2e: '4', expected_reduction_tco2e: '6', evidence_count: '1' }],
      mitigation_initiative_revisions: [{ id: 'i-1', initiative_reference: 'SK-1', lifecycle_status: 'completed', target_reduction_tco2e: '6' }],
      industrial_dql_assessments: [],
      data_gaps: []
    });
    const result = await loadSource(db, 'BC-07', COMPANY_ID, {});
    expect(result.ok).toBe(true);
    expect(result.source.initiatives[0]).toMatchObject({ initiative_reference: 'SK-1', target_reduction_tco2e: 6, evidence_roles: ['monitoring'] });
    expect(result.source.scenarios[0]).toMatchObject({ expected_reduction_tco2e: 6, evidence_count: 1 });
    expect(result.source.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(db.calls.find((c) => /FROM mitigation_initiative_revisions/.test(c.sql)).sql).toMatch(/DISTINCT ON \(i\.initiative_reference\)/);
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('blocked without initiatives', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], mitigation_initiative_revisions: [] });
    expect(await loadSource(db, 'BC-07', COMPANY_ID, {})).toMatchObject({ ok: false, code: 'AI_REPORT_NO_INITIATIVE' });
  });
});

describe('BC-06 allowance loader', () => {
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    allowance_allocation_revisions: [{ allocation_reference: 'HN-1', instrument_type: 'authority_quota', record_status: 'evidence_confirmed', quantity_tco2e: '100', has_evidence: true }],
    mitigation_scenario_revisions: [{ scenario_reference: 'KB-1', scenario_type: 'planned', expected_reduction_tco2e: '5', evidence_count: '1' }],
    allowance_position_snapshots: [{ facility_revision_id: 'f-1', facility_reference: 'FAC-1', name: 'Nhà máy', corporate_inventory_id: 'inv-1', allocation_ids: ['a-1'], scenario_ids: ['s-1'], gross_emissions_tco2e: '30', projected_position_tco2e: '-75', blockers: [] }],
    corporate_ghg_inventory_revisions: [{ inventory_reference: 'GHG-1', activity_snapshot: [
      { facilityReference: 'FAC-1', scope: 'scope1', calculatedCo2eKg: 10000, billingPeriod: '2026-01' },
      { facilityReference: 'FAC-1', scope: 'scope2', accountingMethod: 'location_based', calculatedCo2eKg: 15000, billingPeriod: '2026-01' },
      { facilityReference: 'FAC-1', scope: 'scope2', accountingMethod: 'market_based', calculatedCo2eKg: 9000, billingPeriod: '2026-01' },
      { facilityReference: 'FAC-2', scope: 'scope1', calculatedCo2eKg: 99000, billingPeriod: '2026-01' },
      { facilityReference: 'FAC-1', scope: 'scope1', calculatedCo2eKg: 5000 }
    ] }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('latest position of the year; allocations and scenarios used by it; monthly Scope 1 + Scope 2 location of the facility', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-06', COMPANY_ID, { reportingYear: 2026 });
    expect(result.ok).toBe(true);
    expect(result.source.position).toMatchObject({ gross_emissions_tco2e: 30, projected_position_tco2e: -75 });
    expect(result.source.facility).toEqual({ facility_reference: 'FAC-1', name: 'Nhà máy' });
    expect(result.source.allocations[0]).toMatchObject({ quantity_tco2e: 100, has_evidence: true });
    expect(result.source.scenarios[0]).toMatchObject({ expected_reduction_tco2e: 5, evidence_count: 1 });
    expect(result.source.monthly).toEqual([{ month: '2026-01', tco2e: 25 }]);
    expect(result.source.unknownMonthTco2e).toBe(5);
    const allocationCall = db.calls.find((c) => /allowance_allocation_revisions/.test(c.sql));
    expect(allocationCall.params[1]).toEqual(['a-1']);
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('blocked without a position for the year', async () => {
    const db = fakeDb({ companies: [{ name: 'ACME' }], allowance_position_snapshots: [] });
    expect(await loadSource(db, 'BC-06', COMPANY_ID, { reportingYear: 2026 })).toMatchObject({ ok: false, code: 'AI_REPORT_NO_ALLOWANCE' });
  });
});

describe('BC-13 export dossier loader', () => {
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    shipments: [{ id: 'sh-1', reference_number: 'LH-1', created_at: '2026-10-01T00:00:00Z' }],
    shipment_export_profiles: [{ target_market: 'EU', invoice_number: 'INV-1', customs_value_amount: '100', updated_at: '2026-10-28T00:00:00Z' }],
    shipment_export_lines: [{ line_number: 1, sku: 'A', hs_code: '610910', hs_code_confirmed: true, quantity: '10', unit_price: '10', net_weight_kg: '5', gross_weight_kg: '6', updated_at: '2026-10-30T00:00:00Z' }],
    shipment_packages: [{ count: '2', net_kg: '5', gross_kg: '6' }],
    shipment_carrier_documents: [{ document_type: 'bill_of_lading', document_number: 'BL-1', status: 'received', package_count: 2, gross_weight_kg: '6' }],
    export_requirement_results: [{ document_type: 'commercial_invoice', requirement_code: 'importer_eori', status: 'missing', field_path: 'profile.importerEori' }],
    export_documents: [{ document_type: 'commercial_invoice', version: 1, status: 'issued', payload_hs_codes: ['610910'], latest_review: { decision: 'approved' } }],
    vn_customs_external_events: [{ event_type: 'broker_received', source_type: 'broker' }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('latest shipment with an export profile; packages excluding pallets; latest document of each type; latest requirement results — scoped to the company', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-13', COMPANY_ID, {});
    expect(result.ok).toBe(true);
    expect(result.source.shipment.reference_number).toBe('LH-1');
    expect(result.source.packageSummary).toEqual({ count: 2, netKg: 5, grossKg: 6 });
    expect(result.source.lines[0]).toMatchObject({ quantity: 10, unit_price: 10, gross_weight_kg: 6 });
    expect(result.source.profile.updated_at).toBe('2026-10-30T00:00:00Z');
    expect(db.calls.find((c) => /FROM shipments/.test(c.sql)).sql).toMatch(/JOIN shipment_export_profiles/);
    expect(db.calls.find((c) => /FROM shipment_packages/.test(c.sql)).sql).toMatch(/pallet/);
    expect(db.calls.find((c) => /FROM export_documents/.test(c.sql)).sql).toMatch(/DISTINCT ON \(d\.document_type\)/);
    for (const call of db.calls) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('blocked without a shipment / export profile', async () => {
    expect(await loadSource(fakeDb({ companies: [{ name: 'ACME' }], shipments: [] }), 'BC-13', COMPANY_ID, {})).toMatchObject({ ok: false, code: 'AI_REPORT_NO_SHIPMENT' });
    const db = fakeDb({ companies: [{ name: 'ACME' }], shipments: [{ id: 'sh-1' }], shipment_export_profiles: [] });
    expect(await loadSource(db, 'BC-13', COMPANY_ID, { shipmentReference: 'LH-1' })).toMatchObject({ ok: false, code: 'AI_REPORT_NO_EXPORT_PROFILE' });
  });
});

describe('BC-14 product × market loader', () => {
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    compliance_applicability_evaluations: [{ ruleset_version: 'R20', ruleset_coverage: 'limited', assessment_date: '2026-11-20', status: 'specialist_review_required',
      result_snapshot: { matches: [{ code: 'EU_GPSR_BASELINE_SCOPE', decision: 'requirements_identified', risk: 'high', sourceId: 'EU-2023-988', requiredEvidenceTypes: ['risk_assessment'] }],
        missingInputs: ['packagingMaterialComposition'], sources: [{ id: 'EU-2023-988', title: 'GPSR' }] } }],
    environmental_claim_dossiers: [{ claim_reference: 'TB-01', revision: 2, automated_status: 'needs_information', exact_claim_text: 'Tái chế', evidence_count: '0' }],
    product_compliance_documents: [{ document_code: 'GPSR_TECH_FILE', status: 'verified', valid_to: null }],
    compliance_document_requirements: [{ document_code: 'GPSR_TECH_FILE', document_name: 'Hồ sơ GPSR', required: true }],
    market_product_scope: [],
    shipment_export_lines: (sql) => (/JOIN products/.test(sql) && !/source_product_id = \$2/.test(sql)
      ? [{ id: 'p1', sku: 'AT-01', name: 'Áo thun' }]
      : [{ shipment_id: 'sh-1', reference_number: 'LH-1', hs_code: '610910' }]),
    products: [{ id: 'p1', sku: 'AT-01', name: 'Áo thun' }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('defaults to the product of the latest export line; HS from its latest line; evaluation, claims and dossier of that shipment — scoped to the company', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-14', COMPANY_ID, { market: 'EU' });
    expect(result.ok).toBe(true);
    expect(result.source.product).toEqual({ id: 'p1', sku: 'AT-01', name: 'Áo thun', hs_code: '610910' });
    expect(result.source.shipment.reference_number).toBe('LH-1');
    expect(result.source.evaluation).toMatchObject({ ruleset_version: 'R20', missingInputs: ['packagingMaterialComposition'] });
    expect(result.source.evaluation.matches[0].code).toBe('EU_GPSR_BASELINE_SCOPE');
    expect(result.source.sources).toEqual([{ id: 'EU-2023-988', title: 'GPSR' }]);
    expect(result.source.claims[0]).toMatchObject({ claim_reference: 'TB-01', evidence_count: 0 });
    expect(db.calls.find((c) => /FROM environmental_claim_dossiers/.test(c.sql)).sql).toMatch(/DISTINCT ON \(claim_reference\)/);
    for (const call of db.calls.filter((c) => !/FROM compliance_document_requirements/.test(c.sql))) {
      expect(call.params[0]).toBe(COMPANY_ID);
      expect(call.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
    // Danh mục yêu cầu là bảng tham chiếu chung, chỉ lọc theo thị trường đang hoạt động.
    expect(db.calls.find((c) => /FROM compliance_document_requirements/.test(c.sql))).toMatchObject({ params: ['EU'] });
  });

  test('assessment date limits which evaluation is used', async () => {
    const db = fakeDb(tables());
    await loadSource(db, 'BC-14', COMPANY_ID, { market: 'EU', productId: 'p1', assessmentDate: '2026-11-25' });
    const call = db.calls.find((c) => /FROM compliance_applicability_evaluations/.test(c.sql));
    expect(call.sql).toMatch(/assessment_date <= \$3/);
    expect(call.params).toEqual([COMPANY_ID, 'sh-1', '2026-11-25']);
  });

  test('blocked without a product or without an HS code', async () => {
    expect(await loadSource(fakeDb({ companies: [{ name: 'ACME' }], products: [], shipment_export_lines: [] }), 'BC-14', COMPANY_ID, { market: 'EU', productId: 'p9' }))
      .toMatchObject({ ok: false, code: 'AI_REPORT_NO_PRODUCT' });
    const db = fakeDb({ companies: [{ name: 'ACME' }], products: [{ id: 'p1', sku: 'A', name: 'A' }], shipment_export_lines: [], market_product_scope: [] });
    expect(await loadSource(db, 'BC-14', COMPANY_ID, { market: 'EU', productId: 'p1' })).toMatchObject({ ok: false, code: 'AI_REPORT_NO_HS_CODE' });
  });
});

describe('BC-08 CBAM loader', () => {
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    industry_pack_pilot_snapshots: [{ study_reference: 'CB-1', revision: 2, pack_id: 'steel', pack_version: 'G2', pack_approval_status: 'expert_review_required',
      period_start: '2026-01-01', period_end: '2026-06-30', status: 'specialist_review_required', facility_reference: 'NM-1', facility_name: 'Nhà máy', country_code: 'VN',
      process_name: 'EAF', process_type: 'eaf', input_snapshot: { outputTonnes: 1000 },
      result_snapshot: { status: 'specialist_review_required', lines: [{ category: 'fuel', sourceReference: 'Khí', activityQuantity: 10, activityUnit: 'GJ', kgCo2e: 550, factorSnapshot: { isProxy: false } }] },
      evidence_snapshot: [{ id: 'e1', status: 'locked' }] }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('latest pilot calculation of the matching sector pack, scoped to the company, period overlapping the chosen quarter', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-08', COMPANY_ID, { cnCode: '72085100', period: '2026-Q2', importerName: 'ACME GmbH' });
    expect(result.ok).toBe(true);
    expect(result.source).toMatchObject({ cnCode: '72085100', importerName: 'ACME GmbH' });
    expect(result.source.pilot).toMatchObject({ pack_id: 'steel', output_tonnes: 1000, facility: { facility_reference: 'NM-1', name: 'Nhà máy', country_code: 'VN' },
      process: { name: 'EAF', process_type: 'eaf' }, evidence: [{ status: 'locked' }] });
    expect(result.source.pilot.lines).toEqual([{ category: 'fuel', sourceReference: 'Khí', activityQuantity: 10, activityUnit: 'GJ', kgCo2e: 550, isProxy: false }]);
    const call = db.calls.find((c) => /FROM industry_pack_pilot_snapshots/.test(c.sql));
    expect(call.params).toEqual([COMPANY_ID, 'steel', '2026-04-01', '2026-06-30']);
    for (const c of db.calls) {
      expect(c.params[0]).toBe(COMPANY_ID);
      expect(c.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('textiles are blocked before any pilot query; missing calculation is blocked', async () => {
    const db = fakeDb(tables());
    expect(await loadSource(db, 'BC-08', COMPANY_ID, { cnCode: '61091000' })).toMatchObject({ ok: false, code: 'AI_REPORT_CBAM_OUT_OF_SCOPE' });
    expect(db.calls.some((c) => /industry_pack_pilot_snapshots/.test(c.sql))).toBe(false);
    expect(await loadSource(fakeDb({ companies: [{ name: 'ACME' }], industry_pack_pilot_snapshots: [] }), 'BC-08', COMPANY_ID, { cnCode: '7308' }))
      .toMatchObject({ ok: false, code: 'AI_REPORT_NO_EMBEDDED_DATA' });
  });
});

describe('BC-11 supplier criticality loader', () => {
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    carbon_climate_criticality_model_revisions: [{ id: 'm1', model_reference: 'MH-1', revision: 2, carbon_weight_percent: '40', climate_weight_percent: '30', dependency_weight_percent: '30',
      medium_threshold: '40', high_threshold: '70', approval_status: 'approved', rationale: 'r', normalization_policy: 'p' }],
    carbon_climate_criticality_snapshots: [{ supplier_reference: 'NCC-01', legal_name: 'Công ty Dệt Nam Phong', trading_name: 'Dệt Nam Phong', country_code: 'VN', tier: 1,
      category: 'Vải', material: 'Vải', spend_percent: '35', production_dependency_percent: '60', single_source: true, dependent_sku_count: 18,
      carbon_score: '82', climate_score: '64', dependency_score: '88', weighted_score: '78.4', priority_band: 'high', period_start: '2026-07-01', period_end: '2026-12-31',
      review_status: 'needs_specialist_review', hazards: ['heat'], gross_kg_co2e: '412000', source_kind: 'supplier_specific', data_quality_level: 'L2' }],
    supplier_requests: [{ supplier_name: 'công ty dệt nam phong', material_supplied: 'Vải', required_data: ['x'], deadline: '2026-11-30', status: 'received', sent_at: '2026-11-01' },
      { supplier_name: 'Nhà cung cấp khác', material_supplied: 'y', required_data: [], deadline: null, status: 'sent', sent_at: null }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('approved model, latest score per supplier with carbon source and hazards; requests matched by name; all scoped to the company', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-11', COMPANY_ID, { period: '2026-Q4' });
    expect(result.ok).toBe(true);
    expect(result.source.model).toMatchObject({ model_reference: 'MH-1', medium_threshold: 40, high_threshold: 70, approval_status: 'approved' });
    expect(result.source.suppliers[0]).toMatchObject({ supplier_reference: 'NCC-01', name: 'Dệt Nam Phong', carbon_score: 82, weighted_score: 78.4, production_dependency_percent: 60,
      hazards: ['heat'], carbon: { gross_kg_co2e: 412000, source_kind: 'supplier_specific', data_quality_level: 'L2' } });
    expect(result.source.requests.map((r) => r.supplier_name)).toEqual(['Dệt Nam Phong']);
    const modelCall = db.calls.find((c) => /FROM carbon_climate_criticality_model_revisions/.test(c.sql));
    expect(modelCall.sql).toMatch(/approval_status = 'approved'/);
    const scoreCall = db.calls.find((c) => /FROM carbon_climate_criticality_snapshots/.test(c.sql));
    expect(scoreCall.sql).toMatch(/DISTINCT ON \(sr\.supplier_reference\)/);
    expect(scoreCall.params).toEqual([COMPANY_ID, 'm1', '2026-10-01', '2026-12-31']);
    for (const c of db.calls) {
      expect(c.params[0]).toBe(COMPANY_ID);
      expect(c.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('named model must be approved; no approved model blocks', async () => {
    const db = fakeDb(tables());
    await loadSource(db, 'BC-11', COMPANY_ID, { modelReference: 'MH-1' });
    expect(db.calls.find((c) => /FROM carbon_climate_criticality_model_revisions/.test(c.sql)).params).toEqual([COMPANY_ID, 'MH-1']);
    expect(await loadSource(fakeDb({ companies: [{ name: 'ACME' }], carbon_climate_criticality_model_revisions: [] }), 'BC-11', COMPANY_ID, {}))
      .toMatchObject({ ok: false, code: 'AI_REPORT_NO_APPROVED_MODEL' });
  });
});

describe('BC-12 climate risk loader', () => {
  const row = (extra) => ({ hazard_type: 'heat', scenario_kind: 'historical', horizon_start: '1995-01-01', horizon_end: '2024-12-31', source_kind: 'ERA5_LAND',
    exposure_rating: 5, vulnerability_rating: 4, priority_band: 'high', metric_value: '62', screening_status: 'needs_specialist_review', ...extra });
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    climate_risk_assessments: [row({ facility_reference: 'CS-01', name: 'Nhà máy', country_code: 'VN', precision_meters: 50, location_basis: 'surveyed', business_dependency_percent: '70' }),
      row({ facility_reference: 'CS-01', name: 'Nhà máy', hazard_type: 'drought', priority_band: 'low', business_dependency_percent: '65' })],
    industrial_supplier_climate_assessments: [row({ supplier_reference: 'NCC-01', supplier_name: 'Dệt', site_reference: 'S1', site_name: 'Nam Định', country_code: 'VN',
      precision_meters: 200, location_basis: 'supplier_declared', dependency: '60' })],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('facility and supplier-site assessments of the chosen scenario kind, latest per location and hazard, grouped by location', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-12', COMPANY_ID, { scenarioKind: 'projection', subjects: 'all' });
    expect(result.ok).toBe(true);
    expect(result.source.locations.map((l) => [l.kind, l.reference, l.name, l.dependencyPct, l.assessments.length])).toEqual([
      ['facility', 'CS-01', 'Nhà máy', 70, 2], ['supplier', 'NCC-01', 'Dệt — Nam Định', 60, 1]]);
    expect(result.source.locations[0].assessments[0]).toMatchObject({ hazard_type: 'heat', metric_value: 62, exposure_rating: 5 });
    for (const sqlName of ['climate_risk_assessments', 'industrial_supplier_climate_assessments']) {
      const call = db.calls.find((c) => new RegExp(`FROM ${sqlName}`).test(c.sql));
      expect(call.sql).toMatch(/DISTINCT ON/);
      expect(call.params).toEqual([COMPANY_ID, 'projection']);
    }
    for (const c of db.calls) {
      expect(c.params[0]).toBe(COMPANY_ID);
      expect(c.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('subjects filter skips the other query; nothing assessed blocks', async () => {
    const db = fakeDb(tables());
    await loadSource(db, 'BC-12', COMPANY_ID, { scenarioKind: 'historical', subjects: 'facilities' });
    expect(db.calls.some((c) => /industrial_supplier_climate_assessments/.test(c.sql))).toBe(false);
    expect(await loadSource(fakeDb({ companies: [{ name: 'ACME' }], climate_risk_assessments: [], industrial_supplier_climate_assessments: [] }), 'BC-12', COMPANY_ID,
      { scenarioKind: 'historical', subjects: 'all' })).toMatchObject({ ok: false, code: 'AI_REPORT_NO_CLIMATE_ASSESSMENT' });
  });
});

describe('BC-15 WeaveNode loader', () => {
  const D1 = '11111111-1111-4111-8111-111111111111';
  const tables = () => ({
    companies: [{ name: 'ACME' }],
    weavenode_update_revisions: [{ device_reference: 'WN-01', update_kind: 'firmware', target_version: '2.3.1', rollout_stage: 'canary', created_at: '2026-11-05T02:00:00.000Z', reason: 'x' }],
    industrial_meter_reconciliation_snapshots: [{ facility_name: 'Nhà máy', parent_point: 'Tổng', period_start: '2026-10-31T17:00:00.000Z', period_end: '2026-11-30T17:00:00.000Z', unit: 'kWh',
      parent_quantity: '100', child_quantity: '95', difference_quantity: '5', difference_percent: '5', tolerance_percent: '3', status: 'outside_tolerance' }],
    weavenode_health_reports: [{ device_id: D1, sensor_status: 'ok', firmware_version: '2.3.1', clock_drift_seconds: '1.5', buffer_depth: 0, fault_codes: [], reported_at: '2026-11-30T16:00:00.000Z' }],
    electricity_invoices: [{ facility_name: 'Nhà máy', billing_period: '2026-11', kwh: '120' }],
    weavenode_packets: (sql) => (/weavenode_packet_acceptances/.test(sql)
      ? [{ device_id: D1, month: '2026-11', received: '10', accepted: '9', quantity: '100' }]
      : [{ device_id: D1, s: new Date('2026-10-31T17:00:00.000Z'), e: new Date('2026-11-30T17:00:00.000Z') }]),
    weavenode_devices: [{ id: D1, device_reference: 'WN-01', registered_at: new Date('2026-03-01T00:00:00.000Z'), revoked_at: null, point_reference: 'DT-TONG', point_name: 'Tổng',
      measurement_type: 'electricity', canonical_unit: 'kWh', sampling_interval_seconds: 900, calibration_status: 'current', calibration_due_on: '2027-06-30',
      facility_reference: 'CS-01', facility_name: 'Nhà máy', is_child: false }],
    industrial_dql_assessments: [],
    data_gaps: []
  });

  test('devices with their merged coverage, counts, monthly quantity, latest health; reconciliation, invoices and updates of the period; all scoped', async () => {
    const db = fakeDb(tables());
    const result = await loadSource(db, 'BC-15', COMPANY_ID, { period: '2026-11' });
    expect(result.ok).toBe(true);
    const d = result.source.devices[0];
    expect(d).toMatchObject({ device_reference: 'WN-01', registered_at: '2026-03-01T00:00:00.000Z', revoked_at: null, is_child: false,
      islands: [['2026-10-31T17:00:00.000Z', '2026-11-30T17:00:00.000Z']], packets_received: 10, packets_accepted: 9, monthly: { '2026-11': 100 } });
    expect(d.health).toMatchObject({ firmware_version: '2.3.1', clock_drift_seconds: 1.5 });
    expect(result.source.reconciliations[0]).toMatchObject({ parent_quantity: 100, difference_percent: 5, status: 'outside_tolerance' });
    expect(result.source.invoices).toEqual([{ facility_name: 'Nhà máy', billing_period: '2026-11', kwh: 120 }]);
    expect(result.source.updates[0]).toMatchObject({ device_reference: 'WN-01', rollout_stage: 'canary' });
    const islandCall = db.calls.find((c) => /FROM weavenode_packets/.test(c.sql) && !/weavenode_packet_acceptances/.test(c.sql));
    expect(islandCall.params).toEqual([COMPANY_ID, [D1], '2026-10-31T17:00:00.000Z', '2026-11-30T17:00:00.000Z']);
    expect(db.calls.find((c) => /FROM electricity_invoices/.test(c.sql)).params).toEqual([COMPANY_ID, ['2026-11']]);
    for (const c of db.calls) {
      expect(c.params[0]).toBe(COMPANY_ID);
      expect(c.sql).toMatch(/(company_id|\bid)\s*=\s*\$1/);
    }
  });

  test('device and facility filters go to SQL; no device blocks', async () => {
    const db = fakeDb(tables());
    await loadSource(db, 'BC-15', COMPANY_ID, { period: '2026-Q4', facilityReference: 'CS-01', deviceReference: 'WN-01' });
    expect(db.calls.find((c) => /FROM weavenode_devices d/.test(c.sql)).params).toEqual([COMPANY_ID, '2026-12-31T17:00:00.000Z', '2026-09-30T17:00:00.000Z', 'CS-01', 'WN-01']);
    expect(await loadSource(fakeDb({ companies: [{ name: 'ACME' }], weavenode_devices: [] }), 'BC-15', COMPANY_ID, { period: '2026-11' }))
      .toMatchObject({ ok: false, code: 'AI_REPORT_NO_WEAVENODE_DEVICE' });
  });
});
