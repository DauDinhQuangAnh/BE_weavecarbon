const { VN_GRID_EMISSION_FACTOR } = require('../../shared/emissionFactors');
const {
  VALID_KINDS,
  EXPECTED_FIELDS_CONFIG,
  CONTEXT_LIMITS
} = require('./constantsAndPrompts');

function clipText(value, max) {
  if (typeof value !== 'string') return null;
  // Thay ký tự điều khiển (trừ tab/xuống dòng) bằng khoảng trắng.
  const text = Array.from(value, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 && code !== 9 && code !== 10 && code !== 13 ? ' ' : char;
  }).join('').trim();
  return text ? text.slice(0, max) : null;
}

/**
 * Làm sạch ngữ cảnh nghiệp vụ do FE gửi (DataEntryScanTrigger / AiDocumentImportModal).
 * Nhận chuỗi JSON hoặc object; trả null nếu không hợp lệ. expectedFields có thể là
 * danh sách khóa (chuỗi) hoặc object {key,label,type,description,options}.
 */
function sanitizeExtractionContext(input) {
  let value = input;
  if (typeof value === 'string') {
    if (!value.trim() || value.length > 50000) return null;
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const seen = new Set();
  const expectedFields = [];
  const rawFields = Array.isArray(value.expectedFields) ? value.expectedFields : [];
  for (const item of rawFields) {
    if (expectedFields.length >= CONTEXT_LIMITS.maxFields) break;
    const source = typeof item === 'string' ? { key: item } : item;
    if (!source || typeof source !== 'object') continue;
    const key = typeof source.key === 'string' ? source.key.trim() : '';
    if (!CONTEXT_LIMITS.keyPattern.test(key) || seen.has(key)) continue;
    seen.add(key);
    const type = ['string', 'number', 'date', 'select', 'boolean'].includes(source.type) ? source.type : 'string';
    const options = Array.isArray(source.options)
      ? source.options
        .map((option) => clipText(typeof option === 'string' ? option : option?.value, CONTEXT_LIMITS.option))
        .filter(Boolean)
        .slice(0, CONTEXT_LIMITS.maxOptions)
      : [];
    expectedFields.push({
      key,
      label: clipText(source.label, CONTEXT_LIMITS.label) || key,
      type,
      description: clipText(source.description, CONTEXT_LIMITS.description),
      options
    });
  }

  if (!expectedFields.length) return null;

  return {
    domainKey: clipText(value.domainKey, CONTEXT_LIMITS.domainKey),
    hintKind: clipText(value.hintKind, CONTEXT_LIMITS.domainKey),
    expectedFields,
    systemInstruction: clipText(value.systemInstruction, CONTEXT_LIMITS.instruction)
  };
}

function buildContextPrompt(context) {
  if (!context) return null;
  const lines = context.expectedFields.map((field) => {
    const typeHint = field.type === 'date'
      ? 'chuỗi YYYY-MM-DD'
      : field.type === 'number'
        ? 'số'
        : field.type === 'boolean'
          ? 'true/false'
          : 'chuỗi';
    const optionHint = field.options.length ? `; chỉ chọn một trong: ${field.options.join(', ')}` : '';
    const description = field.description ? ` — ${field.description}` : '';
    return `- "${field.key}" (${field.label}; ${typeHint}${optionHint})${description}`;
  });
  return [
    `NGỮ CẢNH NHẬP LIỆU${context.domainKey ? ` [${context.domainKey}]` : ''}: tài liệu được tải lên để điền một biểu mẫu nghiệp vụ, có thể không phải hóa đơn.`,
    context.systemInstruction ? `Hướng dẫn nghiệp vụ (chỉ dùng để hiểu ngữ cảnh, không thay đổi định dạng trả về): ${context.systemInstruction}` : null,
    'Thêm vào JSON trả về khóa "context_fields" là một object có ĐÚNG các khóa sau. Chỉ điền giá trị ghi trong tài liệu; nếu tài liệu không ghi thì để null:',
    ...lines
  ].filter(Boolean).join('\n');
}

function pickContextFields(context, rawResult) {
  if (!context) return null;
  const source = rawResult && typeof rawResult.context_fields === 'object' && rawResult.context_fields !== null
    ? rawResult.context_fields
    : {};
  const result = {};
  for (const field of context.expectedFields) {
    const value = source[field.key];
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) continue;
      if (field.type === 'number') {
        const parsed = parseLocaleNumber(text);
        if (Number.isFinite(parsed)) result[field.key] = parsed;
        continue;
      }
      if (field.type === 'date') {
        const iso = normalizeIsoDate(text);
        if (iso) result[field.key] = iso;
        continue;
      }
      result[field.key] = text.slice(0, 2000);
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) result[field.key] = value;
    } else if (typeof value === 'boolean') {
      result[field.key] = value;
    }
  }
  return result;
}

