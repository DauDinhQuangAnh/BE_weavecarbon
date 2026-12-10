/** Gọi AI để trả lời bộ câu hỏi (bước B5) và chạy Guard có thử lại (bước B6). */
const axios = require('axios');
const { buildPrompt } = require('./prompt');
const { guardAssessment } = require('./guard');
const { sampleAssessment } = require('./sampleAssessment');
const { buildSampleAssessmentEn } = require('./i18n/localize');
const { sha256Hex } = require('./hash');

const DEFAULT_MODEL = 'gemini-3-flash-preview';
// gemini-2.5-flash (bản GA) đứng cuối để vẫn có đánh giá khi các bản preview quá tải (503).
const DEFAULT_FALLBACKS = ['gemini-3.1-flash-lite', 'gemini-2.5-flash'];
const TIMEOUT_MS = 60000;
const MAX_RETRIES = 2;
const BACKOFF_MS = 1200;
// Chỉ bắt đầu vòng sửa (lần 2, 3) khi còn trong ngân sách này, để cả job dưới hạn 15 phút của hàng đợi.
const RETRY_BUDGET_MS = 6 * 60 * 1000;
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'EPIPE']);

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const defaultLog = () => require('../../shared/logger');

class AiUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AiUnavailableError';
    this.code = 'AI_UNAVAILABLE';
  }
}

function modelChain() {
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

function httpStatus(error) {
  return error?.response?.status || null;
}

/** Lỗi tạm thời đáng thử lại: 429, 5xx, hoặc lỗi mạng ngắn (không gồm hết thời gian chờ 60 giây). */
function isTransient(error) {
  const status = httpStatus(error);
  if (status) return status === 429 || status >= 500;
  return TRANSIENT_CODES.has(error?.code);
}

/**
 * Gọi Gemini; trả về { raw, model }. Lỗi tạm thời: chờ BACKOFF_MS rồi thử lại 1 lần, vẫn lỗi thì sang mô hình kế tiếp.
 * Ném AiUnavailableError khi không cấu hình khóa hoặc mọi mô hình đều lỗi.
 */
async function callGemini(prompt, { post = axios.post, sleep = defaultSleep, log = null } = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AiUnavailableError('GEMINI_API_KEY chưa được cấu hình trên máy chủ.');
  const logger = log || defaultLog();
  let lastError = null;
  for (const model of modelChain()) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await post(url, {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
        }, { timeout: TIMEOUT_MS });
        const text = response.data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('');
        return { raw: parseJson(text), model };
      } catch (error) {
        lastError = error;
        const transient = isTransient(error);
        logger.warn({ model, status: httpStatus(error), code: error?.code || null, attempt, transient }, '[ai-reports] Gemini call failed');
        if (!transient || attempt === 2) break;
        await sleep(BACKOFF_MS);
      }
    }
  }
  const status = httpStatus(lastError);
  const reason = isTransient(lastError) ? 'dịch vụ AI đang quá tải hoặc lỗi mạng tạm thời.'
    : lastError instanceof SyntaxError ? 'AI trả về dữ liệu không đọc được.' : 'yêu cầu bị từ chối.';
  throw new AiUnavailableError(`Không gọi được AI${status ? ` (mã ${status})` : ''}: ${reason}`);
}

/** Một lần gọi. provider: 'gemini' | 'sample'. */
async function assess({ definition, dataPack, provider = 'gemini', callModel = callGemini, feedback = [], locale = 'vi' }) {
  const prompt = buildPrompt(definition, dataPack, { feedback, locale });
  const promptSha256 = sha256Hex(prompt);
  if (provider === 'sample') {
    const assessment = locale === 'en' ? buildSampleAssessmentEn(definition, dataPack) : sampleAssessment(definition, dataPack);
    return { assessment, provider: 'sample', model: locale === 'en' ? 'weavecarbon-sample-rules-en-v1' : 'weavecarbon-sample-rules-v1', promptSha256, prompt };
  }
  const { raw, model } = await callModel(prompt);
  return { assessment: raw, provider, model, promptSha256, prompt };
}

/**
 * Gọi AI rồi kiểm tra bằng Guard; câu bị loại được gửi lại tối đa 2 lần kèm lý do.
 * @returns {Promise<{assessment, guard, provider, model, promptSha256, attempts}>}
 */
async function runAssessment({ definition, dataPack, provider = 'gemini', callModel = callGemini, now = Date.now, locale = 'vi' }) {
  let feedback = [];
  let best = null;
  const startedAt = now();
  const maxAttempts = provider === 'sample' ? 1 : MAX_RETRIES + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (attempt > 1 && now() - startedAt > RETRY_BUDGET_MS) break;
    let result;
    try {
      result = await assess({ definition, dataPack, provider, callModel, feedback, locale });
    } catch (error) {
      // Vòng sửa lỗi gặp sự cố (503, mạng...): giữ kết quả tốt nhất đã qua Guard thay vì bỏ PDF.
      if (attempt > 1 && best?.guard?.ok) return best;
      throw error;
    }
    const guard = guardAssessment(definition, dataPack, result.assessment, { locale });
    const current = { assessment: guard.assessment, guard: { removed: guard.removed, removedRatio: guard.removedRatio, ok: guard.ok }, provider: result.provider, model: result.model, promptSha256: result.promptSha256, attempts: attempt };
    if (!best || current.guard.removedRatio < best.guard.removedRatio) best = current;
    if (!guard.removed.length && guard.ok) return current;
    feedback = guard.removed;
  }
  return best;
}

module.exports = { assess, runAssessment, callGemini, modelChain, isTransient, AiUnavailableError };
