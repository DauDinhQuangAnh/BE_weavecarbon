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
