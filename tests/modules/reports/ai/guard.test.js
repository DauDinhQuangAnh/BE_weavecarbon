const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { guardAssessment, expandRefs, BANNED_PHRASES } = require('../../../../src/modules/reports/ai/guard');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const definition = getDefinition('BC-01');
const params = { period: '2026-11' };
const pack = buildDataPack(definition, buildSnapshot('BC-01', getSampleSource('BC-01', params), params));
const nguon = pack.tables.find((t) => t.key === 'NGUON');

function answer(id, ref) {
  return { question_id: id, conclusion: 'Kết luận ngắn gọn.', evidence: [{ text: 'Xem dòng số liệu', ref }], actions: [], confidence: 'medium', status: 'watch' };
}

function run(refByQuestion, extra = {}) {
  const answers = definition.questions.map((q) => answer(q.id, refByQuestion[q.id] || 'KPI-01'));
  return guardAssessment(definition, pack, { summary: [], recommendations: [], data_quality_notes: [], cannot_answer: [], answers, ...extra });
}

const byId = (result, id) => result.assessment.answers.find((a) => a.question_id === id);

describe('expandRefs', () => {
  test('splits on comma/semicolon, trims, uppercases and drops empties', () => {
    expect(expandRefs(['nguon-1, NGUON-2', ' quality ', 'KPI-01;;kpi-02', '', null])).toEqual(['NGUON-1', 'NGUON-2', 'QUALITY', 'KPI-01', 'KPI-02']);
  });
});

describe('guard refs (production feedback BC-01)', () => {
  test('sample table has at least two rows to cite', () => {
    expect(nguon.rows.length).toBeGreaterThanOrEqual(2);
  });

  test('accepts lowercase "quality" and stores it as QUALITY', () => {
    const result = run({ 'BC01-Q6': 'quality' });
    expect(result.removed).toEqual([]);
    expect(byId(result, 'BC01-Q6').evidence[0].ref).toBe('QUALITY');
  });

  test('accepts lowercase "context"', () => {
    expect(run({ 'BC01-Q6': 'context' }).removed).toEqual([]);
  });

  test('accepts two valid row refs joined by a comma and stores them cleanly', () => {
    const joined = `${nguon.rows[0].ref.toLowerCase()},  ${nguon.rows[1].ref}`;
    const result = run({ 'BC01-Q2': joined });
    expect(result.removed).toEqual([]);
    expect(byId(result, 'BC01-Q2').evidence[0].ref).toBe(`${nguon.rows[0].ref}, ${nguon.rows[1].ref}`);
  });

  test('still removes the answer when any joined ref is fabricated', () => {
    const result = run({ 'BC01-Q2': `${nguon.rows[0].ref}, FAKE-99` });
    expect(result.removed).toEqual([{ questionId: 'BC01-Q2', reason: 'mã tham chiếu không tồn tại: FAKE-99' }]);
    expect(byId(result, 'BC01-Q2').removed).toBe(true);
  });

  test('summary and recommendations keep joined/lowercase refs, normalized; fabricated ones are dropped', () => {
    const result = run({}, {
      summary: [
        { statement: 'Ý một.', status: 'watch', refs: [`${nguon.rows[0].ref}, ${nguon.rows[1].ref}`] },
        { statement: 'Ý hai.', status: 'ok', refs: ['quality'] },
        { statement: 'Ý bịa.', status: 'ok', refs: ['KPI-01, FAKE-99'] }
      ],
      recommendations: [{ title: 'Bổ sung chứng từ', why: 'Thiếu chứng từ.', impact: 'high', effort: 'low', horizon: '30d', refs: ['kpi-01; quality'] }]
    });
    expect(result.assessment.summary.map((s) => s.refs)).toEqual([[nguon.rows[0].ref, nguon.rows[1].ref], ['QUALITY']]);
    expect(result.assessment.recommendations[0].refs).toEqual(['KPI-01', 'QUALITY']);
  });

  test('banned phrases and unknown numbers are still enforced', () => {
    expect(BANNED_PHRASES).toEqual(expect.arrayContaining(['đạt chuẩn', 'net zero', 'chắc chắn', 'đảm bảo']));
    const answers = definition.questions.map((q) => answer(q.id, 'quality'));
    answers[0].conclusion = 'Doanh nghiệp đã đạt chuẩn.';
    answers[1].conclusion = 'Phát thải là 987654,32 tCO₂e.';
    const result = guardAssessment(definition, pack, { answers });
    expect(result.removed.map((r) => r.questionId)).toEqual(['BC01-Q1', 'BC01-Q2']);
  });
});

describe('prompt rule 2 (refs)', () => {
  const { buildPrompt } = require('../../../../src/modules/reports/ai/prompt');
  const text = buildPrompt(definition, pack);
  test('asks for exactly one ref per evidence item', () => {
    expect(text).toMatch(/đúng 1 mã ref/);
    expect(text).toMatch(/tạo 2 mục evidence riêng/);
  });
  test('lists QUALITY and CONTEXT as valid special refs', () => {
    expect(text).toMatch(/QUALITY[^\n]*chất lượng dữ liệu/);
    expect(text).toMatch(/CONTEXT[^\n]*phạm vi/);
  });
});
