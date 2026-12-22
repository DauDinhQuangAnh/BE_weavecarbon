/**
 * Wave C — Smart Excel / CSV Import Engine (Tasks 23-24).
 * - Dynamic ExcelJS templates for 5 domains.
 * - Dry-Run validation up to 2000 rows: units, VN timezone day-01 date bucketing (`01/11/2026` -> `2026-11`), duplicates.
 * - Highlighted error-row XLSX export.
 * - Idempotent commit (duplicate idempotencyKey returns existing result without double-inserting).
 */
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { parseVnNumber, parseVnBillingMonth } = require('./intakeService');

const { fuelSpec } = require('./workspaceWrites');
const MAX_ROWS = 2000;

const DOMAIN_SCHEMAS = {
  electricity_invoices: {
    label: 'Hóa đơn điện (Scope 2)',
    columns: [
      { key: 'billing_month', header: 'Kỳ hóa đơn (YYYY-MM hoặc DD/MM/YYYY)', required: true, type: 'month' },
      { key: 'facility_name', header: 'Tên cơ sở', required: true, type: 'text' },
      { key: 'invoice_number', header: 'Số hóa đơn', required: false, type: 'text' },
      { key: 'kwh', header: 'Sản lượng điện (kWh)', required: true, type: 'positive_number' },
      { key: 'provider', header: 'Đơn vị cung cấp (EVN...)', required: false, type: 'text' }
    ],
    sampleRow: ['2026-11', 'Nhà máy Bình Dương', 'EVN-2026-1101', 125400, 'EVNSPC']
  },
  fuel_invoices: {
    label: 'Hóa đơn nhiên liệu (Scope 1)',
    columns: [
      { key: 'billing_month', header: 'Kỳ hóa đơn (YYYY-MM hoặc DD/MM/YYYY)', required: true, type: 'month' },
      { key: 'facility_name', header: 'Tên cơ sở', required: true, type: 'text' },
      { key: 'fuel_type', header: 'Loại nhiên liệu (DO/FO/LPG/Coal/Biomass)', required: true, type: 'text' },
      { key: 'quantity', header: 'Số lượng', required: true, type: 'positive_number' },
      { key: 'unit', header: 'Đơn vị (L/kg/m3)', required: true, type: 'text' }
    ],
    sampleRow: ['01/11/2026', 'Nhà máy Bình Dương', 'LPG', 1200, 'kg']
  },
  corporate_ghg_activity: {
    label: 'Hoạt động kiểm kê KNK (Scope 1-2)',
    columns: [
      { key: 'activity_date', header: 'Ngày hoạt động (DD/MM/YYYY hoặc YYYY-MM-DD)', required: true, type: 'month' },
      { key: 'facility_name', header: 'Tên cơ sở', required: true, type: 'text' },
      { key: 'scope', header: 'Scope (1 hoặc 2)', required: true, type: 'scope' },
      { key: 'source_name', header: 'Nguồn phát thải', required: true, type: 'text' },
      { key: 'quantity', header: 'Số lượng', required: true, type: 'positive_number' },
      { key: 'unit', header: 'Đơn vị', required: true, type: 'text' }
    ],
    sampleRow: ['01/11/2026', 'Xưởng nhuộm số 1', '1', 'Nồi hơi sinh khối / LPG', 450, 'kg']
  },
  suppliers: {
    label: 'Danh sách nhà cung cấp (Scope 3)',
    columns: [
      { key: 'supplier_name', header: 'Tên nhà cung cấp', required: true, type: 'text' },
      { key: 'supplier_email', header: 'Email liên hệ', required: true, type: 'email' },
      { key: 'material_supplied', header: 'Nguyên vật liệu cung cấp', required: false, type: 'text' },
      { key: 'country', header: 'Quốc gia', required: false, type: 'text' }
    ],
    sampleRow: ['Công ty Sợi Xanh VN', 'esg@soixanh.vn', 'Sợi Cotton tái chế 40%', 'VN']
  },
  shipments: {
    label: 'Lô hàng vận chuyển',
    columns: [
      { key: 'shipment_code', header: 'Mã lô hàng', required: true, type: 'text' },
      { key: 'departure_date', header: 'Ngày xuất hàng (YYYY-MM-DD hoặc DD/MM/YYYY)', required: true, type: 'month' },
      { key: 'origin_country', header: 'Nước đi', required: true, type: 'text' },
      { key: 'destination_country', header: 'Nước đến', required: true, type: 'text' },
      { key: 'transport_mode', header: 'Phương thức (sea/road/air/rail)', required: true, type: 'text' },
      { key: 'distance_km', header: 'Quãng đường (km)', required: true, type: 'positive_number' },
      { key: 'weight_kg', header: 'Khối lượng (kg)', required: true, type: 'positive_number' }
    ],
    sampleRow: ['SHP-2026-088', '15/11/2026', 'VN', 'DE', 'sea', 16800, 12400]
  }
};

