const path = require('path');
const fs = require('fs');
const { createAppError } = require('../shared/errors');
const {
    buildAuditBundleArchive,
    CONTRIBUTION_SCHEMA,
    safeFilename,
    sha256
} = require('./auditBundle');
const {
    createAuditIssuanceSignature,
    createAuditShareToken,
    deriveExternalAssuranceStatus,
    normalizeAuditShareToken,
    verifyAuditIssuanceSignature
} = require('./auditTrust');
const {
    normalizeUuid,
} = require('./helpers');

const QA_EXCEPTION_SEVERITIES = new Set(['warning', 'blocking']);
const QA_EXCEPTION_STATUSES = new Set(['open', 'resolved']);
const AUDIT_ASSURANCE_OUTCOMES = new Set([
    'requested', 'evidence_received', 'limited_assurance', 'reasonable_assurance',
    'qualified', 'adverse', 'withdrawn'
]);
const isValidIsoDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const normalizeQaExceptions = (value) => {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > 100) {
        throw createAppError('qaExceptions must be an array with at most 100 entries.', {
            statusCode: 400, code: 'AUDIT_QA_EXCEPTIONS_INVALID'
        });
    }
    return value.map((item, index) => {
        const code = String(item?.code || '').trim().slice(0, 100);
        const message = String(item?.message || '').trim().slice(0, 1000);
        const severity = String(item?.severity || 'blocking').trim().toLowerCase();
        const status = String(item?.status || 'open').trim().toLowerCase();
        if (!code || !message || !QA_EXCEPTION_SEVERITIES.has(severity) || !QA_EXCEPTION_STATUSES.has(status)) {
            throw createAppError(`Invalid QA exception at index ${index}.`, {
                statusCode: 400, code: 'AUDIT_QA_EXCEPTIONS_INVALID'
            });
        }
        return { code, message, severity, status };
    });
};

const deriveAuditLifecycleStatus = (row) => {
    // A newer draft must not invalidate an already issued pack. Supersession is
    // an external lifecycle event and therefore starts only when the replacement
    // version has itself been issued.
    if (row.has_newer_issued_bundle) return 'superseded';
    if (row.issuance_id) return 'issued';
    if (row.status === 'processing') return 'draft';
    if (row.status !== 'completed') return 'blocked';
    const manifest = typeof row.manifest === 'string' ? JSON.parse(row.manifest) : row.manifest;
    const coverageComplete = manifest?.termEvidenceCoverage?.status === 'complete';
    const exceptions = Array.isArray(row.review_qa_exceptions) ? row.review_qa_exceptions : [];
    const hasBlockingException = exceptions.some((item) => item?.severity === 'blocking' && item?.status !== 'resolved');
    return coverageComplete && row.review_decision === 'approved' && !hasBlockingException ? 'ready' : 'blocked';
};

const extractEvidenceFactorVersionIds = (value) => {
    const extracted = typeof value === 'string' ? (() => {
        try { return JSON.parse(value); } catch { return {}; }
    })() : (value || {});
    const candidates = [
        ...(Array.isArray(extracted.auditClaims?.factorVersionIds)
            ? extracted.auditClaims.factorVersionIds : []),
        ...(Array.isArray(extracted.factorVersionIds) ? extracted.factorVersionIds : []),
        ...(Array.isArray(extracted.factor_version_ids) ? extracted.factor_version_ids : []),
        extracted.factorVersionId,
        extracted.factor_version_id
    ];
    return [...new Set(candidates.map((item) => String(item || '').trim()).filter(Boolean))].sort();
};

const extractEvidenceCalculationTermNumbers = (value) => {
    const extracted = typeof value === 'string' ? (() => {
        try { return JSON.parse(value); } catch { return {}; }
    })() : (value || {});
    const candidates = [
        ...(Array.isArray(extracted.auditClaims?.calculationTermNumbers)
            ? extracted.auditClaims.calculationTermNumbers : []),
        ...(Array.isArray(extracted.calculationTermNumbers) ? extracted.calculationTermNumbers : []),
        ...(Array.isArray(extracted.calculation_term_numbers) ? extracted.calculation_term_numbers : [])
    ];
    return [...new Set(candidates
        .map((item) => Number.parseInt(item, 10))
        .filter((item) => Number.isInteger(item) && item > 0))].sort((a, b) => a - b);
};

