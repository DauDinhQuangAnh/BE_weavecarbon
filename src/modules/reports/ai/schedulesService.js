/**
 * Auto-Scheduled AI Reports (Wave B — Task 13).
 * Uses Asia/Ho_Chi_Minh (UTC+7) calendar math so day-01 monthly/quarterly triggers compute the exact previous VN period.
 */
const crypto = require('crypto');
const { getDefinition } = require('./definitions');
const { normalizeLocale } = require('./i18n/localize');

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function toVnParts(date) {
  const vn = new Date(date.getTime() + VN_OFFSET_MS);
  return { year: vn.getUTCFullYear(), month: vn.getUTCMonth() + 1, day: vn.getUTCDate() };
}

function fromVnDate(year, month, day, hour = 8) {
  return new Date(Date.UTC(year, month - 1, day, hour, 0, 0) - VN_OFFSET_MS);
}

/** Computes the next run timestamp (08:00 Asia/Ho_Chi_Minh) for monthly or quarterly schedules. */
function computeNextRunAt(frequency, dayOfMonth, fromDate = new Date()) {
  const day = Math.min(Math.max(Math.floor(Number(dayOfMonth) || 5), 1), 28);
  const { year, month } = toVnParts(fromDate);
  if (frequency === 'quarterly') {
    const qStartMonths = [1, 4, 7, 10];
    let targetMonth = qStartMonths.find((m) => fromVnDate(year, m, day) > fromDate);
    let targetYear = year;
    if (!targetMonth) {
      targetMonth = 1;
      targetYear += 1;
    }
    const candidate = fromVnDate(targetYear, targetMonth, day, 8);
    return candidate.toISOString();
  }
  // Monthly: if day in current VN month is still in future, schedule this month; else next month.
  const thisMonth = fromVnDate(year, month, day, 8);
  if (thisMonth.getTime() > fromDate.getTime()) return thisMonth.toISOString();
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return fromVnDate(nextYear, nextMonth, day, 8).toISOString();
}

/** Computes the previous VN period string for a scheduled run (handles day 01 correctly in Asia/Ho_Chi_Minh). */
function computeSchedulePeriod(frequency, runDate = new Date()) {
  const { year, month } = toVnParts(runDate);
  if (frequency === 'quarterly') {
    const currentQ = Math.floor((month - 1) / 3) + 1;
    const prevQ = currentQ === 1 ? 4 : currentQ - 1;
    const prevYear = currentQ === 1 ? year - 1 : year;
    return `${prevYear}-Q${prevQ}`;
  }
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
}

function createPgScheduleRepository(db) {
  return {
    async list(companyId) {
      const r = await db.query('SELECT * FROM ai_report_schedules WHERE company_id = $1 ORDER BY created_at DESC', [companyId]);
      return r.rows;
    },
    async insert(row) {
      const r = await db.query(`
        INSERT INTO ai_report_schedules (
          company_id, created_by, definition_code, locale, params, use_sample, frequency, day_of_month, recipients, enabled, next_run_at
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9::jsonb,$10,$11)
        RETURNING *`,
      [
        row.company_id, row.created_by, row.definition_code, row.locale, JSON.stringify(row.params || {}),
        Boolean(row.use_sample), row.frequency, row.day_of_month, JSON.stringify(row.recipients || []),
        Boolean(row.enabled), row.next_run_at
      ]);
      return r.rows[0];
    },
    async update(id, companyId, patch) {
      const allowed = ['locale', 'params', 'use_sample', 'frequency', 'day_of_month', 'recipients', 'enabled', 'next_run_at', 'last_run_at', 'last_report_id', 'last_error'];
      const keys = Object.keys(patch).filter((k) => allowed.includes(k));
      if (!keys.length) return null;
      const jsonCols = new Set(['params', 'recipients']);
      const sets = keys.map((k, i) => `${k} = $${i + 3}${jsonCols.has(k) ? '::jsonb' : ''}`);
      const vals = keys.map((k) => (jsonCols.has(k) ? JSON.stringify(patch[k]) : patch[k]));
      const r = await db.query(
        `UPDATE ai_report_schedules SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND company_id = $2 RETURNING *`,
        [id, companyId, ...vals]
      );
      return r.rows[0] || null;
    },
    async remove(id, companyId) {
      const r = await db.query('DELETE FROM ai_report_schedules WHERE id = $1 AND company_id = $2 RETURNING id', [id, companyId]);
      return Boolean(r.rows[0]);
    },
    async listDue(companyId, asOfIso) {
      const r = await db.query(`
        SELECT * FROM ai_report_schedules
        WHERE company_id = $1 AND enabled = TRUE AND next_run_at <= $2
        ORDER BY next_run_at ASC`, [companyId, asOfIso]);
      return r.rows;
    }
  };
}

