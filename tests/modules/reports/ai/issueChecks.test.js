const { dataChecks, issueChecks, countChecks, dataRowCount, LEVEL_LABEL } = require('../../../../src/modules/reports/ai/issueChecks');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');

const snapshotOf = (code = 'BC-03', params = {}) => buildSnapshot(code, getSampleSource(code, params), params);
const byId = (items) => Object.fromEntries(items.map((item) => [item.id, item]));
const assessment = (overrides = {}) => ({
  summary: [], answers: [{ question_id: 'Q1', confidence: 'high' }, { question_id: 'Q2', confidence: 'medium' }],
  recommendations: [], cannot_answer: [], data_quality_notes: [], ...overrides
});

describe('dataChecks: kiểm tra dữ liệu xác định, không phụ thuộc AI', () => {
  test('BC-03 mẫu: ngưỡng chứng từ/đã duyệt 80%, L3+ 60%, khoảng trống ảnh hưởng Cao', () => {
    const snapshot = snapshotOf();
    const checks = byId(dataChecks(snapshot));
    expect(Object.keys(checks)).toEqual(['scope', 'data', 'evidence', 'verified', 'level', 'gaps']);
    expect(checks.scope.level).toBe('pass');
    expect(checks.data.level).toBe('pass');
    expect(checks.data.detail).toContain(`${dataRowCount(snapshot)} dòng dữ liệu`);
    expect(checks.evidence).toMatchObject({ level: 'pass' });
    expect(checks.evidence.detail).toContain('90%');
    expect(checks.verified.level).toBe('warning');
    expect(checks.verified.detail).toMatch(/62,5%.*80%/);
    expect(checks.level.level).toBe('pass');
    expect(checks.level.detail).toContain('66,7%');
    expect(checks.gaps.level).toBe('warning');
  });

  test('chỉ số chất lượng chưa có thì là INFO, không in null/NaN', () => {
    const snapshot = snapshotOf();
    const q = { ...snapshot.quality, evidencePct: null, verifiedPct: null, l3PlusPct: null, gaps: [] };
    const checks = byId(dataChecks({ ...snapshot, quality: q }));
    for (const id of ['evidence', 'verified', 'level']) {
      expect(checks[id].level).toBe('info');
      expect(checks[id].detail).not.toMatch(/null|NaN|undefined/);
    }
    expect(checks.gaps.level).toBe('pass');
  });

  test('khoảng trống chỉ ở mức thấp hơn Cao là INFO', () => {
    const snapshot = snapshotOf();
    const gaps = snapshot.quality.gaps.filter((g) => g.risk !== 'Cao');
    expect(gaps.length).toBeGreaterThan(0);
    expect(byId(dataChecks({ ...snapshot, quality: { ...snapshot.quality, gaps } })).gaps.level).toBe('info');
  });

  test('không có dòng dữ liệu hoặc thiếu kỳ báo cáo là BLOCKER', () => {
    const snapshot = snapshotOf();
    expect(byId(dataChecks({ ...snapshot, sheets: [] })).data.level).toBe('blocker');
    expect(byId(dataChecks({ ...snapshot, meta: { ...snapshot.meta, periodLabel: '' } })).scope.level).toBe('blocker');
  });
});

describe('issueChecks: 6 kiểm tra dữ liệu + 4 kiểm tra về nhận định AI', () => {
  test('6 dòng đầu trùng khớp dataChecks; đủ 10 dòng', () => {
    const snapshot = snapshotOf();
    const items = issueChecks({ snapshot, assessment: assessment(), status: 'completed', removedAnswers: 0 });
    expect(items).toHaveLength(10);
    expect(items.slice(0, 6)).toEqual(dataChecks(snapshot));
    const checks = byId(items);
    expect(checks.answers.level).toBe('pass');
    expect(checks.guard.level).toBe('pass');
    expect(checks.confidence.level).toBe('pass');
    expect(checks.confidence.detail).toBe('1 cao · 1 trung bình · 0 thấp');
    expect(checks.verification.level).toBe('info');
  });

  test('báo cáo partial: answers là BLOCKER; cannot_answer là WARNING', () => {
    const snapshot = snapshotOf();
    expect(byId(issueChecks({ snapshot, assessment: assessment(), status: 'partial' })).answers.level).toBe('blocker');
    expect(byId(issueChecks({ snapshot, assessment: null, status: 'partial' })).answers.level).toBe('blocker');
    const withGap = issueChecks({ snapshot, assessment: assessment({ cannot_answer: [{ question_id: 'Q3', missing: 'x', how_to_fix: 'y' }] }), status: 'completed' });
    expect(byId(withGap).answers.level).toBe('warning');
  });

  test('Guard loại câu trả lời và độ tin cậy thấp là WARNING', () => {
    const snapshot = snapshotOf();
    const items = byId(issueChecks({
      snapshot, status: 'completed', removedAnswers: 2,
      assessment: assessment({ answers: [{ question_id: 'Q1', confidence: 'low' }] })
    }));
    expect(items.guard.level).toBe('warning');
    expect(items.guard.detail).toContain('2');
    expect(items.confidence.level).toBe('warning');
  });

  test('countChecks đếm theo mức; nhãn mức in hoa', () => {
    const snapshot = snapshotOf();
    const items = issueChecks({ snapshot, assessment: assessment(), status: 'partial', removedAnswers: 1 });
    const counts = countChecks(items);
    expect(counts.pass + counts.warning + counts.blocker + counts.info).toBe(10);
    expect(counts.blocker).toBe(1);
    expect(LEVEL_LABEL).toEqual({ pass: 'PASS', warning: 'WARNING', blocker: 'BLOCKER', info: 'INFO' });
  });
});

describe('issueChecks tiếng Anh', () => {
  const { localizeSnapshot } = require('../../../../src/modules/reports/ai/i18n/localize');
  test('nhãn/chi tiết tiếng Anh; snapshot EN ("High") vẫn đếm đúng khoảng trống ảnh hưởng cao', () => {
    const vi = snapshotOf();
    const en = localizeSnapshot(vi, 'en');
    const viChecks = byId(dataChecks(vi));
    const enChecks = byId(dataChecks(en, { locale: 'en' }));
    expect(enChecks.gaps.level).toBe(viChecks.gaps.level);
    expect(enChecks.gaps.label).toBe('Material data gaps');
    expect(enChecks.verified.detail).toMatch(/62\.5% of figures confirmed or approved, below the 80% threshold\./);
    const all = issueChecks({ snapshot: en, assessment: assessment(), status: 'completed', locale: 'en' });
    expect(all.map((c) => c.level)).toEqual(issueChecks({ snapshot: vi, assessment: assessment(), status: 'completed' }).map((c) => c.level));
    // Chi tiết dòng "scope" chép nguyên đối tượng/kỳ từ snapshot (đã do localizeSnapshot dịch), nên chỉ kiểm phần chữ do issueChecks sinh.
    const own = all.map((c) => (c.id === 'scope' ? c.label : `${c.label} ${c.detail}`)).join(' ');
    expect(own).not.toMatch(/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/);
  });
});

