/**
 * Controlled External Share Links for AI Reports (Wave B — Tasks 11-12).
 * - Token stored as SHA-256 hash only; raw URL-safe token returned once at creation.
 * - Optional PIN hashed with scrypt; 5 failed attempts lock out the share for brute-force protection.
 * - PDF downloads apply translucent diagonal watermark via pdf.js without mutating stored report.
 * - Every view, PIN attempt, and download is recorded in immutable ai_report_share_events.
 */
const crypto = require('crypto');
const { buildReportPreview } = require('./preview');
const { getDefinition } = require('./definitions');

const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MINUTES = 15;
const DEFAULT_EXPIRY_DAYS = 14;
const MAX_EXPIRY_DAYS = 90;

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinHash(pin, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  const actual = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  const a = Buffer.from(actual, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function accessTokenSecret() {
  return process.env.AI_SHARE_TOKEN_SECRET || process.env.JWT_SECRET || 'weavecarbon-share-ephemeral-key';
}

function signShareAccess(shareId, expiresAtMs) {
  const payload = `${shareId}.${expiresAtMs}`;
  const sig = crypto.createHmac('sha256', accessTokenSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyShareAccess(token, shareId) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [id, expStr, sig] = parts;
  if (id !== shareId) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', accessTokenSecret()).update(`${id}.${expStr}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function mapPgShareRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    report_id: r.report_id,
    company_id: r.company_id,
    created_by: r.created_by,
    token_sha256: r.token_hash,
    recipient_name: r.recipient_label,
    recipient_email: r.recipient_email,
    recipient_type: r.audience === 'internal' ? 'partner' : r.audience,
    pin_hash: r.pin_hash,
    watermark_text: r.watermark_text,
    max_downloads: r.max_downloads,
    view_count: r.view_count,
    download_count: r.download_count,
    failed_pin_attempts: r.pin_failed_attempts,
    locked_until: r.pin_locked_until,
    expires_at: r.expires_at,
    revoked_at: r.revoked_at,
    last_accessed_at: null,
    created_at: r.created_at
  };
}

function toPgAudience(recipientType) {
  if (recipientType === 'verifier') return 'verifier';
  if (recipientType === 'partner' || recipientType === 'internal') return 'internal';
  if (recipientType === 'regulator') return 'regulator';
  return 'buyer';
}

function toPgEventType(eventType, format) {
  if (eventType === 'view') return 'viewed';
  if (eventType === 'download') return format === 'xlsx' ? 'downloaded_xlsx' : 'downloaded_pdf';
  if (eventType === 'pin_failed') return 'pin_failed';
  if (eventType === 'revoked') return 'revoked';
  if (eventType === 'created') return 'created';
  return null;
}

function createPgShareRepository(db) {
  return {
    async insertShare(row) {
      const r = await db.query(`
        INSERT INTO ai_report_shares (
          report_id, company_id, created_by, token_hash, recipient_label, recipient_email,
          audience, pin_hash, watermark_text, max_downloads, expires_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        RETURNING *`,
      [
        row.report_id, row.company_id, row.created_by, row.token_sha256, row.recipient_name, row.recipient_email,
        toPgAudience(row.recipient_type), row.pin_hash, row.watermark_text, row.max_downloads, row.expires_at
      ]);
      const mapped = mapPgShareRow(r.rows[0]);
      await db.query(
        'INSERT INTO ai_report_share_events (company_id, share_id, event_type) VALUES ($1, $2, $3)',
        [row.company_id, mapped.id, 'created']
      );
      return mapped;
    },
    async listByReport(reportId, companyId) {
      const r = await db.query(`
        SELECT * FROM ai_report_shares
        WHERE report_id = $1 AND company_id = $2
        ORDER BY created_at DESC`, [reportId, companyId]);
      return r.rows.map(mapPgShareRow);
    },
    async findByTokenHash(tokenHash) {
      const r = await db.query('SELECT * FROM ai_report_shares WHERE token_hash = $1 LIMIT 1', [tokenHash]);
      return mapPgShareRow(r.rows[0]);
    },
    async revoke(shareId, reportId, companyId) {
      const r = await db.query(`
        UPDATE ai_report_shares SET revoked_at = now()
        WHERE id = $1 AND report_id = $2 AND company_id = $3 AND revoked_at IS NULL
        RETURNING *`, [shareId, reportId, companyId]);
      return mapPgShareRow(r.rows[0]);
    },
    async incrementViews(shareId) {
      await db.query('UPDATE ai_report_shares SET view_count = view_count + 1 WHERE id = $1', [shareId]);
    },
    async incrementDownloads(shareId) {
      const r = await db.query(`
        UPDATE ai_report_shares
        SET download_count = download_count + 1
        WHERE id = $1 AND (max_downloads IS NULL OR download_count < max_downloads)
        RETURNING *`, [shareId]);
      return mapPgShareRow(r.rows[0]);
    },
    async recordPinFailure(shareId, lockedUntil) {
      const r = await db.query(`
        UPDATE ai_report_shares
        SET pin_failed_attempts = pin_failed_attempts + 1,
            pin_locked_until = COALESCE($2, pin_locked_until)
        WHERE id = $1
        RETURNING *`, [shareId, lockedUntil]);
      return mapPgShareRow(r.rows[0]);
    },
    async resetPinFailures(shareId) {
      await db.query('UPDATE ai_report_shares SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1', [shareId]);
    },
    async insertEvent(shareId, eventType, { ip = null, userAgent = null, format = null, companyId = null } = {}) {
      const pgType = toPgEventType(eventType, format);
      if (!pgType) return;
      let cid = companyId;
      if (!cid) {
        const lookup = await db.query('SELECT company_id FROM ai_report_shares WHERE id = $1 LIMIT 1', [shareId]);
        cid = lookup.rows[0]?.company_id;
      }
      if (!cid) return;
      await db.query(`
        INSERT INTO ai_report_share_events (company_id, share_id, event_type, ip_hash, user_agent)
        VALUES ($1, $2, $3, $4, $5)`,
      [cid, shareId, pgType, ip ? sha256(ip).slice(0, 32) : null, userAgent ? String(userAgent).slice(0, 240) : null]);
    },
    async listEvents(shareId, limit = 20) {
      const r = await db.query(`
        SELECT id, event_type, created_at
        FROM ai_report_share_events
        WHERE share_id = $1
        ORDER BY created_at DESC LIMIT $2`, [shareId, limit]);
      return r.rows.map((e) => ({
        id: e.id,
        event_type: e.event_type,
        file_format: e.event_type === 'downloaded_pdf' ? 'pdf' : (e.event_type === 'downloaded_xlsx' ? 'xlsx' : null),
        created_at: e.created_at
      }));
    }
  };
}

function createMemoryShareRepository() {
  const shares = new Map();
  const events = [];
  return {
    async insertShare(row) {
      const full = {
        id: crypto.randomUUID(),
        view_count: 0,
        download_count: 0,
        failed_pin_attempts: 0,
        locked_until: null,
        revoked_at: null,
        last_accessed_at: null,
        created_at: new Date().toISOString(),
        ...row
      };
      shares.set(full.id, full);
      return { ...full };
    },
    async listByReport(reportId, companyId) {
      return [...shares.values()]
        .filter((s) => s.report_id === reportId && s.company_id === companyId)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        .map((s) => ({ ...s }));
    },
    async findByTokenHash(tokenHash) {
      const found = [...shares.values()].find((s) => s.token_sha256 === tokenHash);
      return found ? { ...found } : null;
    },
    async revoke(shareId, reportId, companyId) {
      const found = shares.get(shareId);
      if (!found || found.report_id !== reportId || found.company_id !== companyId || found.revoked_at) return null;
      found.revoked_at = new Date().toISOString();
      return { ...found };
    },
    async incrementViews(shareId) {
      const found = shares.get(shareId);
      if (found) {
        found.view_count += 1;
        found.last_accessed_at = new Date().toISOString();
      }
    },
    async incrementDownloads(shareId) {
      const found = shares.get(shareId);
      if (!found) return null;
      if (found.max_downloads !== null && found.max_downloads !== undefined && found.download_count >= found.max_downloads) return null;
      found.download_count += 1;
      found.last_accessed_at = new Date().toISOString();
      return { ...found };
    },
    async recordPinFailure(shareId, lockedUntil) {
      const found = shares.get(shareId);
      if (!found) return null;
      found.failed_pin_attempts += 1;
      if (lockedUntil) found.locked_until = lockedUntil;
      return { ...found };
    },
    async resetPinFailures(shareId) {
      const found = shares.get(shareId);
      if (found) {
        found.failed_pin_attempts = 0;
        found.locked_until = null;
      }
    },
    async insertEvent(shareId, eventType, { ip = null, userAgent = null, format = null } = {}) {
      events.push({
        id: crypto.randomUUID(),
        share_id: shareId,
        event_type: eventType,
        ip_hash: ip ? sha256(ip).slice(0, 32) : null,
        user_agent: userAgent ? String(userAgent).slice(0, 240) : null,
        file_format: format,
        created_at: new Date().toISOString()
      });
    },
    async listEvents(shareId, limit = 20) {
      return events.filter((e) => e.share_id === shareId).slice(-limit).reverse();
    }
  };
}

function publicShareRecord(s) {
  return {
    id: s.id,
    reportId: s.report_id,
    recipientName: s.recipient_name,
    recipientEmail: s.recipient_email || null,
    recipientType: s.recipient_type,
    hasPin: Boolean(s.pin_hash),
    watermarkText: s.watermark_text || null,
    maxDownloads: s.max_downloads ?? null,
    viewCount: Number(s.view_count) || 0,
    downloadCount: Number(s.download_count) || 0,
    expiresAt: s.expires_at,
    revokedAt: s.revoked_at || null,
    lastAccessedAt: s.last_accessed_at || null,
    createdAt: s.created_at
  };
}

function createShareService({ shareRepository, reportRepository, reportService, now = () => new Date() }) {
  function checkShareActive(share) {
    if (!share) return { ok: false, status: 404, code: 'AI_SHARE_NOT_FOUND', message: 'Liên kết chia sẻ không tồn tại.' };
    if (share.revoked_at) return { ok: false, status: 410, code: 'AI_SHARE_REVOKED', message: 'Liên kết chia sẻ đã bị thu hồi.' };
    if (new Date(share.expires_at).getTime() <= now().getTime()) {
      return { ok: false, status: 410, code: 'AI_SHARE_EXPIRED', message: 'Liên kết chia sẻ đã hết hạn.' };
    }
    return { ok: true };
  }

  return {
    async createShare(reportId, companyId, userId, input = {}) {
      const report = await reportRepository.findLight(reportId, companyId);
      if (!report) return null;
      if (!['completed', 'partial'].includes(report.status)) {
        return { error: 'AI_REPORT_NOT_READY', status: 422, message: 'Chỉ chia sẻ được báo cáo đã có dữ liệu hoàn tất.' };
      }
      const recipientName = String(input.recipientName || '').trim().slice(0, 160);
      if (!recipientName) return { error: 'AI_SHARE_INVALID', status: 400, message: 'Tên bên nhận là bắt buộc.' };
      const recipientEmail = input.recipientEmail ? String(input.recipientEmail).trim().slice(0, 180) : null;
      const recipientType = ['buyer', 'verifier', 'partner'].includes(input.recipientType) ? input.recipientType : 'buyer';
      const days = Math.min(Math.max(Number(input.expiresInDays) || DEFAULT_EXPIRY_DAYS, 1), MAX_EXPIRY_DAYS);
      const maxDownloads = input.maxDownloads !== undefined && input.maxDownloads !== null && input.maxDownloads !== ''
        ? Math.max(1, Math.min(1000, Math.floor(Number(input.maxDownloads))))
        : null;
      const pin = input.pin ? String(input.pin).trim() : '';
      if (pin && (pin.length < 4 || pin.length > 20)) {
        return { error: 'AI_SHARE_INVALID_PIN', status: 400, message: 'Mã PIN phải dài từ 4 đến 20 ký tự.' };
      }
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const expiresAt = new Date(now().getTime() + days * 86400 * 1000).toISOString();
      const watermarkText = String(input.watermarkText || `CONFIDENTIAL — ${recipientName}`).trim().slice(0, 160);
      const saved = await shareRepository.insertShare({
        report_id: reportId,
        company_id: companyId,
        created_by: userId || null,
        token_sha256: sha256(rawToken),
        recipient_name: recipientName,
        recipient_email: recipientEmail,
        recipient_type: recipientType,
        pin_hash: pin ? hashPin(pin) : null,
        watermark_text: watermarkText,
        max_downloads: maxDownloads,
        expires_at: expiresAt
      });
      return {
        share: {
          ...publicShareRecord(saved),
          token: rawToken,
          sharePath: `/share/ai-report/${rawToken}`
        }
      };
    },

    async listShares(reportId, companyId) {
      const report = await reportRepository.findLight(reportId, companyId);
      if (!report) return null;
      const rows = await shareRepository.listByReport(reportId, companyId);
      return Promise.all(rows.map(async (s) => ({
        ...publicShareRecord(s),
        recentEvents: await shareRepository.listEvents(s.id, 10)
      })));
    },

    async revokeShare(reportId, shareId, companyId) {
      const revoked = await shareRepository.revoke(shareId, reportId, companyId);
      if (!revoked) return null;
      await shareRepository.insertEvent(revoked.id, 'revoked', {});
      return publicShareRecord(revoked);
    },

    async getPublicShare(rawToken, { accessToken = null, ip = null, userAgent = null } = {}) {
      const share = await shareRepository.findByTokenHash(sha256(rawToken));
      const check = checkShareActive(share);
      if (!check.ok) return check;
      const pinRequired = Boolean(share.pin_hash);
      const unlocked = !pinRequired || verifyShareAccess(accessToken, share.id);
      if (!unlocked) {
        return {
          ok: true,
          data: {
            pinRequired: true,
            recipientName: share.recipient_name,
            recipientType: share.recipient_type,
            expiresAt: share.expires_at
          }
        };
      }
      const row = await reportRepository.findById(share.report_id, share.company_id);
      if (!row) return { ok: false, status: 404, code: 'AI_REPORT_NOT_FOUND', message: 'Báo cáo không còn tồn tại.' };
      await shareRepository.incrementViews(share.id);
      await shareRepository.insertEvent(share.id, 'view', { ip, userAgent });
      const locale = row.locale === 'en' ? 'en' : 'vi';
      const definition = getDefinition(row.definition_code, locale);
      const preview = buildReportPreview(row, definition);
      return {
        ok: true,
        data: {
          pinRequired: false,
          share: {
            recipientName: share.recipient_name,
            recipientType: share.recipient_type,
            watermarkText: share.watermark_text,
            expiresAt: share.expires_at,
            maxDownloads: share.max_downloads,
            downloadCount: share.download_count
          },
          disclaimer: locale === 'en'
            ? 'AI-generated assessment — not independently verified. All figures are computed by WeaveCarbon from recorded company data.'
            : 'Đánh giá do AI tạo — chưa được xác minh độc lập. Mọi con số do hệ thống WeaveCarbon tính từ dữ liệu doanh nghiệp.',
          preview: {
            id: preview.id,
            code: preview.code,
            locale: preview.locale,
            title: preview.title,
            periodLabel: preview.periodLabel,
            subjectLabel: preview.subjectLabel,
            companyName: preview.companyName,
            useSample: preview.useSample,
            hasPdf: preview.hasPdf,
            hasXlsx: preview.hasXlsx,
            createdAt: preview.createdAt,
            kpis: preview.kpis,
            summary: preview.summary.map(({ statement, status, refs }) => ({ statement, status, refs })),
            answers: preview.answers.map(({ questionId, question, conclusion, status, confidence, evidence }) => ({
              questionId, question, conclusion, status, confidence,
              evidence: evidence.map(({ text, ref }) => ({ text, ref }))
            })),
            quality: {
              l3PlusPct: preview.quality.l3PlusPct,
              evidencePct: preview.quality.evidencePct,
              verifiedPct: preview.quality.verifiedPct,
              assessedItems: preview.quality.assessedItems,
              gapCount: preview.quality.gaps.length
            }
          }
        }
      };
    },

    async verifyPin(rawToken, pin, { ip = null, userAgent = null } = {}) {
      const share = await shareRepository.findByTokenHash(sha256(rawToken));
      const check = checkShareActive(share);
      if (!check.ok) return check;
      if (!share.pin_hash) {
        return { ok: true, accessToken: signShareAccess(share.id, now().getTime() + 2 * 3600 * 1000) };
      }
      if (share.locked_until && new Date(share.locked_until).getTime() > now().getTime()) {
        return { ok: false, status: 429, code: 'AI_SHARE_PIN_LOCKED', message: 'Nhập sai mã PIN quá nhiều lần. Vui lòng thử lại sau 15 phút.' };
      }
      if (!verifyPinHash(pin, share.pin_hash)) {
        const nextAttempts = (Number(share.failed_pin_attempts) || 0) + 1;
        const lockUntil = nextAttempts >= MAX_PIN_ATTEMPTS
          ? new Date(now().getTime() + PIN_LOCK_MINUTES * 60 * 1000).toISOString()
          : null;
        await shareRepository.recordPinFailure(share.id, lockUntil);
        await shareRepository.insertEvent(share.id, 'pin_failed', { ip, userAgent });
        if (lockUntil) {
          return { ok: false, status: 429, code: 'AI_SHARE_PIN_LOCKED', message: 'Nhập sai mã PIN quá 5 lần. Liên kết tạm khóa trong 15 phút.' };
        }
        return { ok: false, status: 403, code: 'AI_SHARE_PIN_INVALID', message: 'Mã PIN không đúng.' };
      }
      await shareRepository.resetPinFailures(share.id);
      await shareRepository.insertEvent(share.id, 'pin_verified', { ip, userAgent });
      return { ok: true, accessToken: signShareAccess(share.id, now().getTime() + 2 * 3600 * 1000) };
    },

    async downloadPublicFile(rawToken, format, { accessToken = null, ip = null, userAgent = null } = {}) {
      const kind = String(format || 'pdf').toLowerCase();
      if (!['pdf', 'xlsx'].includes(kind)) {
        return { ok: false, status: 400, code: 'AI_REPORT_INVALID_FILE', message: 'Chỉ hỗ trợ pdf hoặc xlsx.' };
      }
      const share = await shareRepository.findByTokenHash(sha256(rawToken));
      const check = checkShareActive(share);
      if (!check.ok) return check;
      if (share.pin_hash && !verifyShareAccess(accessToken, share.id)) {
        return { ok: false, status: 403, code: 'AI_SHARE_PIN_REQUIRED', message: 'Vui lòng xác thực mã PIN trước khi tải file.' };
      }
      const updated = await shareRepository.incrementDownloads(share.id);
      if (!updated) {
        return { ok: false, status: 410, code: 'AI_SHARE_DOWNLOAD_LIMIT', message: 'Liên kết đã đạt giới hạn số lượt tải.' };
      }
      const file = await reportService.getFile(share.report_id, share.company_id, kind, {
        watermark: kind === 'pdf' ? (share.watermark_text || `CONFIDENTIAL — ${share.recipient_name}`) : null
      });
      if (!file) return { ok: false, status: 404, code: 'AI_REPORT_FILE_MISSING', message: 'Không tìm thấy file báo cáo.' };
      await shareRepository.insertEvent(share.id, 'download', { ip, userAgent, format: kind });
      return { ok: true, file };
    }
  };
}

module.exports = {
  createShareService,
  createPgShareRepository,
  createMemoryShareRepository,
  hashPin,
  verifyPinHash
};
