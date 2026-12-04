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
