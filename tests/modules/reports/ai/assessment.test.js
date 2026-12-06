const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { buildPrompt } = require('../../../../src/modules/reports/ai/prompt');
const { assess, runAssessment, AiUnavailableError } = require('../../../../src/modules/reports/ai/provider');
const { guardAssessment } = require('../../../../src/modules/reports/ai/guard');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = {
  'BC-01': { period: '2026-11' },
  'BC-02': { reportingYear: 2025 },
  'BC-03': { reportingYear: 2025 },
  'BC-04': { mode: 'single' },
  'BC-05': { includeTransport: 'yes' },
  'BC-06': { reportingYear: 2026 },
  'BC-07': {},
  'BC-09': { purpose: 'general', asOf: '2026-12-04' },
  'BC-10': { recipient: 'buyer' },
  'BC-08': { cnCode: '72085100' },
  'BC-11': {},
  'BC-12': { scenarioKind: 'historical', subjects: 'all' },
  'BC-13': {},
  'BC-14': { market: 'EU' },
  'BC-15': { period: '2026-11' }
};

function packFor(code) {
  const definition = getDefinition(code);
  const snapshot = buildSnapshot(code, getSampleSource(code, PARAMS[code]), PARAMS[code]);
  return { definition, snapshot, pack: buildDataPack(definition, snapshot) };
}

function validAnswer(questionId, overrides = {}) {
  return {
    question_id: questionId, conclusion: 'Kết luận ngắn gọn.', evidence: [{ text: 'Xem chỉ số chính', ref: 'KPI-01' }],
    actions: ['Kiểm tra lại hóa đơn'], confidence: 'medium', status: 'watch', ...overrides
  };
}

function rawFor(definition, overrides = {}) {
  return {
    summary: [{ statement: 'Tóm tắt.', status: 'ok', refs: ['KPI-01'] }],
    answers: definition.questions.map((q) => validAnswer(q.id, overrides[q.id] || {})),
    recommendations: [{ title: 'Bổ sung chứng từ', why: 'Thiếu chứng từ', impact: 'high', effort: 'low', horizon: '30d', refs: ['KPI-01'] }],
    data_quality_notes: [],
    cannot_answer: []
  };
}

describe('buildDataPack', () => {
  test('contains kpis, capped tables, quality and questions without personal fields', () => {
    const { pack, definition } = packFor('BC-09');
    expect(pack.kpis.length).toBeGreaterThan(0);
    expect(pack.questions.map((q) => q.id)).toEqual(definition.questions.map((q) => q.id));
    for (const t of pack.tables) expect(t.rows.length).toBeLessThanOrEqual(50);
    expect(JSON.stringify(pack)).not.toMatch(/"owner"/);
    expect(JSON.stringify(pack)).not.toMatch(/Phòng Kế toán/);
  });
});

describe('buildPrompt', () => {
  test('includes rules, every question and the data pack', () => {
    const { pack, definition } = packFor('BC-01');
    const prompt = buildPrompt(definition, pack);
    expect(prompt).toContain('Chỉ dùng số liệu có trong gói');
    for (const q of definition.questions) expect(prompt).toContain(q.id);
    expect(prompt).toContain('"KPI-01"');
  });

  test('asks for GAP-n refs on recommendations and for the refs backing every number first', () => {
    const { pack, definition } = packFor('BC-08');
    const prompt = buildPrompt(definition, pack);
    expect(prompt).toMatch(/GAP-1/);
    expect(prompt).toMatch(/mã đỡ con số.*đứng đầu/);
    expect(prompt).toMatch(/tiền chất tính theo hệ số gói ngành/);
  });
});

