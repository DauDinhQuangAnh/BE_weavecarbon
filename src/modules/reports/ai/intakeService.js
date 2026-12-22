/**
 * Wave C — OCR Document Intake Sidecar (Tasks 19-20).
 * - Magic-byte + 10MB cap + SHA-256 duplicate protection.
 * - Deterministic Vietnamese EVN electricity / DO / LPG / packing-list normalizer with Asia/Ho_Chi_Minh month bucketing.
 * - Strict Human-in-the-Loop: NEVER auto-commits to authoritative tables; requires explicit named reviewer confirmation.
 */
const crypto = require('crypto');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_DOC_TYPES = new Set(['electricity_invoice', 'fuel_invoice', 'packing_list']);

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** Validates real file magic bytes (PDF, PNG, JPEG, or plain UTF-8 text/JSON for structured OCR text). */
function detectMagicMime(buffer, declaredMime = '') {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return null;
  if (buffer.length >= 4 && buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) return 'application/pdf';
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (declaredMime === 'text/plain' && !buffer.includes(0x00)) return 'text/plain';
  return null;
}

/** Parses VN number formats like "12.345,67" or "12,345.67" or "45000". */
function parseVnNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).trim().replace(/\s+/g, '');
  if (!s) return null;
  // Both dot and comma: last separator is decimal
  if (s.includes('.') && s.includes(',')) {
    const normalized = s.lastIndexOf(',') > s.lastIndexOf('.')
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(/,/g, '');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  if (s.includes(',')) {
    const parts = s.split(',');
    const normalized = parts.length === 2 && parts[1].length <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  if (s.includes('.')) {
    const parts = s.split('.');
    const normalized = parts.length > 2 || (parts.length === 2 && parts[1].length === 3) ? s.replace(/\./g, '') : s;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Parses DD/MM/YYYY or YYYY-MM-DD strictly in VN calendar (never shifts 01/11 to month 10). */
function parseVnBillingMonth(raw) {
  const s = String(raw || '').trim();
  const ym = s.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (ym) return `${ym[1]}-${ym[2]}`;
  const iso = s.match(/^(\d{4})-(0[1-9]|1[0-2])-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const vn = s.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})\b/);
  if (vn) {
    const m = Number(vn[2]);
    if (m >= 1 && m <= 12) return `${vn[3]}-${String(m).padStart(2, '0')}`;
  }
  return null;
}

/** Extracts normalized fields from Vietnamese EVN electricity / fuel / packing-list OCR text. */
function normalizeVietnameseDocument(documentType, rawText = '', hints = {}) {
  const text = String(rawText || '');
  const warnings = [];

  // Billing month
  const periodMatch = text.match(/(?:kỳ|tháng|billing|period)\s*[:-]?\s*(\d{1,2}[/\-.]\d{4}|\d{4}-\d{2})/i)
    || text.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/)
    || text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  let billingMonth = hints.billingMonth ? parseVnBillingMonth(hints.billingMonth) : null;
  if (!billingMonth && periodMatch) {
    const token = periodMatch[1];
    const mY = token.match(/^(\d{1,2})[/\-.](\d{4})$/);
    billingMonth = mY ? `${mY[2]}-${String(Number(mY[1])).padStart(2, '0')}` : parseVnBillingMonth(token);
  }
  if (!billingMonth) warnings.push('Chưa nhận diện được kỳ hóa đơn (YYYY-MM), vui lòng kiểm tra thủ công.');

  // Invoice / document number
  const invMatch = text.match(/(?:số\s*(?:hóa\s*đơn|hđ|invoice|no\.?))\s*[:#-]?\s*([A-Z0-9\-/]{3,30})/i);
  const invoiceNumber = hints.invoiceNumber || (invMatch ? invMatch[1].trim() : null);

  if (documentType === 'electricity_invoice') {
    const kwhMatch = text.match(/(\d[\d.,]*)\s*(?:kwh|kw\s*h)/i);
    const kwh = hints.quantity !== undefined ? parseVnNumber(hints.quantity) : (kwhMatch ? parseVnNumber(kwhMatch[1]) : null);
    const providerMatch = text.match(/(EVN[A-Z\s]{0,12}|Tổng công ty Điện lực[^\n,]{0,40})/i);
    if (kwh === null) warnings.push('Chưa nhận diện được sản lượng điện (kWh).');
    return {
      fields: {
        invoiceNumber,
        billingMonth,
        facilityName: hints.facilityName || 'Nhà máy chính',
        providerName: providerMatch ? providerMatch[1].trim() : 'EVN',
        quantity: kwh,
        unit: 'kWh',
        emissionFactorKgPerUnit: 0.6592
      },
      confidence: kwh !== null && billingMonth ? 0.92 : 0.62,
      warnings
    };
  }

  if (documentType === 'fuel_invoice') {
    const fuelType = /lpg|gas/i.test(text) ? 'LPG' : (/than|coal/i.test(text) ? 'Coal' : (/fo|mazut/i.test(text) ? 'FO' : 'DO'));
    const qtyMatch = text.match(/(\d[\d.,]*)\s*(lít|lit|l|kg|tấn|tan|m3)/i);
    let quantity = hints.quantity !== undefined ? parseVnNumber(hints.quantity) : (qtyMatch ? parseVnNumber(qtyMatch[1]) : null);
    let unit = qtyMatch ? qtyMatch[2].toLowerCase() : (fuelType === 'LPG' ? 'kg' : 'L');
    if (unit === 'lít' || unit === 'lit' || unit === 'l') unit = 'L';
    if (unit === 'tấn' || unit === 'tan') {
      if (quantity !== null) quantity *= 1000;
      unit = 'kg';
    }
    if (quantity === null) warnings.push('Chưa nhận diện được số lượng nhiên liệu.');
    return {
      fields: {
        invoiceNumber,
        billingMonth,
        facilityName: hints.facilityName || 'Nhà máy chính',
        fuelType,
        quantity,
        unit
      },
      confidence: quantity !== null && billingMonth ? 0.89 : 0.60,
      warnings
    };
  }

  // packing_list
  const weightMatch = text.match(/(?:net\s*weight|gross\s*weight|trọng\s*lượng|khối\s*lượng)\s*[:-]?\s*(\d[\d.,]*)\s*(kg|tons?|tấn)/i);
  const cartonsMatch = text.match(/(?:cartons?|packages?|số\s*kiện)\s*[:-]?\s*(\d[\d.,]*)/i);
  const weight = weightMatch ? parseVnNumber(weightMatch[1]) : null;
  const weightKg = weight !== null && weightMatch[2].toLowerCase() !== 'kg' ? weight * 1000 : weight;
  const cartons = cartonsMatch ? parseVnNumber(cartonsMatch[1]) : null;
  if (weightKg === null) warnings.push('Chưa nhận diện được trọng lượng lô hàng (kg).');
  return {
    fields: {
      documentNumber: invoiceNumber,
      billingMonth,
      netWeightKg: weightKg,
      cartonCount: cartons
    },
    confidence: weightKg !== null ? 0.86 : 0.58,
    warnings
  };
}

function createPgIntakeRepository(db, locked = false) {
  return {
    async findBySha(companyId, fileSha256) {
      const r = await db.query(
        "SELECT * FROM ocr_intake_drafts WHERE company_id = $1 AND file_sha256 = $2 AND status <> 'discarded' LIMIT 1",
        [companyId, fileSha256]
      );
      return r.rows[0] || null;
    },
    async insert(row) {
      const r = await db.query(`
        INSERT INTO ocr_intake_drafts (
          company_id, created_by, document_type, filename, mime_type, file_sha256, file_size_bytes,
          extracted_fields, confidence_score, warnings, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,'pending_review')
        RETURNING *`,
      [
        row.company_id, row.created_by, row.document_type, row.filename, row.mime_type, row.file_sha256,
        row.file_size_bytes, JSON.stringify(row.extracted_fields || {}), row.confidence_score, JSON.stringify(row.warnings || [])
      ]);
      return r.rows[0];
    },
    async list(companyId, limit = 50) {
      const r = await db.query('SELECT * FROM ocr_intake_drafts WHERE company_id = $1 ORDER BY created_at DESC LIMIT $2', [companyId, limit]);
      return r.rows;
    },
    async findById(id, companyId) {
      const r = await db.query('SELECT * FROM ocr_intake_drafts WHERE id = $1 AND company_id = $2' + (locked ? ' FOR UPDATE' : ''), [id, companyId]);
      return r.rows[0] || null;
    },
    async markPromoted(id, companyId, { reviewedByName, fields, targetTable, promotedRecordId }) {
      const r = await db.query(`
        UPDATE ocr_intake_drafts
        SET status = 'promoted', reviewed_by_name = $3, extracted_fields = $4::jsonb,
            promoted_target_table = $5, promoted_record_id = $6, promoted_at = now()
        WHERE id = $1 AND company_id = $2 AND status = 'pending_review'
        RETURNING *`,
      [id, companyId, reviewedByName, JSON.stringify(fields || {}), targetTable, promotedRecordId]);
      return r.rows[0] || null;
    },
    async discard(id, companyId) {
      const r = await db.query(
        "UPDATE ocr_intake_drafts SET status = 'discarded' WHERE id = $1 AND company_id = $2 AND status = 'pending_review' RETURNING *",
        [id, companyId]
      );
      return r.rows[0] || null;
    }
  };
}

function createMemoryIntakeRepository() {
  const rows = new Map();
  return {
    async findBySha(companyId, fileSha256) {
      return [...rows.values()].find((r) => r.company_id === companyId && r.file_sha256 === fileSha256 && r.status !== 'discarded') || null;
    },
    async insert(row) {
      const full = {
        id: crypto.randomUUID(),
        status: 'pending_review',
        reviewed_by_name: null,
        promoted_target_table: null,
        promoted_record_id: null,
        promoted_at: null,
        created_at: new Date().toISOString(),
        ...row
      };
      rows.set(full.id, full);
      return { ...full };
    },
    async list(companyId, limit = 50) {
      return [...rows.values()].filter((r) => r.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
    },
    async findById(id, companyId) {
      const found = rows.get(id);
      return found && found.company_id === companyId ? { ...found } : null;
    },
    async markPromoted(id, companyId, { reviewedByName, fields, targetTable, promotedRecordId }) {
      const found = rows.get(id);
      if (!found || found.company_id !== companyId || found.status !== 'pending_review') return null;
      found.status = 'promoted';
      found.reviewed_by_name = reviewedByName;
      found.extracted_fields = fields;
      found.promoted_target_table = targetTable;
      found.promoted_record_id = promotedRecordId;
      found.promoted_at = new Date().toISOString();
      return { ...found };
    },
    async discard(id, companyId) {
      const found = rows.get(id);
      if (!found || found.company_id !== companyId || found.status !== 'pending_review') return null;
      found.status = 'discarded';
      return { ...found };
    }
  };
}

function publicDraft(d) {
  return {
    id: d.id,
    documentType: d.document_type,
    filename: d.filename,
    mimeType: d.mime_type,
    fileSha256: d.file_sha256,
    fileSizeBytes: Number(d.file_size_bytes),
    extractedFields: d.extracted_fields || {},
    confidenceScore: Number(d.confidence_score),
    warnings: Array.isArray(d.warnings) ? d.warnings : [],
    status: d.status,
    reviewedByName: d.reviewed_by_name || null,
    promotedTargetTable: d.promoted_target_table || null,
    promotedRecordId: d.promoted_record_id || null,
    promotedAt: d.promoted_at || null,
    createdAt: d.created_at
  };
}

function createIntakeService({ repository, promoteHandler = null }) {
  return {
    async list(companyId) {
      return (await repository.list(companyId, 50)).map(publicDraft);
    },

    async extract(companyId, userId, input = {}) {
      const documentType = String(input.documentType || 'electricity_invoice');
      if (!ALLOWED_DOC_TYPES.has(documentType)) {
        return { error: 'INTAKE_INVALID_TYPE', status: 400, message: 'Loại chứng từ không hợp lệ.' };
      }
      const filename = String(input.filename || 'document.pdf').trim().slice(0, 200);
      const declaredMime = String(input.mimeType || 'text/plain').trim().toLowerCase();
      let buffer;
      if (input.contentBase64) {
        buffer = Buffer.from(String(input.contentBase64), 'base64');
      } else if (input.rawText) {
        buffer = Buffer.from(String(input.rawText), 'utf8');
      } else {
        return { error: 'INTAKE_EMPTY_FILE', status: 400, message: 'Cần cung cấp nội dung file hoặc văn bản OCR.' };
      }
      if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
        return { error: 'INTAKE_FILE_TOO_LARGE', status: 413, message: 'Kích thước file phải từ 1 byte đến tối đa 10MB.' };
      }
      const detectedMime = detectMagicMime(buffer, input.rawText ? 'text/plain' : declaredMime);
      if (!detectedMime) {
        return { error: 'INTAKE_UNSUPPORTED_FILE', status: 400, message: 'Định dạng file không được hỗ trợ (chỉ nhận PDF, PNG, JPEG hoặc văn bản OCR).' };
      }
      const fileSha256 = sha256(buffer);
      const dup = await repository.findBySha(companyId, fileSha256);
      if (dup) {
        return { error: 'INTAKE_DUPLICATE_FILE', status: 409, message: 'Chứng từ này đã được tải lên trước đó (trùng SHA-256).' };
      }
      if (!String(input.rawText || '').trim() && detectedMime !== 'text/plain') {
        return { error: 'INTAKE_TEXT_REQUIRED', status: 422, message: 'Hãy cung cấp văn bản OCR đã trích xuất từ chứng từ.' };
      }
      const ocrText = input.rawText || buffer.toString('utf8');
      const normalized = normalizeVietnameseDocument(documentType, ocrText, input.hints || {});
      const saved = await repository.insert({
        company_id: companyId,
        created_by: userId || null,
        document_type: documentType,
        filename,
        mime_type: detectedMime,
        file_sha256: fileSha256,
        file_size_bytes: buffer.length,
        extracted_fields: normalized.fields,
        confidence_score: normalized.confidence,
        warnings: normalized.warnings
      });
      return { draft: publicDraft(saved) };
    },

    async confirmPromote(companyId, userId, draftId, input = {}) {
      const reviewerName = String(input.reviewedByName || '').trim();
      if (!reviewerName || reviewerName.length > 120) {
        return { error: 'INTAKE_REVIEWER_REQUIRED', status: 400, message: 'Bắt buộc ghi rõ họ tên người đối chiếu trước khi ghi vào hệ thống.' };
      }
      const draft = await repository.findById(draftId, companyId);
      if (!draft) return null;
      if (draft.status !== 'pending_review') {
        return { error: 'INTAKE_ALREADY_PROCESSED', status: 409, message: 'Bản nháp OCR này đã được xử lý trước đó.' };
      }
      const mergedFields = { ...(draft.extracted_fields || {}), ...(input.fields || {}) };
      if (draft.document_type === 'electricity_invoice' || draft.document_type === 'fuel_invoice') {
        const month = parseVnBillingMonth(mergedFields.billingMonth);
        const qty = parseVnNumber(mergedFields.quantity);
        if (!month || qty === null || qty <= 0) {
          return { error: 'INTAKE_INVALID_FIELDS', status: 422, message: 'Kỳ hóa đơn (YYYY-MM) và sản lượng (> 0) là bắt buộc trước khi xác nhận.' };
        }
        mergedFields.billingMonth = month;
        mergedFields.quantity = qty;
      }
      const targetTable = draft.document_type === 'electricity_invoice'
        ? 'electricity_invoices'
        : draft.document_type === 'fuel_invoice'
          ? 'fuel_invoices'
          : 'export_documents';
      if (!promoteHandler) throw new Error('OCR writer unavailable');
      const promotedRecordId = await promoteHandler({ companyId, userId, draft, fields: mergedFields, targetTable, reviewerName });
      if (!promotedRecordId) throw new Error('Missing OCR destination record');
      const updated = await repository.markPromoted(draftId, companyId, {
        reviewedByName: reviewerName,
        fields: mergedFields,
        targetTable,
        promotedRecordId
      });
      return { draft: publicDraft(updated) };
    },

    async discard(companyId, draftId) {
      const updated = await repository.discard(draftId, companyId);
      return updated ? publicDraft(updated) : null;
    }
  };
}

module.exports = {
  createIntakeService,
  createPgIntakeRepository,
  createMemoryIntakeRepository,
  normalizeVietnameseDocument,
  parseVnNumber,
  parseVnBillingMonth,
  detectMagicMime
};
