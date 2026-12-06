const { normalizeParams } = require('../../../../src/modules/reports/ai/service');

describe('normalizeParams — wave 2', () => {
  test('BC-03 requires a reporting year and keeps an optional inventory reference', () => {
    expect(normalizeParams('BC-03', {})).toEqual({ error: 'Năm kiểm kê là bắt buộc (2020–2100).' });
    expect(normalizeParams('BC-03', { reportingYear: '2025' })).toEqual({ value: { reportingYear: 2025 } });
    expect(normalizeParams('BC-03', { reportingYear: 2025, inventoryReference: '  GHG-2025 ' })).toEqual({ value: { reportingYear: 2025, inventoryReference: 'GHG-2025' } });
  });
});

describe('normalizeParams — BC-05', () => {
  test('shipment reference optional, transport defaults to yes', () => {
    expect(normalizeParams('BC-05', {})).toEqual({ value: { includeTransport: 'yes' } });
    expect(normalizeParams('BC-05', { shipmentReference: ' LH-2026-118 ', includeTransport: 'no' })).toEqual({ value: { shipmentReference: 'LH-2026-118', includeTransport: 'no' } });
    expect(normalizeParams('BC-05', { includeTransport: 'maybe' })).toEqual({ value: { includeTransport: 'yes' } });
  });
});

describe('normalizeParams — BC-10', () => {
  test('product optional, recipient buyer by default', () => {
    expect(normalizeParams('BC-10', {})).toEqual({ value: { recipient: 'buyer' } });
    expect(normalizeParams('BC-10', { productId: ' p1 ', recipient: 'verifier' })).toEqual({ value: { productId: 'p1', recipient: 'verifier' } });
    expect(normalizeParams('BC-10', { recipient: 'other' })).toEqual({ value: { recipient: 'buyer' } });
  });
});

describe('normalizeParams — wave 3', () => {
  test('BC-07 takes no parameters', () => {
    expect(normalizeParams('BC-07', { anything: 1 })).toEqual({ value: {} });
  });
});

describe('normalizeParams — BC-06', () => {
  test('requires a year', () => {
    expect(normalizeParams('BC-06', {})).toEqual({ error: 'Năm là bắt buộc (2020–2100).' });
    expect(normalizeParams('BC-06', { reportingYear: '2026' })).toEqual({ value: { reportingYear: 2026 } });
  });
});

describe('normalizeParams — BC-13', () => {
  test('optional shipment reference', () => {
    expect(normalizeParams('BC-13', {})).toEqual({ value: {} });
    expect(normalizeParams('BC-13', { shipmentReference: ' LH-1 ' })).toEqual({ value: { shipmentReference: 'LH-1' } });
  });
});

describe('normalizeParams — BC-14', () => {
  test('product optional, market EU by default, assessment date optional', () => {
    expect(normalizeParams('BC-14', {})).toEqual({ value: { market: 'EU' } });
    expect(normalizeParams('BC-14', { productId: ' p1 ', market: 'EU', assessmentDate: '2026-11-20' })).toEqual({ value: { productId: 'p1', market: 'EU', assessmentDate: '2026-11-20' } });
    expect(normalizeParams('BC-14', { assessmentDate: '20/11/2026' })).toEqual({ error: 'Ngày đánh giá không hợp lệ (YYYY-MM-DD).' });
  });
});

describe('normalizeParams — BC-08', () => {
  test('CN code required (4–10 digits, spaces and dots removed); period year or quarter; importer optional', () => {
    expect(normalizeParams('BC-08', {})).toEqual({ error: 'Mã CN là bắt buộc.' });
    expect(normalizeParams('BC-08', { cnCode: '72' })).toEqual({ error: 'Mã CN phải gồm 4–10 chữ số.' });
    expect(normalizeParams('BC-08', { cnCode: '7208 51.00' })).toEqual({ value: { cnCode: '72085100' } });
    expect(normalizeParams('BC-08', { cnCode: '72085100', period: '2026-q2', importerName: ' ACME GmbH ' })).toEqual({ value: { cnCode: '72085100', period: '2026-Q2', importerName: 'ACME GmbH' } });
    expect(normalizeParams('BC-08', { cnCode: '72085100', period: '2026' })).toEqual({ value: { cnCode: '72085100', period: '2026' } });
    expect(normalizeParams('BC-08', { cnCode: '72085100', period: '06/2026' })).toEqual({ error: 'Kỳ không hợp lệ (YYYY hoặc YYYY-Qn).' });
  });
});

describe('normalizeParams — BC-11', () => {
  test('model, period (year or quarter) and supplier group are optional', () => {
    expect(normalizeParams('BC-11', {})).toEqual({ value: {} });
    expect(normalizeParams('BC-11', { modelReference: ' MH-1 ', period: '2026-q4', supplierGroup: ' Vải ' })).toEqual({ value: { modelReference: 'MH-1', period: '2026-Q4', supplierGroup: 'Vải' } });
    expect(normalizeParams('BC-11', { period: '11/2026' })).toEqual({ error: 'Kỳ không hợp lệ (YYYY hoặc YYYY-Qn).' });
  });
});

describe('normalizeParams — BC-12', () => {
  test('scenario kind and subjects default to observed history and all locations', () => {
    expect(normalizeParams('BC-12', {})).toEqual({ value: { scenarioKind: 'historical', subjects: 'all' } });
    expect(normalizeParams('BC-12', { scenarioKind: 'projection', subjects: 'suppliers' })).toEqual({ value: { scenarioKind: 'projection', subjects: 'suppliers' } });
    expect(normalizeParams('BC-12', { scenarioKind: 'ssp585' })).toEqual({ error: 'Loại kịch bản không hợp lệ.' });
    expect(normalizeParams('BC-12', { subjects: 'x' })).toEqual({ error: 'Phạm vi địa điểm không hợp lệ.' });
  });
});

describe('normalizeParams — BC-15', () => {
  test('period required (month or quarter); facility and device optional', () => {
    expect(normalizeParams('BC-15', {})).toEqual({ error: 'Kỳ báo cáo là bắt buộc.' });
    expect(normalizeParams('BC-15', { period: '2026-13' })).toEqual({ error: 'Kỳ báo cáo phải có dạng YYYY-MM (tháng) hoặc YYYY-Q1…Q4 (quý).' });
    expect(normalizeParams('BC-15', { period: '2026-q4', facilityReference: ' CS-01 ', deviceReference: ' WN-02 ' })).toEqual({ value: { period: '2026-Q4', facilityReference: 'CS-01', deviceReference: 'WN-02' } });
  });
});