class AuditBundleServiceMethods {
    async createAuditBundle(companyId, userId, productId) {
        const normalizedProductId = normalizeUuid(productId);
        if (!normalizedProductId) {
            throw createAppError('A valid productId is required.', {
                statusCode: 400,
                code: 'PRODUCT_ID_REQUIRED'
            });
        }
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');
            const snapshotResult = await client.query(`
                SELECT p.id AS product_id, p.sku, p.name,
                       ps.id AS snapshot_id, ps.version AS snapshot_version, ps.payload,
                       ps.calculated_at, ps.engine_version, ps.methodology_version,
                       ps.factor_registry_version, ps.gwp_basis, ps.canonical_input_hash, ps.is_legacy
                FROM products p
                INNER JOIN latest_product_assessment_snapshots ps
                  ON ps.product_id = p.id AND ps.company_id = p.company_id
                WHERE p.id = $1 AND p.company_id = $2 AND p.status <> 'archived'
            `, [normalizedProductId, companyId]);
            if (snapshotResult.rows.length === 0) {
                throw createAppError('Product or authoritative calculation snapshot not found.', {
                    statusCode: 404,
                    code: 'AUDIT_CALCULATION_NOT_FOUND'
                });
            }
            const snapshot = snapshotResult.rows[0];
            const payload = typeof snapshot.payload === 'string' ? JSON.parse(snapshot.payload) : snapshot.payload;
            const carbonResults = payload?.carbonResults || payload?.carbon_results;
            if (snapshot.is_legacy || carbonResults?.calculationTermsSchemaVersion !== CONTRIBUTION_SCHEMA ||
                !Array.isArray(carbonResults?.calculationTerms) || carbonResults.calculationTerms.length === 0) {
                throw createAppError('Recalculate the product before creating an Audit Pack.', {
                    statusCode: 409,
                    code: 'AUDIT_CALCULATION_TERMS_REQUIRED'
                });
            }
            const evidenceResult = await client.query(`
                SELECT id, evidence_type, storage_provider, storage_key, original_filename,
                       mime_type, file_size_bytes, checksum_sha256,
                       reporting_period_start, reporting_period_end, extracted_json
                FROM evidence_documents
                WHERE company_id = $1 AND product_id = $2
                  AND status IN ('locked', 'third_party_verified')
                  AND storage_key IS NOT NULL AND file_size_bytes > 0
                  AND checksum_sha256 ~* '^[a-f0-9]{64}$'
                  AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
                ORDER BY created_at, id
            `, [companyId, normalizedProductId]);
            if (evidenceResult.rows.length === 0) {
                throw createAppError('At least one current, locked evidence file with SHA-256 is required.', {
                    statusCode: 409,
                    code: 'AUDIT_EVIDENCE_REQUIRED'
                });
            }
            const reportResult = await client.query(`
                INSERT INTO reports (
                    company_id, report_type, title, description, file_format,
                    status, records, created_by, metadata
                ) VALUES ($1, 'carbon_audit', $2, $3, 'zip', 'processing', $4, $5, $6::jsonb)
                RETURNING id
            `, [
                companyId,
                `Internal Audit Pack - ${snapshot.sku}`,
                'Server-generated immutable calculation and evidence bundle; not independently verified.',
                evidenceResult.rows.length,
                userId,
                JSON.stringify({ product_id: normalizedProductId, assurance_status: 'not_verified' })
            ]);
            const reportId = reportResult.rows[0].id;
            const bundleResult = await client.query(`
                INSERT INTO audit_bundles (
                    company_id, product_id, calculation_snapshot_id, report_id, version,
                    status, assurance_status, supersedes_id, created_by
                )
                SELECT $1, $2, $3, $4,
                       COALESCE(MAX(version), 0) + 1,
                       'processing', 'not_verified',
                       (ARRAY_AGG(id ORDER BY version DESC))[1], $5
                FROM audit_bundles
                WHERE product_id = $2 AND company_id = $1
                RETURNING id, version, status, assurance_status, created_at
            `, [companyId, normalizedProductId, snapshot.snapshot_id, reportId, userId]);
            const bundle = bundleResult.rows[0];
            await client.query(`
                UPDATE reports
                SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb
                WHERE id = $2 AND company_id = $3
            `, [JSON.stringify({ audit_bundle_id: bundle.id }), reportId, companyId]);
            for (const evidence of evidenceResult.rows) {
                await client.query(`
                    INSERT INTO audit_bundle_evidence (
                        audit_bundle_id, evidence_document_id, checksum_sha256, storage_provider,
                        storage_key, original_filename, mime_type, file_size_bytes, evidence_type,
                        reporting_period_start, reporting_period_end, factor_version_ids,
                        calculation_term_numbers
                    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb)
                `, [
                    bundle.id, evidence.id, evidence.checksum_sha256.toLowerCase(),
                    evidence.storage_provider, evidence.storage_key,
                    evidence.original_filename || `${evidence.id}.bin`, evidence.mime_type,
                    evidence.file_size_bytes, evidence.evidence_type,
                    evidence.reporting_period_start, evidence.reporting_period_end,
                    JSON.stringify(extractEvidenceFactorVersionIds(evidence.extracted_json)),
                    JSON.stringify(extractEvidenceCalculationTermNumbers(evidence.extracted_json))
                ]);
            }
            await client.query('COMMIT');
            await this.jobQueue.enqueue({
                type: 'audit_bundle', reportId, auditBundleId: bundle.id, companyId
            });
            return {
                id: bundle.id,
                reportId,
                version: Number(bundle.version),
                status: bundle.status,
                lifecycleStatus: 'draft',
                assuranceStatus: bundle.assurance_status,
                downloadUrl: null,
                createdAt: bundle.created_at
            };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    async getAuditBundle(companyId, auditBundleId) {
        const result = await this.database.query(`
            SELECT ab.id, ab.report_id, ab.product_id, ab.calculation_snapshot_id, ab.version, ab.status,
                   ab.assurance_status, ab.manifest, ab.manifest_sha256, ab.bundle_sha256, ab.file_size_bytes,
                   ab.original_filename, ab.error_message, ab.completed_at, ab.created_at,
                   review.id AS review_id, review.decision AS review_decision,
                   review.qa_exceptions AS review_qa_exceptions, review.notes AS review_notes,
                   review.reviewed_by, review.reviewer_name_snapshot, review.reviewer_email_snapshot,
                   review.reviewed_at,
                   issuance.id AS issuance_id, issuance.assertion_text, issuance.criteria,
                   issuance.issued_by, issuance.signer_name_snapshot, issuance.signer_email_snapshot,
                   issuance.signature_algorithm, issuance.signature_payload,
                   issuance.signature_payload_sha256, issuance.signature_public_key,
                   issuance.signature_value, issuance.signature_acknowledged_at, issuance.issued_at,
                   assurance.id AS assurance_id, assurance.outcome AS assurance_outcome,
                   assurance.provider_name AS assurance_provider_name,
                   assurance.practitioner_name AS assurance_practitioner_name,
                   assurance.standard AS assurance_standard, assurance.scope AS assurance_scope,
                   assurance.statement_date AS assurance_statement_date,
                   assurance.valid_to AS assurance_valid_to,
                   assurance.evidence_document_id AS assurance_evidence_document_id,
                   assurance.evidence_sha256 AS assurance_evidence_sha256,
                   assurance.notes AS assurance_notes, assurance.recorded_at AS assurance_recorded_at,
                   COALESCE(shares.items, '[]'::jsonb) AS share_links,
                   EXISTS (
                     SELECT 1
                     FROM audit_bundles newer
                     INNER JOIN audit_bundle_issuances newer_issuance
                       ON newer_issuance.company_id = newer.company_id
                      AND newer_issuance.audit_bundle_id = newer.id
                     WHERE newer.company_id = ab.company_id AND newer.product_id = ab.product_id
                       AND newer.version > ab.version
                   ) AS has_newer_issued_bundle
            FROM audit_bundles ab
            LEFT JOIN LATERAL (
              SELECT r.* FROM audit_bundle_reviews r
              WHERE r.company_id = ab.company_id AND r.audit_bundle_id = ab.id
              ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 1
            ) review ON true
            LEFT JOIN audit_bundle_issuances issuance
              ON issuance.company_id = ab.company_id AND issuance.audit_bundle_id = ab.id
            LEFT JOIN LATERAL (
              SELECT ar.* FROM audit_bundle_assurance_records ar
              WHERE ar.company_id = ab.company_id AND ar.audit_bundle_id = ab.id
              ORDER BY ar.recorded_at DESC, ar.id DESC LIMIT 1
            ) assurance ON true
            LEFT JOIN LATERAL (
              SELECT jsonb_agg(jsonb_build_object(
                'id', sl.id,
                'label', sl.label,
                'expiresAt', sl.expires_at,
                'maxDownloads', sl.max_downloads,
                'downloadCount', sl.download_count,
                'lastAccessedAt', sl.last_accessed_at,
                'revokedAt', sl.revoked_at,
                'revocationReason', sl.revocation_reason,
                'createdAt', sl.created_at
              ) ORDER BY sl.created_at DESC, sl.id DESC) AS items
              FROM audit_bundle_share_links sl
              WHERE sl.company_id = ab.company_id AND sl.audit_bundle_id = ab.id
            ) shares ON true
            WHERE ab.id = $1 AND ab.company_id = $2
        `, [auditBundleId, companyId]);
        const row = result.rows[0];
        if (!row) return null;
        const manifest = typeof row.manifest === 'string' ? JSON.parse(row.manifest) : row.manifest;
        return {
            id: row.id,
            reportId: row.report_id,
            productId: row.product_id,
            calculationSnapshotId: row.calculation_snapshot_id,
            version: Number(row.version),
            status: row.status,
            lifecycleStatus: deriveAuditLifecycleStatus(row),
            assuranceStatus: deriveExternalAssuranceStatus(
                row.assurance_id ? {
                    outcome: row.assurance_outcome,
                    validTo: row.assurance_valid_to
                } : null
            ),
            termEvidenceCoverage: manifest?.termEvidenceCoverage || null,
            manifestSha256: row.manifest_sha256,
            bundleSha256: row.bundle_sha256,
            fileSizeBytes: Number(row.file_size_bytes || 0),
            filename: row.original_filename,
            errorMessage: row.error_message,
            downloadUrl: row.status === 'completed' ? `/api/reports/${row.report_id}/download` : null,
            latestReview: row.review_id ? {
                id: row.review_id,
                decision: row.review_decision,
                qaExceptions: row.review_qa_exceptions || [],
                notes: row.review_notes,
                reviewedBy: row.reviewed_by,
                reviewerName: row.reviewer_name_snapshot || null,
                reviewerEmail: row.reviewer_email_snapshot || null,
                reviewedAt: row.reviewed_at
            } : null,
            issuance: row.issuance_id ? {
                id: row.issuance_id,
                assertion: row.assertion_text,
                criteria: row.criteria,
                issuedBy: row.issued_by,
                signerName: row.signer_name_snapshot || null,
                signerEmail: row.signer_email_snapshot || null,
                signatureAlgorithm: row.signature_algorithm || null,
                signaturePayloadSha256: row.signature_payload_sha256 || null,
                signaturePublicKey: row.signature_public_key || null,
                signatureValue: row.signature_value || null,
                signatureValid: verifyAuditIssuanceSignature(row),
                signatureAcknowledgedAt: row.signature_acknowledged_at || null,
                issuedAt: row.issued_at
            } : null,
            externalAssurance: row.assurance_id ? {
                id: row.assurance_id,
                outcome: row.assurance_outcome,
                providerName: row.assurance_provider_name,
                practitionerName: row.assurance_practitioner_name,
                standard: row.assurance_standard,
                scope: row.assurance_scope,
                statementDate: row.assurance_statement_date,
                validTo: row.assurance_valid_to,
                evidenceDocumentId: row.assurance_evidence_document_id,
                evidenceSha256: row.assurance_evidence_sha256,
                notes: row.assurance_notes,
                recordedAt: row.assurance_recorded_at
            } : null,
            shareLinks: Array.isArray(row.share_links) ? row.share_links : [],
            completedAt: row.completed_at,
            createdAt: row.created_at
        };
    }

    async reviewAuditBundle(companyId, userId, auditBundleId, payload = {}) {
        const decision = String(payload.decision || '').trim().toLowerCase();
        if (!['approved', 'rejected'].includes(decision)) {
            throw createAppError('decision must be approved or rejected.', {
                statusCode: 400, code: 'AUDIT_REVIEW_DECISION_INVALID'
            });
        }
        const qaExceptions = normalizeQaExceptions(payload.qaExceptions ?? payload.qa_exceptions);
        const notes = String(payload.notes || '').trim().slice(0, 5000) || null;
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
                [auditBundleId]
            );
            const bundleResult = await client.query(`
                SELECT ab.id, ab.status,
                       EXISTS (
                         SELECT 1 FROM audit_bundle_issuances ai
                         WHERE ai.company_id = ab.company_id AND ai.audit_bundle_id = ab.id
                       ) AS issued,
                       EXISTS (
                         SELECT 1
                         FROM audit_bundles newer
                         INNER JOIN audit_bundle_issuances newer_issuance
                           ON newer_issuance.company_id = newer.company_id
                          AND newer_issuance.audit_bundle_id = newer.id
                         WHERE newer.company_id = ab.company_id AND newer.product_id = ab.product_id
                           AND newer.version > ab.version
                       ) AS has_newer_issued_bundle
                FROM audit_bundles ab
                WHERE ab.id = $1 AND ab.company_id = $2
                FOR SHARE
            `, [auditBundleId, companyId]);
            const bundle = bundleResult.rows[0];
            if (!bundle) {
                throw createAppError('Audit Pack not found.', { statusCode: 404, code: 'AUDIT_BUNDLE_NOT_FOUND' });
            }
            if (bundle.status !== 'completed') {
                throw createAppError('Only a completed Audit Pack can be reviewed.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_NOT_COMPLETED'
                });
            }
            if (bundle.issued) {
                throw createAppError('An issued Audit Pack cannot receive another review.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_ALREADY_ISSUED'
                });
            }
            if (bundle.has_newer_issued_bundle) {
                throw createAppError('A superseded Audit Pack cannot receive another review.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_SUPERSEDED'
                });
            }
            const inserted = await client.query(`
                INSERT INTO audit_bundle_reviews (
                    company_id, audit_bundle_id, decision, qa_exceptions, notes, reviewed_by,
                    reviewer_name_snapshot, reviewer_email_snapshot
                )
                SELECT $1,$2,$3,$4::jsonb,$5,$6,u.full_name,u.email
                FROM users u WHERE u.id = $6
                RETURNING id, decision, qa_exceptions, notes, reviewed_by,
                          reviewer_name_snapshot, reviewer_email_snapshot, reviewed_at
            `, [companyId, auditBundleId, decision, JSON.stringify(qaExceptions), notes, userId]);
            if (!inserted.rows[0]) {
                throw createAppError('Reviewer identity no longer exists.', {
                    statusCode: 409, code: 'AUDIT_REVIEWER_IDENTITY_REQUIRED'
                });
            }
            await client.query('COMMIT');
            const row = inserted.rows[0];
            return {
                id: row.id,
                decision: row.decision,
                qaExceptions: row.qa_exceptions || [],
                notes: row.notes,
                reviewedBy: row.reviewed_by,
                reviewerName: row.reviewer_name_snapshot,
                reviewerEmail: row.reviewer_email_snapshot,
                reviewedAt: row.reviewed_at
            };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    async issueAuditBundle(companyId, userId, auditBundleId, payload = {}) {
        const assertion = String(payload.assertion || payload.assertionText || '').trim().slice(0, 5000);
        const criteria = String(payload.criteria || '').trim().slice(0, 5000);
        if (!assertion || !criteria) {
            throw createAppError('assertion and criteria are required for internal issue.', {
                statusCode: 400, code: 'AUDIT_ISSUE_ASSERTION_REQUIRED'
            });
        }
        if (payload.signatureAcknowledged !== true && payload.signature_acknowledged !== true) {
            throw createAppError('Explicit signature acknowledgement is required.', {
                statusCode: 400, code: 'AUDIT_SIGNATURE_ACKNOWLEDGEMENT_REQUIRED'
            });
        }
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
                [auditBundleId]
            );
            const bundleResult = await client.query(`
                SELECT ab.id, ab.status, ab.manifest, ab.manifest_sha256, ab.bundle_sha256,
                       issuance.id AS issuance_id,
                       review.id AS review_id, review.decision AS review_decision,
                       review.qa_exceptions AS review_qa_exceptions, review.reviewed_by,
                       signer.full_name AS signer_name, signer.email AS signer_email,
                       EXISTS (
                         SELECT 1 FROM audit_bundles newer
                         WHERE newer.company_id = ab.company_id AND newer.product_id = ab.product_id
                           AND newer.version > ab.version AND newer.status = 'completed'
                       ) AS has_newer_completed_bundle
                FROM audit_bundles ab
                LEFT JOIN LATERAL (
                  SELECT r.* FROM audit_bundle_reviews r
                  WHERE r.company_id = ab.company_id AND r.audit_bundle_id = ab.id
                  ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 1
                ) review ON true
                LEFT JOIN audit_bundle_issuances issuance
                  ON issuance.company_id = ab.company_id AND issuance.audit_bundle_id = ab.id
                INNER JOIN users signer ON signer.id = $3
                WHERE ab.id = $1 AND ab.company_id = $2
                FOR UPDATE OF ab
            `, [auditBundleId, companyId, userId]);
            const bundle = bundleResult.rows[0];
            if (!bundle) {
                throw createAppError('Audit Pack not found.', { statusCode: 404, code: 'AUDIT_BUNDLE_NOT_FOUND' });
            }
            if (bundle.status !== 'completed') {
                throw createAppError('Only a completed Audit Pack can be issued.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_NOT_COMPLETED'
                });
            }
            if (bundle.issuance_id) {
                throw createAppError('Audit Pack has already been issued.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_ALREADY_ISSUED'
                });
            }
            if (bundle.has_newer_completed_bundle) {
                throw createAppError('A newer completed Audit Pack exists; issue the latest version.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_OUTDATED'
                });
            }
            const manifest = typeof bundle.manifest === 'string' ? JSON.parse(bundle.manifest) : bundle.manifest;
            if (manifest?.termEvidenceCoverage?.status !== 'complete') {
                throw createAppError('Every calculation term needs period-bound activity and factor evidence.', {
                    statusCode: 409,
                    code: 'AUDIT_EVIDENCE_COVERAGE_INCOMPLETE',
                    details: manifest?.termEvidenceCoverage || null
                });
            }
            if (bundle.review_decision !== 'approved') {
                throw createAppError('The latest human review must approve this Audit Pack.', {
                    statusCode: 409, code: 'AUDIT_REVIEW_APPROVAL_REQUIRED'
                });
            }
            if (bundle.reviewed_by === userId) {
                throw createAppError('Reviewer and issuer must be different people.', {
                    statusCode: 409, code: 'AUDIT_SEGREGATION_OF_DUTIES_REQUIRED'
                });
            }
            const exceptions = Array.isArray(bundle.review_qa_exceptions) ? bundle.review_qa_exceptions : [];
            if (exceptions.some((item) => item?.severity === 'blocking' && item?.status !== 'resolved')) {
                throw createAppError('Blocking QA exceptions must be resolved before issue.', {
                    statusCode: 409, code: 'AUDIT_QA_BLOCKING_EXCEPTIONS'
                });
            }
            const signedAt = new Date().toISOString();
            const signature = createAuditIssuanceSignature({
                companyId,
                auditBundleId,
                manifestSha256: bundle.manifest_sha256,
                bundleSha256: bundle.bundle_sha256,
                assertion,
                criteria,
                signerId: userId,
                signerName: bundle.signer_name,
                signerEmail: bundle.signer_email,
                signedAt
            });
            const inserted = await client.query(`
                INSERT INTO audit_bundle_issuances (
                    company_id, audit_bundle_id, assertion_text, criteria,
                    manifest_sha256, bundle_sha256, issued_by, signer_name_snapshot,
                    signer_email_snapshot, signature_algorithm, signature_payload,
                    signature_payload_sha256, signature_public_key, signature_value,
                    signature_acknowledged_at
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15)
                RETURNING id, assertion_text, criteria, issued_by, signer_name_snapshot,
                          signer_email_snapshot, signature_algorithm, signature_payload_sha256,
                          signature_public_key, signature_value, signature_acknowledged_at, issued_at
            `, [companyId, auditBundleId, assertion, criteria,
                bundle.manifest_sha256, bundle.bundle_sha256, userId,
                bundle.signer_name, bundle.signer_email, signature.signatureAlgorithm,
                JSON.stringify(signature.signaturePayload), signature.signaturePayloadSha256,
                signature.signaturePublicKey, signature.signatureValue, signature.signedAt]);
            await client.query('COMMIT');
            const row = inserted.rows[0];
            return {
                id: row.id,
                auditBundleId,
                lifecycleStatus: 'issued',
                assuranceStatus: 'not_verified',
                assertion: row.assertion_text,
                criteria: row.criteria,
                issuedBy: row.issued_by,
                signerName: row.signer_name_snapshot,
                signerEmail: row.signer_email_snapshot,
                signatureAlgorithm: row.signature_algorithm,
                signaturePayloadSha256: row.signature_payload_sha256,
                signaturePublicKey: row.signature_public_key,
                signatureValue: row.signature_value,
                signatureValid: true,
                signatureAcknowledgedAt: row.signature_acknowledged_at,
                issuedAt: row.issued_at
            };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    async createAuditBundleShare(companyId, userId, auditBundleId, payload = {}) {
        const expiresInHours = Number(payload.expiresInHours ?? payload.expires_in_hours ?? 168);
        if (!Number.isInteger(expiresInHours) || expiresInHours < 1 || expiresInHours > 720) {
            throw createAppError('expiresInHours must be an integer between 1 and 720.', {
                statusCode: 400, code: 'AUDIT_SHARE_EXPIRY_INVALID'
            });
        }
        const rawMaxDownloads = payload.maxDownloads ?? payload.max_downloads ?? 10;
        const maxDownloads = rawMaxDownloads === null ? null : Number(rawMaxDownloads);
        if (maxDownloads !== null && (!Number.isInteger(maxDownloads) || maxDownloads < 1 || maxDownloads > 100)) {
            throw createAppError('maxDownloads must be null or an integer between 1 and 100.', {
                statusCode: 400, code: 'AUDIT_SHARE_DOWNLOAD_LIMIT_INVALID'
            });
        }
        const label = String(payload.label || '').trim().slice(0, 200) || null;
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
                [auditBundleId]
            );
            const bundleResult = await client.query(`
                SELECT ab.id, ab.status, ab.manifest_sha256, ab.bundle_sha256,
                       ai.id AS issuance_id, ai.signature_algorithm, ai.signature_payload,
                       ai.signature_payload_sha256, ai.signature_public_key, ai.signature_value,
                       EXISTS (
                         SELECT 1 FROM audit_bundles newer
                         INNER JOIN audit_bundle_issuances newer_issue
                           ON newer_issue.company_id = newer.company_id
                          AND newer_issue.audit_bundle_id = newer.id
                         WHERE newer.company_id = ab.company_id AND newer.product_id = ab.product_id
                           AND newer.version > ab.version
                       ) AS has_newer_issued_bundle
                FROM audit_bundles ab
                LEFT JOIN audit_bundle_issuances ai
                  ON ai.company_id = ab.company_id AND ai.audit_bundle_id = ab.id
                WHERE ab.id = $1 AND ab.company_id = $2
                FOR SHARE OF ab
            `, [auditBundleId, companyId]);
            const bundle = bundleResult.rows[0];
            if (!bundle) {
                throw createAppError('Audit Pack not found.', {
                    statusCode: 404, code: 'AUDIT_BUNDLE_NOT_FOUND'
                });
            }
            if (bundle.status !== 'completed' || !bundle.issuance_id) {
                throw createAppError('Only an issued Audit Pack can be shared.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_ISSUED_REQUIRED'
                });
            }
            if (bundle.has_newer_issued_bundle) {
                throw createAppError('A superseded Audit Pack cannot receive a new share link.', {
                    statusCode: 409, code: 'AUDIT_BUNDLE_SUPERSEDED'
                });
            }
            if (!verifyAuditIssuanceSignature(bundle)) {
                throw createAppError('The Audit Pack issuance has no valid platform signature.', {
                    statusCode: 409, code: 'AUDIT_ISSUANCE_SIGNATURE_REQUIRED'
                });
            }
            const { token, tokenSha256 } = createAuditShareToken();
            const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();
            const inserted = await client.query(`
                INSERT INTO audit_bundle_share_links (
                    company_id, audit_bundle_id, issuance_id, token_sha256, label,
                    manifest_sha256, bundle_sha256, expires_at, max_downloads, created_by
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                RETURNING id, label, expires_at, max_downloads, download_count, created_at
            `, [companyId, auditBundleId, bundle.issuance_id, tokenSha256, label,
                bundle.manifest_sha256, bundle.bundle_sha256, expiresAt, maxDownloads, userId]);
            await client.query('COMMIT');
            const row = inserted.rows[0];
            return {
                id: row.id,
                label: row.label,
                expiresAt: row.expires_at,
                maxDownloads: row.max_downloads === null ? null : Number(row.max_downloads),
                downloadCount: Number(row.download_count || 0),
                createdAt: row.created_at,
                token,
                shareUrl: `/api/reports/v2/public/audit-pack-shares/${token}/download`
            };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    async revokeAuditBundleShare(companyId, userId, auditBundleId, shareId, payload = {}) {
        const reason = String(payload.reason || '').trim().slice(0, 1000) || null;
        const result = await this.database.query(`
            UPDATE audit_bundle_share_links
            SET revoked_at = now(), revoked_by = $1, revocation_reason = $2
            WHERE id = $3 AND audit_bundle_id = $4 AND company_id = $5 AND revoked_at IS NULL
            RETURNING id, revoked_at, revocation_reason
        `, [userId, reason, shareId, auditBundleId, companyId]);
        if (!result.rows[0]) {
            throw createAppError('Active Audit Pack share link not found.', {
                statusCode: 404, code: 'AUDIT_SHARE_NOT_FOUND'
            });
        }
        return {
            id: result.rows[0].id,
            revokedAt: result.rows[0].revoked_at,
            revocationReason: result.rows[0].revocation_reason
        };
    }

    async createAuditBundleAssuranceRecord(companyId, userId, auditBundleId, payload = {}) {
        const outcome = String(payload.outcome || '').trim().toLowerCase();
        if (!AUDIT_ASSURANCE_OUTCOMES.has(outcome)) {
            throw createAppError('Unsupported external assurance outcome.', {
                statusCode: 400, code: 'AUDIT_ASSURANCE_OUTCOME_INVALID'
            });
        }
        const providerName = String(payload.providerName || payload.provider_name || '').trim().slice(0, 300);
        const scope = String(payload.scope || '').trim().slice(0, 5000);
        const practitionerName = String(payload.practitionerName || payload.practitioner_name || '').trim().slice(0, 300) || null;
        const standard = String(payload.standard || '').trim().slice(0, 500) || null;
        const notes = String(payload.notes || '').trim().slice(0, 5000) || null;
        const statementDate = String(payload.statementDate || payload.statement_date || '').trim() || null;
        const validTo = String(payload.validTo || payload.valid_to || '').trim() || null;
        const evidenceDocumentId = payload.evidenceDocumentId || payload.evidence_document_id || null;
        if (!providerName || !scope) {
            throw createAppError('providerName and scope are required.', {
                statusCode: 400, code: 'AUDIT_ASSURANCE_DETAILS_REQUIRED'
            });
        }
        for (const [field, value] of [['statementDate', statementDate], ['validTo', validTo]]) {
            if (value && !isValidIsoDate(value)) {
                throw createAppError(`${field} must be an ISO date.`, {
                    statusCode: 400, code: 'AUDIT_ASSURANCE_DATE_INVALID'
                });
            }
        }
        const today = new Date().toISOString().slice(0, 10);
        if (statementDate && validTo && validTo < statementDate) {
            throw createAppError('validTo cannot be earlier than statementDate.', {
                statusCode: 400, code: 'AUDIT_ASSURANCE_DATE_INVALID'
            });
        }
        const needsEvidence = !['requested', 'withdrawn'].includes(outcome);
        if (needsEvidence && (!statementDate || !normalizeUuid(evidenceDocumentId))) {
            throw createAppError('A statement date and third-party-verified evidence document are required.', {
                statusCode: 400, code: 'AUDIT_ASSURANCE_EVIDENCE_REQUIRED'
            });
        }
        const normalizedEvidenceId = evidenceDocumentId ? normalizeUuid(evidenceDocumentId) : null;
        if (evidenceDocumentId && !normalizedEvidenceId) {
            throw createAppError('evidenceDocumentId must be a UUID.', {
                statusCode: 400, code: 'AUDIT_ASSURANCE_EVIDENCE_INVALID'
            });
        }
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
                [auditBundleId]
            );
            const bundleResult = await client.query(`
                SELECT ab.id, ab.status, ab.product_id, ab.manifest_sha256, ab.bundle_sha256,
                       ai.id AS issuance_id, ai.signature_algorithm, ai.signature_payload,
                       ai.signature_payload_sha256, ai.signature_public_key, ai.signature_value,
                       latest.id AS latest_assurance_id,
                       ed.id AS evidence_id, ed.status AS evidence_status,
                       ed.checksum_sha256 AS evidence_sha256, ed.storage_key AS evidence_storage_key,
                       ed.file_size_bytes AS evidence_file_size, ed.valid_to AS evidence_valid_to,
                       abe.evidence_document_id AS pinned_evidence_id,
                       abe.checksum_sha256 AS pinned_evidence_sha256
                FROM audit_bundles ab
                LEFT JOIN audit_bundle_issuances ai
                  ON ai.company_id = ab.company_id AND ai.audit_bundle_id = ab.id
                LEFT JOIN LATERAL (
                  SELECT ar.id FROM audit_bundle_assurance_records ar
                  WHERE ar.company_id = ab.company_id AND ar.audit_bundle_id = ab.id
                  ORDER BY ar.recorded_at DESC, ar.id DESC LIMIT 1
                ) latest ON true
                LEFT JOIN evidence_documents ed
                  ON ed.id = $3 AND ed.company_id = ab.company_id AND ed.product_id = ab.product_id
                LEFT JOIN audit_bundle_evidence abe
                  ON abe.audit_bundle_id = ab.id AND abe.evidence_document_id = ed.id
                WHERE ab.id = $1 AND ab.company_id = $2
                FOR SHARE OF ab
            `, [auditBundleId, companyId, normalizedEvidenceId]);
            const bundle = bundleResult.rows[0];
            if (!bundle) {
                throw createAppError('Audit Pack not found.', {
                    statusCode: 404, code: 'AUDIT_BUNDLE_NOT_FOUND'
                });
            }
            if (bundle.status !== 'completed' || !bundle.issuance_id || !verifyAuditIssuanceSignature(bundle)) {
                throw createAppError('A valid signed issuance is required before external assurance can be recorded.', {
                    statusCode: 409, code: 'AUDIT_SIGNED_ISSUANCE_REQUIRED'
                });
            }
            if (outcome === 'withdrawn' && !bundle.latest_assurance_id) {
                throw createAppError('There is no assurance record to withdraw.', {
                    statusCode: 409, code: 'AUDIT_ASSURANCE_WITHDRAWAL_INVALID'
                });
            }
            if (needsEvidence) {
                const evidenceValidTo = bundle.evidence_valid_to
                    ? String(bundle.evidence_valid_to).slice(0, 10) : null;
                const evidenceIsCurrent = !evidenceValidTo || evidenceValidTo >= today;
                if (!bundle.evidence_id || !bundle.pinned_evidence_id ||
                    bundle.pinned_evidence_sha256 !== bundle.evidence_sha256 ||
                    bundle.evidence_status !== 'third_party_verified' ||
                    !bundle.evidence_storage_key || Number(bundle.evidence_file_size || 0) <= 0 ||
                    !/^[a-f0-9]{64}$/i.test(bundle.evidence_sha256 || '') || !evidenceIsCurrent) {
                    throw createAppError('Assurance evidence must be pinned in this bundle, current, stored and third-party verified.', {
                        statusCode: 409, code: 'AUDIT_ASSURANCE_EVIDENCE_NOT_VERIFIED'
                    });
                }
                if (validTo && evidenceValidTo && validTo > evidenceValidTo) {
                    throw createAppError('Assurance validity cannot outlive its evidence document.', {
                        statusCode: 409, code: 'AUDIT_ASSURANCE_VALIDITY_EXCEEDS_EVIDENCE'
                    });
                }
            }
            const effectiveValidTo = needsEvidence && !validTo && bundle.evidence_valid_to
                ? String(bundle.evidence_valid_to).slice(0, 10) : validTo;
            const inserted = await client.query(`
                INSERT INTO audit_bundle_assurance_records (
                    company_id, audit_bundle_id, issuance_id, outcome, provider_name,
                    practitioner_name, standard, scope, statement_date, valid_to,
                    evidence_document_id, evidence_sha256, manifest_sha256, bundle_sha256,
                    notes, supersedes_id, recorded_by
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                RETURNING id, outcome, provider_name, practitioner_name, standard, scope,
                          statement_date, valid_to, evidence_document_id, evidence_sha256,
                          notes, supersedes_id, recorded_at
            `, [companyId, auditBundleId, bundle.issuance_id, outcome, providerName,
                practitionerName, standard, scope, statementDate, effectiveValidTo,
                needsEvidence ? bundle.evidence_id : null, needsEvidence ? bundle.evidence_sha256 : null,
                bundle.manifest_sha256, bundle.bundle_sha256, notes,
                bundle.latest_assurance_id || null, userId]);
            await client.query('COMMIT');
            const row = inserted.rows[0];
            return {
                id: row.id,
                outcome: row.outcome,
                assuranceStatus: deriveExternalAssuranceStatus(row),
                providerName: row.provider_name,
                practitionerName: row.practitioner_name,
                standard: row.standard,
                scope: row.scope,
                statementDate: row.statement_date,
                validTo: row.valid_to,
                evidenceDocumentId: row.evidence_document_id,
                evidenceSha256: row.evidence_sha256,
                notes: row.notes,
                supersedesId: row.supersedes_id,
                recordedAt: row.recorded_at
            };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    async _findPublicAuditBundleShare(queryable, tokenSha256, lock = false) {
        const result = await queryable.query(`
            SELECT sl.id AS share_id, sl.label, sl.expires_at, sl.max_downloads,
                   sl.download_count, sl.last_accessed_at,
                   sl.manifest_sha256 AS share_manifest_sha256,
                   sl.bundle_sha256 AS share_bundle_sha256,
                   ab.id AS audit_bundle_id, ab.version, ab.report_id, ab.storage_provider,
                   ab.storage_key, ab.original_filename, ab.mime_type, ab.file_size_bytes,
                   ab.manifest_sha256, ab.bundle_sha256,
                   p.sku, p.name AS product_name,
                   ai.assertion_text, ai.criteria, ai.issued_at,
                   ai.signer_name_snapshot, ai.signer_email_snapshot,
                   ai.signature_algorithm, ai.signature_payload, ai.signature_payload_sha256,
                   ai.signature_public_key, ai.signature_value, ai.signature_acknowledged_at,
                   assurance.outcome AS assurance_outcome,
                   assurance.provider_name AS assurance_provider_name,
                   assurance.practitioner_name AS assurance_practitioner_name,
                   assurance.standard AS assurance_standard, assurance.scope AS assurance_scope,
                   assurance.statement_date AS assurance_statement_date,
                   assurance.valid_to AS assurance_valid_to,
                   assurance.evidence_sha256 AS assurance_evidence_sha256
            FROM audit_bundle_share_links sl
            INNER JOIN audit_bundles ab
              ON ab.id = sl.audit_bundle_id AND ab.company_id = sl.company_id
            INNER JOIN audit_bundle_issuances ai
              ON ai.id = sl.issuance_id AND ai.company_id = sl.company_id
            INNER JOIN products p ON p.id = ab.product_id AND p.company_id = ab.company_id
            LEFT JOIN LATERAL (
              SELECT ar.* FROM audit_bundle_assurance_records ar
              WHERE ar.company_id = ab.company_id AND ar.audit_bundle_id = ab.id
              ORDER BY ar.recorded_at DESC, ar.id DESC LIMIT 1
            ) assurance ON true
            WHERE sl.token_sha256 = $1 AND sl.revoked_at IS NULL AND sl.expires_at > now()
              AND (sl.max_downloads IS NULL OR sl.download_count < sl.max_downloads)
              AND ab.status = 'completed'
              AND NOT EXISTS (
                SELECT 1 FROM audit_bundles newer
                INNER JOIN audit_bundle_issuances newer_issue
                  ON newer_issue.company_id = newer.company_id
                 AND newer_issue.audit_bundle_id = newer.id
                WHERE newer.company_id = ab.company_id AND newer.product_id = ab.product_id
                  AND newer.version > ab.version
              )
            ${lock ? 'FOR UPDATE OF sl' : ''}
        `, [tokenSha256]);
        return result.rows[0] || null;
    }

    _mapPublicAuditBundleShare(row, token) {
        if (!row || row.share_bundle_sha256 !== row.bundle_sha256 ||
            row.share_manifest_sha256 !== row.manifest_sha256 ||
            !verifyAuditIssuanceSignature(row)) return null;
        return {
            schemaVersion: 'weavecarbon-audit-share-v1',
            label: row.label,
            expiresAt: row.expires_at,
            maxDownloads: row.max_downloads === null ? null : Number(row.max_downloads),
            downloadCount: Number(row.download_count || 0),
            bundle: {
                id: row.audit_bundle_id,
                version: Number(row.version),
                sku: row.sku,
                productName: row.product_name,
                manifestSha256: row.manifest_sha256,
                bundleSha256: row.bundle_sha256,
                filename: row.original_filename,
                fileSizeBytes: Number(row.file_size_bytes || 0)
            },
            issuance: {
                assertion: row.assertion_text,
                criteria: row.criteria,
                signerName: row.signer_name_snapshot,
                signerEmail: row.signer_email_snapshot,
                issuedAt: row.issued_at,
                signatureAlgorithm: row.signature_algorithm,
                signaturePayloadSha256: row.signature_payload_sha256,
                signaturePublicKey: row.signature_public_key,
                signatureValue: row.signature_value,
                signatureValid: true,
                signatureAcknowledgedAt: row.signature_acknowledged_at
            },
            assuranceStatus: deriveExternalAssuranceStatus({ outcome: row.assurance_outcome }),
            externalAssurance: row.assurance_outcome ? {
                outcome: row.assurance_outcome,
                providerName: row.assurance_provider_name,
                practitionerName: row.assurance_practitioner_name,
                standard: row.assurance_standard,
                scope: row.assurance_scope,
                statementDate: row.assurance_statement_date,
                validTo: row.assurance_valid_to,
                evidenceSha256: row.assurance_evidence_sha256
            } : null,
            downloadUrl: `/api/reports/v2/public/audit-pack-shares/${token}/download`,
            disclaimer: 'This read-only share proves server-recorded integrity only. It is not a customs filing or certification.'
        };
    }

    async getPublicAuditBundleShare(rawToken) {
        const token = normalizeAuditShareToken(rawToken);
        if (!token) return null;
        const row = await this._findPublicAuditBundleShare(this.database, sha256(token));
        return this._mapPublicAuditBundleShare(row, token);
    }

    async downloadPublicAuditBundleShare(rawToken) {
        const token = normalizeAuditShareToken(rawToken);
        if (!token) return null;
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');
            const row = await this._findPublicAuditBundleShare(client, sha256(token), true);
            const metadata = this._mapPublicAuditBundleShare(row, token);
            if (!metadata || row.storage_provider !== 'local') {
                await client.query('ROLLBACK');
                return null;
            }
            const filePath = path.resolve(this.uploadsRoot, row.storage_key || '');
            const relative = path.relative(this.uploadsRoot, filePath);
            if (!row.storage_key || relative.startsWith('..') || path.isAbsolute(relative)) {
                throw createAppError('Shared Audit Pack has an invalid storage path.', {
                    statusCode: 409, code: 'AUDIT_SHARE_STORAGE_INVALID'
                });
            }
            let buffer;
            try {
                buffer = await fs.promises.readFile(filePath);
            } catch (error) {
                if (error?.code === 'ENOENT') {
                    throw createAppError('Shared Audit Pack file is missing from storage.', {
                        statusCode: 409, code: 'AUDIT_SHARE_STORAGE_MISSING'
                    });
                }
                throw error;
            }
            if (buffer.length !== Number(row.file_size_bytes) || sha256(buffer) !== row.bundle_sha256) {
                throw createAppError('Shared Audit Pack failed its immutable checksum.', {
                    statusCode: 409, code: 'AUDIT_SHARE_CHECKSUM_MISMATCH'
                });
            }
            await client.query(`
                UPDATE audit_bundle_share_links
                SET download_count = download_count + 1, last_accessed_at = now()
                WHERE id = $1
            `, [row.share_id]);
            await client.query('COMMIT');
            return {
                metadata,
                buffer,
                filename: safeFilename(row.original_filename, `AuditPack_${row.audit_bundle_id}.zip`),
                mimeType: row.mime_type || 'application/zip'
            };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }

    async verifyAuditBundleFile(reportId, companyId, filePath) {
        const result = await this.database.query(`
            SELECT bundle_sha256, file_size_bytes
            FROM audit_bundles
            WHERE report_id = $1 AND company_id = $2 AND status = 'completed'
        `, [reportId, companyId]);
        const row = result.rows[0];
        if (!row || !/^[a-f0-9]{64}$/i.test(row.bundle_sha256 || '')) return false;
        const buffer = await fs.promises.readFile(filePath);
        return buffer.length === Number(row.file_size_bytes) &&
            sha256(buffer) === row.bundle_sha256.toLowerCase();
    }

    async _generateAuditBundle(reportId, auditBundleId, companyId) {
        const client = await this.database.connect();
        let temporaryPath;
        try {
            const bundleResult = await client.query(`
                SELECT ab.*, p.sku, p.name,
                       ps.version AS snapshot_version, ps.payload AS snapshot_payload,
                       ps.calculated_at, ps.engine_version, ps.methodology_version,
                       ps.factor_registry_version, ps.gwp_basis, ps.canonical_input_hash
                FROM audit_bundles ab
                INNER JOIN products p ON p.id = ab.product_id AND p.company_id = ab.company_id
                INNER JOIN product_assessment_snapshots ps
                  ON ps.id = ab.calculation_snapshot_id AND ps.company_id = ab.company_id
                WHERE ab.id = $1 AND ab.report_id = $2 AND ab.company_id = $3
            `, [auditBundleId, reportId, companyId]);
            if (bundleResult.rows.length === 0) throw new Error('Audit bundle not found');
            const row = bundleResult.rows[0];
            if (row.status === 'completed') {
                const completedPath = path.resolve(this.uploadsRoot, row.storage_key || '');
                const completedRelative = path.relative(this.uploadsRoot, completedPath);
                if (!row.storage_key || completedRelative.startsWith('..') || path.isAbsolute(completedRelative)) {
                    throw new Error('Completed Audit Pack has an invalid storage path');
                }
                const completedFile = await fs.promises.readFile(completedPath);
                if (completedFile.length !== Number(row.file_size_bytes) ||
                    sha256(completedFile) !== String(row.bundle_sha256 || '').toLowerCase()) {
                    throw new Error('Completed Audit Pack failed its immutable checksum');
                }
                return { auditBundleId, reportId, bundleSha256: row.bundle_sha256 };
            }
            const evidenceResult = await client.query(`
                SELECT * FROM audit_bundle_evidence
                WHERE audit_bundle_id = $1 ORDER BY evidence_document_id
            `, [auditBundleId]);
            const evidenceFiles = [];
            for (const evidence of evidenceResult.rows) {
                if (evidence.storage_provider !== 'local') {
                    throw new Error(`Unsupported evidence storage provider: ${evidence.storage_provider}`);
                }
                const evidencePath = path.resolve(this.uploadsRoot, evidence.storage_key);
                const relative = path.relative(this.uploadsRoot, evidencePath);
                if (relative.startsWith('..') || path.isAbsolute(relative)) {
                    throw new Error('Invalid evidence storage path');
                }
                evidenceFiles.push({ ...evidence, buffer: await fs.promises.readFile(evidencePath) });
            }
            const payload = typeof row.snapshot_payload === 'string'
                ? JSON.parse(row.snapshot_payload) : row.snapshot_payload;
            const archive = await buildAuditBundleArchive({
                bundle: row,
                product: { id: row.product_id, sku: row.sku, name: row.name },
                snapshot: {
                    id: row.calculation_snapshot_id,
                    version: row.snapshot_version,
                    payload,
                    calculated_at: row.calculated_at,
                    engine_version: row.engine_version,
                    methodology_version: row.methodology_version,
                    factor_registry_version: row.factor_registry_version,
                    gwp_basis: row.gwp_basis,
                    canonical_input_hash: row.canonical_input_hash
                },
                evidenceFiles,
                createdAt: row.created_at
            });
            const storageKey = `reports/${companyId}/${new Date().getFullYear()}/${auditBundleId}.zip`;
            const filePath = path.resolve(this.uploadsRoot, storageKey);
            const relative = path.relative(this.uploadsRoot, filePath);
            if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid bundle storage path');
            await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
            temporaryPath = `${filePath}.tmp-${process.pid}`;
            await fs.promises.writeFile(temporaryPath, archive.buffer);
            const stored = await fs.promises.readFile(temporaryPath);
            if (stored.length !== archive.buffer.length || sha256(stored) !== archive.bundleSha256) {
                throw new Error('Stored Audit Pack verification failed');
            }
            await fs.promises.rename(temporaryPath, filePath);
            temporaryPath = null;
            const filename = safeFilename(`AuditPack_${row.sku}_v${row.version}.zip`, `AuditPack_${row.id}.zip`);
            await client.query('BEGIN');
            await client.query(`
                UPDATE audit_bundles
                SET status = 'completed', manifest = $1::jsonb, manifest_sha256 = $2,
                    bundle_sha256 = $3, storage_provider = 'local', storage_key = $4,
                    original_filename = $5, mime_type = 'application/zip', file_size_bytes = $6,
                    error_message = NULL, completed_at = now(), updated_at = now()
                WHERE id = $7 AND company_id = $8 AND status IN ('processing', 'failed')
            `, [JSON.stringify(archive.manifest), archive.manifestSha256, archive.bundleSha256,
                storageKey, filename, archive.buffer.length, auditBundleId, companyId]);
            await client.query(`
                UPDATE reports
                SET status = 'completed', storage_provider = 'local', storage_key = $1,
                    original_filename = $2, download_url = $3, file_size_bytes = $4,
                    file_format = 'zip', generated_at = now(), updated_at = now(),
                    metadata = COALESCE(metadata, '{}'::jsonb) || $5::jsonb
                WHERE id = $6 AND company_id = $7
            `, [storageKey, filename, `/api/reports/${reportId}/download`, archive.buffer.length,
                JSON.stringify({ manifest_sha256: archive.manifestSha256, bundle_sha256: archive.bundleSha256 }),
                reportId, companyId]);
            await client.query('COMMIT');
            return { auditBundleId, reportId, bundleSha256: archive.bundleSha256 };
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            if (temporaryPath) await fs.promises.unlink(temporaryPath).catch(() => {});
            await client.query(`
                UPDATE audit_bundles SET status = 'failed', error_message = $1, updated_at = now()
                WHERE id = $2 AND company_id = $3 AND status <> 'completed'
            `, [String(error.message || error), auditBundleId, companyId]).catch(() => {});
            await client.query(`
                UPDATE reports SET status = 'failed', error_message = $1, updated_at = now()
                WHERE id = $2 AND company_id = $3 AND status <> 'completed'
            `, [String(error.message || error), reportId, companyId]).catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    }
}

module.exports = AuditBundleServiceMethods.prototype;
