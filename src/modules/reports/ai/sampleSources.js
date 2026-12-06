/**
 * Dữ liệu mẫu cho Báo cáo AI. Dùng khi người dùng bật "Dùng dữ liệu mẫu" và để tạo file demo.
 * Mọi số liệu là mô phỏng, có cấu trúc giống hệt dữ liệu đọc từ database (xem dbSources.js).
 */

const COMPANY = Object.freeze({ name: 'Công ty Dệt May Mẫu (DEMO)' });
const GRID_EF = 0.6592; // kg CO2e/kWh, nguồn ghi trên hóa đơn mẫu
const GRID_EF_SOURCE = 'Hệ số lưới điện VN 2023 (mẫu)';
const FUEL_EF = { diesel: 2.68, lpg: 1.51 };

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function monthList(endMonth, count) {
  const [year, month] = endMonth.split('-').map(Number);
  const result = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    result.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

const SAMPLE_END_MONTH = '2026-11';

function bc01Sample() {
  const months = monthList(SAMPLE_END_MONTH, 13);
  const electricity = [];
  const fuel = [];
  const production = [];
  months.forEach((period, index) => {
    const seasonal = 1 + 0.04 * Math.sin(index / 2);
    const isLast = index === months.length - 1;
    const facilities = [
      { name: 'Nhà máy may Bình Dương', base: 182000 },
      // Tháng cuối xưởng nhuộm tăng mạnh để báo cáo có điểm bất thường thật để phân tích.
      { name: 'Xưởng nhuộm Long An', base: isLast ? 158000 : 121000 }
    ];
    facilities.forEach((facility, fIndex) => {
      const kwh = Math.round(facility.base * seasonal);
      electricity.push({
        id: `sample-el-${period}-${fIndex}`,
        facility_name: facility.name,
        billing_period: period,
        kwh,
        emission_factor_kg_per_kwh: GRID_EF,
        emission_factor_source: GRID_EF_SOURCE,
        scope2_co2e_kg: round(kwh * GRID_EF),
        status: index < 10 ? 'verified' : 'pending',
        evidence_document_id: index === 11 && fIndex === 1 ? null : `sample-ev-el-${period}-${fIndex}`
      });
    });
    const dieselLiters = Math.round(2100 * seasonal);
    fuel.push({
      id: `sample-fu-${period}-d`, billing_period: period, fuel_type: 'diesel', quantity_liters: dieselLiters,
      emission_factor_kg_per_liter: FUEL_EF.diesel, scope1_co2e_kg: round(dieselLiters * FUEL_EF.diesel),
      status: 'verified', evidence_document_id: `sample-ev-fu-${period}-d`
    });
    if (index % 3 === 0) {
      const lpgLiters = 900;
      fuel.push({
        id: `sample-fu-${period}-l`, billing_period: period, fuel_type: 'lpg', quantity_liters: lpgLiters,
        emission_factor_kg_per_liter: FUEL_EF.lpg, scope1_co2e_kg: round(lpgLiters * FUEL_EF.lpg),
        status: 'pending', evidence_document_id: null
      });
    }
    production.push({ period, quantity: Math.round(410000 * seasonal * (isLast ? 1.05 : 1)), unit: 'sản phẩm' });
  });
  return {
    electricity, fuel, production,
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'Điện — Nhà máy may Bình Dương', data_quality_level: 'L4', overall_score: 4.1 },
      { subject_type: 'activity', subject_reference: 'Điện — Xưởng nhuộm Long An', data_quality_level: 'L3', overall_score: 3.4 },
      { subject_type: 'activity', subject_reference: 'Nhiên liệu diesel', data_quality_level: 'L4', overall_score: 3.9 },
      { subject_type: 'activity', subject_reference: 'LPG', data_quality_level: 'L2', overall_score: 2.3 }
    ],
    dataGaps: [
      { data_group: 'Chứng từ LPG', current_status: 'missing', risk_level: 'medium', required_action: 'Tải hóa đơn LPG các tháng có tiêu thụ', deadline: '2026-12-15' },
      { data_group: 'Hóa đơn điện tháng 10 — Xưởng nhuộm Long An', current_status: 'missing', risk_level: 'high', required_action: 'Tải hóa đơn điện bản gốc', deadline: '2026-12-10' }
    ]
  };
}

function bc02Sample() {
  const sources = [
    { sourceReference: 'S1-DIESEL', facilityReference: 'FAC-LA', scope: 'scope1', description: 'Đốt dầu diesel cho lò hơi', quantity: 25400, unit: 'lít', factorValue: 2.68, factorUnit: 'kg CO2e/lít', factorSource: 'IPCC 2006 / hệ số mẫu', factorVersion: '2024', factorType: 'published', calculatedCo2eKg: 68072, evidenceIds: ['sample-ev-1'] },
    { sourceReference: 'S1-LPG', facilityReference: 'FAC-LA', scope: 'scope1', description: 'Đốt LPG cho máy sấy', quantity: 3600, unit: 'lít', factorValue: 1.51, factorUnit: 'kg CO2e/lít', factorSource: 'Tự khai của nhà cung cấp', factorVersion: '2022', factorType: 'self_declared', calculatedCo2eKg: 5436, evidenceIds: [] },
    { sourceReference: 'S2-GRID', facilityReference: 'FAC-LA', scope: 'scope2', description: 'Điện mua từ lưới', quantity: 1498000, unit: 'kWh', factorValue: 0.6592, factorUnit: 'kg CO2e/kWh', factorSource: 'Hệ số lưới điện VN', factorVersion: '2023', factorType: 'published', calculatedCo2eKg: 987482, evidenceIds: ['sample-ev-2', 'sample-ev-3'] }
  ];
  return {
    reportingYear: 2025,
    case: {
      case_reference: 'MRV-LA-2025', revision: 2, facility_name: 'Xưởng nhuộm Long An', facility_reference: 'FAC-LA',
      sector: 'industry_trade', applicability_status: 'confirmed_listed', listing_reference: 'Danh mục cơ sở phải kiểm kê (mẫu)',
      assessment_date: '2026-10-02'
    },
    plan: {
      plan_reference: 'PLAN-LA-2025', revision: 1,
      source_map: [
        { sourceReference: 'S1-DIESEL', scope: 'scope1', method: 'Hóa đơn mua nhiên liệu' },
        { sourceReference: 'S2-GRID', scope: 'scope2', method: 'Hóa đơn điện EVN' }
      ],
      methodology: { approach: 'Tính theo dữ liệu hoạt động × hệ số phát thải' },
      qaqc_plan: { checks: ['Đối chiếu hóa đơn với sổ kho'] },
      uncertainty_plan: {}
    },
    inventory: {
      inventory_reference: 'INV-2025', revision: 3, automated_status: 'needs_information',
      result_snapshot: {
        automatedStatus: 'needs_information',
        totals: { scope1KgCo2e: 73508, scope2LocationBasedKgCo2e: 987482, scope2MarketBasedKgCo2e: null, grossScope1AndLocationScope2KgCo2e: 1060990 },
        sources,
        findings: [{ code: 'GHG_SOURCE_EVIDENCE_MISSING', severity: 'blocker', message: 'Nguồn S1-LPG chưa có chứng từ.' }],
        missingInputs: ['S1-LPG evidence']
      }
    },
    previousInventory: { reportingYear: 2024, totals: { scope1KgCo2e: 70120, scope2LocationBasedKgCo2e: 901300, grossScope1AndLocationScope2KgCo2e: 971420 } },
    filing: { readiness_status: 'needs_information', blockers: ['MRV_INVENTORY_BLOCKERS', 'MRV_DQL_GATE_FAILED'], template_version: 'VN-MRV-INTERNAL-1', created_at: '2026-11-20T03:00:00.000Z' },
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'S1-DIESEL', data_quality_level: 'L4', overall_score: 4.0 },
      { subject_type: 'activity', subject_reference: 'S1-LPG', data_quality_level: 'L2', overall_score: 2.2 },
      { subject_type: 'activity', subject_reference: 'S2-GRID', data_quality_level: 'L4', overall_score: 4.3 }
    ],
    evidence: [
      { id: 'sample-ev-1', name: 'Hóa đơn diesel 2025', type: 'fuel_invoice', status: 'verified' },
      { id: 'sample-ev-2', name: 'Hóa đơn điện Q1–Q2/2025', type: 'electricity_bill', status: 'verified' },
      { id: 'sample-ev-3', name: 'Hóa đơn điện Q3–Q4/2025', type: 'electricity_bill', status: 'pending' }
    ]
  };
}