async function buildTemplateWorkbook(domain) {
  const schema = DOMAIN_SCHEMAS[domain];
  if (!schema) return null;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WeaveCarbon';
  const ws = wb.addWorksheet('Template');
  ws.addRow(schema.columns.map((c) => c.key));
  ws.addRow(schema.columns.map((c) => c.header));
  ws.addRow(schema.sampleRow);
  ws.getRow(1).font = { bold: true, color: { argb: 'FF046A38' } };
  ws.getRow(2).font = { italic: true, color: { argb: 'FF555555' } };
  ws.columns = schema.columns.map(() => ({ width: 28 }));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function buildErrorWorkbook(domain, rowErrors) {
  const schema = DOMAIN_SCHEMAS[domain];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WeaveCarbon';
  const ws = wb.addWorksheet('Import_Errors');
  ws.addRow(['Dòng', ...schema.columns.map((c) => c.key), 'Lý do lỗi']);
  ws.getRow(1).font = { bold: true };
  for (const err of rowErrors) {
    const r = ws.addRow([err.rowNumber, ...schema.columns.map((c) => err.raw?.[c.key] ?? ''), err.errors.join('; ')]);
    r.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDECEA' } };
    });
  }
  ws.columns = [{ width: 10 }, ...schema.columns.map(() => ({ width: 24 })), { width: 48 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function validateRows(domain, rawRows) {
  const schema = DOMAIN_SCHEMAS[domain];
  if (!schema) return { error: 'SMART_IMPORT_INVALID_DOMAIN', status: 400, message: 'Loại dữ liệu nhập không hỗ trợ.' };
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return { error: 'SMART_IMPORT_EMPTY', status: 400, message: 'Không có dòng dữ liệu nào để kiểm tra.' };
  }
  if (rawRows.length > MAX_ROWS) {
    return { error: 'SMART_IMPORT_TOO_MANY_ROWS', status: 400, message: `Chỉ hỗ trợ tối đa ${MAX_ROWS} dòng mỗi lần nhập.` };
  }
  const seenKeys = new Set();
  const validRows = [];
  const rowErrors = [];

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 1;
    const errors = [];
    const normalized = {};
    for (const col of schema.columns) {
      const val = raw?.[col.key];
      const empty = val === undefined || val === null || String(val).trim() === '';
      if (col.required && empty) {
        errors.push(`Thiếu ${col.header}`);
        continue;
      }
      if (empty) {
        normalized[col.key] = null;
        continue;
      }
      if (col.type === 'month') {
        const month = parseVnBillingMonth(val);
        if (!month) errors.push(`${col.key} sai định dạng ngày/kỳ (${val})`);
        else normalized[col.key] = month;
      } else if (col.type === 'positive_number') {
        const num = parseVnNumber(val);
        if (num === null || num <= 0) errors.push(`${col.key} phải là số dương (${val})`);
        else normalized[col.key] = num;
      } else if (col.type === 'scope') {
        const clean = String(val).replace(/scope/i, '').trim();
        if (!['1', '2'].includes(clean)) errors.push(`Scope phải là 1 hoặc 2 (${val})`);
        else normalized[col.key] = Number(clean);
      } else if (col.type === 'email') {
        const email = String(val).trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`Email không hợp lệ (${val})`);
        else normalized[col.key] = email;
      } else {
        normalized[col.key] = String(val).trim();
      }
    }
    if (domain === 'fuel_invoices' && !fuelSpec(normalized.fuel_type, normalized.unit)) {
      errors.push('Loại nhiên liệu và đơn vị không tương thích');
    }
    if (domain === 'shipments' && !['sea','road','air','rail'].includes(normalized.transport_mode)) {
      errors.push('Phương thức vận chuyển không hợp lệ');
    }
    for (const field of ['departure', 'activity']) {
      const key = field + '_date';
      if (!normalized[key]) continue;
      const date = String(raw[key]).trim();
      const vn = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      const iso = vn ? [vn[3], vn[2].padStart(2,'0'), vn[1].padStart(2,'0')].join('-') : date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
          new Date(iso).toISOString().slice(0,10) !== iso) errors.push('Ngày không hợp lệ: ' + date);
      else normalized[field + '_day'] = iso;
    }
    const dedupeSig = JSON.stringify(normalized);
    if (!errors.length && seenKeys.has(dedupeSig)) {
      errors.push('Dòng bị trùng lặp trong cùng file tải lên');
    }
    if (errors.length) {
      rowErrors.push({ rowNumber, raw, errors });
    } else {
      seenKeys.add(dedupeSig);
      validRows.push({ rowNumber, data: normalized });
    }
  });

  return { validRows, rowErrors };
}

