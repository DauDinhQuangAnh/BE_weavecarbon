const { buildCompanyDataRecommendations } = require('../../src/services/chatService/companyDataRecommendations');

describe('buildCompanyDataRecommendations', () => {
  const products = [
    { sku: 'TEE', materials_co2e: 1.4, production_co2e: 1.2, transport_co2e: 0.06, packaging_co2e: 0, data_confidence_score: 72 },
    { sku: 'POLO', materials_co2e: 1.3, production_co2e: 1.2, transport_co2e: 0, packaging_co2e: 0, data_confidence_score: 74 }
  ];

  it('names the real hotspot stage, its share and the top SKU', () => {
    const [hotspot] = buildCompanyDataRecommendations({ products });
    expect(hotspot.id).toBe('data-hotspot-materials');
    expect(hotspot.description).toContain('Vật liệu chiếm 52%');
    expect(hotspot.description).toContain('TEE');
    expect(hotspot.description).not.toMatch(/thép|xi măng|nhôm/i);
  });

  it('adds data-quality, evidence and inventory items only when the data calls for them', () => {
    const recs = buildCompanyDataRecommendations({ products, unlockedEvidence: 2, totalEvidence: 4, inventoryCount: 0 });
    expect(recs.map((rec) => rec.id)).toEqual(['data-hotspot-materials', 'data-primary-data', 'data-lock-evidence', 'data-ghg-inventory']);
    const clean = buildCompanyDataRecommendations({
      products: products.map((product) => ({ ...product, data_confidence_score: 90 })),
      unlockedEvidence: 0,
      inventoryCount: 1
    });
    expect(clean.map((rec) => rec.id)).toEqual(['data-hotspot-materials']);
  });

  it('returns nothing without data', () => {
    expect(buildCompanyDataRecommendations({ products: [], inventoryCount: 1 })).toEqual([]);
  });
});
