const {
  evaluateComplianceApplicability
} = require('../complianceApplicabilityControls');
const {
  normalizeClaimInput,
  evaluateEnvironmentalClaim,
  derivePublicationStatus
} = require('../environmentalClaimControls');
const {
  normalizeTextileLabelInput,
  evaluateTextileFibreLabel,
  deriveArtworkStatus
} = require('../textileFibreLabelControls');
const {
  normalizeGpsrTechnicalFileInput,
  evaluateGpsrTechnicalFile,
  deriveSafetyFileStatus
} = require('../gpsrTechnicalFileControls');
const {
  RULESET: REACH_SVHC_RULESET,
  normalizeReachDossierInput,
  evaluateReachDossier,
  deriveReachReleaseStatus
} = require('../reachSvhcDossierControls');
const {
  normalizePcfStudyInput,
  evaluatePcfStudy,
  derivePcfStudyStatus
} = require('../pcfStudyControls');
const {
  UUID_REGEX
} = require('./constants');
const {
  text,
  object,
  array,
  numberOrNull,
  dateOnly
} = require('./mappers');

class ComplianceDossierMethods {
  async evaluateComplianceApplicability(companyId, shipmentId, userId, input = {}) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const evaluation = evaluateComplianceApplicability(snapshot, input);
    if (!evaluation.input.assessmentDate) {
      return {
        blocked: true,
        code: 'COMPLIANCE_ASSESSMENT_DATE_REQUIRED',
        message: 'A valid assessmentDate is required so the effective rules can be identified.'
      };
    }
    const result = await this.database.query(
      `INSERT INTO compliance_applicability_evaluations (
         company_id, shipment_id, ruleset_id, ruleset_version, ruleset_coverage,
         source_manifest_sha256, assessment_date, input_snapshot, input_sha256,
         result_snapshot, result_sha256, status, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12,$13)
       RETURNING *`,
      [companyId, shipmentId, evaluation.result.rulesetId, evaluation.result.rulesetVersion,
        evaluation.result.rulesetCoverage, evaluation.result.sourceManifestSha256,
        evaluation.input.assessmentDate, JSON.stringify(evaluation.input), evaluation.inputSha256,
        JSON.stringify(evaluation.result), evaluation.result.resultSha256, evaluation.result.status, userId]
    );
    return this._formatComplianceApplicabilityEvaluation(result.rows[0]);
  }

  async listComplianceApplicabilityEvaluations(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT evaluation.*, to_jsonb(latest_review) AS latest_review
       FROM compliance_applicability_evaluations evaluation
       LEFT JOIN LATERAL (
         SELECT review.* FROM compliance_applicability_reviews review
         WHERE review.evaluation_id=evaluation.id AND review.company_id=evaluation.company_id
           AND review.shipment_id=evaluation.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1
       ) latest_review ON true
       WHERE evaluation.company_id=$1 AND evaluation.shipment_id=$2
       ORDER BY evaluation.created_at DESC, evaluation.id DESC`,
      [companyId, shipmentId]
    );
    return result.rows.map((row) => this._formatComplianceApplicabilityEvaluation(row));
  }

  async reviewComplianceApplicability(companyId, shipmentId, evaluationId, userId, input = {}) {
    if (!UUID_REGEX.test(String(evaluationId || ''))) return null;
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase();
    const notes = text(input.notes);
    if (reviewerRole !== 'compliance_specialist') {
      return {
        blocked: true, code: 'COMPLIANCE_REVIEW_ROLE_INVALID',
        message: 'Applicability evaluations require the compliance_specialist reviewer role.'
      };
    }
    if (!new Set(['confirmed_for_internal_planning', 'needs_information', 'rejected']).has(decision)) {
      return {
        blocked: true, code: 'COMPLIANCE_REVIEW_DECISION_INVALID',
        message: 'Decision must be confirmed_for_internal_planning, needs_information or rejected.'
      };
    }
    if (!notes) {
      return { blocked: true, code: 'COMPLIANCE_REVIEW_NOTES_REQUIRED', message: 'Review notes are required.' };
    }
    const evaluationResult = await this.database.query(
      `SELECT * FROM compliance_applicability_evaluations
       WHERE id=$1 AND company_id=$2 AND shipment_id=$3`,
      [evaluationId, companyId, shipmentId]
    );
    const evaluation = evaluationResult.rows[0];
    if (!evaluation) return null;

    const rawEvidenceIds = array(input.evidenceDocumentIds || input.evidence_document_ids)
      .map((id) => text(id));
    if (rawEvidenceIds.length > 50 || rawEvidenceIds.some((id) => !UUID_REGEX.test(id))) {
      return {
        blocked: true, code: 'COMPLIANCE_REVIEW_EVIDENCE_INVALID',
        message: 'Review evidence must contain at most 50 valid evidence UUIDs.'
      };
    }
    const evidenceIds = [...new Set(rawEvidenceIds)];
    if (decision === 'confirmed_for_internal_planning' && !evidenceIds.length) {
      return {
        blocked: true, code: 'COMPLIANCE_REVIEW_EVIDENCE_REQUIRED',
        message: 'At least one locked evidence document is required for a confirmed internal-planning disposition.'
      };
    }
    let evidenceSnapshot = [];
    if (evidenceIds.length) {
      const evidenceResult = await this.database.query(
        `SELECT id, evidence_type, document_name, checksum_sha256, file_size_bytes, status
         FROM evidence_documents
         WHERE company_id=$1 AND shipment_id=$2 AND id=ANY($3::uuid[])
           AND status IN ('locked', 'third_party_verified')
         ORDER BY id`,
        [companyId, shipmentId, evidenceIds]
      );
      if (evidenceResult.rows.length !== evidenceIds.length) {
        return {
          blocked: true, code: 'COMPLIANCE_REVIEW_EVIDENCE_INVALID',
          message: 'Every review evidence id must belong to this shipment and be locked or third-party verified.'
        };
      }
      evidenceSnapshot = evidenceResult.rows.map((row) => ({
        id: row.id, type: row.evidence_type, name: row.document_name,
        checksumSha256: row.checksum_sha256, fileSizeBytes: Number(row.file_size_bytes || 0), status: row.status
      }));
    }
    const reviewerResult = await this.database.query(
      'SELECT id, email, full_name FROM users WHERE id=$1', [userId]
    );
    const reviewer = reviewerResult.rows[0];
    if (!reviewer) {
      return { blocked: true, code: 'COMPLIANCE_REVIEWER_NOT_FOUND', message: 'Reviewer identity was not found.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO compliance_applicability_reviews (
         company_id, shipment_id, evaluation_id, reviewer_id, reviewer_name_snapshot,
         reviewer_email_snapshot, reviewer_role, decision, notes, input_sha256,
         result_sha256, evidence_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
      [companyId, shipmentId, evaluationId, userId, reviewer.full_name || reviewer.email,
        reviewer.email || null, reviewerRole, decision, notes,
        evaluation.input_sha256, evaluation.result_sha256, JSON.stringify(evidenceSnapshot)]
    );
    return this._formatComplianceApplicabilityReview(inserted.rows[0]);
  }

  async createTextileFibreLabelSpecification(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const normalized = normalizeTextileLabelInput(input);
    if (!normalized.specificationReference || !normalized.assessmentDate) {
      return {
        blocked: true, code: 'TEXTILE_LABEL_IDENTITY_REQUIRED',
        message: 'specificationReference and a valid assessmentDate are required.'
      };
    }
    const evidenceIds = normalized.evidenceDocumentIds;
    if (evidenceIds.length > 50 || evidenceIds.some((id) => !UUID_REGEX.test(id))) {
      return {
        blocked: true, code: 'TEXTILE_LABEL_EVIDENCE_INVALID',
        message: 'Textile-label evidence must contain at most 50 valid evidence UUIDs.'
      };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    if (evidenceSnapshot.length !== evidenceIds.length) {
      return {
        blocked: true, code: 'TEXTILE_LABEL_EVIDENCE_INVALID',
        message: 'Every evidence id must belong to this company and shipment.'
      };
    }
    const evaluation = evaluateTextileFibreLabel(input, evidenceSnapshot);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${companyId}:${shipmentId}:textile-label:${evaluation.input.specificationReference}`]);
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(revision), 0) + 1 AS revision
         FROM textile_fibre_label_specifications
         WHERE company_id=$1 AND shipment_id=$2 AND specification_reference=$3`,
        [companyId, shipmentId, evaluation.input.specificationReference]
      );
      const revision = Number(versionResult.rows[0].revision);
      const inserted = await client.query(
        `INSERT INTO textile_fibre_label_specifications (
           company_id, shipment_id, specification_reference, revision, ruleset_id, ruleset_version,
           ruleset_coverage, source_manifest_sha256, assessment_date, input_snapshot, input_sha256,
           result_snapshot, result_sha256, evidence_snapshot, automated_status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12::jsonb,$13,$14::jsonb,$15,$16)
         RETURNING *`,
        [companyId, shipmentId, evaluation.input.specificationReference, revision,
          evaluation.result.rulesetId, evaluation.result.rulesetVersion,
          evaluation.result.rulesetCoverage, evaluation.result.sourceManifestSha256,
          evaluation.input.assessmentDate, JSON.stringify(evaluation.input), evaluation.inputSha256,
          JSON.stringify(evaluation.result), evaluation.result.resultSha256,
          JSON.stringify(evidenceSnapshot), evaluation.result.automatedStatus, userId]
      );
      await client.query('COMMIT');
      return this._formatTextileFibreLabelSpecification(inserted.rows[0], evidenceSnapshot);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async listTextileFibreLabelSpecifications(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT specification.*, to_jsonb(latest_review) AS latest_review,
              MAX(specification.revision) OVER (PARTITION BY specification.specification_reference) AS latest_revision
       FROM textile_fibre_label_specifications specification
       LEFT JOIN LATERAL (
         SELECT review.* FROM textile_fibre_label_reviews review
         WHERE review.specification_id=specification.id AND review.company_id=specification.company_id
           AND review.shipment_id=specification.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1
       ) latest_review ON true
       WHERE specification.company_id=$1 AND specification.shipment_id=$2
       ORDER BY specification.created_at DESC, specification.id DESC`,
      [companyId, shipmentId]
    );
    const evidenceIds = [...new Set(result.rows.flatMap((row) =>
      array(row.evidence_snapshot).map((item) => item.id).filter(Boolean)
    ))];
    const currentEvidence = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    return result.rows.map((row) => this._formatTextileFibreLabelSpecification(row, currentEvidence));
  }

  async reviewTextileFibreLabelSpecification(companyId, shipmentId, specificationId, userId, input = {}) {
    if (!UUID_REGEX.test(String(specificationId || ''))) return null;
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase();
    const notes = text(input.notes);
    if (reviewerRole !== 'textile_label_reviewer') {
      return {
        blocked: true, code: 'TEXTILE_LABEL_REVIEW_ROLE_INVALID',
        message: 'Textile labels require the textile_label_reviewer role.'
      };
    }
    if (!new Set(['approved_for_internal_artwork', 'needs_information', 'rejected']).has(decision)) {
      return {
        blocked: true, code: 'TEXTILE_LABEL_REVIEW_DECISION_INVALID',
        message: 'Unsupported textile-label review decision.'
      };
    }
    if (!notes) return { blocked: true, code: 'TEXTILE_LABEL_REVIEW_NOTES_REQUIRED', message: 'Review notes are required.' };
    const specificationResult = await this.database.query(
      `SELECT specification.*,
              (SELECT MAX(candidate.revision) FROM textile_fibre_label_specifications candidate
               WHERE candidate.company_id=specification.company_id AND candidate.shipment_id=specification.shipment_id
                 AND candidate.specification_reference=specification.specification_reference) AS latest_revision
       FROM textile_fibre_label_specifications specification
       WHERE specification.id=$1 AND specification.company_id=$2 AND specification.shipment_id=$3`,
      [specificationId, companyId, shipmentId]
    );
    const specification = specificationResult.rows[0];
    if (!specification) return null;
    if (decision === 'approved_for_internal_artwork') {
      if (Number(specification.latest_revision) !== Number(specification.revision)) {
        return { blocked: true, code: 'TEXTILE_LABEL_REVISION_STALE', message: 'Only the latest specification revision can be approved.' };
      }
      if (specification.automated_status !== 'ready_for_label_review') {
        return { blocked: true, code: 'TEXTILE_LABEL_NOT_READY', message: 'Only a specification that passed automated controls can be approved.' };
      }
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(
      companyId, shipmentId, array(specification.evidence_snapshot).map((item) => item.id)
    );
    if (decision === 'approved_for_internal_artwork') {
      const derived = deriveArtworkStatus({
        result_snapshot: specification.result_snapshot,
        latest_review: { decision, evidence_snapshot: specification.evidence_snapshot }
      }, evidenceSnapshot);
      if (derived.status !== 'approved_for_internal_artwork' || evidenceSnapshot.length === 0) {
        return {
          blocked: true, code: 'TEXTILE_LABEL_EVIDENCE_STALE',
          message: 'Approval requires every bound evidence document to remain locked and checksum-identical.'
        };
      }
    }
    const reviewerResult = await this.database.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
    const reviewer = reviewerResult.rows[0];
    if (!reviewer || !text(reviewer.full_name || reviewer.email)) {
      return { blocked: true, code: 'TEXTILE_LABEL_REVIEWER_NOT_FOUND', message: 'Named reviewer identity is required.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO textile_fibre_label_reviews (
         company_id, shipment_id, specification_id, reviewer_id, reviewer_name_snapshot,
         reviewer_email_snapshot, reviewer_role, decision, notes, input_sha256,
         result_sha256, evidence_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
      [companyId, shipmentId, specificationId, userId, reviewer.full_name || reviewer.email,
        reviewer.email || null, reviewerRole, decision, notes,
        specification.input_sha256, specification.result_sha256, JSON.stringify(evidenceSnapshot)]
    );
    return this._formatTextileFibreLabelReview(inserted.rows[0]);
  }

  async createGpsrTechnicalFileRevision(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const normalized = normalizeGpsrTechnicalFileInput(input);
    if (!normalized.fileReference || !normalized.assessmentDate || !normalized.firstPlacedOnMarketDate) {
      return {
        blocked: true, code: 'GPSR_TECHNICAL_FILE_IDENTITY_REQUIRED',
        message: 'fileReference, assessmentDate and firstPlacedOnMarketDate are required.'
      };
    }
    const evidenceIds = [...new Set(normalized.evidenceDocumentIds
      .concat([normalized.product.productImageEvidenceId, normalized.product.packagingImageEvidenceId])
      .concat(normalized.risks.flatMap((risk) => risk.verificationEvidenceIds)).filter(Boolean))].sort();
    if (evidenceIds.length > 100 || evidenceIds.some((id) => !UUID_REGEX.test(id))) {
      return {
        blocked: true, code: 'GPSR_EVIDENCE_INVALID',
        message: 'GPSR evidence must contain at most 100 valid evidence UUIDs.'
      };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    if (evidenceSnapshot.length !== evidenceIds.length) {
      return {
        blocked: true, code: 'GPSR_EVIDENCE_INVALID',
        message: 'Every GPSR evidence id must belong to this company and shipment.'
      };
    }
    const evaluation = evaluateGpsrTechnicalFile(input, evidenceSnapshot);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${companyId}:${shipmentId}:gpsr:${evaluation.input.fileReference}`]);
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(revision), 0) + 1 AS revision
         FROM gpsr_technical_file_revisions
         WHERE company_id=$1 AND shipment_id=$2 AND file_reference=$3`,
        [companyId, shipmentId, evaluation.input.fileReference]
      );
      const revision = Number(versionResult.rows[0].revision);
      const inserted = await client.query(
        `INSERT INTO gpsr_technical_file_revisions (
           company_id, shipment_id, file_reference, revision, ruleset_id, ruleset_version,
           ruleset_coverage, source_manifest_sha256, assessment_date, first_placed_on_market_date,
           retention_until, input_snapshot, input_sha256, result_snapshot, result_sha256,
           evidence_snapshot, automated_status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,$15,$16::jsonb,$17,$18)
         RETURNING *`,
        [companyId, shipmentId, evaluation.input.fileReference, revision,
          evaluation.result.rulesetId, evaluation.result.rulesetVersion,
          evaluation.result.rulesetCoverage, evaluation.result.sourceManifestSha256,
          evaluation.input.assessmentDate, evaluation.input.firstPlacedOnMarketDate,
          evaluation.input.retentionUntil, JSON.stringify(evaluation.input), evaluation.inputSha256,
          JSON.stringify(evaluation.result), evaluation.result.resultSha256,
          JSON.stringify(evidenceSnapshot), evaluation.result.automatedStatus, userId]
      );
      await client.query('COMMIT');
      return this._formatGpsrTechnicalFile(inserted.rows[0], evidenceSnapshot);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async listGpsrTechnicalFiles(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT technical_file.*, to_jsonb(latest_review) AS latest_review,
              MAX(technical_file.revision) OVER (PARTITION BY technical_file.file_reference) AS latest_revision
       FROM gpsr_technical_file_revisions technical_file
       LEFT JOIN LATERAL (
         SELECT review.* FROM gpsr_technical_file_reviews review
         WHERE review.technical_file_id=technical_file.id AND review.company_id=technical_file.company_id
           AND review.shipment_id=technical_file.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1
       ) latest_review ON true
       WHERE technical_file.company_id=$1 AND technical_file.shipment_id=$2
       ORDER BY technical_file.created_at DESC, technical_file.id DESC`,
      [companyId, shipmentId]
    );
    const evidenceIds = [...new Set(result.rows.flatMap((row) =>
      array(row.evidence_snapshot).map((item) => item.id).filter(Boolean)
    ))];
    const currentEvidence = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    return result.rows.map((row) => this._formatGpsrTechnicalFile(row, currentEvidence));
  }

  async reviewGpsrTechnicalFile(companyId, shipmentId, technicalFileId, userId, input = {}) {
    if (!UUID_REGEX.test(String(technicalFileId || ''))) return null;
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase();
    const notes = text(input.notes);
    if (reviewerRole !== 'product_safety_reviewer') {
      return { blocked: true, code: 'GPSR_REVIEW_ROLE_INVALID', message: 'GPSR files require the product_safety_reviewer role.' };
    }
    if (!new Set(['approved_for_internal_release', 'needs_information', 'rejected']).has(decision)) {
      return { blocked: true, code: 'GPSR_REVIEW_DECISION_INVALID', message: 'Unsupported GPSR review decision.' };
    }
    if (!notes) return { blocked: true, code: 'GPSR_REVIEW_NOTES_REQUIRED', message: 'Review notes are required.' };
    const fileResult = await this.database.query(
      `SELECT technical_file.*,
              (SELECT MAX(candidate.revision) FROM gpsr_technical_file_revisions candidate
               WHERE candidate.company_id=technical_file.company_id AND candidate.shipment_id=technical_file.shipment_id
                 AND candidate.file_reference=technical_file.file_reference) AS latest_revision
       FROM gpsr_technical_file_revisions technical_file
       WHERE technical_file.id=$1 AND technical_file.company_id=$2 AND technical_file.shipment_id=$3`,
      [technicalFileId, companyId, shipmentId]
    );
    const technicalFile = fileResult.rows[0];
    if (!technicalFile) return null;
    if (decision === 'approved_for_internal_release') {
      if (Number(technicalFile.latest_revision) !== Number(technicalFile.revision)) {
        return { blocked: true, code: 'GPSR_REVISION_STALE', message: 'Only the latest GPSR technical-file revision can be approved.' };
      }
      if (technicalFile.automated_status !== 'ready_for_safety_review') {
        return { blocked: true, code: 'GPSR_FILE_NOT_READY', message: 'Only a technical file that passed automated controls can be approved.' };
      }
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(
      companyId, shipmentId, array(technicalFile.evidence_snapshot).map((item) => item.id)
    );
    if (decision === 'approved_for_internal_release') {
      const derived = deriveSafetyFileStatus({
        result_snapshot: technicalFile.result_snapshot,
        latest_review: { decision, evidence_snapshot: technicalFile.evidence_snapshot }
      }, evidenceSnapshot);
      if (derived.status !== 'approved_for_internal_release' || evidenceSnapshot.length === 0) {
        return {
          blocked: true, code: 'GPSR_EVIDENCE_STALE',
          message: 'Approval requires every bound evidence document to remain locked and checksum-identical.'
        };
      }
    }
    const reviewerResult = await this.database.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
    const reviewer = reviewerResult.rows[0];
    if (!reviewer || !text(reviewer.full_name || reviewer.email)) {
      return { blocked: true, code: 'GPSR_REVIEWER_NOT_FOUND', message: 'Named reviewer identity is required.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO gpsr_technical_file_reviews (
         company_id, shipment_id, technical_file_id, reviewer_id, reviewer_name_snapshot,
         reviewer_email_snapshot, reviewer_role, decision, notes, input_sha256,
         result_sha256, evidence_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
      [companyId, shipmentId, technicalFileId, userId, reviewer.full_name || reviewer.email,
        reviewer.email || null, reviewerRole, decision, notes,
        technicalFile.input_sha256, technicalFile.result_sha256, JSON.stringify(evidenceSnapshot)]
    );
    return this._formatGpsrTechnicalFileReview(inserted.rows[0]);
  }

  async recordGpsrPostMarketEvent(companyId, shipmentId, technicalFileId, userId, input = {}) {
    if (!UUID_REGEX.test(String(technicalFileId || ''))) return null;
    const eventType = text(input.eventType || input.event_type).toLowerCase();
    const eventReference = text(input.eventReference || input.event_reference);
    const summary = text(input.summary);
    const severity = text(input.severity).toLowerCase();
    const externalReference = text(input.externalReference || input.external_reference) || null;
    const evidenceDocumentId = text(input.evidenceDocumentId || input.evidence_document_id) || null;
    const occurredAtValue = text(input.occurredAt || input.occurred_at);
    const occurredAt = occurredAtValue && !Number.isNaN(Date.parse(occurredAtValue)) ? new Date(occurredAtValue).toISOString() : null;
    const eventTypes = new Set(['complaint', 'safety_incident', 'corrective_action', 'recall',
      'safety_business_gateway_notification', 'authority_request', 'consumer_notice']);
    if (!eventTypes.has(eventType) || !eventReference || !occurredAt || !summary
      || !new Set(['information', 'minor', 'serious', 'death', 'unknown']).has(severity)) {
      return { blocked: true, code: 'GPSR_POST_MARKET_EVENT_INVALID', message: 'A valid event type, reference, timestamp, summary and severity are required.' };
    }
    if (input.consumerPersonalDataIncluded === true || input.consumer_personal_data_included === true) {
      return { blocked: true, code: 'GPSR_CONSUMER_DATA_PROHIBITED', message: 'Do not store consumer personal data in the post-market ledger.' };
    }
    const fileResult = await this.database.query(
      `SELECT id FROM gpsr_technical_file_revisions
       WHERE id=$1 AND company_id=$2 AND shipment_id=$3`, [technicalFileId, companyId, shipmentId]
    );
    if (!fileResult.rows[0]) return null;
    let evidence = null;
    if (evidenceDocumentId) {
      if (!UUID_REGEX.test(evidenceDocumentId)) {
        return { blocked: true, code: 'GPSR_POST_MARKET_EVIDENCE_INVALID', message: 'A valid evidence UUID is required.' };
      }
      const loaded = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, [evidenceDocumentId]);
      evidence = loaded[0] || null;
      if (!evidence || !['locked', 'third_party_verified'].includes(evidence.status)
        || !/^[a-f0-9]{64}$/i.test(text(evidence.checksumSha256)) || Number(evidence.fileSizeBytes || 0) <= 0) {
        return { blocked: true, code: 'GPSR_POST_MARKET_EVIDENCE_INVALID', message: 'Evidence must belong to the shipment and remain locked, checksum identified and non-empty.' };
      }
    }
    if (eventType === 'safety_business_gateway_notification' && (!externalReference || !evidence)) {
      return {
        blocked: true, code: 'GPSR_GATEWAY_PROOF_REQUIRED',
        message: 'A Safety Business Gateway event requires an external reference and locked filing evidence.'
      };
    }
    const recorderResult = await this.database.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
    const recorder = recorderResult.rows[0];
    if (!recorder || !text(recorder.full_name || recorder.email)) {
      return { blocked: true, code: 'GPSR_RECORDER_NOT_FOUND', message: 'Named recorder identity is required.' };
    }
    const metadata = object(input.metadata);
    const inserted = await this.database.query(
      `INSERT INTO gpsr_post_market_events (
         company_id, shipment_id, technical_file_id, event_type, event_reference, occurred_at,
         summary, severity, external_reference, evidence_document_id, evidence_sha256,
         evidence_file_size_bytes, consumer_personal_data_included, recorded_by,
         recorder_name_snapshot, recorder_email_snapshot, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,false,$13,$14,$15,$16::jsonb) RETURNING *`,
      [companyId, shipmentId, technicalFileId, eventType, eventReference, occurredAt,
        summary, severity, externalReference, evidence?.id || null, evidence?.checksumSha256 || null,
        evidence?.fileSizeBytes || null, userId, recorder.full_name || recorder.email,
        recorder.email || null, JSON.stringify(metadata)]
    );
    return this._formatGpsrPostMarketEvent(inserted.rows[0]);
  }

  async listGpsrPostMarketEvents(companyId, shipmentId, technicalFileId = null) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    if (technicalFileId && !UUID_REGEX.test(String(technicalFileId))) return null;
    const result = await this.database.query(
      `SELECT * FROM gpsr_post_market_events
       WHERE company_id=$1 AND shipment_id=$2 AND ($3::uuid IS NULL OR technical_file_id=$3)
       ORDER BY occurred_at DESC, created_at DESC, id DESC`,
      [companyId, shipmentId, technicalFileId]
    );
    return result.rows.map((row) => this._formatGpsrPostMarketEvent(row));
  }

  async createReachSvhcDossierRevision(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const normalized = normalizeReachDossierInput(input);
    if (!normalized.dossierReference || !normalized.assessmentDate) {
      return { blocked: true, code: 'REACH_DOSSIER_IDENTITY_REQUIRED', message: 'dossierReference and assessmentDate are required.' };
    }
    const evidenceIds = [...new Set(normalized.supplierDeclarationEvidenceIds.concat(
      normalized.components.flatMap((component) => component.substances.flatMap((substance) =>
        substance.evidenceDocumentIds.concat(substance.restrictionAssessments.flatMap((item) => item.evidenceDocumentIds))
      ))
    ).filter(Boolean))].sort();
    if (evidenceIds.length > 200 || evidenceIds.some((id) => !UUID_REGEX.test(id))) {
      return { blocked: true, code: 'REACH_EVIDENCE_INVALID', message: 'REACH evidence must contain at most 200 valid evidence UUIDs.' };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    if (evidenceSnapshot.length !== evidenceIds.length) {
      return { blocked: true, code: 'REACH_EVIDENCE_INVALID', message: 'Every REACH evidence id must belong to this company and shipment.' };
    }
    const evaluation = evaluateReachDossier(input, evidenceSnapshot);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${companyId}:${shipmentId}:reach:${evaluation.input.dossierReference}`]);
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM reach_svhc_dossier_revisions
         WHERE company_id=$1 AND shipment_id=$2 AND dossier_reference=$3`,
        [companyId, shipmentId, evaluation.input.dossierReference]
      );
      const revision = Number(versionResult.rows[0].revision);
      const inserted = await client.query(
        `INSERT INTO reach_svhc_dossier_revisions (
           company_id, shipment_id, dossier_reference, revision, ruleset_id, ruleset_version,
           ruleset_coverage, source_manifest_sha256, assessment_date, candidate_list_snapshot_date,
           reach_consolidated_date, input_snapshot, input_sha256, result_snapshot, result_sha256,
           evidence_snapshot, automated_status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,$15,$16::jsonb,$17,$18)
         RETURNING *`,
        [companyId, shipmentId, evaluation.input.dossierReference, revision,
          evaluation.result.rulesetId, evaluation.result.rulesetVersion, evaluation.result.rulesetCoverage,
          evaluation.result.sourceManifestSha256, evaluation.input.assessmentDate,
          evaluation.input.candidateListSnapshotDate, evaluation.input.reachConsolidatedDate,
          JSON.stringify(evaluation.input), evaluation.inputSha256, JSON.stringify(evaluation.result),
          evaluation.result.resultSha256, JSON.stringify(evidenceSnapshot), evaluation.result.automatedStatus, userId]
      );
      await client.query('COMMIT');
      return this._formatReachSvhcDossier(inserted.rows[0], evidenceSnapshot);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async listReachSvhcDossiers(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT dossier.*, to_jsonb(latest_review) AS latest_review,
              MAX(dossier.revision) OVER (PARTITION BY dossier.dossier_reference) AS latest_revision
       FROM reach_svhc_dossier_revisions dossier
       LEFT JOIN LATERAL (
         SELECT review.* FROM reach_svhc_dossier_reviews review
         WHERE review.dossier_id=dossier.id AND review.company_id=dossier.company_id AND review.shipment_id=dossier.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1
       ) latest_review ON true
       WHERE dossier.company_id=$1 AND dossier.shipment_id=$2
       ORDER BY dossier.created_at DESC, dossier.id DESC`, [companyId, shipmentId]
    );
    const evidenceIds = [...new Set(result.rows.flatMap((row) => array(row.evidence_snapshot).map((item) => item.id).filter(Boolean)))];
    const currentEvidence = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    return result.rows.map((row) => this._formatReachSvhcDossier(row, currentEvidence));
  }

  async reviewReachSvhcDossier(companyId, shipmentId, dossierId, userId, input = {}) {
    if (!UUID_REGEX.test(String(dossierId || ''))) return null;
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase();
    const notes = text(input.notes);
    if (reviewerRole !== 'chemical_compliance_reviewer') {
      return { blocked: true, code: 'REACH_REVIEW_ROLE_INVALID', message: 'REACH dossiers require the chemical_compliance_reviewer role.' };
    }
    if (!new Set(['approved_for_internal_release', 'needs_information', 'rejected']).has(decision)) {
      return { blocked: true, code: 'REACH_REVIEW_DECISION_INVALID', message: 'Unsupported REACH review decision.' };
    }
    if (!notes) return { blocked: true, code: 'REACH_REVIEW_NOTES_REQUIRED', message: 'Review notes are required.' };
    const dossierResult = await this.database.query(
      `SELECT dossier.*,
              (SELECT MAX(candidate.revision) FROM reach_svhc_dossier_revisions candidate
               WHERE candidate.company_id=dossier.company_id AND candidate.shipment_id=dossier.shipment_id
                 AND candidate.dossier_reference=dossier.dossier_reference) AS latest_revision
       FROM reach_svhc_dossier_revisions dossier WHERE dossier.id=$1 AND dossier.company_id=$2 AND dossier.shipment_id=$3`,
      [dossierId, companyId, shipmentId]
    );
    const dossier = dossierResult.rows[0];
    if (!dossier) return null;
    if (decision === 'approved_for_internal_release') {
      if (Number(dossier.latest_revision) !== Number(dossier.revision)) {
        return { blocked: true, code: 'REACH_REVISION_STALE', message: 'Only the latest REACH dossier revision can be approved.' };
      }
      if (dossier.automated_status !== 'ready_for_chemical_review') {
        return { blocked: true, code: 'REACH_DOSSIER_NOT_READY', message: 'Only a dossier that passed automated controls can be approved.' };
      }
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId,
      array(dossier.evidence_snapshot).map((item) => item.id));
    if (decision === 'approved_for_internal_release') {
      const derived = deriveReachReleaseStatus({ result_snapshot: dossier.result_snapshot,
        latest_review: { decision, evidence_snapshot: dossier.evidence_snapshot } }, evidenceSnapshot);
      if (derived.status !== 'approved_for_internal_release' || evidenceSnapshot.length === 0) {
        return { blocked: true, code: 'REACH_EVIDENCE_STALE', message: 'Approval requires every bound evidence document to remain locked and checksum-identical.' };
      }
    }
    const reviewerResult = await this.database.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
    const reviewer = reviewerResult.rows[0];
    if (!reviewer || !text(reviewer.full_name || reviewer.email)) {
      return { blocked: true, code: 'REACH_REVIEWER_NOT_FOUND', message: 'Named chemical reviewer identity is required.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO reach_svhc_dossier_reviews (
         company_id, shipment_id, dossier_id, reviewer_id, reviewer_name_snapshot, reviewer_email_snapshot,
         reviewer_role, decision, notes, input_sha256, result_sha256, evidence_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
      [companyId, shipmentId, dossierId, userId, reviewer.full_name || reviewer.email, reviewer.email || null,
        reviewerRole, decision, notes, dossier.input_sha256, dossier.result_sha256, JSON.stringify(evidenceSnapshot)]
    );
    return this._formatReachSvhcReview(inserted.rows[0]);
  }

  async recordReachObligationEvent(companyId, shipmentId, dossierId, userId, input = {}) {
    if (!UUID_REGEX.test(String(dossierId || ''))) return null;
    const eventType = text(input.eventType || input.event_type).toLowerCase();
    const eventReference = text(input.eventReference || input.event_reference);
    const summary = text(input.summary);
    const externalReference = text(input.externalReference || input.external_reference) || null;
    const evidenceDocumentId = text(input.evidenceDocumentId || input.evidence_document_id) || null;
    const occurredValue = text(input.occurredAt || input.occurred_at);
    const occurredAt = occurredValue && !Number.isNaN(Date.parse(occurredValue)) ? new Date(occurredValue).toISOString() : null;
    const eventTypes = new Set(['supply_chain_communication', 'consumer_request_received', 'consumer_response_sent',
      'article7_notification', 'scip_notification', 'authority_request', 'authority_response', 'corrective_action']);
    if (!eventTypes.has(eventType) || !eventReference || !summary || !occurredAt) {
      return { blocked: true, code: 'REACH_OBLIGATION_EVENT_INVALID', message: 'A valid event type, reference, timestamp and summary are required.' };
    }
    if (input.consumerPersonalDataIncluded === true || input.consumer_personal_data_included === true) {
      return { blocked: true, code: 'REACH_CONSUMER_DATA_PROHIBITED', message: 'Do not store consumer personal data in the REACH obligation ledger.' };
    }
    const dossierResult = await this.database.query(
      `SELECT dossier.*,
              (SELECT MAX(candidate.revision) FROM reach_svhc_dossier_revisions candidate
               WHERE candidate.company_id=dossier.company_id AND candidate.shipment_id=dossier.shipment_id
                 AND candidate.dossier_reference=dossier.dossier_reference) AS latest_revision,
              (SELECT review.decision FROM reach_svhc_dossier_reviews review
               WHERE review.dossier_id=dossier.id ORDER BY review.created_at DESC, review.id DESC LIMIT 1) AS latest_decision,
              (SELECT to_jsonb(review) FROM reach_svhc_dossier_reviews review
               WHERE review.dossier_id=dossier.id ORDER BY review.created_at DESC, review.id DESC LIMIT 1) AS latest_review
       FROM reach_svhc_dossier_revisions dossier WHERE dossier.id=$1 AND dossier.company_id=$2 AND dossier.shipment_id=$3`,
      [dossierId, companyId, shipmentId]
    );
    const dossier = dossierResult.rows[0];
    if (!dossier) return null;
    const outbound = new Set(['supply_chain_communication', 'consumer_response_sent', 'article7_notification', 'scip_notification', 'authority_response']);
    if (outbound.has(eventType) && (Number(dossier.latest_revision) !== Number(dossier.revision)
      || dossier.latest_decision !== 'approved_for_internal_release')) {
      return { blocked: true, code: 'REACH_RELEASE_REQUIRED', message: 'Outbound communication/notification evidence requires the latest internally approved dossier.' };
    }
    if (outbound.has(eventType)) {
      const currentDossierEvidence = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId,
        array(dossier.evidence_snapshot).map((item) => item.id));
      const release = deriveReachReleaseStatus(dossier, currentDossierEvidence);
      if (release.status !== 'approved_for_internal_release') {
        return { blocked: true, code: 'REACH_EVIDENCE_STALE', message: 'Outbound communication/notification is blocked because approved dossier evidence changed.' };
      }
    }
    let evidence = null;
    if (evidenceDocumentId) {
      if (!UUID_REGEX.test(evidenceDocumentId)) return { blocked: true, code: 'REACH_EVENT_EVIDENCE_INVALID', message: 'A valid evidence UUID is required.' };
      evidence = (await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, [evidenceDocumentId]))[0] || null;
      if (!evidence || !['locked', 'third_party_verified'].includes(evidence.status)
        || !/^[a-f0-9]{64}$/i.test(text(evidence.checksumSha256)) || Number(evidence.fileSizeBytes || 0) <= 0) {
        return { blocked: true, code: 'REACH_EVENT_EVIDENCE_INVALID', message: 'Event evidence must belong to the shipment and remain controlled.' };
      }
    }
    if (outbound.has(eventType) && (!externalReference || !evidence)) {
      return { blocked: true, code: 'REACH_EXTERNAL_PROOF_REQUIRED', message: 'Outbound communication or notification requires an external reference and locked proof.' };
    }
    const responseDueAt = eventType === 'consumer_request_received'
      ? new Date(new Date(occurredAt).getTime() + REACH_SVHC_RULESET.consumerResponseDays * 86400000).toISOString() : null;
    const recorderResult = await this.database.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
    const recorder = recorderResult.rows[0];
    if (!recorder || !text(recorder.full_name || recorder.email)) {
      return { blocked: true, code: 'REACH_RECORDER_NOT_FOUND', message: 'Named recorder identity is required.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO reach_obligation_events (
         company_id, shipment_id, dossier_id, event_type, event_reference, occurred_at, response_due_at,
         summary, external_reference, evidence_document_id, evidence_sha256, evidence_file_size_bytes,
         consumer_personal_data_included, recorded_by, recorder_name_snapshot, recorder_email_snapshot, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,false,$13,$14,$15,$16::jsonb) RETURNING *`,
      [companyId, shipmentId, dossierId, eventType, eventReference, occurredAt, responseDueAt, summary,
        externalReference, evidence?.id || null, evidence?.checksumSha256 || null, evidence?.fileSizeBytes || null,
        userId, recorder.full_name || recorder.email, recorder.email || null, JSON.stringify(object(input.metadata))]
    );
    return this._formatReachObligationEvent(inserted.rows[0]);
  }

  async listReachObligationEvents(companyId, shipmentId, dossierId = null) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    if (dossierId && !UUID_REGEX.test(String(dossierId))) return null;
    const result = await this.database.query(
      `SELECT * FROM reach_obligation_events WHERE company_id=$1 AND shipment_id=$2
       AND ($3::uuid IS NULL OR dossier_id=$3) ORDER BY occurred_at DESC, created_at DESC, id DESC`,
      [companyId, shipmentId, dossierId]
    );
    return result.rows.map((row) => this._formatReachObligationEvent(row));
  }

  async listPcfCalculationSnapshots(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT DISTINCT ON (snapshot.id) snapshot.*, product.sku, product.name AS product_name,
              MAX(snapshot.version) OVER (PARTITION BY snapshot.product_id) AS latest_version
       FROM shipment_export_lines line
       JOIN product_assessment_snapshots snapshot ON snapshot.id=line.carbon_snapshot_id
         AND snapshot.company_id=line.company_id AND snapshot.product_id=line.source_product_id
       JOIN products product ON product.id=snapshot.product_id AND product.company_id=snapshot.company_id
       WHERE line.company_id=$1 AND line.shipment_id=$2 AND snapshot.is_legacy=false
       ORDER BY snapshot.id, line.line_number`, [companyId, shipmentId]
    );
    return result.rows.map((row) => ({
      id: row.id, productId: row.product_id, productReference: row.sku, productName: row.product_name,
      version: Number(row.version), latestVersion: Number(row.latest_version), calculatedAt: row.calculated_at,
      finalizedAt: row.finalized_at, canonicalInputHash: row.canonical_input_hash,
      engineVersion: row.engine_version, methodologyVersion: row.methodology_version,
      factorRegistryVersion: row.factor_registry_version, gwpBasis: row.gwp_basis,
      reportedTotalKgCO2e: numberOrNull(row.payload?.carbonResults?.reportedTotalKgCO2e
        ?? row.payload?.carbonResults?.perProduct?.total),
      boundary: row.payload?.carbonResults?.boundary || null,
      quality: row.payload?.carbonResults?.quality || null, uncertainty: row.payload?.carbonResults?.uncertainty || null
    }));
  }

  async createPcfStudyRevision(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const normalized = normalizePcfStudyInput(input);
    if (!normalized.studyReference || !normalized.studyDate || !UUID_REGEX.test(normalized.calculationSnapshotId)) {
      return { blocked: true, code: 'PCF_STUDY_IDENTITY_REQUIRED', message: 'studyReference, studyDate and a valid calculationSnapshotId are required.' };
    }
    const snapshotResult = await this.database.query(
      `SELECT snapshot.* FROM product_assessment_snapshots snapshot
       WHERE snapshot.id=$1 AND snapshot.company_id=$2
         AND EXISTS (SELECT 1 FROM shipment_export_lines line WHERE line.company_id=$2 AND line.shipment_id=$3
           AND line.source_product_id=snapshot.product_id AND line.carbon_snapshot_id=snapshot.id)`,
      [normalized.calculationSnapshotId, companyId, shipmentId]
    );
    const snapshot = snapshotResult.rows[0];
    if (!snapshot) return { blocked: true, code: 'PCF_CALCULATION_SNAPSHOT_NOT_FOUND', message: 'Calculation snapshot is not bound to this shipment.' };
    const evidenceIds = [...new Set(normalized.evidenceDocumentIds.concat(
      normalized.processMap.flatMap((process) => process.evidenceDocumentIds)).filter(Boolean))].sort();
    if (evidenceIds.length > 200 || evidenceIds.some((id) => !UUID_REGEX.test(id))) {
      return { blocked: true, code: 'PCF_EVIDENCE_INVALID', message: 'PCF study evidence must contain at most 200 valid UUIDs.' };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    if (evidenceSnapshot.length !== evidenceIds.length) {
      return { blocked: true, code: 'PCF_EVIDENCE_INVALID', message: 'Every PCF evidence id must belong to this company and shipment.' };
    }
    let assuranceRecord = null;
    if (normalized.externalAssuranceRecordId) {
      if (!UUID_REGEX.test(normalized.externalAssuranceRecordId)) {
        return { blocked: true, code: 'PCF_ASSURANCE_INVALID', message: 'External assurance record id must be a UUID.' };
      }
      const assuranceResult = await this.database.query(
        `SELECT assurance.* FROM audit_bundle_assurance_records assurance
         JOIN audit_bundles bundle ON bundle.id=assurance.audit_bundle_id AND bundle.company_id=assurance.company_id
         WHERE assurance.id=$1 AND assurance.company_id=$2 AND bundle.calculation_snapshot_id=$3
           AND (assurance.valid_to IS NULL OR assurance.valid_to >= $4::date)`,
        [normalized.externalAssuranceRecordId, companyId, snapshot.id, normalized.studyDate]
      );
      assuranceRecord = assuranceResult.rows[0] || null;
    }
    const evaluation = evaluatePcfStudy(input, snapshot, evidenceSnapshot, assuranceRecord);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${companyId}:${shipmentId}:pcf-study:${evaluation.input.studyReference}`]);
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM pcf_study_revisions
         WHERE company_id=$1 AND shipment_id=$2 AND study_reference=$3`,
        [companyId, shipmentId, evaluation.input.studyReference]
      );
      const revision = Number(versionResult.rows[0].revision);
      const inserted = await client.query(
        `INSERT INTO pcf_study_revisions (
           company_id, shipment_id, product_id, calculation_snapshot_id, study_reference, revision,
           ruleset_id, ruleset_version, ruleset_coverage, source_manifest_sha256, study_date,
           reporting_period_start, reporting_period_end, calculation_canonical_input_hash,
           input_snapshot, input_sha256, result_snapshot, result_sha256, evidence_snapshot,
           automated_status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17::jsonb,$18,$19::jsonb,$20,$21)
         RETURNING *`,
        [companyId, shipmentId, snapshot.product_id, snapshot.id, evaluation.input.studyReference, revision,
          evaluation.result.rulesetId, evaluation.result.rulesetVersion, evaluation.result.rulesetCoverage,
          evaluation.result.sourceManifestSha256, evaluation.input.studyDate, evaluation.input.reportingPeriodStart,
          evaluation.input.reportingPeriodEnd, snapshot.canonical_input_hash, JSON.stringify(evaluation.input),
          evaluation.inputSha256, JSON.stringify(evaluation.result), evaluation.result.resultSha256,
          JSON.stringify(evidenceSnapshot), evaluation.result.automatedStatus, userId]
      );
      await client.query('COMMIT');
      return this._formatPcfStudy(inserted.rows[0], evidenceSnapshot, snapshot.id);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {}); throw error;
    } finally { client.release(); }
  }

  async listPcfStudies(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT study.*, to_jsonb(latest_review) AS latest_review,
              MAX(study.revision) OVER (PARTITION BY study.study_reference) AS latest_revision,
              latest_snapshot.id AS latest_calculation_snapshot_id
       FROM pcf_study_revisions study
       LEFT JOIN LATERAL (SELECT review.* FROM pcf_study_reviews review
         WHERE review.study_id=study.id AND review.company_id=study.company_id AND review.shipment_id=study.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1) latest_review ON true
       LEFT JOIN LATERAL (SELECT snapshot.id FROM product_assessment_snapshots snapshot
         WHERE snapshot.company_id=study.company_id AND snapshot.product_id=study.product_id AND snapshot.is_legacy=false
         ORDER BY snapshot.version DESC, snapshot.calculated_at DESC LIMIT 1) latest_snapshot ON true
       WHERE study.company_id=$1 AND study.shipment_id=$2 ORDER BY study.created_at DESC, study.id DESC`,
      [companyId, shipmentId]
    );
    const evidenceIds = [...new Set(result.rows.flatMap((row) => array(row.evidence_snapshot).map((item) => item.id).filter(Boolean)))];
    const currentEvidence = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    return result.rows.map((row) => this._formatPcfStudy(row, currentEvidence, row.latest_calculation_snapshot_id));
  }

  async reviewPcfStudy(companyId, shipmentId, studyId, userId, input = {}) {
    if (!UUID_REGEX.test(String(studyId || ''))) return null;
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase(); const notes = text(input.notes);
    if (reviewerRole !== 'pcf_practitioner_reviewer') {
      return { blocked: true, code: 'PCF_REVIEW_ROLE_INVALID', message: 'PCF studies require the pcf_practitioner_reviewer role.' };
    }
    if (!new Set(['approved_for_internal_report', 'needs_information', 'rejected']).has(decision) || !notes) {
      return { blocked: true, code: 'PCF_REVIEW_INVALID', message: 'A supported decision and review notes are required.' };
    }
    const studyResult = await this.database.query(
      `SELECT study.*,
              (SELECT MAX(candidate.revision) FROM pcf_study_revisions candidate WHERE candidate.company_id=study.company_id
                AND candidate.shipment_id=study.shipment_id AND candidate.study_reference=study.study_reference) AS latest_revision,
              (SELECT snapshot.id FROM product_assessment_snapshots snapshot WHERE snapshot.company_id=study.company_id
                AND snapshot.product_id=study.product_id AND snapshot.is_legacy=false ORDER BY snapshot.version DESC LIMIT 1) AS latest_calculation_snapshot_id
       FROM pcf_study_revisions study WHERE study.id=$1 AND study.company_id=$2 AND study.shipment_id=$3`,
      [studyId, companyId, shipmentId]
    );
    const study = studyResult.rows[0]; if (!study) return null;
    if (decision === 'approved_for_internal_report' && (study.automated_status !== 'practitioner_review_required'
      || Number(study.latest_revision) !== Number(study.revision)
      || study.latest_calculation_snapshot_id !== study.calculation_snapshot_id)) {
      return { blocked: true, code: 'PCF_STUDY_NOT_CURRENT', message: 'Only the latest passing study tied to the latest calculation can be approved.' };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId,
      array(study.evidence_snapshot).map((item) => item.id));
    if (decision === 'approved_for_internal_report') {
      const derived = derivePcfStudyStatus({ result_snapshot: study.result_snapshot,
        latest_review: { decision, evidence_snapshot: study.evidence_snapshot } }, evidenceSnapshot, study.latest_calculation_snapshot_id);
      if (derived.status !== 'approved_for_internal_report' || evidenceSnapshot.length === 0) {
        return { blocked: true, code: 'PCF_EVIDENCE_STALE', message: 'Approval requires every bound evidence document to remain locked and checksum-identical.' };
      }
    }
    const reviewerResult = await this.database.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
    const reviewer = reviewerResult.rows[0];
    if (!reviewer || !text(reviewer.full_name || reviewer.email)) {
      return { blocked: true, code: 'PCF_REVIEWER_NOT_FOUND', message: 'Named PCF practitioner identity is required.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO pcf_study_reviews (company_id, shipment_id, study_id, reviewer_id, reviewer_name_snapshot,
         reviewer_email_snapshot, reviewer_role, decision, notes, input_sha256, result_sha256,
         calculation_canonical_input_hash, evidence_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb) RETURNING *`,
      [companyId, shipmentId, studyId, userId, reviewer.full_name || reviewer.email, reviewer.email || null,
        reviewerRole, decision, notes, study.input_sha256, study.result_sha256,
        study.calculation_canonical_input_hash, JSON.stringify(evidenceSnapshot)]
    );
    return this._formatPcfStudyReview(inserted.rows[0]);
  }

  async createEnvironmentalClaimDossier(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const normalized = normalizeClaimInput(input);
    if (!normalized.claimReference || !normalized.communicationStart) {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_IDENTITY_REQUIRED',
        message: 'claimReference and a valid communicationStart date are required.'
      };
    }
    const evidenceIds = normalized.evidenceDocumentIds;
    if (evidenceIds.length > 50 || evidenceIds.some((id) => !UUID_REGEX.test(id))) {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_EVIDENCE_INVALID',
        message: 'Claim evidence must contain at most 50 valid evidence UUIDs.'
      };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    if (evidenceSnapshot.length !== evidenceIds.length) {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_EVIDENCE_INVALID',
        message: 'Every evidence id must belong to this company and shipment.'
      };
    }
    const evaluation = evaluateEnvironmentalClaim(input, evidenceSnapshot);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${companyId}:${shipmentId}:${evaluation.input.claimReference}`]
      );
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(revision), 0) + 1 AS revision
         FROM environmental_claim_dossiers
         WHERE company_id=$1 AND shipment_id=$2 AND claim_reference=$3`,
        [companyId, shipmentId, evaluation.input.claimReference]
      );
      const revision = Number(versionResult.rows[0].revision);
      const inserted = await client.query(
        `INSERT INTO environmental_claim_dossiers (
           company_id, shipment_id, claim_reference, revision, ruleset_id, ruleset_version,
           ruleset_coverage, source_manifest_sha256, communication_start, communication_end,
           input_snapshot, input_sha256, result_snapshot, result_sha256, evidence_snapshot,
           automated_status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15::jsonb,$16,$17)
         RETURNING *`,
        [companyId, shipmentId, evaluation.input.claimReference, revision,
          evaluation.result.rulesetId, evaluation.result.rulesetVersion,
          evaluation.result.rulesetCoverage, evaluation.result.sourceManifestSha256,
          evaluation.input.communicationStart, evaluation.input.communicationEnd,
          JSON.stringify(evaluation.input), evaluation.inputSha256,
          JSON.stringify(evaluation.result), evaluation.result.resultSha256,
          JSON.stringify(evidenceSnapshot), evaluation.result.automatedStatus, userId]
      );
      await client.query('COMMIT');
      return this._formatEnvironmentalClaimDossier(inserted.rows[0], evidenceSnapshot);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async listEnvironmentalClaimDossiers(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT dossier.*, to_jsonb(latest_review) AS latest_review,
              MAX(dossier.revision) OVER (PARTITION BY dossier.claim_reference) AS latest_revision
       FROM environmental_claim_dossiers dossier
       LEFT JOIN LATERAL (
         SELECT review.* FROM environmental_claim_reviews review
         WHERE review.dossier_id=dossier.id AND review.company_id=dossier.company_id
           AND review.shipment_id=dossier.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1
       ) latest_review ON true
       WHERE dossier.company_id=$1 AND dossier.shipment_id=$2
       ORDER BY dossier.created_at DESC, dossier.id DESC`,
      [companyId, shipmentId]
    );
    const evidenceIds = [...new Set(result.rows.flatMap((row) =>
      array(row.evidence_snapshot).map((item) => item.id).filter(Boolean)
    ))];
    const currentEvidence = await this._loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds);
    return result.rows.map((row) => this._formatEnvironmentalClaimDossier(row, currentEvidence));
  }

  async reviewEnvironmentalClaimDossier(companyId, shipmentId, dossierId, userId, input = {}) {
    if (!UUID_REGEX.test(String(dossierId || ''))) return null;
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase();
    const notes = text(input.notes);
    if (reviewerRole !== 'legal_claim_reviewer') {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_REVIEW_ROLE_INVALID',
        message: 'Environmental claims require the legal_claim_reviewer role.'
      };
    }
    if (!new Set(['approved_for_publication', 'needs_information', 'rejected', 'withdrawn']).has(decision)) {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_REVIEW_DECISION_INVALID',
        message: 'Unsupported environmental-claim review decision.'
      };
    }
    if (!notes) {
      return { blocked: true, code: 'ENVIRONMENTAL_CLAIM_REVIEW_NOTES_REQUIRED', message: 'Review notes are required.' };
    }
    const dossierResult = await this.database.query(
      `SELECT dossier.*, to_jsonb(latest_review) AS latest_review,
              (SELECT MAX(candidate.revision) FROM environmental_claim_dossiers candidate
               WHERE candidate.company_id=dossier.company_id AND candidate.shipment_id=dossier.shipment_id
                 AND candidate.claim_reference=dossier.claim_reference) AS latest_revision
       FROM environmental_claim_dossiers dossier
       LEFT JOIN LATERAL (
         SELECT review.* FROM environmental_claim_reviews review
         WHERE review.dossier_id=dossier.id AND review.company_id=dossier.company_id
           AND review.shipment_id=dossier.shipment_id
         ORDER BY review.created_at DESC, review.id DESC LIMIT 1
       ) latest_review ON true
       WHERE dossier.id=$1 AND dossier.company_id=$2 AND dossier.shipment_id=$3`,
      [dossierId, companyId, shipmentId]
    );
    const dossier = dossierResult.rows[0];
    if (!dossier) return null;
    if (Number(dossier.latest_revision) !== Number(dossier.revision) && decision === 'approved_for_publication') {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_REVISION_STALE',
        message: 'Only the latest revision of a claim reference can be approved.'
      };
    }
    if (decision === 'approved_for_publication' && dossier.automated_status !== 'ready_for_legal_review') {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_NOT_READY',
        message: 'Only a dossier that passed automated controls can be approved for publication.'
      };
    }
    if (decision === 'withdrawn'
      && (!dossier.latest_review || dossier.latest_review.decision !== 'approved_for_publication')) {
      return {
        blocked: true, code: 'ENVIRONMENTAL_CLAIM_NOT_APPROVED',
        message: 'Only the currently approved dossier can be withdrawn.'
      };
    }
    const evidenceSnapshot = await this._loadEnvironmentalClaimEvidence(
      companyId, shipmentId, array(dossier.evidence_snapshot).map((item) => item.id)
    );
    if (decision === 'approved_for_publication') {
      const derived = derivePublicationStatus({
        input_snapshot: dossier.input_snapshot, result_snapshot: dossier.result_snapshot,
        latest_review: { decision, evidence_snapshot: dossier.evidence_snapshot }
      }, evidenceSnapshot);
      if (!['approved_current', 'approved_scheduled'].includes(derived.status) || evidenceSnapshot.length === 0) {
        return {
          blocked: true, code: 'ENVIRONMENTAL_CLAIM_EVIDENCE_STALE',
          message: 'Approval requires every bound evidence document to remain locked, current and checksum-identical.'
        };
      }
    }
    const reviewerResult = await this.database.query(
      'SELECT id, email, full_name FROM users WHERE id=$1', [userId]
    );
    const reviewer = reviewerResult.rows[0];
    if (!reviewer || !text(reviewer.full_name || reviewer.email)) {
      return { blocked: true, code: 'ENVIRONMENTAL_CLAIM_REVIEWER_NOT_FOUND', message: 'Named reviewer identity is required.' };
    }
    const inserted = await this.database.query(
      `INSERT INTO environmental_claim_reviews (
         company_id, shipment_id, dossier_id, reviewer_id, reviewer_name_snapshot,
         reviewer_email_snapshot, reviewer_role, decision, notes, input_sha256,
         result_sha256, evidence_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
      [companyId, shipmentId, dossierId, userId, reviewer.full_name || reviewer.email,
        reviewer.email || null, reviewerRole, decision, notes,
        dossier.input_sha256, dossier.result_sha256, JSON.stringify(evidenceSnapshot)]
    );
    return this._formatEnvironmentalClaimReview(inserted.rows[0]);
  }

  async _loadEnvironmentalClaimEvidence(companyId, shipmentId, evidenceIds) {
    if (!evidenceIds.length) return [];
    const result = await this.database.query(
      `SELECT id, evidence_type, document_name, checksum_sha256, file_size_bytes, status,
              valid_from, valid_to
       FROM evidence_documents
       WHERE company_id=$1 AND shipment_id=$2 AND id=ANY($3::uuid[])
       ORDER BY id`,
      [companyId, shipmentId, evidenceIds]
    );
    return result.rows.map((row) => ({
      id: row.id, type: row.evidence_type, name: row.document_name,
      checksumSha256: row.checksum_sha256, fileSizeBytes: Number(row.file_size_bytes || 0),
      status: row.status, validFrom: dateOnly(row.valid_from), validTo: dateOnly(row.valid_to)
    }));
  }
}

module.exports = ComplianceDossierMethods.prototype;
