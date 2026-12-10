/** Lưu trữ Báo cáo AI trong bảng ai_reports (file XLSX/PDF lưu dạng bytea). */
const crypto = require('crypto');

const LIGHT_COLUMNS = `id, company_id, created_by, definition_code, definition_version, question_set_version, params, use_sample, locale,
  status, error_code, error_message, title, period_label, subject_label, snapshot_sha256, xlsx_sha256, pdf_sha256,
  ai_provider, ai_model, prompt_sha256, guard_result, reviewed_by_name, reviewed_at, created_at, updated_at, completed_at,
  (xlsx IS NOT NULL) AS has_xlsx, (pdf IS NOT NULL) AS has_pdf`;
const JSON_COLUMNS = new Set(['params', 'snapshot', 'assessment', 'guard_result']);
const UPDATABLE = new Set([
  'status', 'error_code', 'error_message', 'title', 'period_label', 'subject_label', 'snapshot', 'snapshot_sha256',
  'xlsx', 'xlsx_sha256', 'pdf', 'pdf_sha256', 'ai_provider', 'ai_model', 'prompt_sha256', 'assessment', 'guard_result',
  'reviewed_by_name', 'reviewed_at', 'completed_at', 'locale'
]);

function createPgRepository(db) {
  return {
    async insert(row) {
      const r = await db.query(`
        INSERT INTO ai_reports (company_id, created_by, definition_code, definition_version, question_set_version, params, use_sample, locale, status, title)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 'queued', $9)
        RETURNING ${LIGHT_COLUMNS}`,
      [row.company_id, row.created_by, row.definition_code, row.definition_version, row.question_set_version, JSON.stringify(row.params || {}), Boolean(row.use_sample), row.locale || 'vi', row.title]);
      return r.rows[0];
    },
    async update(id, companyId, patch) {
      const keys = Object.keys(patch).filter((k) => UPDATABLE.has(k));
      if (!keys.length) return this.findById(id, companyId);
      const sets = keys.map((k, i) => `${k} = $${i + 3}${JSON_COLUMNS.has(k) ? '::jsonb' : ''}`);
      const values = keys.map((k) => (JSON_COLUMNS.has(k) && patch[k] !== null ? JSON.stringify(patch[k]) : patch[k]));
      const r = await db.query(`UPDATE ai_reports SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND company_id = $2 RETURNING ${LIGHT_COLUMNS}`, [id, companyId, ...values]);
      return r.rows[0] || null;
    },
    async findById(id, companyId) {
      const r = await db.query('SELECT *, (xlsx IS NOT NULL) AS has_xlsx, (pdf IS NOT NULL) AS has_pdf FROM ai_reports WHERE id = $1 AND company_id = $2', [id, companyId]);
      return r.rows[0] || null;
    },
    async findLight(id, companyId) {
      const r = await db.query(`SELECT ${LIGHT_COLUMNS} FROM ai_reports WHERE id = $1 AND company_id = $2`, [id, companyId]);
      return r.rows[0] || null;
    },
    /** Như findLight, kèm snapshot + assessment để tính kiểm tra trước phát hành (không tải tệp). */
    async findForChecks(id, companyId) {
      const r = await db.query(`SELECT ${LIGHT_COLUMNS}, snapshot, assessment FROM ai_reports WHERE id = $1 AND company_id = $2`, [id, companyId]);
      return r.rows[0] || null;
    },
    /** Số báo cáo đang chạy (bỏ qua bản kẹt quá 1 giờ để không chặn mãi). */
    async countActive(companyId) {
      const r = await db.query(`SELECT count(*)::int AS n FROM ai_reports
        WHERE company_id = $1 AND status IN ('queued', 'computing', 'data_ready', 'assessing')
          AND updated_at > now() - interval '1 hour'`, [companyId]);
      return r.rows[0]?.n || 0;
    },
    async list(companyId, limit = 50) {
      const r = await db.query(`SELECT ${LIGHT_COLUMNS} FROM ai_reports WHERE company_id = $1 ORDER BY created_at DESC LIMIT $2`, [companyId, limit]);
      return r.rows;
    },
    async findReusable(companyId, code, snapshotSha256, questionSetVersion, excludeId, locale = 'vi') {
      const r = await db.query(`
        SELECT assessment, guard_result, ai_provider, ai_model, prompt_sha256 FROM ai_reports
        WHERE company_id = $1 AND definition_code = $2 AND snapshot_sha256 = $3 AND question_set_version = $4
          AND COALESCE(locale, 'vi') = $5
          AND id <> $6 AND status = 'completed' AND assessment IS NOT NULL
        ORDER BY completed_at DESC LIMIT 1`, [companyId, code, snapshotSha256, questionSetVersion, locale || 'vi', excludeId]);
      return r.rows[0] || null;
    }
  };
}

/** Bộ lưu trong bộ nhớ dùng cho test; giữ lịch sử trạng thái để kiểm tra luồng xử lý. */
function createMemoryRepository() {
  const rows = new Map();
  const statusHistory = new Map();
  const light = (row) => {
    if (!row) return null;
    const { xlsx, pdf, snapshot: _snapshot, assessment: _assessment, ...rest } = row;
    return { ...rest, has_xlsx: Boolean(xlsx), has_pdf: Boolean(pdf) };
  };
  let seq = 0;
  return {
    history: (id) => statusHistory.get(id) || [],
    async insert(row) {
      seq += 1;
      const id = crypto.randomUUID();
      const now = new Date(Date.UTC(2026, 11, 4, 10, 0, seq)).toISOString();
      const full = { id, status: 'queued', locale: 'vi', created_at: now, updated_at: now, completed_at: null, xlsx: null, pdf: null, snapshot: null, assessment: null, ...row };
      rows.set(id, full);
      statusHistory.set(id, ['queued']);
      return light(full);
    },
    async update(id, companyId, patch) {
      const row = rows.get(id);
      if (!row || row.company_id !== companyId) return null;
      Object.assign(row, Object.fromEntries(Object.entries(patch).filter(([k]) => UPDATABLE.has(k))), { updated_at: new Date().toISOString() });
      if (patch.status) statusHistory.get(id).push(patch.status);
      return light(row);
    },
    async findById(id, companyId) {
      const row = rows.get(id);
      return row && row.company_id === companyId ? { ...row, has_xlsx: Boolean(row.xlsx), has_pdf: Boolean(row.pdf) } : null;
    },
    async findLight(id, companyId) {
      const row = rows.get(id);
      return row && row.company_id === companyId ? light(row) : null;
    },
    async findForChecks(id, companyId) {
      const row = rows.get(id);
      return row && row.company_id === companyId ? { ...light(row), snapshot: row.snapshot || null, assessment: row.assessment || null } : null;
    },
    async countActive(companyId) {
      return [...rows.values()].filter((r) => r.company_id === companyId && ['queued', 'computing', 'data_ready', 'assessing'].includes(r.status)).length;
    },
    async list(companyId, limit = 50) {
      return [...rows.values()].filter((r) => r.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit).map(light);
    },
    async findReusable(companyId, code, snapshotSha256, questionSetVersion, excludeId, locale = 'vi') {
      const targetLocale = locale || 'vi';
      return [...rows.values()].find((r) => r.company_id === companyId && r.definition_code === code && r.snapshot_sha256 === snapshotSha256
        && r.question_set_version === questionSetVersion && (r.locale || 'vi') === targetLocale
        && r.id !== excludeId && r.status === 'completed' && r.assessment) || null;
    }
  };
}

module.exports = { createPgRepository, createMemoryRepository };
