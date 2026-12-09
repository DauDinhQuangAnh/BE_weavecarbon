const { listDefinitions, getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { sha256Hex, canonicalJson } = require('../../../../src/modules/reports/ai/hash');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');

describe('AI report definitions', () => {
  test('exposes the wave-1 and wave-2 reports in catalog order', () => {
    expect(listDefinitions().map((d) => d.code)).toEqual(['BC-01', 'BC-02', 'BC-03', 'BC-04', 'BC-05', 'BC-06', 'BC-07', 'BC-08', 'BC-09', 'BC-10', 'BC-11', 'BC-12', 'BC-13', 'BC-14', 'BC-15']);
  });

  test('question ids follow the spec numbering', () => {
    const ids = (code) => getDefinition(code).questions.map((q) => q.id);
    expect(ids('BC-01')).toEqual(['BC01-Q1', 'BC01-Q2', 'BC01-Q3', 'BC01-Q4', 'BC01-Q5', 'BC01-Q6', 'BC01-Q7']);
    expect(ids('BC-02')).toHaveLength(7);
    expect(ids('BC-04')).toHaveLength(7);
    expect(ids('BC-09')).toEqual(['BC09-Q1', 'BC09-Q2', 'BC09-Q3', 'BC09-Q4', 'BC09-Q5', 'BC09-Q6']);
  });

  test('question texts are copied from the spec cards', () => {
    expect(getDefinition('BC-01').questions[2].text).toBe(
      'Phát thải tăng/giảm là do sản xuất nhiều/ít hơn, hay do dùng năng lượng hiệu quả hơn/kém hơn?'
    );
    expect(getDefinition('BC-02').questions[6].text).toBe('Cần làm gì để kịp hạn nộp?');
    expect(getDefinition('BC-04').questions[4].text).toBe('Đã có thể gửi con số này cho buyer chưa, cần ghi chú gì kèm theo?');
    expect(getDefinition('BC-09').questions[0].text).toBe('Tóm lại, dữ liệu hiện đủ và tốt đến mức nào?');
  });

  test('every definition carries versions, params and forbidden claims', () => {
    for (const d of listDefinitions()) {
      expect(d.version).toBe('1.0.0');
      expect(d.questionSetVersion).toBe('1.0.0');
      expect(Array.isArray(d.params)).toBe(true);
      // BC-07 cố ý không có tham số (phạm vi toàn doanh nghiệp — kế hoạch Đợt 3, quyết định 2).
      if (d.code !== 'BC-07') expect(d.params.length).toBeGreaterThan(0);
      expect(d.never.length).toBeGreaterThan(0);
    }
  });

  test('unknown code returns null', () => {
    expect(getDefinition('BC-99')).toBeNull();
  });
});

describe('hashing', () => {
  test('canonical hash ignores key order', () => {
    expect(sha256Hex({ b: 1, a: { d: 2, c: 3 } })).toBe(sha256Hex({ a: { c: 3, d: 2 }, b: 1 }));
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  test('hash is 64 hex chars and changes with content', () => {
    expect(sha256Hex({ a: 1 })).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256Hex({ a: 1 })).not.toBe(sha256Hex({ a: 2 }));
  });
});

describe('sample sources', () => {
  test.each(['BC-01', 'BC-02', 'BC-03', 'BC-04', 'BC-05', 'BC-06', 'BC-07', 'BC-08', 'BC-09', 'BC-10', 'BC-11', 'BC-12', 'BC-13', 'BC-14', 'BC-15'])('%s sample is flagged as sample data', (code) => {
    const source = getSampleSource(code, {});
    expect(source.isSample).toBe(true);
    expect(source.company.name).toBe('Công ty Dệt May Mẫu (DEMO)');
  });

  test('BC-01 sample covers 13 months of electricity and fuel', () => {
    const s = getSampleSource('BC-01', {});
    const months = new Set(s.electricity.map((r) => r.billing_period));
    expect(months.size).toBe(13);
    expect(s.fuel.length).toBeGreaterThanOrEqual(13);
    expect(new Set(s.electricity.map((r) => r.facility_name)).size).toBe(2);
  });

  test('BC-09 sample has mixed gap statuses', () => {
    const s = getSampleSource('BC-09', {});
    expect(s.dataGaps).toHaveLength(8);
    expect(new Set(s.dataGaps.map((g) => g.current_status)).size).toBeGreaterThanOrEqual(4);
  });
});

describe('publicDefinitions', () => {
  const { publicDefinitions } = require('../../../../src/modules/reports/ai/definitions');
  test('exposes params and question text only', () => {
    const list = publicDefinitions();
    expect(list.map((d) => d.code)).toEqual(['BC-01', 'BC-02', 'BC-03', 'BC-04', 'BC-05', 'BC-06', 'BC-07', 'BC-08', 'BC-09', 'BC-10', 'BC-11', 'BC-12', 'BC-13', 'BC-14', 'BC-15']);
    expect(Object.keys(list[0].questions[0]).sort()).toEqual(['id', 'text']);
    expect(list[0]).not.toHaveProperty('never');
  });

  test('exposes the rollout wave and the empty-choice label of product pickers', () => {
    const byCode = Object.fromEntries(publicDefinitions().map((d) => [d.code, d]));
    expect(['BC-01', 'BC-02', 'BC-04', 'BC-09'].map((c) => byCode[c].wave)).toEqual([1, 1, 1, 1]);
    expect(['BC-03', 'BC-05', 'BC-10'].map((c) => byCode[c].wave)).toEqual([2, 2, 2]);
    expect(byCode['BC-04'].params.find((p) => p.type === 'product').emptyLabel).toBe('Sản phẩm phát thải cao nhất');
    expect(byCode['BC-10'].params.find((p) => p.type === 'product').emptyLabel).toBe('Gói bằng chứng hoàn tất gần nhất');
  });

  test('mỗi báo cáo thuộc đúng một nhóm nghiệp vụ (in trên bìa PDF, trùng nhóm ở FE)', () => {
    const GROUPS = {
      'BC-01': 'Định kỳ', 'BC-07': 'Định kỳ',
      'BC-02': 'Kiểm kê KNK', 'BC-03': 'Kiểm kê KNK', 'BC-06': 'Kiểm kê KNK',
      'BC-04': 'Sản phẩm & lô hàng', 'BC-05': 'Sản phẩm & lô hàng', 'BC-13': 'Sản phẩm & lô hàng',
      'BC-08': 'Thị trường & CBAM', 'BC-14': 'Thị trường & CBAM',
      'BC-11': 'Chuỗi cung ứng', 'BC-12': 'Chuỗi cung ứng',
      'BC-09': 'Đo lường & dữ liệu', 'BC-10': 'Đo lường & dữ liệu', 'BC-15': 'Đo lường & dữ liệu'
    };
    for (const [code, group] of Object.entries(GROUPS)) expect(getDefinition(code).group).toBe(group);
  });
});