describe('guardAssessment', () => {
  const { pack, definition } = packFor('BC-01');
  const total = pack.kpis.find((k) => k.id === 'KPI-01');

  test('keeps a clean answer that quotes pack numbers in Vietnamese format', () => {
    const value = total.value.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
    const raw = rawFor(definition, { 'BC01-Q1': { conclusion: `Kỳ này phát thải ${value} tCO₂e.` } });
    const result = guardAssessment(definition, pack, raw);
    expect(result.removed).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.assessment.answers[0].conclusion).toContain(value);
  });

  test('removes an answer with a number not in the pack', () => {
    const raw = rawFor(definition, { 'BC01-Q1': { conclusion: 'Phát thải tăng 99,7% so với kỳ trước.' } });
    const result = guardAssessment(definition, pack, raw);
    expect(result.removed).toEqual([{ questionId: 'BC01-Q1', reason: expect.stringContaining('99,7') }]);
    expect(result.assessment.answers.find((a) => a.question_id === 'BC01-Q1').removed).toBe(true);
  });

  test('removes an answer using a banned claim', () => {
    const raw = rawFor(definition, { 'BC01-Q2': { conclusion: 'Doanh nghiệp đã đạt chuẩn quốc tế.' } });
    const result = guardAssessment(definition, pack, raw);
    expect(result.removed[0]).toEqual({ questionId: 'BC01-Q2', reason: expect.stringContaining('đạt chuẩn') });
  });

  test('allows negated wording like "chưa được xác minh" and "chưa chắc chắn"', () => {
    const raw = rawFor(definition, { 'BC01-Q6': { conclusion: 'Số liệu chưa được xác minh độc lập, còn chưa chắc chắn.' } });
    expect(guardAssessment(definition, pack, raw).removed).toEqual([]);
  });

  test('removes an answer citing an unknown ref', () => {
    const raw = rawFor(definition, { 'BC01-Q3': { evidence: [{ text: 'x', ref: 'NOPE-9' }] } });
    expect(guardAssessment(definition, pack, raw).removed[0].questionId).toBe('BC01-Q3');
  });

  test('removes an over-long conclusion', () => {
    const long = Array.from({ length: 30 }, () => 'chữ').join(' ');
    const raw = rawFor(definition, { 'BC01-Q4': { conclusion: long } });
    expect(guardAssessment(definition, pack, raw).removed[0].reason).toMatch(/25 từ/);
  });

  test('more than half removed means not ok', () => {
    const bad = { conclusion: 'Đã đạt chuẩn.' };
    const overrides = Object.fromEntries(definition.questions.slice(0, 4).map((q) => [q.id, bad]));
    const result = guardAssessment(definition, pack, rawFor(definition, overrides));
    expect(result.removedRatio).toBeGreaterThan(0.5);
    expect(result.ok).toBe(false);
  });

  test('missing answers become cannot_answer entries', () => {
    const raw = rawFor(definition);
    raw.answers = raw.answers.slice(1);
    const result = guardAssessment(definition, pack, raw);
    expect(result.assessment.cannot_answer.map((c) => c.question_id)).toContain('BC01-Q1');
  });
});

