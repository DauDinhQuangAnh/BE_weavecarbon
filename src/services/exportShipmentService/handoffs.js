const {
  AUTHORITY_EVENT_TYPES: VN_CUSTOMS_AUTHORITY_EVENT_TYPES,
  EVENT_TYPES: VN_CUSTOMS_EVENT_TYPES,
  HANDOFF_SCHEMA: VN_CUSTOMS_HANDOFF_SCHEMA,
  normalizeVnCustomsProfile,
  profileFromRow: vnCustomsProfileFromRow,
  validateVnCustomsHandoff
} = require('../vnCustomsHandoffControls');
const {
  AUTHORITY_EVENT_TYPES: EU_IMPORT_AUTHORITY_EVENT_TYPES,
  EVENT_TYPES: EU_IMPORT_EVENT_TYPES,
  HANDOFF_SCHEMA: EU_IMPORT_HANDOFF_SCHEMA,
  lineDetailFromRow: euImportLineDetailFromRow,
  normalizeEuImportLineDetail,
  normalizeEuImportProfile,
  profileFromRow: euImportProfileFromRow,
  validateEuImportHandoff
} = require('../euImportHandoffControls');
const {
  AUTHORITY_EVENT_TYPES: ICS2_AUTHORITY_EVENT_TYPES,
  EVENT_TYPES: ICS2_EVENT_TYPES,
  HANDOFF_SCHEMA: ICS2_HANDOFF_SCHEMA,
  normalizeIcs2Profile,
  profileFromRow: ics2ProfileFromRow,
  validateIcs2Handoff
} = require('../ics2HandoffControls');
const {
  HANDOFF_SCHEMA: ORIGIN_HANDOFF_SCHEMA,
  normalizeOriginProfile,
  profileFromRow: originProfileFromRow,
  validateOriginHandoff
} = require('../originHandoffControls');
const {
  CARRIER_RULESET_VERSION,
  UUID_REGEX,
  VN_CUSTOMS_EVENT_EVIDENCE_TYPES,
  EU_IMPORT_EVENT_EVIDENCE_TYPES,
  ICS2_EVENT_EVIDENCE_TYPES
} = require('./constants');
const {
  text,
  object,
  documentSourceSnapshotSha256,
  isCurrentIssuedSupportingDocument,
  carrierReconciliationSha256
} = require('./mappers');