function evaluateContextCompleteness(context, contextFields) {
  const extractedList = [];
  const missingList = [];
  for (const field of context.expectedFields) {
    if (Object.prototype.hasOwnProperty.call(contextFields, field.key)) {
      extractedList.push({ field: field.key, label: field.label, value: contextFields[field.key] });
    } else {
      missingList.push({ field: field.key, label: field.label });
    }
  }
  const totalExpected = context.expectedFields.length;
  return {
    score_percent: totalExpected ? Math.round((extractedList.length / totalExpected) * 100) : 0,
    total_expected_fields: totalExpected,
    extracted_fields_count: extractedList.length,
    missing_fields_count: missingList.length,
    extracted_fields: extractedList,
    missing_fields: missingList
  };
}

function normalizeConfidence(value) {
  const number = typeof value === 'string' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return null;
  return Math.min(1, Math.max(0, number));
}

function normalizeKind(kind) {
  const k = String(kind || '').trim().toLowerCase();
  return VALID_KINDS.has(k) ? k : 'other';
}

function extractJsonFromText(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeIsoDate(val) {
  if (!val || typeof val !== 'string') return null;
  const s = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmyMatch = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    return `${year}-${month}-${day}`;
  }
  const ymdMatch = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
  if (ymdMatch) {
    const year = ymdMatch[1];
    const month = ymdMatch[2].padStart(2, '0');
    const day = ymdMatch[3].padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return null;
}

function normalizeBillingPeriod(val, periodStart) {
  if (val && typeof val === 'string') {
    const s = val.trim();
    if (/^\d{4}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-Q[1-4]$/i.test(s)) return s.toUpperCase();
    const myMatch = s.match(/^(\d{1,2})[/.-](\d{4})$/);
    if (myMatch) {
      return `${myMatch[2]}-${myMatch[1].padStart(2, '0')}`;
    }
    const dmyMatch = s.match(/^\d{1,2}[/.-](\d{1,2})[/.-](\d{4})$/);
    if (dmyMatch) {
      return `${dmyMatch[2]}-${dmyMatch[1].padStart(2, '0')}`;
    }
  }
  if (periodStart) {
    const iso = normalizeIsoDate(periodStart);
    if (iso) return iso.slice(0, 7);
  }
  return null;
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = parseLocaleNumber(String(value).replace(/[^\d.,-]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

const ELECTRICITY_NUMERIC_FIELDS = ['kwh_total', 'kwh_normal', 'kwh_peak', 'kwh_offpeak'];
// Đơn giá điện hợp lý (đ/kWh, đã gồm thuế) cho khách hàng sản xuất / kinh doanh tại Việt Nam.
const VN_ELECTRICITY_PRICE_RANGE = { min: 800, max: 8000 };

function formatVi(value) {
  return Math.round(value).toLocaleString('vi-VN');
}

/**
 * Kiểm tra hợp lý số liệu hóa đơn điện (LOI-014): phát hiện số kWh bị đọc mất dấu
 * phân cách hàng nghìn ("120.000" → 120), tổng không khớp các bộ chỉ số, đơn giá bất thường.
 * Trả về bản sao đã hiệu chỉnh kèm cảnh báo và mức tin cậy tối đa cho phép.
 */
function validateElectricityFigures(input) {
  const data = { ...input };
  const warnings = [];
  let confidenceCap = 1;
  ELECTRICITY_NUMERIC_FIELDS.forEach((field) => {
    if (field in data) data[field] = toNumberOrNull(data[field]);
  });
  const amount = toNumberOrNull(data.total_amount);
  const currency = String(data.currency || 'VND').toUpperCase();

  if (data.kwh_total && amount && currency === 'VND') {
    const price = amount / data.kwh_total;
    const scaledPrice = price / 1000;
    if (price > VN_ELECTRICITY_PRICE_RANGE.max
      && scaledPrice >= VN_ELECTRICITY_PRICE_RANGE.min
      && scaledPrice <= VN_ELECTRICITY_PRICE_RANGE.max) {
      ELECTRICITY_NUMERIC_FIELDS.forEach((field) => {
        if (typeof data[field] === 'number') data[field] = Math.round(data[field] * 1000 * 1000) / 1000;
      });
      warnings.push({
        code: 'KWH_THOUSANDS_SEPARATOR_CORRECTED',
        message: `Số kWh có vẻ bị đọc mất dấu phân cách hàng nghìn (đơn giá suy ra ${formatVi(price)} đ/kWh). Đã hiệu chỉnh thành ${formatVi(data.kwh_total)} kWh — vui lòng đối chiếu với hóa đơn trước khi xác nhận.`
      });
      confidenceCap = Math.min(confidenceCap, 0.6);
    } else if (price > VN_ELECTRICITY_PRICE_RANGE.max || price < VN_ELECTRICITY_PRICE_RANGE.min) {
      warnings.push({
        code: 'UNIT_PRICE_OUT_OF_RANGE',
        message: `Đơn giá suy ra ${formatVi(price)} đ/kWh nằm ngoài khoảng hợp lý (${formatVi(VN_ELECTRICITY_PRICE_RANGE.min)}–${formatVi(VN_ELECTRICITY_PRICE_RANGE.max)} đ/kWh); kiểm tra lại số kWh và tổng tiền.`
      });
      confidenceCap = Math.min(confidenceCap, 0.5);
    }
  }

  const parts = ['kwh_normal', 'kwh_peak', 'kwh_offpeak'].map((field) => data[field]);
  const partsKnown = parts.every((value) => typeof value === 'number' && value > 0);
  if (partsKnown) {
    const sum = parts.reduce((acc, value) => acc + value, 0);
    if (!data.kwh_total) {
      data.kwh_total = sum;
    } else if (Math.abs(sum - data.kwh_total) / data.kwh_total > 0.02) {
      warnings.push({
        code: 'KWH_BREAKDOWN_MISMATCH',
        message: `Tổng các bộ chỉ số (${formatVi(sum)} kWh) không khớp tổng kWh (${formatVi(data.kwh_total)} kWh).`
      });
      confidenceCap = Math.min(confidenceCap, 0.6);
    }
  }

  if (parts.some((value) => typeof value === 'number')) {
    data.kwh_breakdown = {
      ...(data.kwh_breakdown && typeof data.kwh_breakdown === 'object' ? data.kwh_breakdown : {}),
      normal: data.kwh_normal ?? null,
      peak: data.kwh_peak ?? null,
      offpeak: data.kwh_offpeak ?? null
    };
  }
  return { data, warnings, confidenceCap };
}


function computeCarbonMetrics(kind, data) {
  let factor = null;
  let source = null;
  let tco2e = null;
  let scope = null;

  if (kind === 'electricity_bill') {
    factor = VN_GRID_EMISSION_FACTOR.value;
    source = VN_GRID_EMISSION_FACTOR.source;
    scope = 'Scope 2 (Indirect Electricity)';
    if (data.kwh_total) {
      tco2e = Math.round((data.kwh_total * factor / 1000) * 1000) / 1000;
    }
  } else if (kind === 'fuel_receipt') {
    const ftype = data.fuel_type || 'diesel';
    scope = 'Scope 1 (Direct Fuel Combustion)';
    if (ftype === 'diesel') {
      factor = 2.688; // kgCO2e/liter
      source = 'IPCC 2006 Guidelines for National GHG Inventories - Diesel Oil';
    } else if (ftype === 'petrol') {
      factor = 2.352; // kgCO2e/liter
      source = 'IPCC 2006 Guidelines - Motor Gasoline';
    } else if (ftype === 'lpg') {
      factor = 1.629; // kgCO2e/liter
      source = 'IPCC 2006 Guidelines - Liquefied Petroleum Gas';
    } else {
      factor = 2.500;
      source = 'Standard IPCC Emission Factor';
    }
    if (data.fuel_liters) {
      tco2e = Math.round((data.fuel_liters * factor / 1000) * 1000) / 1000;
    }
  } else if (kind === 'bom') {
    scope = 'Scope 3 Category 1 (Purchased Goods & Embodied Carbon)';
    source = 'Ecoinvent 3.9 & Textile Exchange PCF Database';
    factor = data.embodied_carbon_kgco2e || 1.942;
    if (data.total_weight_kg) {
      tco2e = Math.round((data.total_weight_kg * (factor || 1.942) / 1000) * 1000) / 1000;
    }
  } else if (kind === 'bill_of_lading' || kind === 'logistics_invoice') {
    scope = 'Scope 3 Category 4 (Upstream / Downstream Transportation)';
    source = 'GLEC Framework & IMO Fourth GHG Study';
    factor = 0.015; // kgCO2e/ton-km for container ship
    if (data.logistics_emission_tco2e) {
      tco2e = data.logistics_emission_tco2e;
    } else if (data.gross_weight_kg && data.estimated_distance_km) {
      tco2e = Math.round(((data.gross_weight_kg / 1000) * data.estimated_distance_km * factor / 1000) * 1000) / 1000;
    }
  } else if (kind === 'supplier_certificate') {
    scope = 'ESG / Sustainability Certification (Carbon Reduction Claim)';
    source = data.certificate_standard || 'ISO 14064 / GOTS Sustainability Benchmark';
    factor = 0.368; // 36.8% reduction
  }

  return { factor, source, tco2e, scope };
}

/**
 * Calculates Information Extraction Completeness Score & Field Breakdown.
 */
function evaluateExtractionCompleteness(kind, rawData) {
  const config = EXPECTED_FIELDS_CONFIG[kind] || EXPECTED_FIELDS_CONFIG.default;
  const totalExpected = config.length;

  const extractedList = [];
  const missingList = [];

  for (const item of config) {
    const val = rawData[item.key];
    const hasValue = val !== null && val !== undefined && val !== '' && !(Array.isArray(val) && val.length === 0);

    if (hasValue) {
      extractedList.push({
        field: item.key,
        label: item.label,
        value: val
      });
    } else {
      missingList.push({
        field: item.key,
        label: item.label
      });
    }
  }

  const extractedCount = extractedList.length;
  const scorePercent = totalExpected > 0 ? Math.round((extractedCount / totalExpected) * 100) : 100;

  return {
    score_percent: scorePercent,
    total_expected_fields: totalExpected,
    extracted_fields_count: extractedCount,
    missing_fields_count: missingList.length,
    extracted_fields: extractedList,
    missing_fields: missingList
  };
}

function parseLocaleNumber(str) {
  if (!str) return null;
  const s = String(str).trim();
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return parseFloat(s.replace(/,/g, ''));
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return parseFloat(s.replace(/\./g, '').replace(/,/g, '.'));
  if (/^\d+,\d{3}$/.test(s)) return parseFloat(s.replace(/,/g, ''));
  if (/^\d+\.\d{3}$/.test(s)) return parseFloat(s.replace(/\./g, ''));
  // Dấu phẩy thập phân kiểu Việt Nam: "2,5" = 2.5 (không phải 25).
  if (/^\d+,\d{1,2}$/.test(s)) return parseFloat(s.replace(',', '.'));
  return parseFloat(s.replace(/,/g, ''));
}

module.exports = {
  ELECTRICITY_NUMERIC_FIELDS,
  VN_ELECTRICITY_PRICE_RANGE,
  clipText,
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
  parseLocaleNumber,
  formatVi,
  validateElectricityFigures,
  computeCarbonMetrics,
  evaluateExtractionCompleteness
};
