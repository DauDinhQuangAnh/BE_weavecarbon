/**
 * Wave C — Supplier Magic-Link Portal (Tasks 21-22).
 * - Generates single-use / time-limited magic links (token stored as SHA-256 hash only).
 * - Suppliers submit primary Scope 3 carbon data without login.
 * - Submissions stay in `pending_review` until admin approves (promoting quality_level to L4).
 */
const crypto = require('crypto');

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function createPgSupplierPortalRepository(db) {
  return {
    async insertToken(row) {
      const r = await db.query(`
        INSERT INTO supplier_portal_tokens (
          company_id, created_by, supplier_name, supplier_email, material_supplied, reporting_period, token_sha256, expires_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING *`,
      [row.company_id, row.created_by, row.supplier_name, row.supplier_email, row.material_supplied, row.reporting_period, row.token_sha256, row.expires_at]);
      return r.rows[0];
    },
    async listTokens(companyId) {
      const r = await db.query('SELECT * FROM supplier_portal_tokens WHERE company_id = $1 ORDER BY created_at DESC LIMIT 100', [companyId]);
      return r.rows;
    },
    async findTokenByHash(tokenHash) {
      const r = await db.query('SELECT * FROM supplier_portal_tokens WHERE token_sha256 = $1 LIMIT 1', [tokenHash]);
      return r.rows[0] || null;
    },
    async markTokenUsed(tokenId) {
      await db.query('UPDATE supplier_portal_tokens SET used_at = now() WHERE id = $1', [tokenId]);
    },
    async revokeToken(tokenId, companyId) {
      const r = await db.query('UPDATE supplier_portal_tokens SET revoked_at = now() WHERE id = $1 AND company_id = $2 AND revoked_at IS NULL RETURNING *', [tokenId, companyId]);
      return r.rows[0] || null;
    },
    async insertSubmission(row) {
      const r = await db.query(`
        INSERT INTO supplier_portal_submissions (
          token_id, company_id, supplier_name, material_supplied, reporting_period,
          submitted_by_name, submitted_by_email, emission_factor_kgco2e_per_kg, total_emissions_tco2e,
          electricity_kwh, recycled_content_pct, methodology_note, evidence_filename, evidence_sha256,
          status, quality_level
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'pending_review','L2')
        RETURNING *`,
      [
        row.token_id, row.company_id, row.supplier_name, row.material_supplied, row.reporting_period,
        row.submitted_by_name, row.submitted_by_email, row.emission_factor_kgco2e_per_kg, row.total_emissions_tco2e,
        row.electricity_kwh, row.recycled_content_pct, row.methodology_note, row.evidence_filename, row.evidence_sha256
      ]);
      return r.rows[0];
    },
    async listSubmissions(companyId) {
      const r = await db.query('SELECT * FROM supplier_portal_submissions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 100', [companyId]);
      return r.rows;
    },
    async reviewSubmission(id, companyId, { status, qualityLevel, reviewedBy, reviewedByName, reviewNote }) {
      const r = await db.query(`
        UPDATE supplier_portal_submissions
        SET status = $3, quality_level = $4, reviewed_by = $5, reviewed_by_name = $6, review_note = $7, reviewed_at = now()
        WHERE id = $1 AND company_id = $2 AND status = 'pending_review'
        RETURNING *`,
      [id, companyId, status, qualityLevel, reviewedBy || null, reviewedByName, reviewNote || null]);
      return r.rows[0] || null;
    }
  };
}

