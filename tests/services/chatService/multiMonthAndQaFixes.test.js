jest.mock('../../../src/config/database', () => ({
  query: jest.fn(),
  connect: jest.fn()
}));
jest.mock('../../../src/config/schemaCapabilities', () => ({
  hasSchemaCapability: jest.fn(() => true),
  assertSchemaCapability: jest.fn()
}));

const pool = require('../../../src/config/database');
const {
  summarizeCompanyChatData,
  isCompanyDataQuestion,
  buildDeterministicCompanyAnswer
} = require('../../../src/services/chatService/companyChatContext');
const { EvidenceService } = require('../../../src/modules/evidence/service');
const accountService = require('../../../src/services/accountService');

describe('Multi-month Weavey AI comparison + QA v3 BE fixes', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('summarizeCompanyChatData builds inventoryHistory and periodComparison across 2 months', () => {
    const facilities = [
      { facility_reference: 'FAC-BD-01', name: 'Nhà máy Dệt Nhuộm Bình Dương' },
      { facility_reference: 'FAC-DN-01', name: 'Xưởng May & Đóng gói Đồng Nai' }
    ];
    const jan2027 = {
      inventory_reference: 'INV-2027-01',
      revision: 1,
      reporting_period_start: '2027-01-01',
      reporting_period_end: '2027-01-31',
      result_snapshot: {
        totals: {
          scope1KgCo2e: 7964.075,
          scope2LocationBasedKgCo2e: 34805.76,
          grossScope1AndLocationScope2KgCo2e: 42769.835
        }
      },
      activity_snapshot: [
        { facilityReference: 'FAC-BD-01', scope: 'scope2', category: 'purchased_electricity', activityValue: 39600, activityUnit: 'kWh', calculatedCo2eKg: 26104.32 },
        { facilityReference: 'FAC-BD-01', scope: 'scope1', category: 'stationary_combustion', activityValue: 1050, activityUnit: 'L', calculatedCo2eKg: 2822.4 },
        { facilityReference: 'FAC-BD-01', scope: 'scope1', category: 'stationary_combustion', activityValue: 1750, activityUnit: 'kg', calculatedCo2eKg: 5141.675 },
        { facilityReference: 'FAC-BD-01', scope: 'scope3', category: 'purchased_goods_and_services', activityValue: 2200, activityUnit: 'kg', calculatedCo2eKg: 4840 },
        { facilityReference: 'FAC-DN-01', scope: 'scope2', category: 'purchased_electricity', activityValue: 13200, activityUnit: 'kWh', calculatedCo2eKg: 8701.44 }
      ]
    };
    const dec2026 = {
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
        { facilityReference: 'FAC-BD-01', scope: 'scope1', category: 'stationary_combustion', activityValue: 1200, activityUnit: 'L', calculatedCo2eKg: 3225.6 },
        { facilityReference: 'FAC-BD-01', scope: 'scope1', category: 'stationary_combustion', activityValue: 2000, activityUnit: 'kg', calculatedCo2eKg: 5876.2 },
        { facilityReference: 'FAC-BD-01', scope: 'scope3', category: 'purchased_goods_and_services', activityValue: 2500, activityUnit: 'kg', calculatedCo2eKg: 5500 },
        { facilityReference: 'FAC-DN-01', scope: 'scope2', category: 'purchased_electricity', activityValue: 15000, activityUnit: 'kWh', calculatedCo2eKg: 9888 }
      ]
    };

    const summary = summarizeCompanyChatData({
      companyName: 'Công ty TNHH Dệt May Xanh Việt Nam',
      facilities,
      inventories: [jan2027, dec2026],
      productStats: { totalProducts: 50, exportProducts: 39, domesticProducts: 11 }
    });

    expect(summary.inventoryHistory).toHaveLength(2);
    expect(summary.periodComparison).not.toBeNull();
    expect(summary.periodComparison.grossScope1And2.currentTonnes).toBe(42.77);
    expect(summary.periodComparison.grossScope1And2.previousTonnes).toBe(48.65);
    expect(summary.periodComparison.grossScope1And2.deltaPct).toBe(-12.1);

    const query = 'So sánh tổng phát thải tháng 1/2027 và tháng 12/2026 của công ty, Nhà máy Bình Dương thay đổi ra sao?';
    expect(isCompanyDataQuestion(query, summary)).toBe(true);

    const answer = buildDeterministicCompanyAnswer(query, summary);
    expect(answer).toContain('INV-2027-01');
    expect(answer).toContain('INV-2026-12');
    expect(answer).toContain('42,77');
    expect(answer).toContain('48,65');
    expect(answer).toContain('-12.1%');
    expect(answer).toContain('FAC-BD-01');
    expect(answer).toContain('38,91');
    expect(answer).toContain('44,27');
  });

  test('EvidenceService.getEvidenceFields formats line_items cleanly without [object Object]', async () => {
    const repository = {
      getExtractedJson: jest.fn().mockResolvedValue({
        extracted_json: {
          kwh_total: 52800,
          line_items: [
            { facility_name: 'FAC-BD-01', item_type: 'electricity', quantity: 39600, unit: 'kWh' },
            { facility_name: 'FAC-DN-01', item_type: 'electricity', quantity: 13200, unit: 'kWh' }
          ]
        },
        warnings: []
      }),
      getLinkedInvoiceFigures: jest.fn().mockResolvedValue({})
    };

    const service = new EvidenceService({ repository });
    const fields = await service.getEvidenceFields('company-1', 'evidence-1');
    const lineItemsField = fields.find((f) => f.id === 'line_items');

    expect(lineItemsField).toBeDefined();
    expect(lineItemsField.ai_value).not.toContain('[object Object]');
    expect(lineItemsField.ai_value).toContain('FAC-BD-01');
    expect(lineItemsField.ai_value).toContain('39,600 kWh');
    expect(lineItemsField.ai_value).toContain('FAC-DN-01');
    expect(lineItemsField.ai_value).toContain('13,200 kWh');
  });

  test('AccountService.getAccountInfo falls back to users table when profiles row is missing', async () => {
    const mockClient = {
      query: jest.fn()
        // profiles query -> empty
        .mockResolvedValueOnce({ rows: [] })
        // users fallback query -> viewer row
        .mockResolvedValueOnce({
          rows: [{
            user_id: '84f50e7d-4b3c-4b3c-b2fe-0cb9acb726e9',
            email: 'sim.viewer.01@weavecarbon.com',
            full_name: 'Trần Thanh Hà (Viewer)',
            company_id: null,
            created_at: '2026-12-03T12:00:00.000Z'
          }]
        })
        // user_roles query
        .mockResolvedValueOnce({ rows: [{ roles: ['b2b'] }] })
        // company_members + companies query
        .mockResolvedValueOnce({
          rows: [{
            company_id: '75f3267e-5f2d-446d-81e1-8a913f1ee303',
            company_role: 'viewer',
            member_status: 'active',
            id: '75f3267e-5f2d-446d-81e1-8a913f1ee303',
            name: 'Công ty TNHH Dệt May Xanh Việt Nam',
            business_type: 'factory',
            current_plan: 'export',
            domestic_market: 'vn',
            target_markets: ['eu', 'us'],
            address: 'Bình Dương',
            tax_id: '3701234567',
            phone: '0274123456',
            created_at: '2026-12-02T12:00:00.000Z'
          }]
        }),
      release: jest.fn()
    };
    pool.connect.mockResolvedValue(mockClient);

    const info = await accountService.getAccountInfo('84f50e7d-4b3c-4b3c-b2fe-0cb9acb726e9');
    expect(info.profile.email).toBe('sim.viewer.01@weavecarbon.com');
    expect(info.company.name).toBe('Công ty TNHH Dệt May Xanh Việt Nam');
    expect(info.company_membership.role).toBe('viewer');
    expect(mockClient.release).toHaveBeenCalled();
  });
});
