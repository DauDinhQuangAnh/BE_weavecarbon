const {
  derivePublicationStatus
} = require('../environmentalClaimControls');
const {
  deriveArtworkStatus
} = require('../textileFibreLabelControls');
const {
  deriveSafetyFileStatus
} = require('../gpsrTechnicalFileControls');
const {
  deriveReachReleaseStatus
} = require('../reachSvhcDossierControls');
const {
  derivePcfStudyStatus
} = require('../pcfStudyControls');
const {
  REVIEW_ROLE_BY_DOCUMENT
} = require('./constants');
const {
  dateOnly
} = require('./mappers');

class FormatterMethods {
  _formatDocument(row) {
    const sourceSnapshotHash = row.payload?.sourceSnapshotSha256 || null;
    const reviewMatches = Boolean(row.latest_review_id)
      && row.review_payload_sha256 === row.payload_sha256
      && row.review_file_sha256 === row.file_sha256
      && row.review_source_snapshot_sha256 === sourceSnapshotHash;
    const requiredReviewerRole = REVIEW_ROLE_BY_DOCUMENT[row.document_type] || null;
    const latestReview = row.latest_review_id ? {
      id: row.latest_review_id, reviewerRole: row.latest_review_role,
      decision: reviewMatches ? row.latest_review_decision : 'stale',
      originalDecision: row.latest_review_decision, notes: row.latest_review_notes || '',
      reviewedBy: row.latest_reviewed_by, reviewerName: row.latest_reviewer_name,
      reviewerEmail: row.latest_reviewer_email || null, reviewedAt: row.latest_reviewed_at,
      stale: !reviewMatches
    } : null;
    return {
      id: row.id, shipmentId: row.shipment_id, reportId: row.report_id,
      type: row.document_type, version: Number(row.version), status: row.status,
      outputFormat: row.output_format || row.file_format || null,
      reportStatus: row.report_status || null, validationResults: row.validation_results || {},
      payloadSha256: row.payload_sha256, fileSha256: row.file_sha256,
      filename: row.original_filename, fileSizeBytes: Number(row.file_size_bytes || 0),
      downloadUrl: row.download_url || (row.report_id && row.report_status === 'completed' ? `/api/reports/${row.report_id}/download` : null),
      requiredReviewerRole, latestReview,
      readyToIssue: !requiredReviewerRole || (latestReview?.decision === 'approved' && !latestReview.stale),
      sourceSnapshotSha256: sourceSnapshotHash,
      issuedAt: row.issued_at, createdAt: row.created_at
    };
  }

  _formatVnCustomsEvent(row) {
    return {
      id: row.id,
      shipmentId: row.shipment_id,
      exportDocumentId: row.export_document_id,
      eventType: row.event_type,
      sourceType: row.source_type,
      externalReference: row.external_reference,
      messageCode: row.message_code || '',
      messageText: row.message_text || '',
      evidenceDocumentId: row.evidence_document_id,
      evidenceSha256: row.evidence_sha256,
      evidenceFileSizeBytes: Number(row.evidence_file_size_bytes || 0),
      documentPayloadSha256: row.document_payload_sha256,
      documentFileSha256: row.document_file_sha256,
      actorName: row.actor_name_snapshot,
      actorIdentifier: row.actor_identifier_snapshot || '',
      occurredAt: row.occurred_at,
      recordedBy: row.recorded_by,
      recorderName: row.recorder_name_snapshot,
      recorderEmail: row.recorder_email_snapshot || null,
      metadata: row.metadata || {},
      createdAt: row.created_at
    };
  }

  _formatEuImportEvent(row) {
    return this._formatVnCustomsEvent(row);
  }

  _formatIcs2Event(row) {
    return this._formatVnCustomsEvent(row);
  }

  _formatReview(row) {
    return {
      id: row.id, documentId: row.export_document_id, shipmentId: row.shipment_id,
      documentType: row.document_type, reviewerRole: row.reviewer_role, decision: row.decision,
      notes: row.notes || '', reviewedBy: row.reviewed_by, reviewerName: row.reviewer_name_snapshot,
      reviewerEmail: row.reviewer_email_snapshot || null, reviewedAt: row.reviewed_at,
      documentPayloadSha256: row.document_payload_sha256, documentFileSha256: row.document_file_sha256,
      sourceSnapshotSha256: row.source_snapshot_sha256
    };
  }

