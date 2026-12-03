const axios = require('axios');
const chatService = require('../shared/rag');
const logger = require('../shared/logger');
const { createConcurrencyLimiter } = require('../shared/concurrencyLimiter');
const {
  VALID_KINDS,
  KIND_DISPLAY_NAMES,
  EXPECTED_FIELDS_CONFIG,
  PROMPT_TEMPLATE
} = require('./aiExtractor/constantsAndPrompts');
const {
  sanitizeExtractionContext,
  buildContextPrompt,
  pickContextFields,
  evaluateContextCompleteness,
  normalizeConfidence,
  normalizeKind,
  extractJsonFromText,
  normalizeIsoDate,
  normalizeBillingPeriod,
  toNumberOrNull,
  validateElectricityFigures,
  computeCarbonMetrics,
  evaluateExtractionCompleteness
} = require('./aiExtractor/validatorsAndMetrics');
const {
  extractTextFromBuffer,
  parseDeepSemanticDocument
} = require('./aiExtractor/semanticParser');

const aiExtractionLimiter = createConcurrencyLimiter({
  name: 'ai-extraction',
  maxConcurrent: 6,
  maxQueue: 24,
  queueTimeoutMs: 45000
});

const DEFAULT_GEMINI_MODEL = 'gemini-3-flash-preview';
const DEFAULT_GEMINI_FALLBACK_MODELS = ['gemini-3.1-flash-lite'];

function resolveGeminiApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  return process.env.NODE_ENV === 'test' ? 'test-mock-gemini-key' : null;
}

function resolveGeminiModels() {
  const primary = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
  const fallbacks = process.env.GEMINI_FALLBACK_MODELS
    ? process.env.GEMINI_FALLBACK_MODELS.split(',').map((m) => m.trim()).filter(Boolean)
    : DEFAULT_GEMINI_FALLBACK_MODELS;
  return [...new Set([primary, ...fallbacks])];
}

function normalizeGeminiParsedPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;

  if (Array.isArray(parsed)) {
    const objectItems = parsed.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
    if (objectItems.length === 0) return null;
    const primary = { ...objectItems[0] };
    const mergedLineItems = [];
    for (const item of objectItems) {
      if (Array.isArray(item.line_items)) {
        mergedLineItems.push(...item.line_items);
      } else {
        const qty = toNumberOrNull(item.kwh_total ?? item.fuel_liters ?? item.total_weight_kg ?? item.gross_weight_kg);
        if (qty != null) {
          mergedLineItems.push({
            facility_name: item.facility_name || null,
            item_type: item.fuel_type || (item.kwh_total != null ? 'electricity' : item.detected_kind || 'other'),
            quantity: qty,
            unit: item.kwh_total != null ? 'kWh' : item.fuel_type === 'lpg' ? 'kg' : item.fuel_liters != null ? 'L' : 'kg',
            description: item.document_title || item.summary || item.fuel_type || 'item'
          });
        }
      }
    }
    if (mergedLineItems.length > 0) {
      primary.line_items = mergedLineItems;
    }
    if (primary.detected_kind === 'electricity_bill' && primary.kwh_total == null) {
      const totalKwh = objectItems.reduce((sum, item) => sum + (toNumberOrNull(item.kwh_total) || 0), 0);
      if (totalKwh > 0) primary.kwh_total = totalKwh;
    }
    return primary;
  }

  // Unwrap single-level wrapper objects like { data: {...} } or { result: {...} }
  if (!parsed.detected_kind) {
    const inner = parsed.data || parsed.result || parsed.document;
    if (inner && typeof inner === 'object') {
      return normalizeGeminiParsedPayload(inner);
    }
  }

  return parsed;
}

function isUsableAiExtraction(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  const hasValidKind = typeof result.detected_kind === 'string' && VALID_KINDS.has(result.detected_kind.trim().toLowerCase());
  const hasNumericSignal = [
    result.kwh_total,
    result.fuel_liters,
    result.total_weight_kg,
    result.gross_weight_kg,
    result.total_amount
  ].some((val) => toNumberOrNull(val) !== null);
  const hasIdentitySignal = Boolean(
    result.supplier_name ||
    result.invoice_number ||
    result.bl_number ||
    result.certificate_number ||
    (Array.isArray(result.line_items) && result.line_items.length > 0)
  );
  const conf = normalizeConfidence(result.confidence);
  return hasValidKind && (conf > 0 || hasNumericSignal || hasIdentitySignal);
}