class HandoffMethods {
  async upsertVnCustomsProfile(companyId, shipmentId, userId, input = {}) {
    const shipment = await this._assertShipment(companyId, shipmentId);
    if (!shipment) return null;
    const value = normalizeVnCustomsProfile(input);
    const result = await this.database.query(
      `INSERT INTO shipment_vn_customs_profiles (
         company_id, shipment_id, schema_id, schema_version, ruleset_version, regulatory_basis_version,
         filing_purpose, declarant, customs_broker, customs_office_code, declaration_type_code,
         cargo_classification_code, transport_method_code, exit_customs_office_code, loading_location_code,
         destination_country_code, invoice_classification_code, invoice_payment_method_code, exchange_rate,
         permit_requirement_status, permit_references, inspection_requirement_status, inspection_references,
         tax_treatment, export_duty_rate, export_duty_amount, tax_basis, supporting_documents,
         broker_target_schema_id, broker_target_schema_version, declaration_notes, metadata, created_by, updated_by
       ) VALUES (
         $1,$2,$3,$4,$5,$6,'broker_handoff',$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
         $19,$20::jsonb,$21,$22::jsonb,$23,$24,$25,$26,$27::jsonb,$28,$29,$30,$31::jsonb,$32,$32
       ) ON CONFLICT (shipment_id) DO UPDATE SET
         schema_id=EXCLUDED.schema_id, schema_version=EXCLUDED.schema_version,
         ruleset_version=EXCLUDED.ruleset_version, regulatory_basis_version=EXCLUDED.regulatory_basis_version,
         filing_purpose='broker_handoff', declarant=EXCLUDED.declarant, customs_broker=EXCLUDED.customs_broker,
         customs_office_code=EXCLUDED.customs_office_code, declaration_type_code=EXCLUDED.declaration_type_code,
         cargo_classification_code=EXCLUDED.cargo_classification_code,
         transport_method_code=EXCLUDED.transport_method_code,
         exit_customs_office_code=EXCLUDED.exit_customs_office_code,
         loading_location_code=EXCLUDED.loading_location_code,
         destination_country_code=EXCLUDED.destination_country_code,
         invoice_classification_code=EXCLUDED.invoice_classification_code,
         invoice_payment_method_code=EXCLUDED.invoice_payment_method_code,
         exchange_rate=EXCLUDED.exchange_rate,
         permit_requirement_status=EXCLUDED.permit_requirement_status,
         permit_references=EXCLUDED.permit_references,
         inspection_requirement_status=EXCLUDED.inspection_requirement_status,
         inspection_references=EXCLUDED.inspection_references,
         tax_treatment=EXCLUDED.tax_treatment, export_duty_rate=EXCLUDED.export_duty_rate,
         export_duty_amount=EXCLUDED.export_duty_amount, tax_basis=EXCLUDED.tax_basis,
         supporting_documents=EXCLUDED.supporting_documents,
         broker_target_schema_id=EXCLUDED.broker_target_schema_id,
         broker_target_schema_version=EXCLUDED.broker_target_schema_version,
         declaration_notes=EXCLUDED.declaration_notes, metadata=EXCLUDED.metadata,
         updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [
        companyId, shipmentId, value.schemaId, value.schemaVersion, value.rulesetVersion,
        value.regulatoryBasisVersion, JSON.stringify(value.declarant), JSON.stringify(value.customsBroker),
        value.customsOfficeCode || null, value.declarationTypeCode || null,
        value.cargoClassificationCode || null, value.transportMethodCode || null,
        value.exitCustomsOfficeCode || null, value.loadingLocationCode || null,
        value.destinationCountryCode || null, value.invoiceClassificationCode || null,
        value.invoicePaymentMethodCode || null, value.exchangeRate,
        value.permitRequirementStatus, JSON.stringify(value.permitReferences),
        value.inspectionRequirementStatus, JSON.stringify(value.inspectionReferences),
        value.taxTreatment, value.exportDutyRate, value.exportDutyAmount, value.taxBasis || null,
        JSON.stringify(value.supportingDocuments), value.brokerTargetSchemaId || null,
        value.brokerTargetSchemaVersion || null, value.declarationNotes || null,
        JSON.stringify(value.metadata), userId
      ]
    );
    return vnCustomsProfileFromRow(result.rows[0]);
  }

  async reconcileVnCustomsHandoff(companyId, shipmentId) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const reconciliation = validateVnCustomsHandoff(snapshot, {
      isCarrierCurrent: (item) => item.latestReconciliation?.status === 'passed'
        && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item),
      isSupportingDocumentCurrent: (document) => isCurrentIssuedSupportingDocument(snapshot, document)
    });
    return {
      ...reconciliation,
      sourceSnapshotSha256: documentSourceSnapshotSha256(snapshot, 'vn_customs_handoff'),
      schema: VN_CUSTOMS_HANDOFF_SCHEMA
    };
  }

  async getVnCustomsEvents(companyId, shipmentId) {
    const shipment = await this._assertShipment(companyId, shipmentId);
    if (!shipment) return null;
    const result = await this.database.query(
      `SELECT * FROM vn_customs_external_events
       WHERE company_id=$1 AND shipment_id=$2
       ORDER BY occurred_at DESC, created_at DESC, id DESC`,
      [companyId, shipmentId]
    );
    return result.rows.map((row) => this._formatVnCustomsEvent(row));
  }

  async recordVnCustomsEvent(companyId, shipmentId, userId, input = {}) {
    const eventType = text(input.eventType || input.event_type).toLowerCase();
    const exportDocumentId = text(input.exportDocumentId || input.export_document_id);
    const evidenceDocumentId = text(input.evidenceDocumentId || input.evidence_document_id);
    const externalReference = text(input.externalReference || input.external_reference);
    const actorName = text(input.actorName || input.actor_name);
    const occurredAt = text(input.occurredAt || input.occurred_at);
    if (!VN_CUSTOMS_EVENT_TYPES.has(eventType)) return { error: 'VN_CUSTOMS_EVENT_TYPE_INVALID' };
    if (!UUID_REGEX.test(exportDocumentId) || !UUID_REGEX.test(evidenceDocumentId)) {
      return { error: 'VN_CUSTOMS_EVENT_LINK_INVALID' };
    }
    if (!externalReference || !actorName || !occurredAt || Number.isNaN(new Date(occurredAt).getTime())) {
      return { error: 'VN_CUSTOMS_EVENT_DETAILS_REQUIRED' };
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const documentResult = await client.query(
        `SELECT id, document_type, status, payload_sha256, file_sha256
         FROM export_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 FOR SHARE`,
        [exportDocumentId, companyId, shipmentId]
      );
      const document = documentResult.rows[0];
      if (!document || document.document_type !== 'vn_customs_handoff') {
        await client.query('ROLLBACK');
        return { error: 'VN_CUSTOMS_HANDOFF_NOT_FOUND' };
      }
      if (document.status !== 'issued' || !document.payload_sha256 || !document.file_sha256) {
        await client.query('ROLLBACK');
        return { error: 'VN_CUSTOMS_HANDOFF_NOT_ISSUED' };
      }
      const evidenceResult = await client.query(
        `SELECT id, evidence_type, status, valid_to, storage_provider, storage_key, checksum_sha256, file_size_bytes
         FROM evidence_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 FOR SHARE`,
        [evidenceDocumentId, companyId, shipmentId]
      );
      const evidence = evidenceResult.rows[0];
      if (!evidence || !['locked', 'third_party_verified'].includes(evidence.status)
        || (evidence.valid_to && new Date(evidence.valid_to) < new Date())) {
        await client.query('ROLLBACK');
        return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_NOT_APPROVED' };
      }
      if (!VN_CUSTOMS_EVENT_EVIDENCE_TYPES[eventType]?.has(evidence.evidence_type)) {
        await client.query('ROLLBACK');
        return { error: 'VN_CUSTOMS_EVENT_EVIDENCE_TYPE_MISMATCH' };
      }
      const fileVerification = await this._verifyVnCustomsEvidenceFile(evidence);
      if (fileVerification.error) {
        await client.query('ROLLBACK');
        return fileVerification;
      }
      const userResult = await client.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
      const recorder = userResult.rows[0];
      if (!recorder || !text(recorder.full_name || recorder.email)) {
        await client.query('ROLLBACK');
        return { error: 'VN_CUSTOMS_EVENT_RECORDER_IDENTITY_REQUIRED' };
      }
      const sourceType = VN_CUSTOMS_AUTHORITY_EVENT_TYPES.has(eventType) ? 'authority' : 'broker';
      const inserted = await client.query(
        `INSERT INTO vn_customs_external_events (
           company_id, shipment_id, export_document_id, event_type, source_type, external_reference,
           message_code, message_text, evidence_document_id, evidence_sha256, evidence_file_size_bytes,
           document_payload_sha256, document_file_sha256, actor_name_snapshot, actor_identifier_snapshot,
           occurred_at, recorded_by, recorder_name_snapshot, recorder_email_snapshot, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb)
         RETURNING *`,
        [
          companyId, shipmentId, exportDocumentId, eventType, sourceType, externalReference,
          text(input.messageCode || input.message_code) || null,
          text(input.messageText || input.message_text) || null,
          evidenceDocumentId, fileVerification.sha256, fileVerification.fileSizeBytes,
          document.payload_sha256, document.file_sha256, actorName,
          text(input.actorIdentifier || input.actor_identifier) || null,
          new Date(occurredAt).toISOString(), userId, text(recorder.full_name || recorder.email),
          text(recorder.email) || null, JSON.stringify(object(input.metadata))
        ]
      );
      await client.query('COMMIT');
      return this._formatVnCustomsEvent(inserted.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async upsertEuImportProfile(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const value = normalizeEuImportProfile(input);
    const result = await this.database.query(
      `INSERT INTO shipment_eu_import_profiles (
         company_id, shipment_id, schema_id, schema_version, ruleset_version, regulatory_basis_version,
         filing_purpose, member_state_code, importer, declarant, representative, representation_type,
         customs_office_code, declaration_dataset_code, additional_declaration_type,
         requested_procedure_code, previous_procedure_code, mode_of_transport_at_border,
         inland_mode_of_transport, border_transport_identity, place_of_goods_code,
         delivery_terms_location, valuation_method_code, exchange_rate, customs_value_currency,
         customs_value_amount, duty_treatment, duty_rate, duty_amount, vat_treatment, vat_rate,
         vat_amount, tax_basis, restriction_status, restriction_references, preference_claim_status,
         preference_references, guarantee_requirement_status, guarantee_references, supporting_documents,
         target_system_schema_id, target_system_schema_version, declaration_notes, metadata, created_by, updated_by
       ) VALUES (
         $1,$2,$3,$4,$5,$6,'declarant_handoff',$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,
         $12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,
         $31,$32,$33,$34::jsonb,$35,$36::jsonb,$37,$38::jsonb,$39::jsonb,$40,$41,$42,$43::jsonb,$44,$44
       ) ON CONFLICT (shipment_id) DO UPDATE SET
         schema_id=EXCLUDED.schema_id, schema_version=EXCLUDED.schema_version,
         ruleset_version=EXCLUDED.ruleset_version, regulatory_basis_version=EXCLUDED.regulatory_basis_version,
         filing_purpose='declarant_handoff', member_state_code=EXCLUDED.member_state_code,
         importer=EXCLUDED.importer, declarant=EXCLUDED.declarant, representative=EXCLUDED.representative,
         representation_type=EXCLUDED.representation_type, customs_office_code=EXCLUDED.customs_office_code,
         declaration_dataset_code=EXCLUDED.declaration_dataset_code,
         additional_declaration_type=EXCLUDED.additional_declaration_type,
         requested_procedure_code=EXCLUDED.requested_procedure_code,
         previous_procedure_code=EXCLUDED.previous_procedure_code,
         mode_of_transport_at_border=EXCLUDED.mode_of_transport_at_border,
         inland_mode_of_transport=EXCLUDED.inland_mode_of_transport,
         border_transport_identity=EXCLUDED.border_transport_identity,
         place_of_goods_code=EXCLUDED.place_of_goods_code,
         delivery_terms_location=EXCLUDED.delivery_terms_location,
         valuation_method_code=EXCLUDED.valuation_method_code, exchange_rate=EXCLUDED.exchange_rate,
         customs_value_currency=EXCLUDED.customs_value_currency,
         customs_value_amount=EXCLUDED.customs_value_amount, duty_treatment=EXCLUDED.duty_treatment,
         duty_rate=EXCLUDED.duty_rate, duty_amount=EXCLUDED.duty_amount,
         vat_treatment=EXCLUDED.vat_treatment, vat_rate=EXCLUDED.vat_rate, vat_amount=EXCLUDED.vat_amount,
         tax_basis=EXCLUDED.tax_basis, restriction_status=EXCLUDED.restriction_status,
         restriction_references=EXCLUDED.restriction_references,
         preference_claim_status=EXCLUDED.preference_claim_status,
         preference_references=EXCLUDED.preference_references,
         guarantee_requirement_status=EXCLUDED.guarantee_requirement_status,
         guarantee_references=EXCLUDED.guarantee_references,
         supporting_documents=EXCLUDED.supporting_documents,
         target_system_schema_id=EXCLUDED.target_system_schema_id,
         target_system_schema_version=EXCLUDED.target_system_schema_version,
         declaration_notes=EXCLUDED.declaration_notes, metadata=EXCLUDED.metadata,
         updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [
        companyId, shipmentId, value.schemaId, value.schemaVersion, value.rulesetVersion,
        value.regulatoryBasisVersion, value.memberStateCode || null, JSON.stringify(value.importer),
        JSON.stringify(value.declarant), JSON.stringify(value.representative), value.representationType,
        value.customsOfficeCode || null, value.declarationDatasetCode || null,
        value.additionalDeclarationType || null, value.requestedProcedureCode || null,
        value.previousProcedureCode || null, value.modeOfTransportAtBorder || null,
        value.inlandModeOfTransport || null, value.borderTransportIdentity || null,
        value.placeOfGoodsCode || null, value.deliveryTermsLocation || null,
        value.valuationMethodCode || null, value.exchangeRate, value.customsValueCurrency || null,
        value.customsValueAmount, value.dutyTreatment, value.dutyRate, value.dutyAmount,
        value.vatTreatment, value.vatRate, value.vatAmount, value.taxBasis || null,
        value.restrictionStatus, JSON.stringify(value.restrictionReferences),
        value.preferenceClaimStatus, JSON.stringify(value.preferenceReferences),
        value.guaranteeRequirementStatus, JSON.stringify(value.guaranteeReferences),
        JSON.stringify(value.supportingDocuments), value.targetSystemSchemaId || null,
        value.targetSystemSchemaVersion || null, value.declarationNotes || null,
        JSON.stringify(value.metadata), userId
      ]
    );
    return euImportProfileFromRow(result.rows[0]);
  }

