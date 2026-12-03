const axios = require('axios');
const {
  analyzeEvidenceFile,
  normalizeGeminiParsedPayload,
  isUsableAiExtraction
} = require('../../src/modules/evidence/aiExtractor');
const {
  summarizeCompanyChatData,
  isCompanyDataQuestion,
  buildDeterministicCompanyAnswer
} = require('../../src/services/chatService/companyChatContext');
const domesticComplianceService = require('../../src/services/domesticComplianceService');

jest.mock('axios');
jest.mock('../../src/config/database', () => ({
  query: jest.fn(),
  connect: jest.fn(),
  end: jest.fn()
}));

describe('Retest fixes: AI Extractor, Domestic Compliance auto-link, and Weavey live context', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('normalizeGeminiParsedPayload unwraps multi-item JSON arrays into a single object with line_items', () => {
    const merged = normalizeGeminiParsedPayload([
      {
        detected_kind: 'fuel_receipt',
        document_title: 'Hóa đơn Diesel & LPG',
        supplier_name: 'Petrolimex',
        fuel_type: 'diesel',
        fuel_liters: 1200,
        confidence: 0.92
      },
      {
        detected_kind: 'fuel_receipt',
        fuel_type: 'lpg',
        fuel_liters: 2000
      }
    ]);

    expect(merged).not.toBeNull();
    expect(Array.isArray(merged)).toBe(false);
    expect(merged.detected_kind).toBe('fuel_receipt');
    expect(merged.fuel_liters).toBe(1200);
    expect(merged.line_items).toHaveLength(2);
    expect(merged.line_items[0].quantity).toBe(1200);
    expect(merged.line_items[1].quantity).toBe(2000);
  });

  test('isUsableAiExtraction rejects empty/undefined kind payloads so fallback recovers', () => {
    expect(isUsableAiExtraction({})).toBe(false);
    expect(isUsableAiExtraction({ confidence: 0 })).toBe(false);
    expect(isUsableAiExtraction({ detected_kind: 'fuel_receipt', fuel_liters: 1200, confidence: 0.9 })).toBe(true);
  });

  test('analyzeEvidenceFile extracts multi-fuel Diesel + LPG receipt even when title has OCR typo', async () => {
    axios.post.mockRejectedValue(new Error('Network offline in unit test'));
    const text = [
      'HOA DON NHAN LIEN & NHIEU LIEU CONG NGHIEP - 12/2026',
      'Nha cung cap: Cong ty Xang dau Khu vuc II (Petrolimex)',
      'Khach hang: Cong ty TNHH Det May Xanh Viet Nam - Nha may Binh Duong (FAC-BD-01)',
      'Ky cung cap: 01/12/2026 - 31/12/2026',
      '1. Dau Diesel (DO 0.05S) cho may phat dien & xe noi bo: 1,200 lit',
      '2. Khi hoa long (LPG / Natural Gas) cho lo hoi nhuom: 2,000 kg',
      'Tong gia tri hoa don: 84,500,000 VND | Chung tu so: HD-PLX-202612-089'
    ].join('\n');

    const result = await analyzeEvidenceFile({
      buffer: Buffer.from(text, 'utf8'),
      mimeType: 'text/plain',
      filename: 'fuel_diesel_gas_dec2026.pdf'
    });

    expect(result.detected_kind).toBe('fuel_receipt');
    expect(result.fuel_type).toBe('diesel');
    expect(result.fuel_liters).toBe(1200);
    expect(result.period_start).toBe('2026-12-01');
    expect(result.period_end).toBe('2026-12-31');
    expect(result.total_amount).toBe(84500000);
    expect(result.invoice_number).toBe('HD-PLX-202612-089');
    expect(Array.isArray(result.line_items)).toBe(true);
    expect(result.line_items).toHaveLength(2);
    expect(result.line_items[1]).toMatchObject({ item_type: 'lpg', quantity: 2000, unit: 'kg' });
  });

  test('analyzeEvidenceFile extracts multi-facility EVN line_items alongside total kWh', async () => {
    axios.post.mockRejectedValue(new Error('Network offline in unit test'));
    const text = [
      'HOA DON TIEN DIEN (EVN) - KY 12/2026',
      'Don vi phat hanh: Tong Cong ty Dien luc Mien Nam (EVN SPC)',
      'Ky hoa don: 01/12/2026 - 31/12/2026',
      'Co so 1 - Nha may Det Nhuom Binh Duong (FAC-BD-01): 45,000 kWh',
      'Co so 2 - Xuong May Dong Nai (FAC-DN-01): 15,000 kWh',
      'Tong dien nang tieu thu: 60,000 kWh'
    ].join('\n');

    const result = await analyzeEvidenceFile({
      buffer: Buffer.from(text, 'utf8'),
      mimeType: 'text/plain',
      filename: 'evn_electricity_dec2026.pdf'
    });

    expect(result.detected_kind).toBe('electricity_bill');
    expect(result.kwh_total).toBe(60000);
    expect(result.line_items).toHaveLength(2);
    expect(result.line_items[0].quantity).toBe(45000);
    expect(result.line_items[1].quantity).toBe(15000);
  });

  test('companyChatContext detects facility emissions question and answers with exact live DB totals', () => {
    const summary = summarizeCompanyChatData({
      companyName: 'Công ty TNHH Dệt May Xanh Việt Nam',
      facilities: [
        { facility_reference: 'FAC-BD-01', name: 'Nhà máy Dệt Nhuộm Bình Dương' },
        { facility_reference: 'FAC-DN-01', name: 'Xưởng May & Đóng gói Đồng Nai' }
      ],
      latestInventory: {
        inventory_reference: 'INV-2026-12',
        revision: 2,
        reporting_period_start: '2026-12-01',
        reporting_period_end: '2026-12-31',
        result_snapshot: {
          totals: {
            scope1KgCo2e: 9101.8,
            scope2LocationBasedKgCo2e: 39552,
            grossScope1AndLocationScope2KgCo2e: 48653.8
          }
        },
        activity_snapshot: [
          { facilityReference: 'FAC-BD-01', scope: 'scope2', category: 'purchased_electricity', activityValue: 45000, activityUnit: 'kWh', calculatedCo2eKg: 29664 },
          { facilityReference: 'FAC-BD-01', scope: 'scope1', category: 'stationary_combustion', activityValue: 2000, activityUnit: 'kg', calculatedCo2eKg: 5878 },
          { facilityReference: 'FAC-BD-01', scope: 'scope1', category: 'stationary_combustion', activityValue: 1200, activityUnit: 'L', calculatedCo2eKg: 3223.8 },
          { facilityReference: 'FAC-BD-01', scope: 'scope3', category: 'purchased_goods_and_services', activityValue: 2500, activityUnit: 'kg', calculatedCo2eKg: 5500 },
          { facilityReference: 'FAC-DN-01', scope: 'scope2', category: 'purchased_electricity', activityValue: 15000, activityUnit: 'kWh', calculatedCo2eKg: 9888 }
        ]
      },
      productStats: { totalProducts: 50, exportProducts: 39, domesticProducts: 11 }
    });

    const q = 'Tổng phát thải tháng 12 của Nhà máy Bình Dương là bao nhiêu và nguồn nào lớn nhất?';
    expect(isCompanyDataQuestion(q, summary)).toBe(true);
    expect(isCompanyDataQuestion('CBAM áp dụng cho ngành nào?', summary)).toBe(false);

    const answer = buildDeterministicCompanyAnswer(q, summary);
    expect(answer).toContain('Nhà máy Dệt Nhuộm Bình Dương');
    expect(answer).toContain('44,27');
    expect(answer).toContain('Điện lưới mua ngoài');
    expect(answer).toContain('29,66');
  });

  test('domesticComplianceService auto-links approved company-level domestic filings during publish validation', async () => {
    const linkSpy = jest.spyOn(domesticComplianceService, 'linkDocumentToProducts').mockResolvedValue({
      linkedCount: 1,
      skippedCount: 0
    });
    const ensureSpy = jest.spyOn(domesticComplianceService, 'ensureProductComplianceDocumentsTable').mockResolvedValue();
    const resolveMarketSpy = jest.spyOn(domesticComplianceService, 'resolveCompanyDomesticMarketCode').mockResolvedValue('VN');
    const listReqSpy = jest.spyOn(domesticComplianceService, 'listRequiredDocuments').mockResolvedValue([
      { code: 'eia', name: 'EIA' }
    ]);
    const placeholdersSpy = jest.spyOn(domesticComplianceService, 'ensureRequiredDocumentPlaceholders').mockResolvedValue();

    const fakeClient = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ id: 'prod-1', sku: 'SKU-TEE-01', name: 'Tee' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'doc-1', document_code: 'eia', document_name: 'EIA', status: 'approved', storage_key: 'compliance/eia.pdf' }] })
        .mockResolvedValueOnce({ rows: [] }) // no pre-existing product_compliance_documents row
    };

    try {
      const result = await domesticComplianceService.validateProductsForDomesticPublish(fakeClient, 'comp-1', ['prod-1']);
      expect(result.success).toBe(true);
      expect(result.missingByProduct).toHaveLength(0);
      expect(linkSpy).toHaveBeenCalledWith(fakeClient, expect.objectContaining({
        companyId: 'comp-1',
        marketCode: 'VN',
        complianceDocumentId: 'doc-1',
        productIds: ['prod-1'],
        source: 'batch_publish'
      }));
    } finally {
      linkSpy.mockRestore();
      ensureSpy.mockRestore();
      resolveMarketSpy.mockRestore();
      listReqSpy.mockRestore();
      placeholdersSpy.mockRestore();
    }
  });

  test('reports pdfService resolves BeVietnamPro font files from src/assets/fonts and generates valid PDF', async () => {
    const pdfService = require('../../src/modules/reports/pdfService');
    const mockClient = {
      query: jest.fn().mockImplementation(async (sql) => {
        if (String(sql).toUpperCase().includes('COUNT(')) {
          return { rows: [{ count: '0' }] };
        }
        return { rows: [] };
      }),
      release: jest.fn()
    };
    const mockDb = {
      connect: jest.fn().mockResolvedValue(mockClient)
    };
    const { buffer } = await pdfService.generatePdf('compliance', 'comp-1', mockDb);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.slice(0, 5).toString('latin1')).toBe('%PDF-');
  });

  test('batchesService builds defensible shipment legs from product assessment snapshot when batch addresses are null', () => {
    const batchesService = require('../../src/modules/assessments/batchesService');
    const origin = batchesService._extractAddressFromSnapshot({ country: 'Vietnam', city: 'Bình Dương' });
    const dest = batchesService._extractAddressFromSnapshot({ country: 'Germany', city: 'Hamburg' });
    const legs = batchesService._buildSnapshotShipmentLegs(
      [{ mode: 'sea', estimatedDistance: 18000, emissionFactor: 0.01612 }],
      origin,
      dest,
      750
    );
    expect(origin).toMatchObject({ country: 'Vietnam', city: 'Bình Dương' });
    expect(dest).toMatchObject({ country: 'Germany', city: 'Hamburg' });
    expect(legs).toHaveLength(1);
    expect(legs[0].transport_mode).toBe('sea');
    expect(legs[0].distance_km).toBe(18000);
    expect(legs[0].co2e).toBeCloseTo(217.62, 1);
  });
});