function bc03Sample() {
  const ev = (n) => `sample-ghg-ev-${n}`;
  const row = (sourceReference, facilityReference, scope, category, accountingMethod, activityValue, activityUnit, emissionFactor, factorUnit, factorSource, evidence) => ({
    sourceReference, facilityReference, scope, category, gas: 'CO2e', accountingMethod, activityValue, activityUnit, emissionFactor, factorUnit,
    factorSource, factorVersion: '2025', gwpBasis: 'IPCC AR5', calculatedCo2eKg: round(activityValue * emissionFactor, 4),
    recordStatus: 'verified', evidenceDocumentIds: evidence
  });
  const activities = [
    row('S1-DIESEL-LA', 'FAC-LA', 'scope1', 'stationary_combustion', 'location_based', 25400, 'L', FUEL_EF.diesel, 'kg CO2e/L', 'IPCC 2006 (mẫu)', [ev(1)]),
    row('S1-LPG-LA', 'FAC-LA', 'scope1', 'stationary_combustion', 'location_based', 3600, 'L', FUEL_EF.lpg, 'kg CO2e/L', 'IPCC 2006 (mẫu)', [ev(2)]),
    row('S1-XE-TAI', 'FAC-BD', 'scope1', 'mobile_combustion', 'location_based', 4627, 'L', FUEL_EF.diesel, 'kg CO2e/L', 'IPCC 2006 (mẫu)', [ev(3)]),
    row('S2-GRID-BD', 'FAC-BD', 'scope2', 'purchased_electricity', 'location_based', 928800, 'kWh', GRID_EF, 'kg CO2e/kWh', GRID_EF_SOURCE, [ev(4)]),
    row('S2-GRID-LA', 'FAC-LA', 'scope2', 'purchased_electricity', 'location_based', 569200, 'kWh', GRID_EF, 'kg CO2e/kWh', GRID_EF_SOURCE, [ev(5)]),
    row('S2-MB-BD', 'FAC-BD', 'scope2', 'purchased_electricity', 'market_based', 928800, 'kWh', 0.4821, 'kg CO2e/kWh', 'Hệ số nhà cung cấp điện + I-REC (mẫu)', [ev(6)]),
    row('S2-MB-LA', 'FAC-LA', 'scope2', 'purchased_electricity', 'market_based', 569200, 'kWh', GRID_EF, 'kg CO2e/kWh', 'Hệ số còn lại = lưới (mẫu)', [ev(5)]),
    row('S3-VAI', 'FAC-BD', 'scope3', 'purchased_goods_and_services', 'location_based', 245000, 'kg vải', 10, 'kg CO2e/kg', 'Cơ sở dữ liệu ngành (mẫu)', [ev(7)]),
    row('S3-VC-DAU-VAO', 'FAC-BD', 'scope3', 'upstream_transportation', 'location_based', 1860000, 't.km', 0.1, 'kg CO2e/t.km', 'GLEC (mẫu)', [ev(8)]),
    row('S3-CONG-TAC', 'FAC-BD', 'scope3', 'business_travel', 'location_based', 143333, 'p.km', 0.15, 'kg CO2e/p.km', 'DEFRA 2025 (mẫu)', [])
  ];
  const sumBy = (pick) => round(activities.filter(pick).reduce((t, a) => t + a.calculatedCo2eKg, 0), 4);
  const scope1 = sumBy((a) => a.scope === 'scope1');
  const s2Loc = sumBy((a) => a.scope === 'scope2' && a.accountingMethod === 'location_based');
  const s2Mkt = sumBy((a) => a.scope === 'scope2' && a.accountingMethod === 'market_based');
  const scope3 = sumBy((a) => a.scope === 'scope3');
  return {
    reportingYear: 2025,
    inventory: {
      inventory_reference: 'GHG-DN-2025', revision: 2, automated_status: 'inventory_review_required',
      ruleset_version: 'R13-GHGP-2004-S2-2015-ISO14064-1-2018-1',
      reporting_period_start: '2025-01-01', reporting_period_end: '2025-12-31', inventory_date: '2026-11-25',
      input_snapshot: {
        reportingEntityName: 'Công ty Dệt May Mẫu (DEMO)',
        intendedUse: 'Báo cáo cho buyer và chuẩn bị thẩm tra độc lập',
        organizationalBoundary: {
          approach: 'operational_control', description: 'Gồm các cơ sở doanh nghiệp trực tiếp vận hành.',
          entities: [
            { reference: 'ENT-01', name: 'Công ty Dệt May Mẫu (DEMO)', ownershipPercent: 100, included: true, rationale: 'Công ty mẹ, trực tiếp vận hành.' },
            { reference: 'ENT-02', name: 'Công ty liên kết bao bì (mẫu)', ownershipPercent: 30, included: false, rationale: 'Không kiểm soát vận hành.' }
          ]
        },
        facilities: [
          { reference: 'FAC-BD', name: 'Nhà máy may Bình Dương', country: 'VN', included: true, rationale: 'Cơ sở sản xuất chính.' },
          { reference: 'FAC-LA', name: 'Xưởng nhuộm Long An', country: 'VN', included: true, rationale: 'Mua lại tháng 3/2025, đưa vào ranh giới từ năm 2025.' }
        ],
        operationalBoundary: {
          scope1: [
            { category: 'stationary_combustion', status: 'quantified', rationale: 'Lò hơi và máy sấy.' },
            { category: 'mobile_combustion', status: 'quantified', rationale: 'Xe tải nội bộ.' },
            { category: 'fugitive_emissions', status: 'excluded', rationale: 'Chưa có sổ nạp gas máy lạnh.' }
          ],
          scope2: [{ category: 'purchased_electricity', status: 'quantified', rationale: 'Điện lưới cho cả hai cơ sở.' }],
          scope3Claim: 'screened',
          scope3: [
            { category: 'purchased_goods_and_services', status: 'quantified', rationale: 'Vải và phụ liệu mua vào.' },
            { category: 'upstream_transportation', status: 'quantified', rationale: 'Vận chuyển nguyên liệu đầu vào.' },
            { category: 'business_travel', status: 'quantified', rationale: 'Vé máy bay công tác.' },
            { category: 'employee_commuting', status: 'excluded', rationale: 'Chưa khảo sát đi lại của nhân viên.' },
            { category: 'waste_generated', status: 'not_relevant', rationale: 'Chất thải do đơn vị thu gom tính trong phí dịch vụ.' }
          ]
        },
        baseYear: { year: 2023, emissionsKgCo2e: 912000, recalculationPolicy: 'Tính lại năm cơ sở khi thay đổi cấu trúc hoặc phương pháp làm tổng thay đổi từ 5% trở lên.',
          significanceThresholdPercent: 5, structuralChanges: 'Mua lại Xưởng nhuộm Long An (03/2025); năm cơ sở 2023 chưa gồm cơ sở này.' },
        scope2Accounting: { marketBasedApplicable: true, marketBasedMethod: 'Hệ số nhà cung cấp + chứng chỉ I-REC cho Nhà máy Bình Dương', locationBasedFactorVersion: '2023', gwpBasis: 'IPCC AR5' },
        dataCompletenessPercent: 92,
        uncertaintyAssessment: 'Ước tính định tính: Scope 1–2 thấp, Scope 3 cao.',
        biogenicCo2Kg: 3200, removalsCo2Kg: 0, offsetsRetiredKgCo2e: 50000,
        exclusions: [
          { source: 'Phát thải rò rỉ gas lạnh (Scope 1)', rationale: 'Chưa có sổ nạp gas', estimatedImpactPercent: 0.8 },
          { source: 'Đi lại của nhân viên (Scope 3)', rationale: 'Chưa khảo sát', estimatedImpactPercent: 1.5 }
        ],
        assurance: { verifiedLanguageRequested: false, providerName: '', level: '', statementDate: null }
      },
      activity_snapshot: activities,
      result_snapshot: {
        automatedStatus: 'inventory_review_required',
        totals: { scope1KgCo2e: scope1, scope2LocationBasedKgCo2e: s2Loc, scope2MarketBasedKgCo2e: s2Mkt, scope3KgCo2e: scope3,
          biogenicCo2Kg: 3200, removalsCo2Kg: 0, offsetsRetiredKgCo2e: 50000, grossScope1AndLocationScope2KgCo2e: round(scope1 + s2Loc, 4) },
        findings: [
          { code: 'GHG_SOURCE_EXCLUDED', severity: 'specialist', message: 'fugitive_emissions is explicitly excluded; the report must remain qualified.' },
          { code: 'GHG_DATA_INCOMPLETE', severity: 'specialist', message: 'Inventory completeness is below 100%; disclose and resolve material gaps.' }
        ],
        missingInputs: [],
        assuranceStatus: 'not_independently_verified'
      },
      evidence_snapshot: [
        { id: ev(1), name: 'Hóa đơn diesel 2025', status: 'locked' }, { id: ev(2), name: 'Hóa đơn LPG 2025', status: 'uploaded' },
        { id: ev(3), name: 'Sổ nhiên liệu xe tải', status: 'locked' }, { id: ev(4), name: 'Hóa đơn điện Bình Dương 2025', status: 'locked' },
        { id: ev(5), name: 'Hóa đơn điện Long An 2025', status: 'verified' }, { id: ev(6), name: 'Chứng chỉ I-REC 2025', status: 'locked' },
        { id: ev(7), name: 'Bảng kê mua vải 2025', status: 'uploaded' }, { id: ev(8), name: 'Bảng kê vận chuyển đầu vào', status: 'uploaded' }
      ]
    },
    review: null,
    previousInventory: { reportingYear: 2024, totals: { scope1KgCo2e: 70120, scope2LocationBasedKgCo2e: 901300, scope2MarketBasedKgCo2e: 760400, scope3KgCo2e: 2489000, grossScope1AndLocationScope2KgCo2e: 971420 } },
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'S1-DIESEL-LA', data_quality_level: 'L4', overall_score: 4.0 },
      { subject_type: 'activity', subject_reference: 'S1-LPG-LA', data_quality_level: 'L2', overall_score: 2.2 },
      { subject_type: 'activity', subject_reference: 'S2-GRID-BD', data_quality_level: 'L4', overall_score: 4.3 },
      { subject_type: 'activity', subject_reference: 'S2-GRID-LA', data_quality_level: 'L4', overall_score: 4.1 },
      { subject_type: 'activity', subject_reference: 'S3-VAI', data_quality_level: 'L2', overall_score: 2.4 },
      { subject_type: 'activity', subject_reference: 'S3-VC-DAU-VAO', data_quality_level: 'L3', overall_score: 3.0 }
    ],
    dataGaps: [
      { data_group: 'Số liệu vải từ nhà cung cấp (Scope 3)', current_status: 'proxy', risk_level: 'high', required_action: 'Xin số liệu phát thải thực tế từ 3 nhà cung cấp vải lớn nhất', deadline: '2027-01-31' }
    ]
  };
}