  async upsertEuImportLineDetail(companyId, shipmentId, exportLineId, userId, input = {}) {
    if (!UUID_REGEX.test(String(exportLineId || ''))) return null;
    const line = await this.database.query(
      'SELECT id FROM shipment_export_lines WHERE id=$1 AND shipment_id=$2 AND company_id=$3',
      [exportLineId, shipmentId, companyId]
    );
    if (!line.rows[0]) return null;
    const currentResult = await this.database.query(
      'SELECT * FROM shipment_eu_import_line_details WHERE export_line_id=$1 AND shipment_id=$2 AND company_id=$3',
      [exportLineId, shipmentId, companyId]
    );
    const current = euImportLineDetailFromRow(currentResult.rows[0]);
    const merged = normalizeEuImportLineDetail({ ...(current || {}), ...input, exportLineId });
    const changed = !current
      || merged.taricCode !== current.taricCode
      || merged.taricSource !== current.taricSource
      || merged.taricVersion !== current.taricVersion
      || merged.taricEffectiveDate !== current.taricEffectiveDate;
    const confirmed = Boolean(userId) && !changed && merged.taricConfirmed === true
      && Boolean(merged.taricCode && merged.taricSource && merged.taricVersion && merged.taricEffectiveDate);
    const result = await this.database.query(
      `INSERT INTO shipment_eu_import_line_details (
         company_id, shipment_id, export_line_id, taric_code, taric_source, taric_version,
         taric_effective_date, taric_confirmed, taric_confirmed_by, taric_confirmed_at,
         supplementary_unit_code, additional_codes, national_additional_codes, preference_code,
         requested_procedure_code, previous_procedure_code, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15,$16,$17::jsonb)
       ON CONFLICT (shipment_id, export_line_id) DO UPDATE SET
         taric_code=EXCLUDED.taric_code, taric_source=EXCLUDED.taric_source,
         taric_version=EXCLUDED.taric_version, taric_effective_date=EXCLUDED.taric_effective_date,
         taric_confirmed=EXCLUDED.taric_confirmed,
         taric_confirmed_by=CASE WHEN EXCLUDED.taric_confirmed THEN EXCLUDED.taric_confirmed_by ELSE NULL END,
         taric_confirmed_at=CASE WHEN EXCLUDED.taric_confirmed THEN COALESCE(shipment_eu_import_line_details.taric_confirmed_at, now()) ELSE NULL END,
         supplementary_unit_code=EXCLUDED.supplementary_unit_code,
         additional_codes=EXCLUDED.additional_codes,
         national_additional_codes=EXCLUDED.national_additional_codes,
         preference_code=EXCLUDED.preference_code,
         requested_procedure_code=EXCLUDED.requested_procedure_code,
         previous_procedure_code=EXCLUDED.previous_procedure_code,
         metadata=EXCLUDED.metadata, updated_at=now()
       RETURNING *`,
      [
        companyId, shipmentId, exportLineId, merged.taricCode || null, merged.taricSource || null,
        merged.taricVersion || null, merged.taricEffectiveDate, confirmed, confirmed ? userId : null,
        confirmed ? new Date() : null, merged.supplementaryUnitCode || null,
        JSON.stringify(merged.additionalCodes), JSON.stringify(merged.nationalAdditionalCodes),
        merged.preferenceCode || null, merged.requestedProcedureCode || null,
        merged.previousProcedureCode || null, JSON.stringify(merged.metadata)
      ]
    );
    return euImportLineDetailFromRow(result.rows[0]);
  }

