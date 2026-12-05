const { buildDataPack } = require('../../../../src/modules/reports/ai/dataPack');
const { buildSnapshot } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');
const { callGemini, runAssessment, AiUnavailableError, modelChain } = require('../../../../src/modules/reports/ai/provider');

const definition = getDefinition('BC-01');
const params = { period: '2026-11' };
const pack = buildDataPack(definition, buildSnapshot('BC-01', getSampleSource('BC-01', params), params));

const okBody = (payload = { answers: [] }) => ({ data: { candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] } });
const httpError = (status) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });
const netError = (code) => Object.assign(new Error(code), { code });
const modelOf = (url) => url.match(/models\/([^:]+):/)[1];

describe('Gemini model chain', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  test('default chain ends with the GA model gemini-2.5-flash', () => {
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
    expect(modelChain()).toEqual(['gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']);
  });

  test('env configuration still wins', () => {
    process.env.GEMINI_MODEL = 'm-primary';
    process.env.GEMINI_FALLBACK_MODELS = 'm-a, m-b';
    expect(modelChain()).toEqual(['m-primary', 'm-a', 'm-b']);
  });
});

describe('callGemini transient errors', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_FALLBACK_MODELS;
  });
  afterEach(() => { process.env = { ...saved }; });

  const deps = (post) => ({ post: jest.fn(post), sleep: jest.fn().mockResolvedValue(), log: { warn: jest.fn() } });

  test('503 twice on a model backs off, retries once, then moves to the next model', async () => {
    const d = deps(async (url) => {
      if (modelOf(url) === 'gemini-3-flash-preview') throw httpError(503);
      return okBody();
    });
    const result = await callGemini('prompt', d);
    expect(result.model).toBe('gemini-3.1-flash-lite');
    expect(d.post.mock.calls.map(([url]) => modelOf(url))).toEqual(['gemini-3-flash-preview', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite']);
    expect(d.sleep).toHaveBeenCalledWith(1200);
    expect(d.log.warn).toHaveBeenCalledWith(expect.objectContaining({ model: 'gemini-3-flash-preview', status: 503 }), expect.any(String));
  });

  test('a single 429 recovers on the same model after backoff', async () => {
    let calls = 0;
    const d = deps(async () => { calls += 1; if (calls === 1) throw httpError(429); return okBody(); });
    const result = await callGemini('prompt', d);
    expect(result.model).toBe('gemini-3-flash-preview');
    expect(d.sleep).toHaveBeenCalledTimes(1);
  });

  test('network resets are transient too', async () => {
    let calls = 0;
    const d = deps(async () => { calls += 1; if (calls === 1) throw netError('ECONNRESET'); return okBody(); });
    await expect(callGemini('prompt', d)).resolves.toMatchObject({ model: 'gemini-3-flash-preview' });
    expect(d.sleep).toHaveBeenCalledWith(1200);
  });

  test('a 400 is not retried on the same model', async () => {
    const d = deps(async (url) => { if (modelOf(url) === 'gemini-3-flash-preview') throw httpError(400); return okBody(); });
    const result = await callGemini('prompt', d);
    expect(result.model).toBe('gemini-3.1-flash-lite');
    expect(d.sleep).not.toHaveBeenCalled();
  });

  test('falls through to gemini-2.5-flash when both previews are overloaded', async () => {
    const d = deps(async (url) => { if (modelOf(url) !== 'gemini-2.5-flash') throw httpError(503); return okBody(); });
    await expect(callGemini('prompt', d)).resolves.toMatchObject({ model: 'gemini-2.5-flash' });
  });

  test('all models down → AiUnavailableError without leaking the key', async () => {
    const d = deps(async () => { throw httpError(503); });
    const error = await callGemini('prompt', d).catch((e) => e);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect(error.message).not.toContain('test-key-not-real');
    expect(JSON.stringify(d.log.warn.mock.calls)).not.toContain('test-key-not-real');
  });
});

describe('runAssessment keeps the best result when a fix-up attempt fails', () => {
  const validAnswer = (id) => ({ question_id: id, conclusion: 'Kết luận ngắn gọn.', evidence: [{ text: 'Xem chỉ số', ref: 'KPI-01' }], actions: [], confidence: 'medium', status: 'watch' });
  const firstPass = { answers: definition.questions.map((q, i) => (i === 0 ? { ...validAnswer(q.id), conclusion: 'Doanh nghiệp đã đạt chuẩn.' } : validAnswer(q.id))) };

  test('attempt 2 throws AiUnavailableError → returns the guarded attempt-1 result (PDF kept)', async () => {
    let call = 0;
    const callModel = jest.fn(async () => {
      call += 1;
      if (call === 1) return { raw: firstPass, model: 'gemini-3-flash-preview' };
      throw new AiUnavailableError('503');
    });
    const result = await runAssessment({ definition, dataPack: pack, callModel });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(result.attempts).toBe(1);
    expect(result.guard.ok).toBe(true);
    expect(result.guard.removed.map((r) => r.questionId)).toEqual(['BC01-Q1']);
  });

  test('a network error on attempt 2 is handled the same way', async () => {
    let call = 0;
    const callModel = async () => { call += 1; if (call === 1) return { raw: firstPass, model: 'm' }; throw netError('ETIMEDOUT'); };
    await expect(runAssessment({ definition, dataPack: pack, callModel })).resolves.toMatchObject({ attempts: 1 });
  });

  test('if the best result is not ok, the failure still propagates', async () => {
    let call = 0;
    const bad = { answers: definition.questions.map((q) => ({ ...validAnswer(q.id), conclusion: 'Đã đạt chuẩn.' })) };
    const callModel = async () => { call += 1; if (call === 1) return { raw: bad, model: 'm' }; throw new AiUnavailableError('503'); };
    await expect(runAssessment({ definition, dataPack: pack, callModel })).rejects.toBeInstanceOf(AiUnavailableError);
  });

  test('no fix-up attempt starts once the time budget is spent', async () => {
    let t = 0;
    const now = () => t;
    const callModel = jest.fn(async () => { t += 7 * 60 * 1000; return { raw: firstPass, model: 'm' }; });
    const result = await runAssessment({ definition, dataPack: pack, callModel, now });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(result.guard.ok).toBe(true);
  });
});