async function callGeminiDirect({ buffer, mimeType, filename, context = null }) {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const modelsToTry = resolveGeminiModels();

  const isImage = (mimeType || '').startsWith('image/');
  const isPdf = (mimeType || '').includes('pdf') || (filename || '').toLowerCase().endsWith('.pdf');

  const parts = [];

  if (isImage) {
    parts.push({
      inline_data: {
        mime_type: mimeType || 'image/jpeg',
        data: buffer.toString('base64')
      }
    });
  } else if (isPdf) {
    parts.push({
      inline_data: {
        mime_type: 'application/pdf',
        data: buffer.toString('base64')
      }
    });
  } else {
    const textSnippet = buffer.toString('utf-8', 0, Math.min(buffer.length, 12000));
    parts.push({
      text: `Nội dung tệp (${filename}):\n${textSnippet}`
    });
  }

  parts.push({ text: PROMPT_TEMPLATE });
  const contextPrompt = buildContextPrompt(context);
  if (contextPrompt) {
    parts.push({ text: contextPrompt });
  }

  let lastError = null;
  for (const model of modelsToTry) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await axios.post(
        url,
        {
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json'
          }
        },
        { timeout: 35000 }
      );

      const candidate = response.data?.candidates?.[0];
      const responseText = candidate?.content?.parts?.[0]?.text;
      const parsed = normalizeGeminiParsedPayload(extractJsonFromText(responseText));

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch (err) {
      lastError = err;
      logger.warn({ model, err: err.message }, '[aiExtractor] Gemini model attempt failed, trying fallback model');
      if (process.env.NODE_ENV === 'test') {
        break;
      }
    }
  }

  throw lastError || new Error('All Gemini Vision model attempts failed to produce valid JSON.');
}

/**
 * Sinh văn bản tự do bằng Gemini (dùng khi dịch vụ RAG không phản hồi). Trả về chuỗi hoặc ném lỗi.
 */
async function generateGeminiText(prompt, { timeoutMs = 30000, temperature = 0.3 } = {}) {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  let lastError = null;
  for (const model of resolveGeminiModels()) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await axios.post(
        url,
        { contents: [{ parts: [{ text: String(prompt || '') }] }], generationConfig: { temperature } },
        { timeout: timeoutMs }
      );
      const text = response.data?.candidates?.[0]?.content?.parts
        ?.map((part) => part?.text || '')
        .join('')
        .trim();
      if (text) return text;
      lastError = new Error('Gemini returned an empty answer.');
    } catch (err) {
      lastError = err;
      logger.warn({ model, err: err.message }, '[aiExtractor] Gemini text attempt failed, trying fallback model');
      if (process.env.NODE_ENV === 'test') break;
    }
  }
  throw lastError || new Error('All Gemini text model attempts failed.');
}

/**
 * Main entrypoint: Analyzes an uploaded evidence file.
 * Pipeline: Gemini Vision -> RAG Endpoint -> High-Intelligence Deep Semantic Parser.
 */
async function analyzeEvidenceFile(params) {
  return aiExtractionLimiter.run(() => analyzeEvidenceFileInternal(params));
}