function createPgSmartImportRepository(db, locked = false) {
  return {
    async insert(row) {
      const r = await db.query(`
        INSERT INTO smart_import_jobs (
          company_id, created_by, domain, filename, status, total_rows, valid_rows, error_rows, parsed_rows, row_errors
        ) VALUES ($1,$2,$3,$4,'validated',$5,$6,$7,$8::jsonb,$9::jsonb)
        RETURNING *`,
      [
        row.company_id, row.created_by, row.domain, row.filename, row.total_rows, row.valid_rows,
        row.error_rows, JSON.stringify(row.parsed_rows || []), JSON.stringify(row.row_errors || [])
      ]);
      return r.rows[0];
    },
    async findById(id, companyId) {
      const r = await db.query('SELECT * FROM smart_import_jobs WHERE id = $1 AND company_id = $2' + (locked ? ' FOR UPDATE' : ''), [id, companyId]);
      return r.rows[0] || null;
    },
    async findByIdempotency(companyId, idempotencyKey) {
      const r = await db.query('SELECT * FROM smart_import_jobs WHERE company_id = $1 AND idempotency_key = $2 LIMIT 1', [companyId, idempotencyKey]);
      return r.rows[0] || null;
    },
    async markCommitted(id, companyId, { idempotencyKey, committedCount, writtenIds }) {
      const r = await db.query(`
        UPDATE smart_import_jobs
        SET status = 'committed', idempotency_key = $3, committed_count = $4, written_ids = $5, committed_at = now()
        WHERE id = $1 AND company_id = $2 AND status = 'validated'
        RETURNING *`, [id, companyId, idempotencyKey || null, committedCount, writtenIds]);
      return r.rows[0] || null;
    },
    async list(companyId, limit = 30) {
      const r = await db.query('SELECT id, domain, filename, status, total_rows, valid_rows, error_rows, committed_count, committed_at, created_at FROM smart_import_jobs WHERE company_id = $1 ORDER BY created_at DESC LIMIT $2', [companyId, limit]);
      return r.rows;
    }
  };
}

