const fs = require('fs');
const path = require('path');
const {
  DOCUMENT_TYPES: CARRIER_DOCUMENT_TYPES,
  TRANSPORT_MODES: CARRIER_TRANSPORT_MODES,
  normalizeCarrierDocument,
  validateCarrierDocument
} = require('../carrierDocumentControls');
const {
  CARRIER_RULESET_VERSION,
  CARRIER_EVIDENCE_TYPES,
  CARRIER_CONTRACT_LEVELS,
  CARRIER_METADATA_SOURCES,
  CARRIER_AUTHENTICITY_STATUSES,
  CARRIER_ORIGINAL_STATUSES,
  CARRIER_FREIGHT_TERMS,
  UUID_REGEX
} = require('./constants');
const {
  text,
  sha256,
  isCurrentIssuedSupportingDocument,
  carrierDocumentFromRow,
  carrierReconciliationSha256
} = require('./mappers');

class CarrierAndEvidenceMethods {
  _carrierColumnValues(rawInput) {
    const input = normalizeCarrierDocument(rawInput);
    return [
      ['document_type', input.documentType], ['contract_level', input.contractLevel],
      ['transport_mode', input.transportMode], ['document_number', input.documentNumber],
      ['issuer_name', input.issuerName], ['issuer_identifier', input.issuerIdentifier || null],
      ['issue_date', input.issueDate], ['issue_place', input.issuePlace || null],
      ['on_board_date', input.onBoardDate], ['shipper', JSON.stringify(input.shipper)],
      ['consignee', JSON.stringify(input.consignee)], ['notify_party', JSON.stringify(input.notifyParty)],
      ['vessel_name', input.vesselName || null], ['voyage_number', input.voyageNumber || null],
      ['flight_number', input.flightNumber || null], ['vehicle_registration', input.vehicleRegistration || null],
      ['train_number', input.trainNumber || null], ['place_of_receipt', input.placeOfReceipt || null],
      ['place_of_loading', input.placeOfLoading || null], ['place_of_discharge', input.placeOfDischarge || null],
      ['place_of_delivery', input.placeOfDelivery || null], ['goods_description', input.goodsDescription || null],
      ['package_count', input.packageCount], ['package_type', input.packageType || null],
      ['marks_and_numbers', input.marksAndNumbers || null], ['gross_weight_kg', input.grossWeightKg],
      ['measurement_cbm', input.measurementCbm], ['container_numbers', JSON.stringify(input.containerNumbers)],
      ['seal_numbers', JSON.stringify(input.sealNumbers)], ['freight_terms', input.freightTerms || null],
      ['payment_terms', input.paymentTerms || null], ['authentication_method', input.authenticationMethod || null],
      ['authentication_reference', input.authenticationReference || null],
      ['authenticity_status', input.authenticityStatus], ['original_status', input.originalStatus],
      ['negotiable', input.negotiable], ['metadata_source', input.metadataSource],
      ['metadata', JSON.stringify(input.metadata)]
    ];
  }

  _carrierDraftError(input) {
    if (!CARRIER_DOCUMENT_TYPES.has(input.documentType)) return 'CARRIER_DOCUMENT_TYPE_INVALID';
    if (!CARRIER_TRANSPORT_MODES.has(input.transportMode) || !text(input.documentNumber)) {
      return 'CARRIER_DOCUMENT_IDENTITY_REQUIRED';
    }
    if (!CARRIER_CONTRACT_LEVELS.has(input.contractLevel)
      || !CARRIER_METADATA_SOURCES.has(input.metadataSource)
      || !CARRIER_AUTHENTICITY_STATUSES.has(input.authenticityStatus)
      || !CARRIER_ORIGINAL_STATUSES.has(input.originalStatus)
      || !CARRIER_FREIGHT_TERMS.has(input.freightTerms)) return 'CARRIER_DOCUMENT_VALUE_INVALID';
    if (input.packageCount !== null && (!Number.isInteger(input.packageCount) || input.packageCount <= 0)) {
      return 'CARRIER_DOCUMENT_VALUE_INVALID';
    }
    if (input.grossWeightKg !== null && input.grossWeightKg <= 0) return 'CARRIER_DOCUMENT_VALUE_INVALID';
    if (input.measurementCbm !== null && input.measurementCbm < 0) return 'CARRIER_DOCUMENT_VALUE_INVALID';
    return null;
  }