function bc04Sample() {
  const products = [
    { id: 'sample-p1', sku: 'AT-COT-01', name: 'Áo thun cotton', category: 'Áo', weight_kg: 0.22, materials_co2e: 3.1, production_co2e: 0.95, transport_co2e: 0.42, packaging_co2e: 0.08, data_confidence_score: 72,
      materials: [{ materialType: 'cotton', percentage: 95, source: 'imported', certifications: [] }, { materialType: 'elastane', percentage: 5, source: 'imported', certifications: [] }],
      previous: { version: 2, calculated_at: '2026-08-10T02:00:00.000Z', total_co2e: 4.82, materials_co2e: 3.1, production_co2e: 1.22, transport_co2e: 0.42, packaging_co2e: 0.08 } },
    { id: 'sample-p2', sku: 'QJ-DEN-02', name: 'Quần jean denim', category: 'Quần', weight_kg: 0.65, materials_co2e: 6.4, production_co2e: 2.3, transport_co2e: 0.61, packaging_co2e: 0.12, data_confidence_score: 58,
      materials: [{ materialType: 'cotton', percentage: 98, source: 'imported', certifications: [] }, { materialType: 'elastane', percentage: 2, source: 'imported', certifications: [] }],
      previous: null },
    { id: 'sample-p3', sku: 'AK-RPET-03', name: 'Áo khoác polyester tái chế', category: 'Áo khoác', weight_kg: 0.48, materials_co2e: 2.9, production_co2e: 1.1, transport_co2e: 0.55, packaging_co2e: 0.1, data_confidence_score: 81,
      materials: [{ materialType: 'recycled_polyester', percentage: 100, source: 'imported', certifications: ['grs'] }],
      previous: null }
  ].map((p) => ({
    ...p,
    status: 'active',
    total_co2e: round(p.materials_co2e + p.production_co2e + p.transport_co2e + p.packaging_co2e, 4),
    snapshot: { version: p.previous ? 3 : 1, calculated_at: '2026-11-18T02:00:00.000Z', methodology_version: 'weavecarbon-pcf-2026.1', factor_registry_version: 'factors-v1', gwp_basis: 'IPCC AR6 GWP100', engine_version: 'engine-v1' }
  }));
  return {
    products,
    // Kịch bản do hệ thống tính sẵn (không phải AI): thay cotton thường bằng cotton hữu cơ theo hệ số mẫu.
    scenarios: [{ productId: 'sample-p1', label: 'Thay 95% cotton thường bằng cotton hữu cơ', newMaterialsCo2e: 2.15 }],
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'BOM áo thun cotton', data_quality_level: 'L3', overall_score: 3.3 },
      { subject_type: 'emission_factor', subject_reference: 'Hệ số cotton (thứ cấp)', data_quality_level: 'L3', overall_score: 3.0 }
    ],
    dataGaps: [
      { data_group: 'Dữ liệu năng lượng nhà cung cấp vải', current_status: 'proxy', risk_level: 'medium', required_action: 'Xin số liệu điện/hơi của nhà máy dệt', deadline: '2027-01-15' }
    ]
  };
}

function bc05Sample() {
  const weightT = 1.44;
  const leg = (leg_order, transport_mode, origin_location, destination_location, distance_km, emission_factor_used, carrier_name) => ({
    leg_order, transport_mode, origin_location, destination_location, distance_km, emission_factor_used, carrier_name,
    co2e: round(distance_km * emission_factor_used * weightT, 4)
  });
  const legs = [
    leg(1, 'road', 'Nhà máy may Bình Dương', 'Cảng Cát Lái', 45, 0.062, 'Vận tải Minh Phát (mẫu)'),
    leg(2, 'sea', 'Cảng Cát Lái', 'Cảng Rotterdam', 18500, 0.016, 'Hãng tàu mẫu'),
    leg(3, 'rail', 'Cảng Rotterdam', 'Kho khách hàng Hamburg', 480, 0.022, null)
  ];
  const transportKg = round(legs.reduce((t, l) => t + l.co2e, 0), 4);
  const lines = [
    { product_id: 'sample-p1', sku: 'AT-COT-01', name: 'Áo thun cotton', quantity: 3000, weight_kg: 660, unit_weight_kg: 0.22,
      materials_co2e: 3.1, production_co2e: 0.95, packaging_co2e: 0.08, transport_co2e: 0.42, data_confidence_score: 72, snapshot_version: 3, calculated_at: '2026-11-18T02:00:00.000Z' },
    { product_id: 'sample-p2', sku: 'QJ-DEN-02', name: 'Quần jean denim', quantity: 1200, weight_kg: 780, unit_weight_kg: 0.65,
      materials_co2e: 6.4, production_co2e: 2.3, packaging_co2e: 0.12, transport_co2e: 0.61, data_confidence_score: 58, snapshot_version: 1, calculated_at: '2026-11-18T02:00:00.000Z' }
  ].map((l) => ({ ...l, allocated_co2e: round(transportKg * (l.weight_kg / 1440), 4) }));
  return {
    shipment: {
      id: 'sample-shipment-118', reference_number: 'LH-2026-118', origin_country: 'VN', origin_city: 'Bình Dương', destination_country: 'DE', destination_city: 'Hamburg',
      status: 'delivered', total_weight_kg: 1440, total_distance_km: 19025, total_co2e: transportKg, estimated_arrival: '2026-11-28', actual_arrival: '2026-11-30',
      created_at: '2026-10-25T03:00:00.000Z'
    },
    legs,
    lines,
    previousShipments: [
      { reference_number: 'LH-2026-097', created_at: '2026-10-02T03:00:00.000Z', quantity: 3600, production_kg: 18620, transport_kg: 612.5 },
      { reference_number: 'LH-2026-081', created_at: '2026-09-05T03:00:00.000Z', quantity: 4000, production_kg: 16520, transport_kg: 380.2 }
    ],
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'BOM áo thun cotton', data_quality_level: 'L3', overall_score: 3.3 },
      { subject_type: 'activity', subject_reference: 'BOM quần jean denim', data_quality_level: 'L2', overall_score: 2.5 },
      { subject_type: 'emission_factor', subject_reference: 'Hệ số vận tải biển (GLEC)', data_quality_level: 'L4', overall_score: 4.0 }
    ],
    dataGaps: [
      { data_group: 'Vận đơn chặng đường biển lô LH-2026-118', current_status: 'missing', risk_level: 'medium', required_action: 'Tải vận đơn (B/L) của hãng tàu cho lô LH-2026-118', deadline: '2026-12-20' }
    ]
  };
}