function createMemoryScheduleRepository() {
  const rows = new Map();
  return {
    async list(companyId) {
      return [...rows.values()].filter((r) => r.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    },
    async insert(row) {
      const full = {
        id: crypto.randomUUID(),
        last_run_at: null,
        last_report_id: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...row
      };
      rows.set(full.id, full);
      return { ...full };
    },
    async update(id, companyId, patch) {
      const found = rows.get(id);
      if (!found || found.company_id !== companyId) return null;
      Object.assign(found, patch, { updated_at: new Date().toISOString() });
      return { ...found };
    },
    async remove(id, companyId) {
      const found = rows.get(id);
      if (!found || found.company_id !== companyId) return false;
      rows.delete(id);
      return true;
    },
    async listDue(companyId, asOfIso) {
      return [...rows.values()].filter((r) => r.company_id === companyId && r.enabled && new Date(r.next_run_at).getTime() <= new Date(asOfIso).getTime());
    }
  };
}

function publicSchedule(r) {
  return {
    id: r.id,
    code: r.definition_code,
    locale: r.locale || 'vi',
    params: r.params || {},
    useSample: Boolean(r.use_sample),
    frequency: r.frequency,
    dayOfMonth: Number(r.day_of_month),
    recipients: Array.isArray(r.recipients) ? r.recipients : [],
    enabled: Boolean(r.enabled),
    nextRunAt: r.next_run_at,
    lastRunAt: r.last_run_at || null,
    lastReportId: r.last_report_id || null,
    lastError: r.last_error || null,
    createdAt: r.created_at
  };
}

function createScheduleService({ repository, reportService, now = () => new Date() }) {
  return {
    async list(companyId) {
      return (await repository.list(companyId)).map(publicSchedule);
    },
    async create(companyId, userId, input = {}) {
      const code = String(input.code || '').toUpperCase();
      if (!getDefinition(code)) return { error: 'AI_REPORT_UNKNOWN', status: 400, message: 'Loại báo cáo không tồn tại.' };
      if (code === 'BC-08' && !/^\d{4,10}$/.test(String(input.params?.cnCode || '').replace(/[\s.]/g, ''))) {
        return { error: 'AI_REPORT_INVALID_PARAMS', status: 400, message: 'Báo cáo CBAM cần mã CN từ 4 đến 10 chữ số.' };
      }
      const locale = normalizeLocale(input.locale || 'vi');
      if (!locale) return { error: 'AI_REPORT_INVALID_LOCALE', status: 400, message: 'Ngôn ngữ chỉ hỗ trợ vi hoặc en.' };
      const frequency = ['monthly', 'quarterly'].includes(input.frequency) ? input.frequency : 'monthly';
      const dayOfMonth = Math.min(Math.max(Math.floor(Number(input.dayOfMonth) || 5), 1), 28);
      const recipients = Array.isArray(input.recipients)
        ? input.recipients.map((e) => String(e || '').trim()).filter((e) => e.includes('@')).slice(0, 20)
        : [];
      const nextRunAt = input.nextRunAt || computeNextRunAt(frequency, dayOfMonth, now());
      const saved = await repository.insert({
        company_id: companyId,
        created_by: userId || null,
        definition_code: code,
        locale,
        params: input.params && typeof input.params === 'object' ? input.params : {},
        use_sample: Boolean(input.useSample),
        frequency,
        day_of_month: dayOfMonth,
        recipients,
        enabled: input.enabled !== false,
        next_run_at: nextRunAt
      });
      return { schedule: publicSchedule(saved) };
    },
    async update(companyId, scheduleId, input = {}) {
      const patch = {};
      if (input.enabled !== undefined) patch.enabled = Boolean(input.enabled);
      if (input.frequency && ['monthly', 'quarterly'].includes(input.frequency)) patch.frequency = input.frequency;
      if (input.dayOfMonth !== undefined) patch.day_of_month = Math.min(Math.max(Math.floor(Number(input.dayOfMonth) || 5), 1), 28);
      if (input.locale) {
        const loc = normalizeLocale(input.locale);
        if (!loc) return { error: 'AI_REPORT_INVALID_LOCALE', status: 400, message: 'Ngôn ngữ chỉ hỗ trợ vi hoặc en.' };
        patch.locale = loc;
      }
      if (Array.isArray(input.recipients)) {
        patch.recipients = input.recipients.map((e) => String(e || '').trim()).filter((e) => e.includes('@')).slice(0, 20);
      }
      if (patch.frequency || patch.day_of_month) {
        const existing = (await repository.list(companyId)).find((row) => row.id === scheduleId);
        if (!existing) return null;
        patch.next_run_at = computeNextRunAt(patch.frequency || existing.frequency, patch.day_of_month || existing.day_of_month, now());
      }
      const updated = await repository.update(scheduleId, companyId, patch);
      return updated ? { schedule: publicSchedule(updated) } : null;
    },
    async remove(companyId, scheduleId) {
      return repository.remove(scheduleId, companyId);
    },
    async runDue(companyId, userId = null) {
      const current = now();
      const due = await repository.listDue(companyId, current.toISOString());
      const triggered = [];
      const failures = [];
      for (const s of due) {
        const autoPeriod = computeSchedulePeriod(s.frequency, new Date(s.next_run_at));
        const def = getDefinition(s.definition_code);
        const params = { ...(s.params || {}) };
        if (def?.params?.some((p) => p.key === 'period') && !params.period) {
          const quarterlyOnly = ['BC-08', 'BC-11'].includes(s.definition_code);
          params.period = quarterlyOnly && s.frequency === 'monthly' ? autoPeriod.slice(0, 4) : autoPeriod;
        }
        if (def?.params?.some((p) => p.key === 'reportingYear') && !params.reportingYear) params.reportingYear = Number(autoPeriod.slice(0,4));
        const created = await reportService.createReport(companyId, userId || s.created_by, {
          code: s.definition_code,
          params,
          useSample: Boolean(s.use_sample),
          locale: s.locale || 'vi'
        });
        const nextRunAt = computeNextRunAt(s.frequency, s.day_of_month, current);
        if (created.blocked || !created.report?.id) {
          const reason = created.message || created.code || 'Không thể tạo báo cáo.';
          failures.push({ scheduleId: s.id, reason });
          const retry = created.code === 'AI_REPORT_TOO_MANY_RUNNING';
          await repository.update(s.id, companyId, { last_error: reason,
            next_run_at: retry ? new Date(current.getTime() + 300000).toISOString() : nextRunAt });
          continue;
        }
        await repository.update(s.id, companyId, {
          last_run_at: current.toISOString(), last_error: null,
          last_report_id: created.report?.id || s.last_report_id,
          next_run_at: nextRunAt
        });
        triggered.push({
          scheduleId: s.id,
          code: s.definition_code,
          period: params.period || String(params.reportingYear || autoPeriod),
          reportId: created.report?.id || null,
          blocked: created.blocked ? created.code : null
        });
      }
      return { checked: due.length, triggered, failures };
    }
  };
}

module.exports = {
  createScheduleService,
  createPgScheduleRepository,
  createMemoryScheduleRepository,
  computeNextRunAt,
  computeSchedulePeriod
};