  _formatComplianceApplicabilityEvaluation(row) {
    if (!row) return null;
    return {
      id: row.id, shipmentId: row.shipment_id,
      rulesetId: row.ruleset_id, rulesetVersion: row.ruleset_version,
      rulesetCoverage: row.ruleset_coverage, sourceManifestSha256: row.source_manifest_sha256,
      assessmentDate: dateOnly(row.assessment_date), input: row.input_snapshot,
      inputSha256: row.input_sha256, result: row.result_snapshot,
      resultSha256: row.result_sha256, status: row.status,
      createdBy: row.created_by, createdAt: row.created_at,
      latestReview: row.latest_review ? this._formatComplianceApplicabilityReview(row.latest_review) : null
    };
  }

  _formatComplianceApplicabilityReview(row) {
    if (!row) return null;
    return {
      id: row.id, evaluationId: row.evaluation_id,
      reviewerId: row.reviewer_id, reviewerRole: row.reviewer_role,
      reviewerName: row.reviewer_name_snapshot || null,
      reviewerEmail: row.reviewer_email_snapshot || null,
      decision: row.decision, notes: row.notes,
      inputSha256: row.input_sha256, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], createdAt: row.created_at
    };
  }

  _formatEnvironmentalClaimDossier(row, currentEvidence = []) {
    if (!row) return null;
    const latestReview = row.latest_review ? this._formatEnvironmentalClaimReview(row.latest_review) : null;
    const formatted = {
      id: row.id, shipmentId: row.shipment_id, claimReference: row.claim_reference,
      revision: Number(row.revision), rulesetId: row.ruleset_id, rulesetVersion: row.ruleset_version,
      rulesetCoverage: row.ruleset_coverage, sourceManifestSha256: row.source_manifest_sha256,
      communicationStart: dateOnly(row.communication_start), communicationEnd: dateOnly(row.communication_end),
      input: row.input_snapshot, inputSha256: row.input_sha256,
      result: row.result_snapshot, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], automatedStatus: row.automated_status,
      createdBy: row.created_by, createdAt: row.created_at, latestReview
    };
    const derived = Number(row.latest_revision || row.revision) > Number(row.revision)
      ? { status: 'superseded', staleEvidenceIds: [] }
      : derivePublicationStatus(formatted, currentEvidence);
    return { ...formatted, publicationStatus: derived.status, staleEvidenceIds: derived.staleEvidenceIds };
  }

  _formatEnvironmentalClaimReview(row) {
    if (!row) return null;
    return {
      id: row.id, dossierId: row.dossier_id, reviewerId: row.reviewer_id,
      reviewerName: row.reviewer_name_snapshot, reviewerEmail: row.reviewer_email_snapshot || null,
      reviewerRole: row.reviewer_role, decision: row.decision, notes: row.notes,
      inputSha256: row.input_sha256, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], createdAt: row.created_at
    };
  }

  _formatTextileFibreLabelSpecification(row, currentEvidence = []) {
    if (!row) return null;
    const latestReview = row.latest_review ? this._formatTextileFibreLabelReview(row.latest_review) : null;
    const formatted = {
      id: row.id, shipmentId: row.shipment_id, specificationReference: row.specification_reference,
      revision: Number(row.revision), rulesetId: row.ruleset_id, rulesetVersion: row.ruleset_version,
      rulesetCoverage: row.ruleset_coverage, sourceManifestSha256: row.source_manifest_sha256,
      assessmentDate: dateOnly(row.assessment_date), input: row.input_snapshot,
      inputSha256: row.input_sha256, result: row.result_snapshot, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], automatedStatus: row.automated_status,
      createdBy: row.created_by, createdAt: row.created_at, latestReview
    };
    const derived = Number(row.latest_revision || row.revision) > Number(row.revision)
      ? { status: 'superseded', staleEvidenceIds: [] }
      : deriveArtworkStatus(formatted, currentEvidence);
    return { ...formatted, artworkStatus: derived.status, staleEvidenceIds: derived.staleEvidenceIds };
  }

  _formatTextileFibreLabelReview(row) {
    if (!row) return null;
    return {
      id: row.id, specificationId: row.specification_id, reviewerId: row.reviewer_id,
      reviewerName: row.reviewer_name_snapshot, reviewerEmail: row.reviewer_email_snapshot || null,
      reviewerRole: row.reviewer_role, decision: row.decision, notes: row.notes,
      inputSha256: row.input_sha256, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], createdAt: row.created_at
    };
  }

  _formatGpsrTechnicalFile(row, currentEvidence = []) {
    if (!row) return null;
    const latestReview = row.latest_review ? this._formatGpsrTechnicalFileReview(row.latest_review) : null;
    const formatted = {
      id: row.id, shipmentId: row.shipment_id, fileReference: row.file_reference,
      revision: Number(row.revision), rulesetId: row.ruleset_id, rulesetVersion: row.ruleset_version,
      rulesetCoverage: row.ruleset_coverage, sourceManifestSha256: row.source_manifest_sha256,
      assessmentDate: dateOnly(row.assessment_date),
      firstPlacedOnMarketDate: dateOnly(row.first_placed_on_market_date),
      retentionUntil: dateOnly(row.retention_until), input: row.input_snapshot,
      inputSha256: row.input_sha256, result: row.result_snapshot, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], automatedStatus: row.automated_status,
      createdBy: row.created_by, createdAt: row.created_at, latestReview
    };
    const derived = Number(row.latest_revision || row.revision) > Number(row.revision)
      ? { status: 'superseded', staleEvidenceIds: [] }
      : deriveSafetyFileStatus(formatted, currentEvidence);
    return { ...formatted, safetyFileStatus: derived.status, staleEvidenceIds: derived.staleEvidenceIds };
  }

  _formatGpsrTechnicalFileReview(row) {
    if (!row) return null;
    return {
      id: row.id, technicalFileId: row.technical_file_id, reviewerId: row.reviewer_id,
      reviewerName: row.reviewer_name_snapshot, reviewerEmail: row.reviewer_email_snapshot || null,
      reviewerRole: row.reviewer_role, decision: row.decision, notes: row.notes,
      inputSha256: row.input_sha256, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], createdAt: row.created_at
    };
  }

  _formatGpsrPostMarketEvent(row) {
    if (!row) return null;
    return {
      id: row.id, shipmentId: row.shipment_id, technicalFileId: row.technical_file_id,
      eventType: row.event_type, eventReference: row.event_reference, occurredAt: row.occurred_at,
      summary: row.summary, severity: row.severity, externalReference: row.external_reference || null,
      evidenceDocumentId: row.evidence_document_id || null, evidenceSha256: row.evidence_sha256 || null,
      evidenceFileSizeBytes: row.evidence_file_size_bytes === null || row.evidence_file_size_bytes === undefined
        ? null : Number(row.evidence_file_size_bytes),
      recorderId: row.recorded_by, recorderName: row.recorder_name_snapshot,
      recorderEmail: row.recorder_email_snapshot || null, metadata: row.metadata || {},
      createdAt: row.created_at,
      safetyBusinessGatewayNotificationRequired: row.event_type === 'safety_incident'
        && ['serious', 'death'].includes(row.severity)
    };
  }

  _formatReachSvhcDossier(row, currentEvidence = []) {
    if (!row) return null;
    const latestReview = row.latest_review ? this._formatReachSvhcReview(row.latest_review) : null;
    const formatted = {
      id: row.id, shipmentId: row.shipment_id, dossierReference: row.dossier_reference,
      revision: Number(row.revision), rulesetId: row.ruleset_id, rulesetVersion: row.ruleset_version,
      rulesetCoverage: row.ruleset_coverage, sourceManifestSha256: row.source_manifest_sha256,
      assessmentDate: dateOnly(row.assessment_date), candidateListSnapshotDate: dateOnly(row.candidate_list_snapshot_date),
      reachConsolidatedDate: dateOnly(row.reach_consolidated_date), input: row.input_snapshot,
      inputSha256: row.input_sha256, result: row.result_snapshot, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], automatedStatus: row.automated_status,
      createdBy: row.created_by, createdAt: row.created_at, latestReview
    };
    const derived = Number(row.latest_revision || row.revision) > Number(row.revision)
      ? { status: 'superseded', staleEvidenceIds: [] } : deriveReachReleaseStatus(formatted, currentEvidence);
    return { ...formatted, releaseStatus: derived.status, staleEvidenceIds: derived.staleEvidenceIds };
  }

  _formatReachSvhcReview(row) {
    if (!row) return null;
    return {
      id: row.id, dossierId: row.dossier_id, reviewerId: row.reviewer_id,
      reviewerName: row.reviewer_name_snapshot, reviewerEmail: row.reviewer_email_snapshot || null,
      reviewerRole: row.reviewer_role, decision: row.decision, notes: row.notes,
      inputSha256: row.input_sha256, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], createdAt: row.created_at
    };
  }

  _formatReachObligationEvent(row) {
    if (!row) return null;
    const due = row.response_due_at ? new Date(row.response_due_at) : null;
    return {
      id: row.id, shipmentId: row.shipment_id, dossierId: row.dossier_id,
      eventType: row.event_type, eventReference: row.event_reference, occurredAt: row.occurred_at,
      responseDueAt: due && !Number.isNaN(due.getTime()) ? due.toISOString() : null,
      responseOverdue: Boolean(due && due.getTime() < Date.now()),
      summary: row.summary, externalReference: row.external_reference || null,
      evidenceDocumentId: row.evidence_document_id || null, evidenceSha256: row.evidence_sha256 || null,
      evidenceFileSizeBytes: row.evidence_file_size_bytes === null || row.evidence_file_size_bytes === undefined
        ? null : Number(row.evidence_file_size_bytes),
      recorderId: row.recorded_by, recorderName: row.recorder_name_snapshot,
      recorderEmail: row.recorder_email_snapshot || null, metadata: row.metadata || {}, createdAt: row.created_at
    };
  }

  _formatPcfStudy(row, currentEvidence = [], latestCalculationSnapshotId = null) {
    if (!row) return null;
    const latestReview = row.latest_review ? this._formatPcfStudyReview(row.latest_review) : null;
    const formatted = {
      id: row.id, shipmentId: row.shipment_id, productId: row.product_id,
      calculationSnapshotId: row.calculation_snapshot_id, studyReference: row.study_reference,
      revision: Number(row.revision), rulesetId: row.ruleset_id, rulesetVersion: row.ruleset_version,
      rulesetCoverage: row.ruleset_coverage, sourceManifestSha256: row.source_manifest_sha256,
      studyDate: dateOnly(row.study_date), reportingPeriodStart: dateOnly(row.reporting_period_start),
      reportingPeriodEnd: dateOnly(row.reporting_period_end),
      calculationCanonicalInputHash: row.calculation_canonical_input_hash,
      input: row.input_snapshot, inputSha256: row.input_sha256,
      result: row.result_snapshot, resultSha256: row.result_sha256,
      evidenceSnapshot: row.evidence_snapshot || [], automatedStatus: row.automated_status,
      createdBy: row.created_by, createdAt: row.created_at, latestReview
    };
    const derived = Number(row.latest_revision || row.revision) > Number(row.revision)
      ? { status: 'superseded', staleEvidenceIds: [] }
      : derivePcfStudyStatus(formatted, currentEvidence, latestCalculationSnapshotId);
    return { ...formatted, studyStatus: derived.status, staleEvidenceIds: derived.staleEvidenceIds };
  }

  _formatPcfStudyReview(row) {
    if (!row) return null;
    return {
      id: row.id, studyId: row.study_id, reviewerId: row.reviewer_id,
      reviewerName: row.reviewer_name_snapshot, reviewerEmail: row.reviewer_email_snapshot || null,
      reviewerRole: row.reviewer_role, decision: row.decision, notes: row.notes,
      inputSha256: row.input_sha256, resultSha256: row.result_sha256,
      calculationCanonicalInputHash: row.calculation_canonical_input_hash,
      evidenceSnapshot: row.evidence_snapshot || [], createdAt: row.created_at
    };
  }
}

module.exports = FormatterMethods.prototype;