function bc09Sample() {
  return {
    asOf: '2026-12-04',
    dataGaps: [
      { data_group: 'Hóa đơn điện tháng 10 — Xưởng nhuộm Long An', required_for_audit: true, current_status: 'missing', risk_level: 'high', required_action: 'Tải hóa đơn điện bản gốc', owner: 'Phòng Kế toán', deadline: '2026-11-30', regulation_tag: 'mau06', created_at: '2026-11-02' },
      { data_group: 'Chứng từ LPG 2025', required_for_audit: true, current_status: 'missing', risk_level: 'medium', required_action: 'Tải hóa đơn LPG', owner: 'Phòng Mua hàng', deadline: '2026-12-15', regulation_tag: 'mau06', created_at: '2026-10-20' },
      { data_group: 'Hệ số LPG', required_for_audit: true, current_status: 'self_declared', risk_level: 'medium', required_action: 'Thay bằng hệ số công bố chính thức', owner: 'Phụ trách ESG', deadline: '2026-12-20', regulation_tag: 'mau06', created_at: '2026-10-20' },
      { data_group: 'Năng lượng nhà cung cấp vải', required_for_audit: false, current_status: 'proxy', risk_level: 'medium', required_action: 'Gửi yêu cầu số liệu cho nhà cung cấp', owner: 'Phòng Mua hàng', deadline: '2027-01-15', regulation_tag: 'pcf', created_at: '2026-11-25' },
      { data_group: 'Định mức BOM quần jean', required_for_audit: false, current_status: 'uploaded', risk_level: 'low', required_action: 'Phòng kỹ thuật xác nhận định mức', owner: 'Phòng Kỹ thuật', deadline: '2026-12-08', regulation_tag: 'pcf', created_at: '2026-11-28' },
      { data_group: 'Vận đơn lô hàng tháng 11', required_for_audit: false, current_status: 'uploaded', risk_level: 'low', required_action: 'Đối chiếu khối lượng với phiếu đóng gói', owner: 'Phòng Xuất nhập khẩu', deadline: '2026-12-12', regulation_tag: 'buyer', created_at: '2026-11-30' },
      { data_group: 'Đồng hồ điện xưởng nhuộm', required_for_audit: true, current_status: 'verified', risk_level: 'low', required_action: 'Không cần', owner: 'Phòng Kỹ thuật', deadline: null, regulation_tag: 'mau06', created_at: '2026-09-10' },
      { data_group: 'Kế hoạch giám sát 2025', required_for_audit: true, current_status: 'verified', risk_level: 'low', required_action: 'Không cần', owner: 'Phụ trách ESG', deadline: null, regulation_tag: 'mau06', created_at: '2026-09-15' }
    ],
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'Điện — Nhà máy may Bình Dương', data_quality_level: 'L4', overall_score: 4.1, temporal_score: 5, geographic_score: 4, technological_score: 4, completeness_score: 4, reliability_score: 4, completeness_percent: 96, created_at: '2026-11-20' },
      { subject_type: 'activity', subject_reference: 'Điện — Xưởng nhuộm Long An', data_quality_level: 'L3', overall_score: 3.4, temporal_score: 4, geographic_score: 4, technological_score: 3, completeness_score: 3, reliability_score: 3, completeness_percent: 83, created_at: '2026-11-20' },
      { subject_type: 'activity', subject_reference: 'Nhiên liệu diesel', data_quality_level: 'L4', overall_score: 3.9, temporal_score: 4, geographic_score: 4, technological_score: 4, completeness_score: 4, reliability_score: 4, completeness_percent: 100, created_at: '2026-11-21' },
      { subject_type: 'activity', subject_reference: 'LPG', data_quality_level: 'L2', overall_score: 2.3, temporal_score: 3, geographic_score: 2, technological_score: 2, completeness_score: 2, reliability_score: 2, completeness_percent: 40, created_at: '2026-11-21' },
      { subject_type: 'emission_factor', subject_reference: 'Hệ số LPG', data_quality_level: 'L2', overall_score: 2.0, temporal_score: 2, geographic_score: 2, technological_score: 2, completeness_score: 2, reliability_score: 2, completeness_percent: 100, created_at: '2026-11-22' },
      { subject_type: 'activity', subject_reference: 'BOM áo thun cotton', data_quality_level: 'L3', overall_score: 3.3, temporal_score: 4, geographic_score: 3, technological_score: 3, completeness_score: 3, reliability_score: 3, completeness_percent: 90, created_at: '2026-11-23' }
    ],
    previousDqlRows: [
      { subject_type: 'activity', subject_reference: 'Điện — Nhà máy may Bình Dương', data_quality_level: 'L4', overall_score: 4.0 },
      { subject_type: 'activity', subject_reference: 'Điện — Xưởng nhuộm Long An', data_quality_level: 'L3', overall_score: 3.2 },
      { subject_type: 'activity', subject_reference: 'Nhiên liệu diesel', data_quality_level: 'L3', overall_score: 3.5 },
      { subject_type: 'activity', subject_reference: 'LPG', data_quality_level: 'L2', overall_score: 2.3 }
    ],
    evidence: [
      { document_name: 'Hóa đơn điện T11 — Long An', evidence_type: 'electricity_bill', status: 'pending', uploaded_at: '2026-12-01' },
      { document_name: 'Giấy kiểm định đồng hồ điện', evidence_type: 'calibration_certificate', status: 'verified', valid_from: '2025-12-20', uploaded_at: '2025-12-21' },
      { document_name: 'Hóa đơn diesel T11', evidence_type: 'fuel_invoice', status: 'pending', uploaded_at: '2026-12-02' }
    ],
    factors: [
      { name: 'Điện lưới quốc gia', value: 0.6592, unit: 'kg CO2e/kWh', source: 'Hệ số lưới điện VN', version: '2023', type: 'published' },
      { name: 'Dầu diesel', value: 2.68, unit: 'kg CO2e/lít', source: 'IPCC 2006', version: '2024', type: 'published' },
      { name: 'LPG', value: 1.51, unit: 'kg CO2e/lít', source: 'Tự khai của nhà cung cấp', version: '2022', type: 'self_declared' }
    ]
  };
}

