const { normalizeParams } = require('../../../../src/modules/reports/ai/service');

describe('normalizeParams — wave 2', () => {
  test('BC-03 requires a reporting year and keeps an optional inventory reference', () => {
    expect(normalizeParams('BC-03', {})).toEqual({ error: 'Năm kiểm kê là bắt buộc (2020–2100).' });
    expect(normalizeParams('BC-03', { reportingYear: '2025' })).toEqual({ value: { reportingYear: 2025 } });
    expect(normalizeParams('BC-03', { reportingYear: 2025, inventoryReference: '  GHG-2025 ' })).toEqual({ value: { reportingYear: 2025, inventoryReference: 'GHG-2025' } });
  });
});