  async reconcileEuImportHandoff(companyId, shipmentId) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const reconciliation = validateEuImportHandoff(snapshot, {
      isCarrierCurrent: (item) => item.latestReconciliation?.status === 'passed'
        && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item),
      isSupportingDocumentCurrent: (document) => isCurrentIssuedSupportingDocument(snapshot, document)
    });
    return {
      ...reconciliation,
      sourceSnapshotSha256: documentSourceSnapshotSha256(snapshot, 'eu_import_handoff'),
      schema: EU_IMPORT_HANDOFF_SCHEMA
    };
  }

  async getEuImportEvents(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT * FROM eu_import_external_events
       WHERE company_id=$1 AND shipment_id=$2
       ORDER BY occurred_at DESC, created_at DESC, id DESC`,
      [companyId, shipmentId]
    );
    return result.rows.map((row) => this._formatEuImportEvent(row));
  }

  async recordEuImportEvent(companyId, shipmentId, userId, input = {}) {
    const eventType = text(input.eventType || input.event_type).toLowerCase();
    const exportDocumentId = text(input.exportDocumentId || input.export_document_id);
    const evidenceDocumentId = text(input.evidenceDocumentId || input.evidence_document_id);
    const externalReference = text(input.externalReference || input.external_reference);
    const actorName = text(input.actorName || input.actor_name);
    const occurredAt = text(input.occurredAt || input.occurred_at);
    if (!EU_IMPORT_EVENT_TYPES.has(eventType)) return { error: 'EU_IMPORT_EVENT_TYPE_INVALID' };
    if (!UUID_REGEX.test(exportDocumentId) || !UUID_REGEX.test(evidenceDocumentId)) return { error: 'EU_IMPORT_EVENT_LINK_INVALID' };
    if (!externalReference || !actorName || !occurredAt || Number.isNaN(new Date(occurredAt).getTime())) {
      return { error: 'EU_IMPORT_EVENT_DETAILS_REQUIRED' };
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const documentResult = await client.query(
        `SELECT id, document_type, status, payload_sha256, file_sha256 FROM export_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 FOR SHARE`,
        [exportDocumentId, companyId, shipmentId]
      );
      const document = documentResult.rows[0];
      if (!document || document.document_type !== 'eu_import_handoff') {
        await client.query('ROLLBACK');
        return { error: 'EU_IMPORT_HANDOFF_NOT_FOUND' };
      }
      if (document.status !== 'issued' || !document.payload_sha256 || !document.file_sha256) {
        await client.query('ROLLBACK');
        return { error: 'EU_IMPORT_HANDOFF_NOT_ISSUED' };
      }
      const evidenceResult = await client.query(
        `SELECT id, evidence_type, status, valid_to, storage_provider, storage_key, checksum_sha256, file_size_bytes
         FROM evidence_documents WHERE id=$1 AND company_id=$2 AND shipment_id=$3 FOR SHARE`,
        [evidenceDocumentId, companyId, shipmentId]
      );
      const evidence = evidenceResult.rows[0];
      if (!evidence || !['locked', 'third_party_verified'].includes(evidence.status)
        || (evidence.valid_to && new Date(evidence.valid_to) < new Date())) {
        await client.query('ROLLBACK');
        return { error: 'EU_IMPORT_EVENT_EVIDENCE_NOT_APPROVED' };
      }
      if (!EU_IMPORT_EVENT_EVIDENCE_TYPES[eventType]?.has(evidence.evidence_type)) {
        await client.query('ROLLBACK');
        return { error: 'EU_IMPORT_EVENT_EVIDENCE_TYPE_MISMATCH' };
      }
      const verification = await this._verifyEuImportEvidenceFile(evidence);
      if (verification.error) {
        await client.query('ROLLBACK');
        return verification;
      }
      const userResult = await client.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
      const recorder = userResult.rows[0];
      if (!recorder || !text(recorder.full_name || recorder.email)) {
        await client.query('ROLLBACK');
        return { error: 'EU_IMPORT_EVENT_RECORDER_IDENTITY_REQUIRED' };
      }
      const sourceType = EU_IMPORT_AUTHORITY_EVENT_TYPES.has(eventType) ? 'authority' : 'declarant';
      const inserted = await client.query(
        `INSERT INTO eu_import_external_events (
           company_id, shipment_id, export_document_id, event_type, source_type, external_reference,
           message_code, message_text, evidence_document_id, evidence_sha256, evidence_file_size_bytes,
           document_payload_sha256, document_file_sha256, actor_name_snapshot, actor_identifier_snapshot,
           occurred_at, recorded_by, recorder_name_snapshot, recorder_email_snapshot, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb)
         RETURNING *`,
        [
          companyId, shipmentId, exportDocumentId, eventType, sourceType, externalReference,
          text(input.messageCode || input.message_code) || null,
          text(input.messageText || input.message_text) || null,
          evidenceDocumentId, verification.sha256, verification.fileSizeBytes,
          document.payload_sha256, document.file_sha256, actorName,
          text(input.actorIdentifier || input.actor_identifier) || null,
          new Date(occurredAt).toISOString(), userId, text(recorder.full_name || recorder.email),
          text(recorder.email) || null, JSON.stringify(object(input.metadata))
        ]
      );
      await client.query('COMMIT');
      return this._formatEuImportEvent(inserted.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async upsertIcs2Profile(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const value = normalizeIcs2Profile(input);
    const result = await this.database.query(
      `INSERT INTO shipment_ics2_profiles (
         company_id, shipment_id, schema_id, schema_version, ruleset_version, regulatory_basis_version,
         filing_purpose, transport_mode, message_dataset_code, filing_role, filing_arrangement,
         local_reference_number, target_system_schema_id, target_system_schema_version,
         technical_package_id, technical_package_version, profile_data, created_by, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,'filer_handoff',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$17)
       ON CONFLICT (shipment_id) DO UPDATE SET
         schema_id=EXCLUDED.schema_id, schema_version=EXCLUDED.schema_version,
         ruleset_version=EXCLUDED.ruleset_version, regulatory_basis_version=EXCLUDED.regulatory_basis_version,
         filing_purpose='filer_handoff', transport_mode=EXCLUDED.transport_mode,
         message_dataset_code=EXCLUDED.message_dataset_code, filing_role=EXCLUDED.filing_role,
         filing_arrangement=EXCLUDED.filing_arrangement,
         local_reference_number=EXCLUDED.local_reference_number,
         target_system_schema_id=EXCLUDED.target_system_schema_id,
         target_system_schema_version=EXCLUDED.target_system_schema_version,
         technical_package_id=EXCLUDED.technical_package_id,
         technical_package_version=EXCLUDED.technical_package_version,
         profile_data=EXCLUDED.profile_data, updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [
        companyId, shipmentId, value.schemaId, value.schemaVersion, value.rulesetVersion,
        value.regulatoryBasisVersion, value.transportMode, value.messageDatasetCode, value.filingRole,
        value.filingArrangement, value.localReferenceNumber, value.targetSystemSchemaId,
        value.targetSystemSchemaVersion, value.technicalPackageId, value.technicalPackageVersion,
        JSON.stringify(value), userId
      ]
    );
    return ics2ProfileFromRow(result.rows[0]);
  }

  async reconcileIcs2Handoff(companyId, shipmentId) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const reconciliation = validateIcs2Handoff(snapshot, {
      isCarrierCurrent: (item) => item.latestReconciliation?.status === 'passed'
        && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item)
    });
    return {
      ...reconciliation,
      sourceSnapshotSha256: documentSourceSnapshotSha256(snapshot, 'ics2_dataset'),
      schema: ICS2_HANDOFF_SCHEMA
    };
  }

  async upsertOriginProfile(companyId, shipmentId, userId, input = {}) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const value = normalizeOriginProfile(input);
    const result = await this.database.query(
      `INSERT INTO shipment_origin_profiles (
         company_id, shipment_id, schema_id, schema_version, ruleset_version,
         regulatory_basis_version, handoff_purpose, claim_type, invoice_total_eur,
         exporter_authorization_type, exporter_authorization_reference,
         territoriality_confirmed, non_alteration_confirmed, insufficient_processing_excluded,
         profile_data, created_by, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,'origin_specialist_review',$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$15)
       ON CONFLICT (shipment_id) DO UPDATE SET
         schema_id=EXCLUDED.schema_id, schema_version=EXCLUDED.schema_version,
         ruleset_version=EXCLUDED.ruleset_version,
         regulatory_basis_version=EXCLUDED.regulatory_basis_version,
         handoff_purpose='origin_specialist_review', claim_type=EXCLUDED.claim_type,
         invoice_total_eur=EXCLUDED.invoice_total_eur,
         exporter_authorization_type=EXCLUDED.exporter_authorization_type,
         exporter_authorization_reference=EXCLUDED.exporter_authorization_reference,
         territoriality_confirmed=EXCLUDED.territoriality_confirmed,
         non_alteration_confirmed=EXCLUDED.non_alteration_confirmed,
         insufficient_processing_excluded=EXCLUDED.insufficient_processing_excluded,
         profile_data=EXCLUDED.profile_data, updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [
        companyId, shipmentId, value.schemaId, value.schemaVersion, value.rulesetVersion,
        value.regulatoryBasisVersion, value.claimType, value.invoiceTotalEur,
        value.exporterAuthorizationType, value.exporterAuthorizationReference || null,
        value.territorialityConfirmed, value.nonAlterationConfirmed,
        value.insufficientProcessingExcluded, JSON.stringify(value), userId
      ]
    );
    return originProfileFromRow(result.rows[0]);
  }

  async reconcileOriginHandoff(companyId, shipmentId) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    return {
      ...validateOriginHandoff(snapshot),
      sourceSnapshotSha256: documentSourceSnapshotSha256(snapshot, 'origin_workbook'),
      schema: ORIGIN_HANDOFF_SCHEMA
    };
  }

  async getIcs2Events(companyId, shipmentId) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `SELECT * FROM ics2_external_events
       WHERE company_id=$1 AND shipment_id=$2
       ORDER BY occurred_at DESC, created_at DESC, id DESC`,
      [companyId, shipmentId]
    );
    return result.rows.map((row) => this._formatIcs2Event(row));
  }

  async recordIcs2Event(companyId, shipmentId, userId, input = {}) {
    const eventType = text(input.eventType || input.event_type).toLowerCase();
    const exportDocumentId = text(input.exportDocumentId || input.export_document_id);
    const evidenceDocumentId = text(input.evidenceDocumentId || input.evidence_document_id);
    const externalReference = text(input.externalReference || input.external_reference);
    const actorName = text(input.actorName || input.actor_name);
    const occurredAt = text(input.occurredAt || input.occurred_at);
    if (!ICS2_EVENT_TYPES.has(eventType)) return { error: 'ICS2_EVENT_TYPE_INVALID' };
    if (!UUID_REGEX.test(exportDocumentId) || !UUID_REGEX.test(evidenceDocumentId)) return { error: 'ICS2_EVENT_LINK_INVALID' };
    if (!externalReference || !actorName || !occurredAt || Number.isNaN(new Date(occurredAt).getTime())) {
      return { error: 'ICS2_EVENT_DETAILS_REQUIRED' };
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const documentResult = await client.query(
        `SELECT id, document_type, status, payload_sha256, file_sha256 FROM export_documents
         WHERE id=$1 AND company_id=$2 AND shipment_id=$3 FOR SHARE`,
        [exportDocumentId, companyId, shipmentId]
      );
      const document = documentResult.rows[0];
      if (!document || document.document_type !== 'ics2_dataset') {
        await client.query('ROLLBACK');
        return { error: 'ICS2_HANDOFF_NOT_FOUND' };
      }
      if (document.status !== 'issued' || !document.payload_sha256 || !document.file_sha256) {
        await client.query('ROLLBACK');
        return { error: 'ICS2_HANDOFF_NOT_ISSUED' };
      }
      const evidenceResult = await client.query(
        `SELECT id, evidence_type, status, valid_to, storage_provider, storage_key, checksum_sha256, file_size_bytes
         FROM evidence_documents WHERE id=$1 AND company_id=$2 AND shipment_id=$3 FOR SHARE`,
        [evidenceDocumentId, companyId, shipmentId]
      );
      const evidence = evidenceResult.rows[0];
      if (!evidence || !['locked', 'third_party_verified'].includes(evidence.status)
        || (evidence.valid_to && new Date(evidence.valid_to) < new Date())) {
        await client.query('ROLLBACK');
        return { error: 'ICS2_EVENT_EVIDENCE_NOT_APPROVED' };
      }
      if (!ICS2_EVENT_EVIDENCE_TYPES[eventType]?.has(evidence.evidence_type)) {
        await client.query('ROLLBACK');
        return { error: 'ICS2_EVENT_EVIDENCE_TYPE_MISMATCH' };
      }
      const verification = await this._verifyIcs2EvidenceFile(evidence);
      if (verification.error) {
        await client.query('ROLLBACK');
        return verification;
      }
      const userResult = await client.query('SELECT id, email, full_name FROM users WHERE id=$1', [userId]);
      const recorder = userResult.rows[0];
      if (!recorder || !text(recorder.full_name || recorder.email)) {
        await client.query('ROLLBACK');
        return { error: 'ICS2_EVENT_RECORDER_IDENTITY_REQUIRED' };
      }
      const sourceType = ICS2_AUTHORITY_EVENT_TYPES.has(eventType) ? 'authority' : 'filer';
      const inserted = await client.query(
        `INSERT INTO ics2_external_events (
           company_id, shipment_id, export_document_id, event_type, source_type, external_reference,
           message_code, message_text, evidence_document_id, evidence_sha256, evidence_file_size_bytes,
           document_payload_sha256, document_file_sha256, actor_name_snapshot, actor_identifier_snapshot,
           occurred_at, recorded_by, recorder_name_snapshot, recorder_email_snapshot, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb)
         RETURNING *`,
        [
          companyId, shipmentId, exportDocumentId, eventType, sourceType, externalReference,
          text(input.messageCode || input.message_code) || null,
          text(input.messageText || input.message_text) || null,
          evidenceDocumentId, verification.sha256, verification.fileSizeBytes,
          document.payload_sha256, document.file_sha256, actorName,
          text(input.actorIdentifier || input.actor_identifier) || null,
          new Date(occurredAt).toISOString(), userId, text(recorder.full_name || recorder.email),
          text(recorder.email) || null, JSON.stringify(object(input.metadata))
        ]
      );
      await client.query('COMMIT');
      return this._formatIcs2Event(inserted.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
}

module.exports = HandoffMethods.prototype;