function bc10Sample(params = {}) {
  const ev = (n) => `sample-bundle-ev-${n}`;
  const sha = (n) => String(n).repeat(64).slice(0, 64);
  const evidence = [
    { evidenceDocumentId: ev(1), evidenceType: 'bill_of_materials', filename: 'BOM-ao-thun-cotton.pdf', sha256: sha(1), reportingPeriodStart: '2026-01-01', reportingPeriodEnd: '2026-12-31', factorVersionIds: [], calculationTermNumbers: [1, 2] },
    { evidenceDocumentId: ev(2), evidenceType: 'material_invoice', filename: 'Hoa-don-vai-Q2-2026.pdf', sha256: sha(2), reportingPeriodStart: '2026-04-01', reportingPeriodEnd: '2026-06-30', factorVersionIds: [], calculationTermNumbers: [1] },
    { evidenceDocumentId: ev(3), evidenceType: 'electricity_bill', filename: 'Hoa-don-dien-xuong-may-2026.pdf', sha256: sha(3), reportingPeriodStart: '2026-01-01', reportingPeriodEnd: '2026-10-31', factorVersionIds: [], calculationTermNumbers: [3] },
    { evidenceDocumentId: ev(4), evidenceType: 'packaging_specification', filename: 'Quy-cach-bao-bi.pdf', sha256: sha(4), reportingPeriodStart: '2026-01-01', reportingPeriodEnd: '2026-12-31', factorVersionIds: [], calculationTermNumbers: [5] },
    { evidenceDocumentId: ev(5), evidenceType: 'emission_factor_certificate', filename: 'He-so-cotton-2025.pdf', sha256: sha(5), reportingPeriodStart: '2025-01-01', reportingPeriodEnd: '2026-12-31', factorVersionIds: ['F-COTTON-2025', 'F-GRID-VN-2023', 'F-CARTON-2024'], calculationTermNumbers: [] },
    { evidenceDocumentId: ev(6), evidenceType: 'supplier_declaration', filename: 'Cam-ket-NCC-elastane.pdf', sha256: sha(6), reportingPeriodStart: null, reportingPeriodEnd: null, factorVersionIds: [], calculationTermNumbers: [2] }
  ];
  const term = (n, stage, detail, factorVersionId, activity, factor, missing) => ({
    termKey: sha(n + 6).slice(0, 64), termIndex: n - 1, stage, detail, factorVersionId,
    activityEvidenceDocumentIds: activity, factorEvidenceDocumentIds: factor, missing, status: missing.length ? 'incomplete' : 'covered'
  });
  const terms = [
    term(1, 'materials', 'Vải cotton 95%', 'F-COTTON-2025', [ev(1), ev(2)], [ev(5)], []),
    term(2, 'materials', 'Sợi elastane 5%', 'F-ELASTANE-2024', [ev(1)], [], ['factor_evidence']),
    term(3, 'finished_goods_manufacturing', 'Điện cắt may', 'F-GRID-VN-2023', [ev(3)], [ev(5)], []),
    term(4, 'finished_goods_manufacturing', 'Hơi nước lò hơi', 'F-STEAM-2024', [], [], ['activity_evidence', 'factor_evidence']),
    term(5, 'packaging', 'Thùng carton', 'F-CARTON-2024', [ev(4)], [ev(5)], []),
    term(6, 'logistics_and_storage', 'Vận chuyển nhà máy → cảng', 'F-TRUCK-2024', [], [], ['activity_evidence_term_mapping', 'factor_evidence'])
  ];
  return {
    asOf: '2026-12-04',
    recipient: params.recipient === 'verifier' ? 'verifier' : 'buyer',
    bundle: {
      id: 'sample-bundle-7', version: 2, status: 'completed', product_id: 'sample-p1', sku: 'AT-COT-01', product_name: 'Áo thun cotton',
      created_at: '2026-11-01T03:00:00.000Z', completed_at: '2026-11-01T03:02:00.000Z', file_size_bytes: 4821331,
      manifest: {
        schemaVersion: 'weavecarbon-audit-bundle-v1', bundleVersion: 2, status: 'internal_review', assuranceStatus: 'not_verified',
        product: { id: 'sample-p1', sku: 'AT-COT-01', name: 'Áo thun cotton' },
        calculation: { snapshotId: 'sample-snap-2', version: 2, calculatedAt: '2026-08-10T02:00:00.000Z', engineVersion: 'engine-2026.08',
          methodologyVersion: 'weavecarbon-pcf-2026.1', factorRegistryVersion: 'factors-v1', gwpBasis: 'IPCC AR6 GWP100', canonicalInputHash: sha('a'), contributionTermCount: 6 },
        evidence,
        termEvidenceCoverage: { schemaVersion: 'audit-term-evidence-coverage-v1', status: 'incomplete', termCount: 6, coveredTermCount: 3, missingTermCount: 3, terms },
        manifestSha256: sha('b')
      }
    },
    currentSnapshot: { version: 3, calculated_at: '2026-11-18T02:00:00.000Z' },
    evidenceStatus: [
      { id: ev(1), document_name: 'BOM áo thun cotton', status: 'locked', valid_to: null },
      { id: ev(2), document_name: 'Hóa đơn vải Q2/2026', status: 'locked', valid_to: '2026-06-30' },
      { id: ev(3), document_name: 'Hóa đơn điện xưởng may 2026', status: 'locked', valid_to: null },
      { id: ev(4), document_name: 'Quy cách bao bì', status: 'reviewed', valid_to: null },
      { id: ev(5), document_name: 'Hệ số cotton 2025', status: 'locked', valid_to: '2026-12-31' },
      { id: ev(6), document_name: 'Cam kết NCC elastane', status: 'rejected', valid_to: null }
    ],
    reviews: [{ decision: 'approved', qa_exceptions: [{ code: 'QA-1', note: 'Elastane dùng hệ số thứ cấp' }], notes: 'Duyệt nội bộ, ghi chú hệ số elastane.', reviewed_at: '2026-11-02T08:00:00.000Z' }],
    issuance: { issued_at: '2026-11-03T02:00:00.000Z', criteria: 'ISO 14067:2018 — phạm vi cradle-to-gate (mẫu)' },
    shareLinks: [
      { label: 'Buyer EU — đợt 1', expires_at: '2026-11-30T00:00:00.000Z', max_downloads: 5, download_count: 2, revoked_at: null, created_at: '2026-11-03T03:00:00.000Z' },
      { label: 'Gửi nhầm', expires_at: '2027-01-31T00:00:00.000Z', max_downloads: 3, download_count: 0, revoked_at: '2026-11-04T01:00:00.000Z', created_at: '2026-11-04T00:30:00.000Z' }
    ],
    assurance: [],
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'BOM áo thun cotton', data_quality_level: 'L3', overall_score: 3.3 },
      { subject_type: 'emission_factor', subject_reference: 'Hệ số cotton (thứ cấp)', data_quality_level: 'L3', overall_score: 3.0 }
    ],
    dataGaps: []
  };
}

function bc06Sample() {
  const months = [98, 92, 101, 99, 104, 97, 103, 106, 100, 102];
  return {
    reportingYear: 2026,
    facility: { facility_reference: 'FAC-LA', name: 'Xưởng nhuộm Long An' },
    position: {
      reporting_year: 2026, gross_emissions_tco2e: 1002, authority_quota_tco2e: 1150, internal_budget_tco2e: 1050, credit_reference_tco2e: 40,
      planned_reduction_tco2e: 52, projected_position_tco2e: -240, readiness_status: 'needs_information',
      blockers: ['POSITION_ALLOCATION_EVIDENCE_REQUIRED'], created_at: '2026-11-20T03:00:00.000Z'
    },
    inventory: { inventory_reference: 'GHG-LA-2026-T10', reporting_period_start: '2026-01-01', reporting_period_end: '2026-10-31', review_decision: 'approved_for_internal_report' },
    allocations: [
      { allocation_reference: 'HN-2026-01', revision: 1, instrument_type: 'authority_quota', record_status: 'evidence_confirmed', quantity_tco2e: 1150, vintage_year: 2026, external_reference: 'Quyết định phân bổ hạn ngạch (mẫu)', has_evidence: true },
      { allocation_reference: 'NS-2026-01', revision: 2, instrument_type: 'internal_budget', record_status: 'draft_reference', quantity_tco2e: 1050, vintage_year: 2026, external_reference: '', has_evidence: false },
      { allocation_reference: 'TC-2026-01', revision: 1, instrument_type: 'credit_reference', record_status: 'draft_reference', quantity_tco2e: 40, vintage_year: 2025, external_reference: 'Tín chỉ tham chiếu (mẫu)', has_evidence: false }
    ],
    monthly: months.map((tco2e, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, tco2e })),
    unknownMonthTco2e: 0,
    scenarios: [
      { initiative_reference: 'SK-01', initiative_title: 'Thay lò hơi dầu bằng lò hơi sinh khối', lifecycle_status: 'in_progress', scenario_reference: 'KB-01', scenario_type: 'planned', expected_reduction_tco2e: 52, evidence_count: 1 }
    ],
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'Hóa đơn điện Long An 2026', data_quality_level: 'L4', overall_score: 4.1 },
      { subject_type: 'activity', subject_reference: 'Sổ nhiên liệu lò hơi', data_quality_level: 'L3', overall_score: 3.2 }
    ],
    dataGaps: []
  };
}

