const { summarizeProductChange } = require('../../../src/modules/products/services/auditDiff');

describe('summarizeProductChange', () => {
  const base = {
    id: 'p1', productName: 'Áo thun', productCode: 'TEE-1', status: 'draft', quantity: 50,
    weightPerUnit: 180, transportLegs: [{}], carbonResults: { perProduct: { total: 2.64 } }
  };

  it('lists only the fields that changed', () => {
    const result = summarizeProductChange(base, { ...base, quantity: 80, carbonResults: { perProduct: { total: 2.7 } } });
    expect(result.oldValue).toBe('Số lượng: 50; CO₂e/sp (kg): 2.64');
    expect(result.newValue).toBe('Số lượng: 80; CO₂e/sp (kg): 2.7');
    expect(result.changedFields).toEqual(['quantity', 'co2ePerUnit']);
  });

  it('says nothing changed instead of repeating the product id', () => {
    const result = summarizeProductChange(base, { ...base });
    expect(result.oldValue).toMatch(/^Không đổi/);
    expect(result.newValue).not.toContain('p1');
  });

  it('returns null values when a side is missing', () => {
    expect(summarizeProductChange(null, base)).toEqual({ oldValue: null, newValue: null, changedFields: [] });
  });
});