  async getCarrierDocument(companyId, shipmentId, carrierDocumentId, queryable = this.database) {
    if (!UUID_REGEX.test(String(carrierDocumentId || ''))) return null;
    const result = await queryable.query(
      `SELECT evidence.id, evidence.evidence_type, evidence.document_name, evidence.original_filename,
              evidence.status, evidence.valid_from, evidence.valid_to, evidence.checksum_sha256,
              evidence.file_size_bytes, evidence.mime_type, evidence.uploaded_at, evidence.locked_at,
              evidence.approved_by, evidence.approval_note,
              to_jsonb(carrier) AS carrier_metadata,
              to_jsonb(latest_reconciliation) AS carrier_reconciliation
       FROM shipment_carrier_documents carrier
       JOIN evidence_documents evidence
         ON evidence.id = carrier.evidence_document_id AND evidence.company_id = carrier.company_id
        AND evidence.shipment_id = carrier.shipment_id
       LEFT JOIN LATERAL (
         SELECT reconciliation.* FROM carrier_document_reconciliations reconciliation
         WHERE reconciliation.carrier_document_id = carrier.id
           AND reconciliation.company_id = carrier.company_id
           AND reconciliation.shipment_id = carrier.shipment_id
         ORDER BY reconciliation.reconciled_at DESC, reconciliation.id DESC LIMIT 1
       ) latest_reconciliation ON true
       WHERE carrier.id=$1 AND carrier.shipment_id=$2 AND carrier.company_id=$3`,
      [carrierDocumentId, shipmentId, companyId]
    );
    return result.rows[0] ? carrierDocumentFromRow(result.rows[0]) : null;
  }

  async createCarrierDocument(companyId, shipmentId, userId, rawInput = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const input = normalizeCarrierDocument(rawInput);
    const inputError = this._carrierDraftError(input);
    if (inputError) return { error: inputError };
    if (!UUID_REGEX.test(input.evidenceDocumentId)) return { error: 'CARRIER_EVIDENCE_NOT_FOUND' };
    const evidence = await this.database.query(
      `SELECT id FROM evidence_documents WHERE id=$1 AND company_id=$2 AND shipment_id=$3
       AND evidence_type=ANY($4::text[])`,
      [input.evidenceDocumentId, companyId, shipmentId, CARRIER_EVIDENCE_TYPES]
    );
    if (!evidence.rows[0]) return { error: 'CARRIER_EVIDENCE_NOT_FOUND' };
    const alreadyLinked = await this.database.query(
      'SELECT id FROM shipment_carrier_documents WHERE evidence_document_id=$1', [input.evidenceDocumentId]
    );
    if (alreadyLinked.rows[0]) return { error: 'CARRIER_EVIDENCE_ALREADY_LINKED' };

    let version = 1;
    if (input.supersedesId) {
      if (!UUID_REGEX.test(input.supersedesId)) return { error: 'CARRIER_SUPERSEDES_NOT_FOUND' };
      const prior = await this.database.query(
        `SELECT id, version FROM shipment_carrier_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 AND status='confirmed'`,
        [input.supersedesId, companyId, shipmentId]
      );
      if (!prior.rows[0]) return { error: 'CARRIER_SUPERSEDES_NOT_FOUND' };
      version = Number(prior.rows[0].version) + 1;
    } else {
      const existing = await this.database.query(
        `SELECT COALESCE(MAX(version),0) AS version FROM shipment_carrier_documents
         WHERE company_id=$1 AND shipment_id=$2 AND document_type=$3 AND document_number=$4`,
        [companyId, shipmentId, input.documentType, input.documentNumber]
      );
      version = Number(existing.rows[0]?.version || 0) + 1;
    }

    const pairs = this._carrierColumnValues(input);
    const columns = ['company_id', 'shipment_id', 'evidence_document_id', 'version', 'supersedes_id', 'created_by', ...pairs.map(([column]) => column)];
    const values = [companyId, shipmentId, input.evidenceDocumentId, version, input.supersedesId, userId, ...pairs.map(([, value]) => value)];
    const jsonColumns = new Set(['shipper', 'consignee', 'notify_party', 'container_numbers', 'seal_numbers', 'metadata']);
    const placeholders = values.map((_value, index) => `$${index + 1}${index >= 6 && jsonColumns.has(pairs[index - 6]?.[0]) ? '::jsonb' : ''}`);
    const result = await this.database.query(
      `INSERT INTO shipment_carrier_documents (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`,
      values
    );
    return this.getCarrierDocument(companyId, shipmentId, result.rows[0].id);
  }