function bc07Sample() {
  const ini = (initiative_reference, title, facility_name, lifecycle_status, owner_name, target_reduction_tco2e, planned_start, planned_end, evidence_roles) => ({
    id: `sample-ini-${initiative_reference}`, initiative_reference, revision: 1, title, facility_name, lifecycle_status, owner_name, baseline_year: 2025,
    target_reduction_tco2e, planned_start, planned_end, evidence_roles
  });
  const scn = (initiative_reference, scenario_reference, scenario_type, baseline_emissions_tco2e, projected_emissions_tco2e, evidence_count, period_start = '2026-01-01', period_end = '2026-12-31') => ({
    initiative_reference, scenario_reference, revision: 1, scenario_type, period_start, period_end, baseline_emissions_tco2e, projected_emissions_tco2e,
    expected_reduction_tco2e: round(baseline_emissions_tco2e - projected_emissions_tco2e, 4), evidence_count
  });
  return {
    asOf: '2026-12-04',
    initiatives: [
      ini('SK-01', 'Thay lò hơi dầu bằng lò hơi sinh khối', 'Xưởng nhuộm Long An', 'in_progress', 'Phòng Kỹ thuật', 60, '2026-03-01', '2026-10-31', ['baseline', 'methodology', 'approval']),
      ini('SK-02', 'Điện mặt trời áp mái 500 kWp', 'Nhà máy may Bình Dương', 'completed', 'Bộ phận Cơ điện', 280, '2026-01-15', '2026-06-30', ['baseline', 'approval', 'implementation', 'monitoring']),
      ini('SK-03', 'Thu hồi nhiệt khí thải máy sấy', 'Xưởng nhuộm Long An', 'approved_internal', 'Phòng Kỹ thuật', 25, '2027-01-01', '2027-06-30', ['baseline', 'methodology']),
      ini('SK-04', 'Biến tần cho máy nén khí', 'Nhà máy may Bình Dương', 'completed', 'Bộ phận Cơ điện', 18, '2026-02-01', '2026-04-30', ['approval', 'implementation']),
      ini('SK-05', 'Chuyển xe tải nội bộ sang xe điện', 'Nhà máy may Bình Dương', 'cancelled', 'Phòng Hành chính', 12, '2026-05-01', '2026-12-31', [])
    ],
    scenarios: [
      scn('SK-01', 'KB-01', 'planned', 74, 22, 1),
      scn('SK-02', 'KB-02', 'planned', 360, 92, 2),
      scn('SK-02', 'KB-02-TT', 'conservative', 360, 130, 2),
      scn('SK-03', 'KB-03', 'planned', 40, 18, 0, '2027-01-01', '2027-12-31')
    ],
    dqlRows: [
      { subject_type: 'activity', subject_reference: 'Đo điện mặt trời (công tơ riêng)', data_quality_level: 'L4', overall_score: 4.2 },
      { subject_type: 'activity', subject_reference: 'Ước tính hơi nước lò hơi sinh khối', data_quality_level: 'L2', overall_score: 2.3 }
    ],
    dataGaps: []
  };
}

function bc13Sample() {
  return {
    asOf: '2026-12-04',
    shipment: { id: 'sample-shipment-118', reference_number: 'LH-2026-118', destination_country: 'DE', created_at: '2026-10-15T03:00:00.000Z' },
    profile: {
      target_market: 'EU', invoice_number: 'INV-2026-118', invoice_date: '2026-10-20', incoterm_code: 'FOB', currency: 'USD',
      customs_value_amount: 48600, freight_amount: 0, insurance_amount: 0, discount_amount: 0, surcharge_amount: 0,
      preferential_origin_claim: false, bill_of_lading_no: 'HLCU-SGN-2611834', updated_at: '2026-10-28T08:00:00.000Z'
    },
    lines: [
      { line_number: 1, sku: 'AT-COT-01', goods_description: 'Áo thun cotton', hs_code: '610910', hs_code_confirmed: true, quantity: 3000, unit_price: 9.5, net_weight_kg: 660, gross_weight_kg: 702 },
      { line_number: 2, sku: 'QJ-DEN-02', goods_description: 'Quần jean denim', hs_code: '620342', hs_code_confirmed: false, quantity: 1200, unit_price: 16.75, net_weight_kg: 780, gross_weight_kg: 822 }
    ],
    packageSummary: { count: 54, netKg: 1440, grossKg: 1522 },
    carrierDocuments: [{ document_type: 'bill_of_lading', document_number: 'HLCU-SGN-2611834', status: 'received', package_count: 52, gross_weight_kg: 1524, issue_date: '2026-10-27' }],
    documents: [
      { document_type: 'commercial_invoice', version: 2, status: 'issued', created_at: '2026-10-20T04:00:00.000Z', issued_at: '2026-10-21T02:00:00.000Z',
        payload_hs_codes: ['610910', '620342'], latest_review: { decision: 'approved', reviewer_role: 'export_operator', reviewed_at: '2026-10-21T01:00:00.000Z' } },
      { document_type: 'packing_list', version: 1, status: 'ready', created_at: '2026-10-29T04:00:00.000Z', issued_at: null,
        payload_hs_codes: ['610910', '620342'], latest_review: { decision: 'changes_requested', reviewer_role: 'warehouse_reviewer', reviewed_at: '2026-10-30T01:00:00.000Z' } },
      { document_type: 'vn_customs_handoff', version: 1, status: 'draft', created_at: '2026-10-30T04:00:00.000Z', issued_at: null, payload_hs_codes: ['610910', '620342'], latest_review: null },
      { document_type: 'carbon_annex', version: 1, status: 'issued', created_at: '2026-11-02T04:00:00.000Z', issued_at: '2026-11-02T05:00:00.000Z', payload_hs_codes: ['610910', '620342'], latest_review: null }
    ],
    requirementResults: [
      { document_type: 'commercial_invoice', requirement_code: 'importer_eori', status: 'missing', field_path: 'profile.importerEori', message: 'Importer/declarant EORI for the EU destination is required.' },
      { document_type: 'packing_list', requirement_code: 'carrier_name', status: 'missing', field_path: 'profile.carrierName', message: 'Carrier/transport company is required.' },
      { document_type: 'commercial_invoice', requirement_code: 'line_2_hs_code_source', status: 'missing', field_path: 'lines[1].hsCodeSource', message: 'HS/CN source for line 2 is required.' }
    ],
    events: [
      { event_type: 'broker_received', source_type: 'broker', occurred_at: '2026-10-31T02:00:00.000Z', message_text: 'Đã nhận bộ hồ sơ', external_reference: 'BRK-7781' },
      { event_type: 'broker_rejected', source_type: 'broker', occurred_at: '2026-11-01T03:00:00.000Z', message_text: 'Số kiện trên phiếu đóng gói khác vận đơn', external_reference: 'BRK-7781' }
    ],
    dqlRows: [{ subject_type: 'activity', subject_reference: 'Cân kiện hàng LH-2026-118', data_quality_level: 'L4', overall_score: 4.0 }],
    dataGaps: []
  };
}

