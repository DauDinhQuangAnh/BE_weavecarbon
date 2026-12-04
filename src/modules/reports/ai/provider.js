/** Gọi AI để trả lời bộ câu hỏi (bước B5) và chạy Guard có thử lại (bước B6). */
const axios = require('axios');
const { buildPrompt } = require('./prompt');
const { guardAssessment } = require('./guard');
const { sampleAssessment } = require('./sampleAssessment');
const { sha256Hex } = require('./hash');

const DEFAULT_MODEL = 'gemini-3-flash-preview';
const DEFAULT_FALLBACKS = ['gemini-3.1-flash-lite'];
const TIMEOUT_MS = 60000;
const MAX_RETRIES = 2;

class AiUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AiUnavailableError';
    this.code = 'AI_UNAVAILABLE';
  }
}

function models() {
  const primary = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const fallbacks = process.env.GEMINI_FALLBACK_MODELS
    ? process.env.GEMINI_FALLBACK_MODELS.split(',').map((m) => m.trim()).filter(Boolean)
    : DEFAULT_FALLBACKS;
  return [...new Set([primary, ...fallbacks])];
}

function parseJson(text) {
  const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  return JSON.parse(cleaned);
}

/** Gọi Gemini; trả về { raw, model }. Ném AiUnavailableError khi không cấu hình khóa hoặc mọi mô hình đều lỗi. */
async function callGemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AiUnavailableError('GEMINI_API_KEY chưa được cấu hình trên máy chủ.');
  let lastError = null;
  for (const model of models()) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await axios.post(url, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
      }, { timeout: TIMEOUT_MS });
      const text = response.data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('');
      return { raw: parseJson(text), model };
    } catch (error) {
      lastError = error;
    }
  }
  throw new AiUnavailableError(`Không gọi được AI: ${lastError?.message || 'lỗi không rõ'}`);
}

/** Một lần gọi. provider: 'gemini' | 'sample'. */
async function assess({ definition, dataPack, provider = 'gemini', callModel = callGemini, feedback = [] }) {
  const prompt = buildPrompt(definition, dataPack, { feedback });
  const promptSha256 = sha256Hex(prompt);
  if (provider === 'sample') {
    return { assessment: sampleAssessment(definition, dataPack), provider: 'sample', model: 'weavecarbon-sample-rules-v1', promptSha256, prompt };
  }
  const { raw, model } = await callModel(prompt);
  return { assessment: raw, provider, model, promptSha256, prompt };
}

/**
 * Gọi AI rồi kiểm tra bằng Guard; câu bị loại được gửi lại tối đa 2 lần kèm lý do.
 * @returns {Promise<{assessment, guard, provider, model, promptSha256, attempts}>}
 */
async function runAssessment({ definition, dataPack, provider = 'gemini', callModel = callGemini }) {
  let feedback = [];
  let best = null;
  const maxAttempts = provider === 'sample' ? 1 : MAX_RETRIES + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await assess({ definition, dataPack, provider, callModel, feedback });
    const guard = guardAssessment(definition, dataPack, result.assessment);
    const current = { assessment: guard.assessment, guard: { removed: guard.removed, removedRatio: guard.removedRatio, ok: guard.ok }, provider: result.provider, model: result.model, promptSha256: result.promptSha256, attempts: attempt };
    if (!best || current.guard.removedRatio < best.guard.removedRatio) best = current;
    if (!guard.removed.length && guard.ok) return current;
    feedback = guard.removed;
  }
  return best;
}

module.exports = { assess, runAssessment, callGemini, AiUnavailableError };