  async updateCarrierDocument(companyId, shipmentId, carrierDocumentId, rawInput = {}) {
    const current = await this.getCarrierDocument(companyId, shipmentId, carrierDocumentId);
    if (!current) return null;
    if (current.structured.status !== 'draft') return { error: 'CARRIER_DOCUMENT_IMMUTABLE' };
    const input = normalizeCarrierDocument({ ...current.structured, ...rawInput,
      evidenceDocumentId: current.id, supersedesId: current.structured.supersedesId });
    const inputError = this._carrierDraftError(input);
    if (inputError) return { error: inputError };
    const pairs = this._carrierColumnValues(input);
    const jsonColumns = new Set(['shipper', 'consignee', 'notify_party', 'container_numbers', 'seal_numbers', 'metadata']);
    const assignments = pairs.map(([column], index) => `${column}=$${index + 1}${jsonColumns.has(column) ? '::jsonb' : ''}`);
    const values = [...pairs.map(([, value]) => value), carrierDocumentId, shipmentId, companyId];
    await this.database.query(
      `UPDATE shipment_carrier_documents SET ${assignments.join(', ')}, updated_at=now()
       WHERE id=$${pairs.length + 1} AND shipment_id=$${pairs.length + 2} AND company_id=$${pairs.length + 3}
         AND status='draft'`, values
    );
    return this.getCarrierDocument(companyId, shipmentId, carrierDocumentId);
  }

  async deleteCarrierDocument(companyId, shipmentId, carrierDocumentId) {
    if (!UUID_REGEX.test(String(carrierDocumentId || ''))) return false;
    const result = await this.database.query(
      `DELETE FROM shipment_carrier_documents WHERE id=$1 AND shipment_id=$2 AND company_id=$3 AND status='draft'
       RETURNING id`, [carrierDocumentId, shipmentId, companyId]
    );
    return Boolean(result.rows[0]);
  }