function bc14Sample() {
  const match = (code, decision, risk, sourceId, requiredEvidenceTypes) => ({ code, decision, risk, sourceId, requiredEvidenceTypes, reason: '' });
  return {
    asOf: '2026-12-04',
    market: 'EU',
    product: { id: 'sample-p1', sku: 'AT-COT-01', name: 'Áo thun cotton', hs_code: '610910' },
    shipment: { reference_number: 'LH-2026-118' },
    evaluation: {
      ruleset_version: 'R20-EU-APPLICABILITY-2026.09.5', ruleset_coverage: 'limited', assessment_date: '2026-11-20', status: 'specialist_review_required', review_decision: null,
      matches: [
        match('EU_TEXTILE_FIBRE_LABEL_SCOPE', 'requirements_identified', 'high', 'EU-1007-2011', ['fibre_composition_test', 'label_artwork']),
        match('EU_GPSR_BASELINE_SCOPE', 'requirements_identified', 'high', 'EU-2023-988', ['risk_assessment', 'economic_operator_identity', 'traceability_record', 'warning_language_plan']),
        match('EU_REACH_SUBSTANCE_SCREEN', 'specialist_review_required', 'high', 'EC-1907-2006', ['material_substance_inventory', 'current_reach_list_version', 'supplier_declaration_or_lab_evidence']),
        match('EU_PPWR_PACKAGING_SCOPE', 'requirements_identified', 'medium', 'EU-2025-40', ['packaging_material_declaration']),
        match('EU_PPWR_PRODUCER_ROLE_AND_EPR', 'specialist_review_required', 'medium', 'EU-2025-40', ['producer_registration'])
      ],
      missingInputs: ['packagingMaterialComposition']
    },
    sources: [
      { id: 'EU-1007-2011', title: 'Regulation (EU) No 1007/2011 — textile fibre names and labelling' },
      { id: 'EU-2023-988', title: 'Regulation (EU) 2023/988 — general product safety' },
      { id: 'EC-1907-2006', title: 'Regulation (EC) No 1907/2006 — REACH' },
      { id: 'EU-2025-40', title: 'Regulation (EU) 2025/40 — packaging and packaging waste' }
    ],
    catalogue: [
      { document_code: 'FIBRE_LABEL', document_name: 'Hồ sơ nhãn thành phần sợi', required: true, regulation_reference: 'Regulation (EU) 1007/2011' },
      { document_code: 'GPSR_TECH_FILE', document_name: 'Hồ sơ kỹ thuật an toàn sản phẩm (GPSR)', required: true, regulation_reference: 'Regulation (EU) 2023/988' },
      { document_code: 'REACH_DECL', document_name: 'Cam kết REACH / kết quả thử nghiệm hóa chất', required: true, regulation_reference: 'Regulation (EC) 1907/2006' },
      { document_code: 'PACKAGING_EPR', document_name: 'Đăng ký EPR bao bì tại nước bán', required: false, regulation_reference: 'Regulation (EU) 2025/40' }
    ],
    productDocs: [
      { document_code: 'FIBRE_LABEL', status: 'verified', valid_from: '2026-01-10', valid_to: null },
      { document_code: 'REACH_DECL', status: 'uploaded', valid_from: '2026-01-01', valid_to: '2026-12-31' }
    ],
    claims: [
      { claim_reference: 'TB-01', revision: 2, automated_status: 'ready_for_legal_review', exact_claim_text: 'Áo làm từ 95% cotton hữu cơ có chứng nhận', communication_start: '2027-01-01', communication_end: '2027-12-31', evidence_count: 3 },
      { claim_reference: 'TB-02', revision: 1, automated_status: 'blocked_prohibited', exact_claim_text: 'Sản phẩm xanh cho Trái Đất', communication_start: '2027-01-01', communication_end: null, evidence_count: 0 }
    ],
    dqlRows: [{ subject_type: 'activity', subject_reference: 'Thành phần vật liệu áo thun', data_quality_level: 'L3', overall_score: 3.4 }],
    dataGaps: []
  };
}

function bc08Sample(params = {}) {
  const line = (category, sourceReference, activityQuantity, activityUnit, factor, isProxy = false) =>
    ({ category, sourceReference, activityQuantity, activityUnit, kgCo2e: Math.round(activityQuantity * factor * 1000) / 1000, isProxy });
  return {
    asOf: '2026-12-04',
    cnCode: params.cnCode || '72085100',
    importerName: params.importerName || 'Nhà nhập khẩu mẫu tại EU',
    pilot: {
      study_reference: 'CBAM-THEP-2026-H1', revision: 2, pack_id: 'steel', pack_version: 'G2-STEEL-PILOT-1.1.0', pack_approval_status: 'expert_review_required',
      period_start: '2026-01-01', period_end: '2026-06-30', status: 'specialist_review_required',
      facility: { facility_reference: 'NM-THEP-01', name: 'Nhà máy thép cán nóng (mẫu)', country_code: 'VN' },
      process: { name: 'Lò hồ quang điện và cán nóng', process_type: 'eaf' },
      output_tonnes: 1200,
      lines: [
        line('process', 'Điện cực than chì và vôi trong lò hồ quang', 1200, 't', 80),
        line('fuel', 'Khí thiên nhiên cho lò nung phôi', 2400, 'GJ', 55),
        line('electricity', 'Điện lưới cho lò hồ quang', 540000, 'kWh', 0.6592),
        line('material', 'Gang thỏi mua ngoài', 180, 't', 1900),
        line('transport', 'Vận chuyển thép phế liệu về nhà máy', 12000, 't.km', 0.7)
      ],
      evidence: [{ status: 'locked' }, { status: 'locked' }]
    },
    dqlRows: [{ subject_type: 'activity', subject_reference: 'Điện năng lò hồ quang', data_quality_level: 'L3', overall_score: 3.2 },
      { subject_type: 'activity', subject_reference: 'Gang thỏi mua ngoài', data_quality_level: 'L2', overall_score: 2.4 }],
    dataGaps: []
  };
}

function bc11Sample() {
  const sup = (supplier_reference, name, category, material, spend_percent, production_dependency_percent, single_source, dependent_sku_count,
    [carbon_score, climate_score, dependency_score, weighted_score, priority_band], hazards, carbon) => ({
    supplier_reference, name, country_code: 'VN', tier: 1, category, material, spend_percent, production_dependency_percent, single_source, dependent_sku_count,
    carbon_score, climate_score, dependency_score, weighted_score, priority_band, period_start: '2026-07-01', period_end: '2026-12-31', review_status: 'needs_specialist_review',
    hazards, carbon
  });
  return {
    asOf: '2026-12-04',
    model: { model_reference: 'MH-TRONGYEU', revision: 2, carbon_weight_percent: 40, climate_weight_percent: 30, dependency_weight_percent: 30,
      medium_threshold: 40, high_threshold: 70, normalization_policy: 'min_max_0_100', rationale: 'Ưu tiên carbon vì buyer EU hỏi Scope 3.', approval_status: 'approved' },
    suppliers: [
      sup('NCC-01', 'Dệt Nam Phong', 'Vải', 'Vải cotton dệt kim', 35, 60, true, 18, [82, 64, 88, 78.4, 'high'], ['heat', 'extreme_rainfall'],
        { gross_kg_co2e: 412000, source_kind: 'supplier_specific', data_quality_level: 'L4', data_quality_score: 4.1, has_evidence: true }),
      sup('NCC-02', 'Sợi Hòa Bình', 'Sợi', 'Sợi cotton chải kỹ', 22, 45, false, 12, [70, 48, 55, 58.9, 'medium'], ['drought'],
        { gross_kg_co2e: 286000, source_kind: 'estimated', data_quality_level: 'L2', data_quality_score: 2.4, has_evidence: false }),
      sup('NCC-03', 'Nhuộm Sài Gòn', 'Gia công', 'Nhuộm và hoàn tất vải', 12, 30, true, 9, [58, 81, 52, 63.1, 'medium'], ['heat', 'extreme_rainfall'],
        { gross_kg_co2e: 145000, source_kind: 'proxy', data_quality_level: 'L1', data_quality_score: 1.4, has_evidence: false }),
      sup('NCC-04', 'Bao bì Minh Phát', 'Bao bì', 'Thùng carton', 6, 10, false, 30, [25, 30, 18, 24.4, 'low'], [],
        { gross_kg_co2e: 38000, source_kind: 'supplier_specific', data_quality_level: 'L3', data_quality_score: 3.3, has_evidence: true }),
      sup('NCC-05', 'Phụ liệu Á Châu', 'Phụ liệu', 'Nút, khóa kéo', 5, 8, false, 25, [15, 22, 12, 16.2, 'low'], [], null)
    ],
    requests: [
      { supplier_name: 'Nhuộm Sài Gòn', material_supplied: 'Nhuộm và hoàn tất vải', required_data: ['Điện năng tiêu thụ', 'Lượng hóa chất nhuộm'], deadline: '2026-11-30', status: 'overdue', sent_at: '2026-11-01' },
      { supplier_name: 'Sợi Hòa Bình', material_supplied: 'Sợi cotton chải kỹ', required_data: ['Phát thải trên mỗi tấn sợi'], deadline: '2026-12-20', status: 'waiting', sent_at: '2026-11-20' },
      { supplier_name: 'Dệt Nam Phong', material_supplied: 'Vải cotton dệt kim', required_data: ['Phát thải trên mỗi mét vải'], deadline: '2026-10-31', status: 'received', sent_at: '2026-10-01' },
      { supplier_name: 'Phụ liệu Á Châu', material_supplied: 'Nút, khóa kéo', required_data: ['Danh mục vật liệu'], deadline: '2026-11-15', status: 'received', sent_at: '2026-10-20' }
    ],
    dataGaps: []
  };
}