describe('providers', () => {
  test.each(['BC-01', 'BC-02', 'BC-03', 'BC-04', 'BC-05', 'BC-06', 'BC-07', 'BC-08', 'BC-09', 'BC-10', 'BC-11', 'BC-12', 'BC-13', 'BC-14', 'BC-15'])('sample provider output passes guard for %s', async (code) => {
    const { pack, definition } = packFor(code);
    const result = await assess({ definition, dataPack: pack, provider: 'sample' });
    expect(result.provider).toBe('sample');
    const guard = guardAssessment(definition, pack, result.assessment);
    expect(guard.removed).toEqual([]);
    expect(guard.assessment.answers).toHaveLength(definition.questions.length);
    expect(guard.assessment.summary.length).toBeGreaterThanOrEqual(3);
    // Mỗi kết luận là một câu: bắt đầu bằng chữ hoa.
    const startsUpper = (t) => { const c = [...t][0] || ''; return /\d/.test(c) || (c === c.toLocaleUpperCase('vi') && c !== c.toLocaleLowerCase('vi')); };
    expect(guard.assessment.answers.filter((a) => !startsUpper(a.conclusion)).map((a) => a.conclusion)).toEqual([]);
  });

  test('sample provider lists high-risk gaps first and never repeats an action', async () => {
    const definition = getDefinition('BC-09');
    const params = { purpose: 'mau06', asOf: '2026-12-04' };
    const pack = buildDataPack(definition, buildSnapshot('BC-09', getSampleSource('BC-09', params), params));
    const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
    const last = assessment.answers[assessment.answers.length - 1];
    expect(new Set(last.actions.map((a) => a.split(' — ')[0])).size).toBe(last.actions.length);
    const p01 = packFor('BC-01').pack;
    const q7 = (await assess({ definition: getDefinition('BC-01'), dataPack: p01, provider: 'sample' })).assessment.answers[6];
    expect(q7.actions.join(' ')).toContain('Tải hóa đơn điện bản gốc');
  });

  test('missing API key throws AiUnavailableError', async () => {
    const saved = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const { pack, definition } = packFor('BC-01');
    await expect(assess({ definition, dataPack: pack, provider: 'gemini' })).rejects.toBeInstanceOf(AiUnavailableError);
    if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
  });

  test('runAssessment retries once with guard feedback and returns cleaned result', async () => {
    const { pack, definition } = packFor('BC-01');
    const calls = [];
    const fakeCall = async (prompt) => {
      calls.push(prompt);
      const raw = rawFor(definition, calls.length === 1 ? { 'BC01-Q1': { conclusion: 'Đã đạt chuẩn.' } } : {});
      return { raw, model: 'fake-model' };
    };
    const result = await runAssessment({ definition, dataPack: pack, provider: 'gemini', callModel: fakeCall });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('BC01-Q1');
    expect(result.guard.removed).toEqual([]);
    expect(result.model).toBe('fake-model');
    expect(result.promptSha256).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('sample assessment for a BC-02 case without inventory or plan', () => {
  const definition = getDefinition('BC-02');
  const base = getSampleSource('BC-02', { reportingYear: 2025 });
  const source = { ...base, isSample: false, plan: null, inventory: null, previousInventory: null, filing: null, dqlRows: [], evidence: [] };
  const pack = buildDataPack(definition, buildSnapshot('BC-02', source, { reportingYear: 2025 }));

  test('does not claim coverage, official factors or "nothing urgent"', async () => {
    const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
    const byId = Object.fromEntries(assessment.answers.map((a) => [a.question_id, a]));
    expect(byId['BC02-Q1'].conclusion).not.toMatch(/—/);
    expect(byId['BC02-Q4'].status).not.toBe('ok');
    expect(byId['BC02-Q5'].status).not.toBe('ok');
    expect(byId['BC02-Q5'].conclusion).not.toMatch(/đã bao phủ/);
    expect(byId['BC02-Q7'].status).not.toBe('ok');
    expect(byId['BC02-Q7'].actions.length).toBeGreaterThan(0);
    expect(assessment.summary.every((s) => !/đã bao phủ|chính thức\.$/.test(s.statement))).toBe(true);
  });
});

describe('sample assessment recommendation titles', () => {
  test('two gaps with the same required action get distinct titles (gap name added)', async () => {
    const definition = getDefinition('BC-09');
    const base = getSampleSource('BC-09', PARAMS['BC-09']);
    const dataGaps = base.dataGaps.map((g) => ({ ...g, required_action: 'Tải chứng từ gốc' }));
    const pack = buildDataPack(definition, buildSnapshot('BC-09', { ...base, dataGaps }, PARAMS['BC-09']));
    const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
    const titles = assessment.recommendations.map((r) => r.title);
    expect(titles.length).toBeGreaterThan(1);
    expect(new Set(titles).size).toBe(titles.length);
    expect(titles.every((t) => t.startsWith('Tải chứng từ gốc'))).toBe(true);
  });
});

describe('sample assessment wording and references (wave 2 review)', () => {
  async function sampleFor(code) {
    const { definition, pack } = packFor(code);
    const { assessment } = await assess({ definition, dataPack: pack, provider: 'sample' });
    const byId = Object.fromEntries(assessment.answers.map((a) => [a.question_id, a]));
    return { assessment, byId, pack };
  }
  const refs = (a) => a.evidence.map((e) => e.ref);

  test('summary rows never repeat the same reference', async () => {
    for (const code of Object.keys(PARAMS)) {
      const { assessment } = await sampleFor(code);
      for (const s of assessment.summary) expect(new Set(s.refs).size).toBe(s.refs.length);
    }
  });

  test('the "what to do first" answer names the highest impact actually present', async () => {
    const { byId } = await sampleFor('BC-05');
    expect(byId['BC05-Q6'].conclusion).not.toMatch(/ảnh hưởng cao/);
    expect(byId['BC05-Q6'].conclusion).toMatch(/trung bình/);
    const bc03 = await sampleFor('BC-03');
    expect(bc03.byId['BC03-Q7'].conclusion).toMatch(/ảnh hưởng cao/);
  });

  test('BC-03 Q4: names every counted Scope 3 category, only Scope 3 exclusions, and says whether the exclusion is significant', async () => {
    const { byId } = await sampleFor('BC-03');
    const q4 = byId['BC03-Q4'];
    expect(refs(q4)).toEqual(['SCOPE3-1', 'SCOPE3-2', 'SCOPE3-3', 'SCOPE3-7']);
    expect(q4.evidence.map((e) => e.text).join(' ')).toMatch(/Hàng hóa và dịch vụ mua vào.*Vận chuyển và phân phối đầu vào.*Đi công tác/);
    expect(q4.conclusion).toMatch(/đi lại của nhân viên \(ước tính 1,5%\), dưới ngưỡng 5% nên chưa đáng kể/);
  });

  test('BC-05: KPI refs for every figure quoted, previous lots referenced, figures rounded like the KPI cards', async () => {
    const { byId } = await sampleFor('BC-05');
    expect(refs(byId['BC05-Q1'])).toEqual(['KPI-01', 'KPI-02', 'KPI-03']);
    expect(byId['BC05-Q1'].conclusion).toContain('23,42 tCO₂e');
    expect(byId['BC05-Q1'].conclusion).toContain('5,58 kgCO₂e');
    expect(byId['BC05-Q1'].conclusion).toContain('16,26 kgCO₂e');
    expect(refs(byId['BC05-Q2'])).toEqual(['KPI-04', 'KPI-05', 'VANCHUYEN-2']);
    expect(byId['BC05-Q2'].conclusion).toContain('22,97 tCO₂e');
    expect(refs(byId['BC05-Q4'])).toEqual(['KPI-02', 'SOSANH-2', 'SOSANH-3']);
  });

  test('BC-10: Q4 lists every problem document; Q1 / Q3 "Nên làm" are actions, not requirement names', async () => {
    const { byId, pack } = await sampleFor('BC-10');
    expect(refs(byId['BC10-Q4'])).toEqual(['HESO-1', 'MUCLUC-2', 'MUCLUC-4', 'MUCLUC-6']);
    const requests = pack.tables.find((t) => t.key === 'YEUCAU').rows.map((r) => r.request);
    for (const id of ['BC10-Q1', 'BC10-Q3']) {
      expect(byId[id].actions.length).toBeGreaterThan(0);
      for (const action of byId[id].actions) expect(requests).not.toContain(action);
    }
    expect(byId['BC10-Q1'].actions[0]).toBe('Tạo lại gói bằng chứng từ lần tính PCF mới nhất (lần 3)');
  });
});