  async reconcileCarrierDocument(companyId, shipmentId, carrierDocumentId) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const document = snapshot.carrierDocuments.find((item) => item.structured?.id === carrierDocumentId);
    if (!document) return null;
    const reconciliation = validateCarrierDocument(snapshot, { ...document.structured, evidence: document });
    const sourceHash = carrierReconciliationSha256(snapshot, document);
    return {
      ...reconciliation,
      rulesetVersion: CARRIER_RULESET_VERSION,
      sourceSnapshotSha256: sourceHash,
      confirmedAndCurrent: document.structured.status === 'confirmed'
        && document.latestReconciliation?.status === 'passed'
        && document.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && document.latestReconciliation?.sourceSnapshotSha256 === sourceHash
    };
  }

  async _verifyCarrierEvidenceFile(evidence) {
    if (evidence.storage_provider !== 'local') {
      return { error: 'CARRIER_EVIDENCE_STORAGE_UNSUPPORTED' };
    }
    const storageKey = text(evidence.storage_key);
    if (!storageKey || !/^[a-f0-9]{64}$/i.test(text(evidence.checksum_sha256))
      || Number(evidence.file_size_bytes || 0) <= 0) {
      return { error: 'CARRIER_EVIDENCE_FILE_UNAVAILABLE' };
    }
    const uploadsRoot = path.resolve(this.uploadsRoot);
    const filePath = path.resolve(uploadsRoot, storageKey);
    const relative = path.relative(uploadsRoot, filePath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return { error: 'CARRIER_EVIDENCE_FILE_UNAVAILABLE' };
    }
    try {
      const [buffer, stat] = await Promise.all([
        fs.promises.readFile(filePath),
        fs.promises.stat(filePath)
      ]);
      if (!stat.isFile() || buffer.length !== Number(evidence.file_size_bytes)
        || sha256(buffer) !== text(evidence.checksum_sha256).toLowerCase()) {
        return { error: 'CARRIER_EVIDENCE_FILE_TAMPERED' };
      }
      return { buffer, sha256: sha256(buffer), fileSizeBytes: buffer.length };
    } catch (_error) {
      return { error: 'CARRIER_EVIDENCE_FILE_UNAVAILABLE' };
    }
  }

  async _verifyVnCustomsEvidenceFile(evidence) {
    if (evidence.storage_provider !== 'local') {
      return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_STORAGE_UNSUPPORTED' };
    }
    const storageKey = text(evidence.storage_key);
    if (!storageKey || !/^[a-f0-9]{64}$/i.test(text(evidence.checksum_sha256))
      || Number(evidence.file_size_bytes || 0) <= 0) {
      return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
    const uploadsRoot = path.resolve(this.uploadsRoot);
    const filePath = path.resolve(uploadsRoot, storageKey);
    const relative = path.relative(uploadsRoot, filePath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
    try {
      const [buffer, stat] = await Promise.all([fs.promises.readFile(filePath), fs.promises.stat(filePath)]);
      const digest = sha256(buffer);
      if (!stat.isFile() || buffer.length !== Number(evidence.file_size_bytes)
        || digest !== text(evidence.checksum_sha256).toLowerCase()) {
        return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_FILE_TAMPERED' };
      }
      return { buffer, sha256: digest, fileSizeBytes: buffer.length };
    } catch (_error) {
      return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
  }

  async _verifyEuImportEvidenceFile(evidence) {
    if (evidence.storage_provider !== 'local') return { error: 'EU_IMPORT_EVENT_EVIDENCE_STORAGE_UNSUPPORTED' };
    const storageKey = text(evidence.storage_key);
    if (!storageKey || !/^[a-f0-9]{64}$/i.test(text(evidence.checksum_sha256))
      || Number(evidence.file_size_bytes || 0) <= 0) {
      return { error: 'EU_IMPORT_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
    const uploadsRoot = path.resolve(this.uploadsRoot);
    const filePath = path.resolve(uploadsRoot, storageKey);
    const relative = path.relative(uploadsRoot, filePath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return { error: 'EU_IMPORT_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
    try {
      const [buffer, stat] = await Promise.all([fs.promises.readFile(filePath), fs.promises.stat(filePath)]);
      const digest = sha256(buffer);
      if (!stat.isFile() || buffer.length !== Number(evidence.file_size_bytes)
        || digest !== text(evidence.checksum_sha256).toLowerCase()) {
        return { error: 'EU_IMPORT_EVENT_EVIDENCE_FILE_TAMPERED' };
      }
      return { buffer, sha256: digest, fileSizeBytes: buffer.length };
    } catch (_error) {
      return { error: 'EU_IMPORT_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
  }

  async _verifyIcs2EvidenceFile(evidence) {
    if (evidence.storage_provider !== 'local') return { error: 'ICS2_EVENT_EVIDENCE_STORAGE_UNSUPPORTED' };
    const storageKey = text(evidence.storage_key);
    if (!storageKey || !/^[a-f0-9]{64}$/i.test(text(evidence.checksum_sha256))
      || Number(evidence.file_size_bytes || 0) <= 0) {
      return { error: 'ICS2_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
    const uploadsRoot = path.resolve(this.uploadsRoot);
    const filePath = path.resolve(uploadsRoot, storageKey);
    const relative = path.relative(uploadsRoot, filePath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return { error: 'ICS2_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
    try {
      const [buffer, stat] = await Promise.all([fs.promises.readFile(filePath), fs.promises.stat(filePath)]);
      const digest = sha256(buffer);
      if (!stat.isFile() || buffer.length !== Number(evidence.file_size_bytes)
        || digest !== text(evidence.checksum_sha256).toLowerCase()) {
        return { error: 'ICS2_EVENT_EVIDENCE_FILE_TAMPERED' };
      }
      return { buffer, sha256: digest, fileSizeBytes: buffer.length };
    } catch (_error) {
      return { error: 'ICS2_EVENT_EVIDENCE_FILE_UNAVAILABLE' };
    }
  }

  async _verifyCurrentCarrierEvidence(companyId, shipmentId, snapshot) {
    const carrier = (snapshot?.carrierDocuments || []).find((item) => item.structured?.status === 'confirmed'
      && item.latestReconciliation?.status === 'passed'
      && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
      && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item));
    if (!carrier) return { error: 'CARRIER_RECONCILIATION_NOT_CURRENT' };
    const result = await this.database.query(
      `SELECT evidence.storage_provider, evidence.storage_key, evidence.checksum_sha256,
              evidence.file_size_bytes
       FROM shipment_carrier_documents carrier
       JOIN evidence_documents evidence ON evidence.id=carrier.evidence_document_id
         AND evidence.company_id=carrier.company_id AND evidence.shipment_id=carrier.shipment_id
       WHERE carrier.id=$1 AND carrier.company_id=$2 AND carrier.shipment_id=$3
         AND carrier.status='confirmed'`,
      [carrier.structured.id, companyId, shipmentId]
    );
    if (!result.rows[0]) return { error: 'CARRIER_EVIDENCE_FILE_UNAVAILABLE' };
    return this._verifyCarrierEvidenceFile(result.rows[0]);
  }

  async _verifyCurrentOriginEvidence(companyId, shipmentId, snapshot) {
    const referencedIds = [...new Set((snapshot?.originProfile?.lineAssessments || [])
      .flatMap((assessment) => assessment.materials || [])
      .map((material) => material.evidenceDocumentId)
      .filter(Boolean))];
    if (!referencedIds.length) return { error: 'ORIGIN_EVIDENCE_FILE_UNAVAILABLE' };
    const result = await this.database.query(
      `SELECT id, storage_provider, storage_key, checksum_sha256, file_size_bytes
       FROM evidence_documents
       WHERE company_id=$1 AND shipment_id=$2 AND evidence_type='origin_support'
         AND status IN ('locked', 'third_party_verified') AND id = ANY($3::uuid[])`,
      [companyId, shipmentId, referencedIds]
    );
    if (result.rows.length !== referencedIds.length) return { error: 'ORIGIN_EVIDENCE_FILE_UNAVAILABLE' };
    for (const row of result.rows) {
      const verification = await this._verifyCarrierEvidenceFile(row);
      if (verification.error) {
        return {
          error: verification.error === 'CARRIER_EVIDENCE_FILE_TAMPERED'
            ? 'ORIGIN_EVIDENCE_FILE_TAMPERED'
            : 'ORIGIN_EVIDENCE_FILE_UNAVAILABLE'
        };
      }
    }
    return { verifiedEvidenceIds: referencedIds };
  }

  async _verifyCurrentSupportingExportDocuments(companyId, shipmentId, snapshot) {
    for (const documentType of ['commercial_invoice', 'packing_list']) {
      const document = (snapshot?.documents || []).find((item) => item.type === documentType
        && isCurrentIssuedSupportingDocument(snapshot, item));
      if (!document) return { error: 'VN_CUSTOMS_SUPPORTING_DOCUMENT_NOT_CURRENT', documentType };
      const result = await this.database.query(
        `SELECT storage_provider, storage_key, file_sha256 AS checksum_sha256,
                file_size_bytes
         FROM export_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 AND document_type=$4 AND status='issued'`,
        [document.id, companyId, shipmentId, documentType]
      );
      const row = result.rows[0];
      if (!row) return { error: 'VN_CUSTOMS_SUPPORTING_DOCUMENT_NOT_CURRENT', documentType };
      const verification = await this._verifyVnCustomsEvidenceFile(row);
      if (verification.error) {
        return {
          error: verification.error === 'VN_CUSTOMS_EVENT_EVIDENCE_FILE_TAMPERED'
            ? 'VN_CUSTOMS_SUPPORTING_DOCUMENT_TAMPERED'
            : 'VN_CUSTOMS_SUPPORTING_DOCUMENT_UNAVAILABLE',
          documentType
        };
      }
    }
    return { verified: true };
  }

  async _verifyCurrentEuSupportingDocuments(companyId, shipmentId, snapshot) {
    for (const documentType of ['commercial_invoice', 'packing_list']) {
      const document = (snapshot?.documents || []).find((item) => item.type === documentType
        && isCurrentIssuedSupportingDocument(snapshot, item));
      if (!document) return { error: 'EU_IMPORT_SUPPORTING_DOCUMENT_NOT_CURRENT', documentType };
      const result = await this.database.query(
        `SELECT storage_provider, storage_key, file_sha256 AS checksum_sha256, file_size_bytes
         FROM export_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 AND document_type=$4 AND status='issued'`,
        [document.id, companyId, shipmentId, documentType]
      );
      const row = result.rows[0];
      if (!row) return { error: 'EU_IMPORT_SUPPORTING_DOCUMENT_NOT_CURRENT', documentType };
      const verification = await this._verifyEuImportEvidenceFile(row);
      if (verification.error) {
        return {
          error: verification.error === 'EU_IMPORT_EVENT_EVIDENCE_FILE_TAMPERED'
            ? 'EU_IMPORT_SUPPORTING_DOCUMENT_TAMPERED'
            : 'EU_IMPORT_SUPPORTING_DOCUMENT_UNAVAILABLE',
          documentType
        };
      }
    }
    return { verified: true };
  }

  async confirmCarrierDocument(companyId, shipmentId, carrierDocumentId, userId, payload = {}) {
    if (payload.metadataConfirmed !== true || !text(payload.confirmationNote)) {
      return { error: 'CARRIER_CONFIRMATION_ACKNOWLEDGEMENT_REQUIRED' };
    }
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const document = snapshot.carrierDocuments.find((item) => item.structured?.id === carrierDocumentId);
    if (!document) return null;
    if (document.structured.status !== 'draft') return { error: 'CARRIER_DOCUMENT_IMMUTABLE' };
    const activeConflict = snapshot.carrierDocuments.find((item) => item.structured
      && item.structured.id !== carrierDocumentId
      && item.structured.status === 'confirmed'
      && item.structured.documentType === document.structured.documentType
      && text(item.structured.documentNumber).toUpperCase() === text(document.structured.documentNumber).toUpperCase());
    if (activeConflict && document.structured.supersedesId !== activeConflict.structured.id) {
      return { error: 'CARRIER_REPLACEMENT_LINK_REQUIRED' };
    }
    const reconciliation = validateCarrierDocument(snapshot, { ...document.structured, evidence: document });
    if (reconciliation.status !== 'passed') {
      return { error: 'CARRIER_RECONCILIATION_FAILED', reconciliation: {
        ...reconciliation, rulesetVersion: CARRIER_RULESET_VERSION,
        sourceSnapshotSha256: carrierReconciliationSha256(snapshot, document)
      } };
    }
    const sourceHash = carrierReconciliationSha256(snapshot, document);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query(
        `SELECT carrier.id, carrier.status, carrier.supersedes_id, evidence.id AS evidence_id,
                evidence.storage_provider, evidence.storage_key, evidence.checksum_sha256,
                evidence.file_size_bytes
         FROM shipment_carrier_documents carrier
         JOIN evidence_documents evidence ON evidence.id=carrier.evidence_document_id
           AND evidence.company_id=carrier.company_id AND evidence.shipment_id=carrier.shipment_id
         WHERE carrier.id=$1 AND carrier.company_id=$2 AND carrier.shipment_id=$3 FOR UPDATE`,
        [carrierDocumentId, companyId, shipmentId]
      );
      if (!locked.rows[0] || locked.rows[0].status !== 'draft') {
        await client.query('ROLLBACK');
        return locked.rows[0] ? { error: 'CARRIER_DOCUMENT_IMMUTABLE' } : null;
      }
      const fileVerification = await this._verifyCarrierEvidenceFile(locked.rows[0]);
      if (fileVerification.error) {
        await client.query('ROLLBACK');
        return fileVerification;
      }
      const user = await client.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
      const actor = user.rows[0];
      if (!actor || !text(actor.full_name || actor.email)) {
        await client.query('ROLLBACK');
        return { error: 'CARRIER_CONFIRMATION_IDENTITY_REQUIRED' };
      }
      if (locked.rows[0].supersedes_id) {
        await client.query(
          `UPDATE shipment_carrier_documents SET status='superseded', updated_at=now()
           WHERE id=$1 AND company_id=$2 AND shipment_id=$3 AND status='confirmed'`,
          [locked.rows[0].supersedes_id, companyId, shipmentId]
        );
      }
      await client.query(
        `UPDATE evidence_documents SET status='locked', locked_at=COALESCE(locked_at,now()),
           locked_by=$1, approved_by=$1, approval_note=$2, updated_at=now()
         WHERE id=$3 AND company_id=$4 AND shipment_id=$5`,
        [userId, text(payload.confirmationNote), locked.rows[0].evidence_id, companyId, shipmentId]
      );
      await client.query(
        `UPDATE shipment_carrier_documents SET status='confirmed', metadata_confirmed_by=$1,
           metadata_confirmer_name_snapshot=$2, metadata_confirmer_email_snapshot=$3,
           metadata_confirmation_note=$4, metadata_confirmed_at=now(), updated_at=now()
         WHERE id=$5 AND company_id=$6 AND shipment_id=$7 AND status='draft'`,
        [userId, text(actor.full_name || actor.email), text(actor.email) || null,
          text(payload.confirmationNote), carrierDocumentId, companyId, shipmentId]
      );
      await client.query(
        `INSERT INTO carrier_document_reconciliations (
           company_id, shipment_id, carrier_document_id, ruleset_version, source_snapshot_sha256,
           status, checks, reconciled_by, reconciler_name_snapshot, reconciler_email_snapshot
         ) VALUES ($1,$2,$3,$4,$5,'passed',$6::jsonb,$7,$8,$9)`,
        [companyId, shipmentId, carrierDocumentId, CARRIER_RULESET_VERSION, sourceHash,
          JSON.stringify(reconciliation.checks), userId, text(actor.full_name || actor.email), text(actor.email) || null]
      );
      await client.query('COMMIT');
      return this.getCarrierDocument(companyId, shipmentId, carrierDocumentId);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
}

module.exports = CarrierAndEvidenceMethods.prototype;