function bc12Sample(params = {}) {
  const METRIC = {
    heat: ['Số ngày nhiệt độ tối đa trên 35°C', 'ngày/năm'], drought: ['Số ngày khô liên tiếp dài nhất', 'ngày'], extreme_rainfall: ['Lượng mưa ngày lớn nhất', 'mm']
  };
  const a = (hazard_type, metric_value, exposure_rating, vulnerability_rating, priority_band, rating_rationale) => ({
    hazard_type, scenario_kind: 'historical', scenario_reference: 'ERA5-LAND-1995-2024', scenario_name: 'Quan trắc 1995–2024', horizon_start: '1995-01-01', horizon_end: '2024-12-31',
    source_kind: 'ERA5_LAND', dataset_identifier: 'ERA5-Land daily', dataset_version: '2024.1', spatial_resolution: '0,1° (~9 km)', temporal_resolution: 'Ngày', model_name: null,
    hazard_metric: METRIC[hazard_type][0], metric_value, metric_unit: METRIC[hazard_type][1], uncertainty_notes: 'Ô lưới thô, chưa hiệu chỉnh với trạm đo tại chỗ.',
    exposure_rating, vulnerability_rating, priority_band, rating_rationale, screening_status: 'needs_specialist_review'
  });
  const loc = (kind, reference, name, dependencyPct, precision_meters, location_basis, assessments) => ({ kind, reference, name, country_code: 'VN', dependencyPct, precision_meters, location_basis, assessments });
  const locations = [
    loc('facility', 'CS-01', 'Nhà máy may Bình Dương', 70, 50, 'surveyed', [
      a('heat', 62, 5, 4, 'high', 'Xưởng may không có điều hòa, ca đêm ít.'), a('extreme_rainfall', 142, 3, 3, 'medium', 'Có hệ thống thoát nước nhưng sân kho thấp.'),
      a('drought', 38, 2, 2, 'low', 'Dùng nước máy, ít phụ thuộc nước ngầm.')]),
    loc('facility', 'CS-02', 'Kho thành phẩm Long An', 20, 100, 'surveyed', [
      a('extreme_rainfall', 168, 4, 4, 'high', 'Kho nằm vùng trũng, từng ngập năm 2022.'), a('heat', 55, 4, 2, 'medium', 'Hàng thành phẩm ít nhạy với nhiệt.')]),
    loc('supplier', 'NCC-01', 'Dệt Nam Phong — Nhà máy Nam Định', 60, 200, 'supplier_declared', [
      a('heat', 48, 4, 4, 'high', 'Máy dệt chạy liên tục, phòng máy nóng.'), a('extreme_rainfall', 155, 3, 3, 'medium', 'Gần sông, có đê bao.')]),
    loc('supplier', 'NCC-03', 'Nhuộm Sài Gòn — Xưởng Củ Chi', 30, 5000, 'city_centroid', [
      a('drought', 41, 3, 3, 'medium', 'Nhuộm cần nhiều nước.'), a('heat', 58, 3, 3, 'medium', 'Lò hơi làm tăng nhiệt xưởng.')])
  ];
  const subjects = params.subjects || 'all';
  return {
    asOf: '2026-12-04',
    scenarioKind: params.scenarioKind || 'historical',
    locations: locations.filter((l) => subjects === 'all' || (subjects === 'facilities' ? l.kind === 'facility' : l.kind === 'supplier')),
    // Dữ liệu sàng lọc ERA5-Land ô lưới thô, chưa hiệu chỉnh tại chỗ, chưa có chuyên gia duyệt: mức L2.
    dqlRows: [{ subject_type: 'activity', subject_reference: 'Dữ liệu khí hậu ERA5-Land (sàng lọc)', data_quality_level: 'L2', overall_score: 2.4 }],
    dataGaps: []
  };
}

function bc15Sample(params = {}) {
  const period = params.period || '2026-11';
  const START = '2026-10-31T17:00:00.000Z';
  const END = '2026-11-30T17:00:00.000Z';
  const device = (device_reference, point_reference, point_name, extra) => ({
    device_reference, point_reference, point_name, facility_reference: 'CS-01', facility_name: 'Nhà máy may Bình Dương', measurement_type: 'electricity', canonical_unit: 'kWh',
    sampling_interval_seconds: 900, calibration_status: 'current', calibration_due_on: '2027-06-30', registered_at: '2026-03-01T00:00:00.000Z', revoked_at: null,
    is_child: true, packets_received: 0, packets_accepted: 0, health: null, monthly: {}, islands: [], ...extra
  });
  return {
    asOf: '2026-12-04',
    period,
    devices: [
      device('WN-01', 'DT-TONG', 'Đồng hồ tổng xưởng may', { is_child: false, packets_received: 2856, packets_accepted: 2856, monthly: { '2026-11': 182400 },
        islands: [[START, '2026-11-12T02:00:00.000Z'], ['2026-11-12T08:00:00.000Z', END]],
        health: { sensor_status: 'ok', firmware_version: '2.3.1', clock_drift_seconds: 1.2, buffer_depth: 0, fault_codes: [], reported_at: '2026-11-30T16:45:00.000Z' } }),
      device('WN-02', 'DT-MAY', 'Đồng hồ nhánh dây chuyền may', { packets_received: 2736, packets_accepted: 2736, monthly: { '2026-11': 118200 },
        islands: [[START, '2026-11-20T00:00:00.000Z'], ['2026-11-21T12:00:00.000Z', END]],
        health: { sensor_status: 'warning', firmware_version: '2.3.1', clock_drift_seconds: 95, buffer_depth: 12, fault_codes: ['CLOCK_DRIFT'], reported_at: '2026-11-30T16:40:00.000Z' } }),
      device('WN-03', 'DT-KHI', 'Đồng hồ nhánh máy nén khí', { calibration_status: 'expired', calibration_due_on: '2026-10-31', packets_received: 2656, packets_accepted: 2600, monthly: { '2026-11': 51600 },
        islands: [[START, '2026-11-28T09:00:00.000Z']],
        health: { sensor_status: 'ok', firmware_version: '2.2.0', clock_drift_seconds: 3, buffer_depth: 0, fault_codes: [], reported_at: '2026-11-28T08:55:00.000Z' } }),
      device('WN-04', 'DT-DEN', 'Đồng hồ nhánh chiếu sáng', { revoked_at: '2026-11-15T03:00:00.000Z', calibration_status: 'not_applicable', calibration_due_on: null,
        packets_received: 1384, packets_accepted: 1384, monthly: { '2026-11': 4100 }, islands: [[START, '2026-11-15T03:00:00.000Z']],
        health: { sensor_status: 'ok', firmware_version: '2.3.1', clock_drift_seconds: 0.8, buffer_depth: 0, fault_codes: [], reported_at: '2026-11-15T02:50:00.000Z' } })
    ],
    reconciliations: [{ facility_name: 'Nhà máy may Bình Dương', parent_point: 'Đồng hồ tổng xưởng may', period_start: START, period_end: END, unit: 'kWh',
      parent_quantity: 182400, child_quantity: 173900, difference_quantity: 8500, difference_percent: 4.66, tolerance_percent: 3, status: 'outside_tolerance' }],
    invoices: [{ facility_name: 'Nhà máy may Bình Dương', billing_period: '2026-11', kwh: 188900 }],
    updates: [
      { device_reference: 'WN-03', update_kind: 'firmware', target_version: '2.3.1', rollout_stage: 'canary', created_at: '2026-11-05T02:00:00.000Z', reason: 'Sửa lỗi mất kết nối khi mạng yếu' },
      { device_reference: 'WN-02', update_kind: 'configuration', target_version: 'cfg-7', rollout_stage: 'production', created_at: '2026-11-18T02:00:00.000Z', reason: 'Đổi chu kỳ gửi về 15 phút' }
    ],
    dqlRows: [{ subject_type: 'activity', subject_reference: 'Điện năng xưởng may', data_quality_level: 'L2', overall_score: 2.1 }],
    dataGaps: []
  };
}

const BUILDERS = { 'BC-01': bc01Sample, 'BC-02': bc02Sample, 'BC-03': bc03Sample, 'BC-04': bc04Sample, 'BC-05': bc05Sample, 'BC-06': bc06Sample, 'BC-07': bc07Sample, 'BC-08': bc08Sample, 'BC-09': bc09Sample, 'BC-10': bc10Sample, 'BC-11': bc11Sample, 'BC-12': bc12Sample, 'BC-13': bc13Sample, 'BC-14': bc14Sample, 'BC-15': bc15Sample };

function getSampleSource(code, params = {}) {
  const build = BUILDERS[code];
  if (!build) return null;
  return { isSample: true, company: { ...COMPANY }, params: { ...params }, ...build(params) };
}

module.exports = { getSampleSource, SAMPLE_END_MONTH };