async function analyzeEvidenceFileInternal({ buffer, mimeType, filename, hintKind = 'auto', context = null }) {
  let rawResult = null;
  let source = 'gemini-vision';
  const extractionContext = context && Array.isArray(context.expectedFields) ? context : null;

  // 1. Direct Gemini Vision call
  const geminiApiKey = resolveGeminiApiKey();
  if (geminiApiKey) {
    try {
      const candidateResult = await callGeminiDirect({ buffer, mimeType, filename, context: extractionContext });
      if (isUsableAiExtraction(candidateResult) || extractionContext) {
        rawResult = candidateResult;
        logger.info({ filename, kind: rawResult?.detected_kind }, '[aiExtractor] Direct Gemini Vision analysis succeeded');
      } else {
        logger.warn(
          { filename, kind: candidateResult?.detected_kind || null, confidence: candidateResult?.confidence ?? null },
          '[aiExtractor] Direct Gemini Vision returned unusable/empty payload, falling back'
        );
      }
    } catch (directErr) {
      logger.warn({ err: directErr.message, filename }, '[aiExtractor] Direct Gemini Vision failed, attempting RAG fallback');
    }
  }

  // 2. RAG endpoint fallback
  if (!rawResult) {
    try {
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimeType || 'application/octet-stream' }), filename || 'evidence');
      form.append('kind', hintKind !== 'auto' ? hintKind : 'other');
      form.append('language', 'vi');

      const ragResponse = await chatService.callGlobalRagEndpoint('/extract', {
        method: 'POST',
        data: form,
        timeout: 25000
      });

      const fields = ragResponse?.fields ?? ragResponse ?? {};
      if (fields && typeof fields === 'object' && Object.keys(fields).length > 0) {
        const ragCandidate = {
          detected_kind: normalizeKind(fields.kind || hintKind),
          document_title: fields.document_title || KIND_DISPLAY_NAMES[fields.kind] || 'Chứng từ thẩm định',
          supplier_name: fields.supplier || fields.supplier_name || null,
          period_start: fields.period_start || null,
          period_end: fields.period_end || null,
          billing_period: fields.billing_period || null,
          kwh_total: toNumberOrNull(fields.kwh_total),
          fuel_type: fields.fuel_type || null,
          fuel_liters: toNumberOrNull(fields.liters),
          total_amount: toNumberOrNull(fields.amount_vnd),
          currency: fields.currency || null,
          confidence: normalizeConfidence(fields.confidence),
          summary: `Trích xuất từ AI RAG cho chứng từ ${filename}`
        };
        if (isUsableAiExtraction(ragCandidate) && ragCandidate.detected_kind !== 'other') {
          source = 'rag-extract';
          rawResult = ragCandidate;
        } else {
          logger.warn({ filename }, '[aiExtractor] RAG /extract returned empty/generic payload, falling back to deep semantic engine');
        }
      }
    } catch (ragErr) {
      logger.warn({ err: ragErr.message, filename }, '[aiExtractor] RAG /extract failed, falling back to deep semantic engine');
    }
  }

  // 3. High-Intelligence Deep Semantic Engine
  if (!rawResult) {
    source = 'heuristic';
    const extractedText = extractTextFromBuffer(buffer, mimeType, filename);
    rawResult = parseDeepSemanticDocument({
      buffer,
      text: extractedText,
      filename,
      mimeType,
      hintKind
    });
  }

  // Bộ phân tích dự phòng không nhận diện được gì: báo rõ, không trả dữ liệu bịa.
  if (source === 'heuristic' && !rawResult.recognized) {
    const unreadableKind = normalizeKind(hintKind);
    const emptyCompleteness = extractionContext
      ? evaluateContextCompleteness(extractionContext, {})
      : evaluateExtractionCompleteness(unreadableKind, {});
    return {
      success: false,
      extraction_status: 'unreadable',
      source,
      detected_kind: unreadableKind,
      document_title: null,
      facility_name: null,
      context_domain: extractionContext?.domainKey || null,
      context_fields: extractionContext ? {} : null,
      completeness: emptyCompleteness,
      confidence: 0,
      summary: 'Không đọc được nội dung tài liệu. Vui lòng kiểm tra tệp (ảnh rõ nét, PDF không bị hỏng) hoặc nhập thông tin thủ công.',
      raw_fields: {}
    };
  }

  const contextFields = pickContextFields(extractionContext, rawResult);

  // Normalize final kind
  const finalKind = normalizeKind(rawResult.detected_kind || hintKind);
  const displayTitle = (rawResult.document_title && rawResult.document_title !== 'Chứng từ')
    ? rawResult.document_title
    : (KIND_DISPLAY_NAMES[finalKind] || 'Chứng từ thẩm định');

  let validationWarnings = [];
  let confidenceCap = 1;
  if (finalKind === 'electricity_bill') {
    const checked = validateElectricityFigures(rawResult);
    rawResult = checked.data;
    validationWarnings = checked.warnings;
    confidenceCap = checked.confidenceCap;
  }

  const normalizedStart = normalizeIsoDate(rawResult.period_start);
  const normalizedEnd = normalizeIsoDate(rawResult.period_end);
  const normalizedBilling = normalizeBillingPeriod(rawResult.billing_period, normalizedStart);

  // Auto-fill primary fuel_liters / kwh_total from line_items when Gemini populates line_items only
  if (Array.isArray(rawResult.line_items) && rawResult.line_items.length > 0) {
    if (finalKind === 'fuel_receipt' && toNumberOrNull(rawResult.fuel_liters) === null) {
      const targetType = String(rawResult.fuel_type || '').toLowerCase();
      const matchedFuel =
        rawResult.line_items.find((it) => String(it?.item_type || '').toLowerCase() === targetType && toNumberOrNull(it?.quantity) !== null) ||
        rawResult.line_items.find((it) => toNumberOrNull(it?.quantity) !== null);
      if (matchedFuel) {
        rawResult = { ...rawResult, fuel_liters: toNumberOrNull(matchedFuel.quantity) };
      }
    } else if (finalKind === 'electricity_bill' && toNumberOrNull(rawResult.kwh_total) === null) {
      const totalFromLines = rawResult.line_items.reduce((sum, it) => sum + (toNumberOrNull(it?.quantity) || 0), 0);
      if (totalFromLines > 0) {
        rawResult = { ...rawResult, kwh_total: totalFromLines };
      }
    }
  }

  // Carbon metrics
  const carbonMetrics = computeCarbonMetrics(finalKind, rawResult);

  // Evaluate completeness
  const dataForEvaluation = {
    ...rawResult,
    detected_kind: finalKind,
    document_title: displayTitle,
    period_start: normalizedStart,
    period_end: normalizedEnd,
    billing_period: normalizedBilling,
    emission_factor: carbonMetrics.factor,
    calculated_tco2e: carbonMetrics.tco2e
  };

  const completeness = extractionContext
    ? evaluateContextCompleteness(extractionContext, contextFields)
    : evaluateExtractionCompleteness(finalKind, dataForEvaluation);
  const confidence = Math.min(normalizeConfidence(rawResult.confidence), confidenceCap);

  return {
    success: true,
    validation_warnings: validationWarnings,
    extraction_status: 'extracted',
    source,
    context_domain: extractionContext?.domainKey || null,
    context_fields: contextFields,
    detected_kind: finalKind,
    document_title: displayTitle,
    supplier_name: rawResult.supplier_name || null,
    customer_name: rawResult.customer_name || null,
    customer_code: rawResult.customer_code || null,
    period_start: normalizedStart,
    period_end: normalizedEnd,
    billing_period: normalizedBilling,
    facility_name: rawResult.facility_name || null,

    // Electricity
    kwh_total: toNumberOrNull(rawResult.kwh_total),
    kwh_breakdown: finalKind === 'electricity_bill' ? rawResult.kwh_breakdown : null,

    // Fuel
    fuel_type: finalKind === 'fuel_receipt' ? (rawResult.fuel_type || 'diesel') : null,
    fuel_liters: finalKind === 'fuel_receipt' ? toNumberOrNull(rawResult.fuel_liters) : null,
    unit_price: toNumberOrNull(rawResult.unit_price),
    vehicle_plate: rawResult.vehicle_plate || null,
    line_items: Array.isArray(rawResult.line_items) && rawResult.line_items.length > 0 ? rawResult.line_items : null,

    // BOM
    style_number: rawResult.style_number || null,
    product_name: rawResult.product_name || null,
    season_collection: rawResult.season_collection || null,
    buyer_brand: rawResult.buyer_brand || null,
    materials_count: rawResult.materials_count || null,
    total_weight_kg: toNumberOrNull(rawResult.total_weight_kg),
    wastage_rate: toNumberOrNull(rawResult.wastage_rate),
    embodied_carbon_kgco2e: toNumberOrNull(rawResult.embodied_carbon_kgco2e),

    // Logistics
    bl_number: rawResult.bl_number || null,
    carrier_name: rawResult.carrier_name || null,
    vessel_voyage: rawResult.vessel_voyage || null,
    port_of_loading: rawResult.port_of_loading || null,
    port_of_discharge: rawResult.port_of_discharge || null,
    container_numbers: rawResult.container_numbers || null,
    container_type: rawResult.container_type || null,
    gross_weight_kg: toNumberOrNull(rawResult.gross_weight_kg),
    estimated_distance_km: toNumberOrNull(rawResult.estimated_distance_km),

    // Certificate
    certificate_standard: rawResult.certificate_standard || null,
    certificate_number: rawResult.certificate_number || null,
    certifying_body: rawResult.certifying_body || null,
    scope_description: rawResult.scope_description || null,
    carbon_reduction_claim: rawResult.carbon_reduction_claim || null,

    // Financial
    total_amount: toNumberOrNull(rawResult.total_amount),
    subtotal_amount: toNumberOrNull(rawResult.subtotal_amount),
    vat_amount: toNumberOrNull(rawResult.vat_amount),
    currency: rawResult.currency || 'VND',
    meter_number: rawResult.meter_number || null,
    invoice_number: rawResult.invoice_number || null,
    serial_number: rawResult.serial_number || null,

    // Carbon Accounting Metrics
    emission_factor: carbonMetrics.factor,
    emission_factor_source: carbonMetrics.source,
    calculated_tco2e: carbonMetrics.tco2e,
    ghg_scope: carbonMetrics.scope,

    // Extraction Completeness Audit (per user request)
    completeness,

    confidence,
    summary: rawResult.summary || `Đã trích xuất thông tin ${displayTitle} từ ${filename}`,

    raw_fields: {
      ...rawResult,
      detected_kind: finalKind,
      document_title: displayTitle,
      completeness_percent: completeness.score_percent
    }
  };
}

module.exports = {
  analyzeEvidenceFile,
  normalizeKind,
  VALID_KINDS,
  KIND_DISPLAY_NAMES,
  EXPECTED_FIELDS_CONFIG,
  computeCarbonMetrics,
  validateElectricityFigures,
  toNumberOrNull,
  evaluateExtractionCompleteness,
  sanitizeExtractionContext,
  buildContextPrompt,
  resolveGeminiApiKey,
  resolveGeminiModels,
  generateGeminiText,
  normalizeGeminiParsedPayload,
  isUsableAiExtraction
};