function createMemorySmartImportRepository() {
  const rows = new Map();
  return {
    async insert(row) {
      const full = {
        id: crypto.randomUUID(),
        status: 'validated',
        idempotency_key: null,
        committed_count: 0,
        committed_at: null,
        created_at: new Date().toISOString(),
        ...row
      };
      rows.set(full.id, full);
      return { ...full };
    },
    async findById(id, companyId) {
      const found = rows.get(id);
      return found && found.company_id === companyId ? { ...found } : null;
    },
    async findByIdempotency(companyId, idempotencyKey) {
      const found = [...rows.values()].find((r) => r.company_id === companyId && r.idempotency_key === idempotencyKey);
      return found ? { ...found } : null;
    },
    async markCommitted(id, companyId, { idempotencyKey, committedCount }) {
      const found = rows.get(id);
      if (!found || found.company_id !== companyId || found.status !== 'validated') return null;
      found.status = 'committed';
      found.idempotency_key = idempotencyKey || null;
      found.committed_count = committedCount;
      found.committed_at = new Date().toISOString();
      return { ...found };
    },
    async list(companyId, limit = 30) {
      return [...rows.values()].filter((r) => r.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
    }
  };
}

function publicJob(j, includeDetails = false) {
  return {
    id: j.id,
    domain: j.domain,
    filename: j.filename,
    status: j.status,
    totalRows: Number(j.total_rows),
    validRows: Number(j.valid_rows),
    errorRows: Number(j.error_rows),
    committedCount: Number(j.committed_count || 0),
    writtenIds: j.written_ids || [],
    committedAt: j.committed_at || null,
    createdAt: j.created_at,
    ...(includeDetails ? { previewRows: (j.parsed_rows || []).slice(0, 20), rowErrors: (j.row_errors || []).slice(0, 100) } : {})
  };
}

function createSmartImportService({ repository, commitHandler = null }) {
  return {
    listDomains: () => Object.entries(DOMAIN_SCHEMAS).map(([domain, s]) => ({
      domain,
      label: s.label,
      columns: s.columns
    })),

    async getTemplate(domain) {
      const buffer = await buildTemplateWorkbook(domain);
      if (!buffer) return null;
      return {
        buffer,
        filename: `WeaveCarbon_Template_${domain}.xlsx`,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      };
    },

    async validate(companyId, userId, input = {}) {
      const domain = String(input.domain || '');
      const filename = String(input.filename || `${domain}.xlsx`).trim().slice(0, 200);
      let rows = input.rows;
      if (!rows && input.csvText) {
        const { Readable } = require('node:stream');
        try {
          const sheet = await new ExcelJS.Workbook().csv.read(Readable.from([String(input.csvText)]), {
            map: (value) => value, parserOptions: { ignoreEmpty: true, trim: true }
          });
          const [headers, ...records] = sheet.getSheetValues().slice(1).map((r) => r.slice(1));
          if (!headers || new Set(headers).size !== headers.length || records.some((r) => r.length > headers.length)) {
            throw new Error('CSV columns');
          }
          rows = records.map((cells) => Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ''])));
        } catch {
          return { error: 'SMART_IMPORT_CSV', status: 422, message: 'Kiểm tra tiêu đề, dấu phẩy và dấu ngoặc kép trong CSV.' };
        }
      }
      const checked = validateRows(domain, rows);
      if (checked.error) return checked;
      const saved = await repository.insert({
        company_id: companyId,
        created_by: userId || null,
        domain,
        filename,
        total_rows: rows.length,
        valid_rows: checked.validRows.length,
        error_rows: checked.rowErrors.length,
        parsed_rows: checked.validRows,
        row_errors: checked.rowErrors
      });
      return { job: publicJob(saved, true) };
    },

    async getErrorFile(companyId, jobId) {
      const job = await repository.findById(jobId, companyId);
      if (!job) return null;
      const buffer = await buildErrorWorkbook(job.domain, job.row_errors || []);
      return {
        buffer,
        filename: `Errors_${job.domain}_${job.id.slice(0, 8)}.xlsx`,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      };
    },

    async commit(companyId, userId, jobId, { idempotencyKey = null } = {}) {
      if (idempotencyKey) {
        const existing = await repository.findByIdempotency(companyId, idempotencyKey);
        if (existing && existing.id !== jobId) {
          return { error: 'KEY_REUSED', status: 409, message: 'Mã giao dịch thuộc phiên nhập khác.' };
        }
      }
      const job = await repository.findById(jobId, companyId);
      if (!job) return null;
      if (job.status === 'committed' && job.written_ids === null) {
        return { error: 'UNVERIFIED_IMPORT', status: 409, message: 'Phiên cũ chưa có đối soát. Kiểm tra dữ liệu đích trước khi nhập lại.' };
      }
      if (job.status === 'committed') return { job: publicJob(job, false), idempotentReplay: true };
      const rows = Array.isArray(job.parsed_rows) ? job.parsed_rows : [];
      if (!rows.length) {
        return { error: 'SMART_IMPORT_NO_VALID_ROWS', status: 422, message: 'Không có dòng hợp lệ nào để ghi vào hệ thống.' };
      }
      if (!commitHandler) throw new Error('Import writer unavailable');
      const receipt = await commitHandler({ companyId, userId, domain: job.domain, rows, jobId });
      const writtenIds = Array.isArray(receipt) ? receipt : undefined;
      const committedCount = writtenIds ? writtenIds.length : receipt;
      if (committedCount !== rows.length) throw new Error('Incomplete import');
      const updated = await repository.markCommitted(jobId, companyId, { idempotencyKey, committedCount, writtenIds });
      return { job: publicJob(updated, false), idempotentReplay: false };
    },

    async listJobs(companyId) {
      return (await repository.list(companyId, 30)).map((j) => publicJob(j, false));
    }
  };
}

module.exports = {
  createSmartImportService,
  createPgSmartImportRepository,
  createMemorySmartImportRepository,
  DOMAIN_SCHEMAS,
  validateRows
};