function createMemorySupplierPortalRepository() {
  const tokens = new Map();
  const submissions = new Map();
  return {
    async insertToken(row) {
      const full = { id: crypto.randomUUID(), revoked_at: null, used_at: null, created_at: new Date().toISOString(), ...row };
      tokens.set(full.id, full);
      return { ...full };
    },
    async listTokens(companyId) {
      return [...tokens.values()].filter((t) => t.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    },
    async findTokenByHash(tokenHash) {
      const found = [...tokens.values()].find((t) => t.token_sha256 === tokenHash);
      return found ? { ...found } : null;
    },
    async markTokenUsed(tokenId) {
      const found = tokens.get(tokenId);
      if (found) found.used_at = new Date().toISOString();
    },
    async revokeToken(tokenId, companyId) {
      const found = tokens.get(tokenId);
      if (!found || found.company_id !== companyId || found.revoked_at) return null;
      found.revoked_at = new Date().toISOString();
      return { ...found };
    },
    async insertSubmission(row) {
      const full = {
        id: crypto.randomUUID(),
        status: 'pending_review',
        quality_level: 'L2',
        reviewed_by: null,
        reviewed_by_name: null,
        review_note: null,
        reviewed_at: null,
        created_at: new Date().toISOString(),
        ...row
      };
      submissions.set(full.id, full);
      return { ...full };
    },
    async listSubmissions(companyId) {
      return [...submissions.values()].filter((s) => s.company_id === companyId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    },
    async reviewSubmission(id, companyId, { status, qualityLevel, reviewedBy, reviewedByName, reviewNote }) {
      const found = submissions.get(id);
      if (!found || found.company_id !== companyId || found.status !== 'pending_review') return null;
      Object.assign(found, {
        status,
        quality_level: qualityLevel,
        reviewed_by: reviewedBy || null,
        reviewed_by_name: reviewedByName,
        review_note: reviewNote || null,
        reviewed_at: new Date().toISOString()
      });
      return { ...found };
    }
  };
}

function publicToken(t) {
  return {
    id: t.id,
    supplierName: t.supplier_name,
    supplierEmail: t.supplier_email || null,
    materialSupplied: t.material_supplied || null,
    reportingPeriod: t.reporting_period,
    expiresAt: t.expires_at,
    revokedAt: t.revoked_at || null,
    usedAt: t.used_at || null,
    createdAt: t.created_at
  };
}

function publicSubmission(s) {
  return {
    id: s.id,
    tokenId: s.token_id,
    supplierName: s.supplier_name,
    materialSupplied: s.material_supplied || null,
    reportingPeriod: s.reporting_period,
    submittedByName: s.submitted_by_name,
    submittedByEmail: s.submitted_by_email || null,
    emissionFactorKgCo2ePerKg: s.emission_factor_kgco2e_per_kg !== null ? Number(s.emission_factor_kgco2e_per_kg) : null,
    totalEmissionsTco2e: s.total_emissions_tco2e !== null ? Number(s.total_emissions_tco2e) : null,
    electricityKwh: s.electricity_kwh !== null ? Number(s.electricity_kwh) : null,
    recycledContentPct: s.recycled_content_pct !== null ? Number(s.recycled_content_pct) : null,
    methodologyNote: s.methodology_note || null,
    evidenceFilename: s.evidence_filename || null,
    status: s.status,
    qualityLevel: s.quality_level,
    reviewedByName: s.reviewed_by_name || null,
    reviewNote: s.review_note || null,
    reviewedAt: s.reviewed_at || null,
    createdAt: s.created_at
  };
}

function createSupplierPortalService({ repository, now = () => new Date() }) {
  function validateToken(t) {
    if (!t) return { ok: false, status: 404, code: 'SUPPLIER_TOKEN_NOT_FOUND', message: 'Liên kết nhà cung cấp không tồn tại.' };
    if (t.revoked_at) return { ok: false, status: 410, code: 'SUPPLIER_TOKEN_REVOKED', message: 'Liên kết đã bị thu hồi.' };
    if (t.used_at) return { ok: false, status: 410, code: 'SUPPLIER_TOKEN_USED', message: 'Liên kết này đã được sử dụng để gửi dữ liệu.' };
    if (new Date(t.expires_at).getTime() <= now().getTime()) {
      return { ok: false, status: 410, code: 'SUPPLIER_TOKEN_EXPIRED', message: 'Liên kết đã hết hạn.' };
    }
    return { ok: true };
  }

  return {
    async createToken(companyId, userId, input = {}) {
      const supplierName = String(input.supplierName || '').trim().slice(0, 180);
      if (!supplierName) return { error: 'SUPPLIER_NAME_REQUIRED', status: 400, message: 'Tên nhà cung cấp là bắt buộc.' };
      const days = Math.min(Math.max(Number(input.expiresInDays) || 14, 1), 60);
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const saved = await repository.insertToken({
        company_id: companyId,
        created_by: userId || null,
        supplier_name: supplierName,
        supplier_email: input.supplierEmail ? String(input.supplierEmail).trim().slice(0, 180) : null,
        material_supplied: input.materialSupplied ? String(input.materialSupplied).trim().slice(0, 180) : null,
        reporting_period: String(input.reportingPeriod || new Date().getFullYear()).trim().slice(0, 32),
        token_sha256: sha256(rawToken),
        expires_at: new Date(now().getTime() + days * 86400 * 1000).toISOString()
      });
      return {
        token: {
          ...publicToken(saved),
          rawToken,
          portalPath: `/supplier-portal/${rawToken}`
        }
      };
    },

    async listTokens(companyId) {
      return (await repository.listTokens(companyId)).map(publicToken);
    },

    async revokeToken(companyId, tokenId) {
      const revoked = await repository.revokeToken(tokenId, companyId);
      return revoked ? publicToken(revoked) : null;
    },

    async getPublicPortal(rawToken) {
      const token = await repository.findTokenByHash(sha256(rawToken));
      const check = validateToken(token);
      if (!check.ok) return check;
      return {
        ok: true,
        data: {
          supplierName: token.supplier_name,
          materialSupplied: token.material_supplied,
          reportingPeriod: token.reporting_period,
          expiresAt: token.expires_at
        }
      };
    },

    async submitPublic(rawToken, input = {}) {
      const token = await repository.findTokenByHash(sha256(rawToken));
      const check = validateToken(token);
      if (!check.ok) return check;
      const submittedByName = String(input.submittedByName || '').trim().slice(0, 140);
      if (!submittedByName) {
        return { ok: false, status: 400, code: 'SUPPLIER_SUBMITTER_REQUIRED', message: 'Vui lòng nhập họ tên người cung cấp dữ liệu.' };
      }
      const ef = input.emissionFactorKgCo2ePerKg !== undefined && input.emissionFactorKgCo2ePerKg !== '' ? Number(input.emissionFactorKgCo2ePerKg) : null;
      const total = input.totalEmissionsTco2e !== undefined && input.totalEmissionsTco2e !== '' ? Number(input.totalEmissionsTco2e) : null;
      const elec = input.electricityKwh !== undefined && input.electricityKwh !== '' ? Number(input.electricityKwh) : null;
      const rec = input.recycledContentPct !== undefined && input.recycledContentPct !== '' ? Number(input.recycledContentPct) : null;
      if (ef === null && total === null && elec === null) {
        return { ok: false, status: 400, code: 'SUPPLIER_METRICS_REQUIRED', message: 'Cần nhập ít nhất một chỉ số phát thải hoặc điện năng tiêu thụ.' };
      }
      if ((ef !== null && (!Number.isFinite(ef) || ef < 0)) || (total !== null && (!Number.isFinite(total) || total < 0))) {
        return { ok: false, status: 400, code: 'SUPPLIER_METRICS_INVALID', message: 'Chỉ số phát thải phải là số không âm.' };
      }
      const saved = await repository.insertSubmission({
        token_id: token.id,
        company_id: token.company_id,
        supplier_name: token.supplier_name,
        material_supplied: token.material_supplied,
        reporting_period: token.reporting_period,
        submitted_by_name: submittedByName,
        submitted_by_email: input.submittedByEmail ? String(input.submittedByEmail).trim().slice(0, 180) : null,
        emission_factor_kgco2e_per_kg: ef,
        total_emissions_tco2e: total,
        electricity_kwh: elec,
        recycled_content_pct: rec !== null && Number.isFinite(rec) ? Math.min(Math.max(rec, 0), 100) : null,
        methodology_note: input.methodologyNote ? String(input.methodologyNote).trim().slice(0, 1000) : null,
        evidence_filename: input.evidenceFilename ? String(input.evidenceFilename).trim().slice(0, 240) : null,
        evidence_sha256: input.evidenceContentBase64 ? sha256(Buffer.from(String(input.evidenceContentBase64), 'base64')) : null
      });
      await repository.markTokenUsed(token.id);
      return { ok: true, submission: publicSubmission(saved) };
    },

    async listSubmissions(companyId) {
      return (await repository.listSubmissions(companyId)).map(publicSubmission);
    },

    async reviewSubmission(companyId, userId, submissionId, input = {}) {
      const decision = String(input.decision || '').toLowerCase();
      if (!['approved', 'rejected'].includes(decision)) {
        return { error: 'SUPPLIER_REVIEW_INVALID', status: 400, message: 'Quyết định phải là approved hoặc rejected.' };
      }
      const reviewedByName = String(input.reviewedByName || '').trim();
      if (!reviewedByName) {
        return { error: 'SUPPLIER_REVIEWER_REQUIRED', status: 400, message: 'Cần ghi họ tên người duyệt.' };
      }
      const updated = await repository.reviewSubmission(submissionId, companyId, {
        status: decision,
        qualityLevel: decision === 'approved' ? 'L4' : 'L2',
        reviewedBy: userId || null,
        reviewedByName,
        reviewNote: input.reviewNote ? String(input.reviewNote).trim().slice(0, 500) : null
      });
      return updated ? { submission: publicSubmission(updated) } : null;
    }
  };
}

module.exports = {
  createSupplierPortalService,
  createPgSupplierPortalRepository,
  createMemorySupplierPortalRepository
};
