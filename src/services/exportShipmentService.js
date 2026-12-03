const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const { UPLOADS_ROOT } = require('../config/runtime');
const {
  packageNetTotal,
  packageGrossTotal
} = require('./exportPackageTotals');
const {
  buildDocumentRows,
  buildDocumentBuffer
} = require('./exportDocumentBuffer');
const {
  HANDOFF_SCHEMA: VN_CUSTOMS_HANDOFF_SCHEMA,
  profileFromRow: vnCustomsProfileFromRow,
  validateVnCustomsHandoff
} = require('./vnCustomsHandoffControls');
const {
  HANDOFF_SCHEMA: EU_IMPORT_HANDOFF_SCHEMA,
  lineDetailFromRow: euImportLineDetailFromRow,
  profileFromRow: euImportProfileFromRow,
  validateEuImportHandoff
} = require('./euImportHandoffControls');
const {
  HANDOFF_SCHEMA: ICS2_HANDOFF_SCHEMA,
  profileFromRow: ics2ProfileFromRow,
  validateIcs2Handoff
} = require('./ics2HandoffControls');
const {
  HANDOFF_SCHEMA: ORIGIN_HANDOFF_SCHEMA,
  profileFromRow: originProfileFromRow,
  validateOriginHandoff
} = require('./originHandoffControls');
const {
  RULESET: COMPLIANCE_APPLICABILITY_RULESET
} = require('./complianceApplicabilityControls');
const {
  RULESET: ENVIRONMENTAL_CLAIM_RULESET
} = require('./environmentalClaimControls');
const {
  RULESET: TEXTILE_FIBRE_LABEL_RULESET
} = require('./textileFibreLabelControls');
const {
  RULESET: GPSR_TECHNICAL_FILE_RULESET
} = require('./gpsrTechnicalFileControls');
const {
  RULESET: REACH_SVHC_RULESET
} = require('./reachSvhcDossierControls');
const {
  RULESET: PCF_STUDY_RULESET
} = require('./pcfStudyControls');
const {
  RULESET_VERSION,
  CARRIER_RULESET_VERSION,
  DOCUMENT_TYPES,
  DOCUMENT_FORMATS,
  CORE_DOCUMENT_TYPES,
  CARRIER_EVIDENCE_TYPES,
  INCOTERMS_2020,
  TRANSPORT_MODES,
  EU_COUNTRY_CODES,
  REVIEW_ROLE_BY_DOCUMENT,
  REVIEW_DECISIONS,
  MEASUREMENT_BASES,
  UUID_REGEX,
  CBAM_RULESET
} = require('./exportShipmentService/constants');
const {
  text,
  object,
  numberOrNull,
  dateOnly,
  sha256,
  sourceSnapshotSha256,
  documentSourceSnapshotSha256,
  isCurrentIssuedSupportingDocument,
  normalizeHsCode,
  isIsoDate,
  isCbamApplicable,
  measurementBasis,
  profileFromRow,
  lineFromRow,
  packageFromRow,
  containerFromRow,
  carrierDocumentFromRow,
  carrierReconciliationSha256,
  requirement
} = require('./exportShipmentService/mappers');

const complianceDossierMethods = require('./exportShipmentService/complianceDossiers');
const handoffMethods = require('./exportShipmentService/handoffs');
const carrierAndEvidenceMethods = require('./exportShipmentService/carrierAndEvidence');
const formatterMethods = require('./exportShipmentService/formatters');

function attachPrototypeMethods(targetPrototype, ...methodPrototypes) {
  for (const proto of methodPrototypes) {
    const descriptors = Object.getOwnPropertyDescriptors(proto);
    delete descriptors.constructor;
    Object.defineProperties(targetPrototype, descriptors);
  }
}

class ExportShipmentService {
  constructor({ database = pool, uploadsRoot = UPLOADS_ROOT, queue = null } = {}) {
    this.database = database;
    this.uploadsRoot = uploadsRoot;
    this.queue = queue;
  }

  async _assertShipment(companyId, shipmentId, queryable = this.database) {
    if (!UUID_REGEX.test(String(shipmentId || ''))) return null;
    const result = await queryable.query(
      `SELECT id, reference_number, origin_country, destination_country, total_weight_kg,
              total_co2e, status, created_at, updated_at
       FROM shipments WHERE id = $1 AND company_id = $2`,
      [shipmentId, companyId]
    );
    return result.rows[0] || null;
  }

  async getProfile(companyId, shipmentId) {
    const shipment = await this._assertShipment(companyId, shipmentId);
    if (!shipment) return null;
    const [profileResult, linesResult, containersResult, packagesResult, evidenceResult, documentsResult,
      vnCustomsProfileResult, vnCustomsEventsResult, vnCustomsEvidenceResult,
      euImportProfileResult, euImportLineDetailsResult, euImportEventsResult, euImportEvidenceResult,
      ics2ProfileResult, ics2EventsResult, ics2EvidenceResult, originProfileResult] = await Promise.all([
      this.database.query('SELECT * FROM shipment_export_profiles WHERE shipment_id = $1 AND company_id = $2', [shipmentId, companyId]),
      this.database.query('SELECT * FROM shipment_export_lines WHERE shipment_id = $1 AND company_id = $2 ORDER BY line_number', [shipmentId, companyId]),
      this.database.query('SELECT * FROM shipment_containers WHERE shipment_id = $1 AND company_id = $2 ORDER BY container_number', [shipmentId, companyId]),
      this.database.query(
        `SELECT p.*, c.container_number, c.seal_number, parent.package_number AS parent_package_number
         FROM shipment_packages p
         LEFT JOIN shipment_containers c ON c.id = p.container_id AND c.company_id = p.company_id AND c.shipment_id = p.shipment_id
         LEFT JOIN shipment_packages parent ON parent.id = p.parent_package_id AND parent.company_id = p.company_id AND parent.shipment_id = p.shipment_id
         WHERE p.shipment_id = $1 AND p.company_id = $2
         ORDER BY c.container_number NULLS LAST, p.sequence_no NULLS LAST, p.package_number`, [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT evidence.id, evidence.evidence_type, evidence.document_name, evidence.original_filename,
                evidence.status, evidence.valid_from, evidence.valid_to, evidence.checksum_sha256,
                evidence.file_size_bytes, evidence.mime_type, evidence.uploaded_at, evidence.locked_at,
                evidence.approved_by, evidence.approval_note,
                to_jsonb(carrier) AS carrier_metadata,
                to_jsonb(latest_reconciliation) AS carrier_reconciliation
         FROM evidence_documents evidence
         LEFT JOIN shipment_carrier_documents carrier
           ON carrier.evidence_document_id = evidence.id
          AND carrier.company_id = evidence.company_id
          AND carrier.shipment_id = evidence.shipment_id
         LEFT JOIN LATERAL (
           SELECT reconciliation.* FROM carrier_document_reconciliations reconciliation
           WHERE reconciliation.carrier_document_id = carrier.id
             AND reconciliation.company_id = carrier.company_id
             AND reconciliation.shipment_id = carrier.shipment_id
           ORDER BY reconciliation.reconciled_at DESC, reconciliation.id DESC LIMIT 1
         ) latest_reconciliation ON true
         WHERE evidence.shipment_id = $1 AND evidence.company_id = $2
           AND evidence.evidence_type = ANY($3::text[])
         ORDER BY evidence.created_at DESC`, [shipmentId, companyId, [...CARRIER_EVIDENCE_TYPES, 'origin_support']]
      ),
      this.database.query(
        `SELECT ed.*, r.status AS report_status, r.download_url,
                latest_review.id AS latest_review_id,
                latest_review.reviewer_role AS latest_review_role,
                latest_review.decision AS latest_review_decision,
                latest_review.notes AS latest_review_notes,
                latest_review.reviewed_by AS latest_reviewed_by,
                latest_review.reviewer_name_snapshot AS latest_reviewer_name,
                latest_review.reviewer_email_snapshot AS latest_reviewer_email,
                latest_review.reviewed_at AS latest_reviewed_at,
                latest_review.document_payload_sha256 AS review_payload_sha256,
                latest_review.document_file_sha256 AS review_file_sha256,
                latest_review.source_snapshot_sha256 AS review_source_snapshot_sha256
         FROM export_documents ed
         LEFT JOIN reports r ON r.id = ed.report_id
         LEFT JOIN LATERAL (
           SELECT review.* FROM export_document_reviews review
           WHERE review.export_document_id = ed.id AND review.company_id = ed.company_id
             AND review.shipment_id = ed.shipment_id
           ORDER BY review.reviewed_at DESC, review.id DESC LIMIT 1
         ) latest_review ON true
         WHERE ed.shipment_id = $1 AND ed.company_id = $2
         ORDER BY ed.document_type, ed.version DESC`, [shipmentId, companyId]
      ),
      this.database.query(
        'SELECT * FROM shipment_vn_customs_profiles WHERE shipment_id=$1 AND company_id=$2',
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT event.* FROM vn_customs_external_events event
         WHERE event.shipment_id=$1 AND event.company_id=$2
         ORDER BY event.occurred_at DESC, event.created_at DESC, event.id DESC`,
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT id, evidence_type, document_name, original_filename, status, valid_from, valid_to,
                checksum_sha256, file_size_bytes, mime_type, uploaded_at, locked_at, approved_by
         FROM evidence_documents
         WHERE shipment_id=$1 AND company_id=$2
           AND evidence_type = ANY($3::text[])
        ORDER BY created_at DESC`,
        [shipmentId, companyId, ['customs_broker_response', 'customs_authority_response', 'customs_declaration']]
      ),
      this.database.query(
        'SELECT * FROM shipment_eu_import_profiles WHERE shipment_id=$1 AND company_id=$2',
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT * FROM shipment_eu_import_line_details
         WHERE shipment_id=$1 AND company_id=$2 ORDER BY export_line_id`,
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT event.* FROM eu_import_external_events event
         WHERE event.shipment_id=$1 AND event.company_id=$2
         ORDER BY event.occurred_at DESC, event.created_at DESC, event.id DESC`,
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT id, evidence_type, document_name, original_filename, status, valid_from, valid_to,
                checksum_sha256, file_size_bytes, mime_type, uploaded_at, locked_at, approved_by
         FROM evidence_documents
         WHERE shipment_id=$1 AND company_id=$2
           AND evidence_type = ANY($3::text[])
         ORDER BY created_at DESC`,
        [shipmentId, companyId, ['eu_declarant_response', 'eu_customs_authority_response', 'eu_import_declaration']]
      ),
      this.database.query(
        'SELECT * FROM shipment_ics2_profiles WHERE shipment_id=$1 AND company_id=$2',
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT event.* FROM ics2_external_events event
         WHERE event.shipment_id=$1 AND event.company_id=$2
         ORDER BY event.occurred_at DESC, event.created_at DESC, event.id DESC`,
        [shipmentId, companyId]
      ),
      this.database.query(
        `SELECT id, evidence_type, document_name, original_filename, status, valid_from, valid_to,
                checksum_sha256, file_size_bytes, mime_type, uploaded_at, locked_at, approved_by
         FROM evidence_documents
         WHERE shipment_id=$1 AND company_id=$2
           AND evidence_type = ANY($3::text[])
         ORDER BY created_at DESC`,
        [shipmentId, companyId, ['ics2_filer_response', 'ics2_customs_response', 'ics2_ens_declaration']]
      ),
      this.database.query(
        'SELECT * FROM shipment_origin_profiles WHERE shipment_id=$1 AND company_id=$2',
        [shipmentId, companyId]
      )
    ]);
    const snapshot = {
      shipment: {
        id: shipment.id, referenceNumber: shipment.reference_number, status: shipment.status,
        originCountry: shipment.origin_country, destinationCountry: shipment.destination_country,
        totalWeightKg: numberOrNull(shipment.total_weight_kg), totalCo2e: numberOrNull(shipment.total_co2e)
      },
      profile: profileFromRow(profileResult.rows[0]),
      lines: linesResult.rows.map(lineFromRow),
      containers: containersResult.rows.map(containerFromRow),
      packages: packagesResult.rows.map(packageFromRow),
      carrierDocuments: evidenceResult.rows.map(carrierDocumentFromRow),
      vnCustomsProfile: vnCustomsProfileFromRow(vnCustomsProfileResult.rows[0]),
      vnCustomsEvents: vnCustomsEventsResult.rows.map((row) => this._formatVnCustomsEvent(row)),
      vnCustomsEvidence: vnCustomsEvidenceResult.rows.map((row) => ({
        id: row.id, type: row.evidence_type, name: row.original_filename || row.document_name,
        status: row.status, validFrom: dateOnly(row.valid_from), validTo: dateOnly(row.valid_to),
        checksumSha256: row.checksum_sha256 || null, fileSizeBytes: Number(row.file_size_bytes || 0),
        mimeType: row.mime_type || null, uploadedAt: row.uploaded_at, approvedAt: row.locked_at,
        approvedBy: row.approved_by || null
      })),
      euImportProfile: euImportProfileFromRow(euImportProfileResult.rows[0]),
      euImportLineDetails: euImportLineDetailsResult.rows.map(euImportLineDetailFromRow),
      euImportEvents: euImportEventsResult.rows.map((row) => this._formatEuImportEvent(row)),
      euImportEvidence: euImportEvidenceResult.rows.map((row) => ({
        id: row.id, type: row.evidence_type, name: row.original_filename || row.document_name,
        status: row.status, validFrom: dateOnly(row.valid_from), validTo: dateOnly(row.valid_to),
        checksumSha256: row.checksum_sha256 || null, fileSizeBytes: Number(row.file_size_bytes || 0),
        mimeType: row.mime_type || null, uploadedAt: row.uploaded_at, approvedAt: row.locked_at,
        approvedBy: row.approved_by || null
      })),
      ics2Profile: ics2ProfileFromRow(ics2ProfileResult?.rows?.[0]),
      ics2Events: (ics2EventsResult?.rows || []).map((row) => this._formatIcs2Event(row)),
      ics2Evidence: (ics2EvidenceResult?.rows || []).map((row) => ({
        id: row.id, type: row.evidence_type, name: row.original_filename || row.document_name,
        status: row.status, validFrom: dateOnly(row.valid_from), validTo: dateOnly(row.valid_to),
        checksumSha256: row.checksum_sha256 || null, fileSizeBytes: Number(row.file_size_bytes || 0),
        mimeType: row.mime_type || null, uploadedAt: row.uploaded_at, approvedAt: row.locked_at,
        approvedBy: row.approved_by || null
      })),
      originProfile: originProfileFromRow(originProfileResult?.rows?.[0]),
      documents: documentsResult.rows.map((row) => this._formatDocument(row))
    };
    snapshot.documents = snapshot.documents.map((document) => {
      const currentSnapshotHash = documentSourceSnapshotSha256(snapshot, document.type);
      if (!document.latestReview || document.sourceSnapshotSha256 === currentSnapshotHash) return document;
      return {
        ...document,
        readyToIssue: false,
        latestReview: { ...document.latestReview, decision: 'stale', stale: true }
      };
    });
    return snapshot;
  }

  async upsertProfile(companyId, shipmentId, userId, input = {}) {
    const shipment = await this._assertShipment(companyId, shipmentId);
    if (!shipment) return null;
    const value = (camel, snake = camel) => input[camel] ?? input[snake] ?? null;
    const result = await this.database.query(
      `INSERT INTO shipment_export_profiles (
         company_id, shipment_id, target_market, invoice_number, invoice_date, invoice_issue_place,
         packing_list_number, packing_list_date, po_contract_id,
         incoterm_code, incoterm_location, incoterm_version, currency, payment_terms,
         exporter, importer, consignee, notify_party, exporter_tax_id, importer_eori, importer_vat_id,
         port_of_loading, port_of_discharge, place_of_delivery, vessel_name, voyage_number, carrier_name,
         bill_of_lading_no, container_no, seal_no, customs_declaration_no, freight_amount,
         insurance_amount, discount_amount, surcharge_amount, customs_value_amount, customs_value_basis, transport_mode,
         preferential_origin_claim, metadata, created_by, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,
                 $19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40::jsonb,$41,$41)
       ON CONFLICT (shipment_id) DO UPDATE SET
         target_market=EXCLUDED.target_market, invoice_number=EXCLUDED.invoice_number,
         invoice_date=EXCLUDED.invoice_date, invoice_issue_place=EXCLUDED.invoice_issue_place,
         packing_list_number=EXCLUDED.packing_list_number, packing_list_date=EXCLUDED.packing_list_date,
         po_contract_id=EXCLUDED.po_contract_id,
         incoterm_code=EXCLUDED.incoterm_code, incoterm_location=EXCLUDED.incoterm_location,
         incoterm_version=EXCLUDED.incoterm_version, currency=EXCLUDED.currency,
         payment_terms=EXCLUDED.payment_terms, exporter=EXCLUDED.exporter, importer=EXCLUDED.importer,
         consignee=EXCLUDED.consignee, notify_party=EXCLUDED.notify_party,
         exporter_tax_id=EXCLUDED.exporter_tax_id, importer_eori=EXCLUDED.importer_eori,
         importer_vat_id=EXCLUDED.importer_vat_id,
         port_of_loading=EXCLUDED.port_of_loading, port_of_discharge=EXCLUDED.port_of_discharge,
         place_of_delivery=EXCLUDED.place_of_delivery, vessel_name=EXCLUDED.vessel_name,
         voyage_number=EXCLUDED.voyage_number, carrier_name=EXCLUDED.carrier_name,
         bill_of_lading_no=EXCLUDED.bill_of_lading_no,
         container_no=EXCLUDED.container_no, seal_no=EXCLUDED.seal_no,
         customs_declaration_no=EXCLUDED.customs_declaration_no, freight_amount=EXCLUDED.freight_amount,
         insurance_amount=EXCLUDED.insurance_amount, discount_amount=EXCLUDED.discount_amount,
         surcharge_amount=EXCLUDED.surcharge_amount, customs_value_amount=EXCLUDED.customs_value_amount,
         customs_value_basis=EXCLUDED.customs_value_basis, transport_mode=EXCLUDED.transport_mode,
         preferential_origin_claim=EXCLUDED.preferential_origin_claim, metadata=EXCLUDED.metadata,
         updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [
        companyId, shipmentId, text(value('targetMarket', 'target_market')) || 'EU',
        text(value('invoiceNumber', 'invoice_number')) || null, text(value('invoiceDate', 'invoice_date')) || null,
        text(value('invoiceIssuePlace', 'invoice_issue_place')) || null,
        text(value('packingListNumber', 'packing_list_number')) || null,
        text(value('packingListDate', 'packing_list_date')) || null,
        text(value('poContractId', 'po_contract_id')) || null, text(value('incotermCode', 'incoterm_code')).toUpperCase() || null,
        text(value('incotermLocation', 'incoterm_location')) || null,
        text(value('incotermVersion', 'incoterm_version')) || 'Incoterms 2020',
        text(value('currency')).toUpperCase() || null, text(value('paymentTerms', 'payment_terms')) || null,
        JSON.stringify(object(value('exporter'))), JSON.stringify(object(value('importer'))),
        JSON.stringify(object(value('consignee'))), JSON.stringify(object(value('notifyParty', 'notify_party'))),
        text(value('exporterTaxId', 'exporter_tax_id')) || null, text(value('importerEori', 'importer_eori')) || null,
        text(value('importerVatId', 'importer_vat_id')) || null,
        text(value('portOfLoading', 'port_of_loading')) || null, text(value('portOfDischarge', 'port_of_discharge')) || null,
        text(value('placeOfDelivery', 'place_of_delivery')) || null, text(value('vesselName', 'vessel_name')) || null,
        text(value('voyageNumber', 'voyage_number')) || null, text(value('carrierName', 'carrier_name')) || null,
        text(value('billOfLadingNo', 'bill_of_lading_no')) || null,
        text(value('containerNo', 'container_no')) || null, text(value('sealNo', 'seal_no')) || null,
        text(value('customsDeclarationNo', 'customs_declaration_no')) || null,
        numberOrNull(value('freightAmount', 'freight_amount')), numberOrNull(value('insuranceAmount', 'insurance_amount')),
        numberOrNull(value('discountAmount', 'discount_amount')), numberOrNull(value('surchargeAmount', 'surcharge_amount')),
        numberOrNull(value('customsValueAmount', 'customs_value_amount')),
        text(value('customsValueBasis', 'customs_value_basis')) || null,
        text(value('transportMode', 'transport_mode')) || null,
        value('preferentialOriginClaim', 'preferential_origin_claim') === true,
        JSON.stringify(object(value('metadata'))), userId
      ]
    );
    return profileFromRow(result.rows[0]);
  }

  async syncLinesFromShipment(companyId, shipmentId) {
    const shipment = await this._assertShipment(companyId, shipmentId);
    if (!shipment) return null;
    await this.database.query(
      `UPDATE shipment_export_lines line SET
         embedded_co2e_kg = shipment_product.allocated_co2e,
         carbon_snapshot_id = snapshot.id,
         carbon_snapshot_version = snapshot.version,
         carbon_engine_version = snapshot.engine_version,
         carbon_methodology_version = snapshot.methodology_version,
         carbon_factor_registry_version = snapshot.factor_registry_version,
         carbon_gwp_basis = snapshot.gwp_basis,
         carbon_boundary = COALESCE(
           snapshot.payload #>> '{carbonResults,methodology,boundaryType}',
           (snapshot.payload #> '{carbonResults,boundary}')::text
         ),
         carbon_canonical_input_hash = snapshot.canonical_input_hash,
         carbon_factor_snapshot = COALESCE(snapshot.factor_snapshot, '[]'::jsonb),
         carbon_allocation_method = 'shipment_products.allocated_co2e',
         updated_at = now()
       FROM shipment_products shipment_product
       LEFT JOIN LATERAL (
         SELECT assessment.* FROM product_assessment_snapshots assessment
         WHERE assessment.product_id = shipment_product.product_id
           AND assessment.company_id = $2
           AND assessment.is_legacy = false
         ORDER BY assessment.version DESC LIMIT 1
       ) snapshot ON true
       WHERE line.shipment_id = $1 AND line.company_id = $2
         AND shipment_product.shipment_id = line.shipment_id
         AND shipment_product.product_id = line.source_product_id`,
      [shipmentId, companyId]
    );
    await this.database.query(
      `INSERT INTO shipment_export_lines (
         company_id, shipment_id, source_product_id, line_number, sku, goods_description,
         hs_code, origin_country, quantity, unit, net_weight_kg, gross_weight_kg, embedded_co2e_kg,
         style_code, size_label, color_label, lot_number,
         carbon_snapshot_id, carbon_snapshot_version, carbon_engine_version, carbon_methodology_version,
         carbon_factor_registry_version, carbon_gwp_basis, carbon_boundary, carbon_canonical_input_hash,
         carbon_factor_snapshot, carbon_allocation_method
       )
       SELECT $2, sp.shipment_id, p.id,
              ROW_NUMBER() OVER (ORDER BY sp.created_at, sp.id)::integer,
              p.sku, p.name,
              COALESCE(NULLIF(ps.payload->>'hsCode',''), NULLIF(ps.payload->>'hs_code',''), ''),
              COALESCE(NULLIF(ps.payload->>'originCountry',''), NULLIF(ps.payload->>'origin_country',''), s.origin_country),
              sp.quantity, 'pcs', sp.weight_kg, sp.weight_kg, sp.allocated_co2e,
              COALESCE(NULLIF(ps.payload->>'styleCode',''), NULLIF(ps.payload->>'style_code','')),
              COALESCE(NULLIF(ps.payload->>'size',''), NULLIF(ps.payload->>'sizeLabel','')),
              COALESCE(NULLIF(ps.payload->>'color',''), NULLIF(ps.payload->>'colorLabel','')),
              COALESCE(NULLIF(ps.payload->>'lotNumber',''), NULLIF(ps.payload->>'batchNumber','')),
              ps.id, ps.version, ps.engine_version, ps.methodology_version, ps.factor_registry_version,
              ps.gwp_basis,
              COALESCE(ps.payload #>> '{carbonResults,methodology,boundaryType}',
                       (ps.payload #> '{carbonResults,boundary}')::text),
              ps.canonical_input_hash, COALESCE(ps.factor_snapshot, '[]'::jsonb),
              'shipment_products.allocated_co2e'
       FROM shipment_products sp
       JOIN shipments s ON s.id = sp.shipment_id AND s.company_id = $2
       JOIN products p ON p.id = sp.product_id AND p.company_id = $2
       LEFT JOIN LATERAL (
         SELECT assessment.* FROM product_assessment_snapshots assessment
         WHERE assessment.product_id = p.id AND assessment.company_id = $2 AND assessment.is_legacy = false
         ORDER BY assessment.version DESC LIMIT 1
       ) ps ON true
       WHERE sp.shipment_id = $1
       ON CONFLICT (shipment_id, line_number) DO NOTHING`,
      [shipmentId, companyId]
    );
    const result = await this.database.query(
      'SELECT * FROM shipment_export_lines WHERE shipment_id=$1 AND company_id=$2 ORDER BY line_number',
      [shipmentId, companyId]
    );
    return result.rows.map(lineFromRow);
  }

  async createLine(companyId, shipmentId, input, userId = null) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const hsCodeSource = text(input.hsCodeSource || input.hs_code_source);
    const hsCodeRuleset = text(input.hsCodeRuleset || input.hs_code_ruleset);
    const hsCodeEffectiveDate = dateOnly(input.hsCodeEffectiveDate || input.hs_code_effective_date);
    const hsCodeConfirmed = Boolean(userId)
      && (input.hsCodeConfirmed === true || input.hs_code_confirmed === true)
      && Boolean(hsCodeSource && hsCodeRuleset && hsCodeEffectiveDate);
    const result = await this.database.query(
      `INSERT INTO shipment_export_lines (
        company_id, shipment_id, source_product_id, line_number, sku, goods_description, hs_code,
        origin_country, quantity, unit, unit_price, currency, net_weight_kg, gross_weight_kg,
        embedded_co2e_kg, style_code, size_label, color_label, lot_number,
        hs_code_source, hs_code_ruleset, hs_code_effective_date,
        hs_code_confirmed, hs_code_confirmed_by, hs_code_confirmed_at, package_refs, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27::jsonb)
       RETURNING *`,
      [companyId, shipmentId, input.sourceProductId || input.source_product_id || null,
        Number(input.lineNumber || input.line_number), text(input.sku), text(input.goodsDescription || input.goods_description),
        normalizeHsCode(input.hsCode || input.hs_code), text(input.originCountry || input.origin_country),
        numberOrNull(input.quantity), text(input.unit) || 'pcs', numberOrNull(input.unitPrice ?? input.unit_price),
        text(input.currency).toUpperCase() || null, numberOrNull(input.netWeightKg || input.net_weight_kg),
        numberOrNull(input.grossWeightKg || input.gross_weight_kg), numberOrNull(input.embeddedCo2eKg || input.embedded_co2e_kg),
        text(input.styleCode || input.style_code) || null, text(input.sizeLabel || input.size_label) || null,
        text(input.colorLabel || input.color_label) || null, text(input.lotNumber || input.lot_number) || null,
        hsCodeSource || null, hsCodeRuleset || null, hsCodeEffectiveDate,
        hsCodeConfirmed,
        hsCodeConfirmed ? userId : null,
        hsCodeConfirmed ? new Date() : null,
        JSON.stringify(Array.isArray(input.packageRefs) ? input.packageRefs : []), JSON.stringify(object(input.metadata))]
    );
    return lineFromRow(result.rows[0]);
  }

  async updateLine(companyId, shipmentId, lineId, input, userId = null) {
    if (!UUID_REGEX.test(String(lineId || ''))) return null;
    const current = await this.database.query(
      'SELECT * FROM shipment_export_lines WHERE id=$1 AND shipment_id=$2 AND company_id=$3', [lineId, shipmentId, companyId]
    );
    if (!current.rows[0]) return null;
    const merged = { ...lineFromRow(current.rows[0]), ...input };
    const normalizedHsCode = normalizeHsCode(merged.hsCode);
    const hsCodeSource = text(merged.hsCodeSource);
    const hsCodeRuleset = text(merged.hsCodeRuleset);
    const hsCodeEffectiveDate = dateOnly(merged.hsCodeEffectiveDate);
    const hsCodeChanged = normalizedHsCode !== normalizeHsCode(current.rows[0].hs_code)
      || hsCodeSource !== text(current.rows[0].hs_code_source)
      || hsCodeRuleset !== text(current.rows[0].hs_code_ruleset)
      || hsCodeEffectiveDate !== dateOnly(current.rows[0].hs_code_effective_date);
    const carbonChanged = numberOrNull(merged.embeddedCo2eKg) !== numberOrNull(current.rows[0].embedded_co2e_kg);
    // A classification change always invalidates the prior approval. A second explicit save is
    // required so the audit identity/time can never describe a different HS/CN code.
    const hsCodeConfirmed = Boolean(userId) && !hsCodeChanged && merged.hsCodeConfirmed === true
      && Boolean(hsCodeSource && hsCodeRuleset && hsCodeEffectiveDate);
    const result = await this.database.query(
      `UPDATE shipment_export_lines SET line_number=$1, sku=$2, goods_description=$3, hs_code=$4,
         origin_country=$5, quantity=$6, unit=$7, unit_price=$8, currency=$9, net_weight_kg=$10,
         gross_weight_kg=$11, embedded_co2e_kg=$12, style_code=$13, size_label=$14, color_label=$15,
         lot_number=$16, hs_code_source=$17, hs_code_ruleset=$18, hs_code_effective_date=$19,
         hs_code_confirmed=$20,
         hs_code_confirmed_by=CASE WHEN $20 THEN COALESCE($21, hs_code_confirmed_by) ELSE NULL END,
         hs_code_confirmed_at=CASE WHEN $20 THEN COALESCE(hs_code_confirmed_at, now()) ELSE NULL END,
         carbon_snapshot_id=CASE WHEN $22 THEN NULL ELSE carbon_snapshot_id END,
         carbon_snapshot_version=CASE WHEN $22 THEN NULL ELSE carbon_snapshot_version END,
         carbon_engine_version=CASE WHEN $22 THEN NULL ELSE carbon_engine_version END,
         carbon_methodology_version=CASE WHEN $22 THEN NULL ELSE carbon_methodology_version END,
         carbon_factor_registry_version=CASE WHEN $22 THEN NULL ELSE carbon_factor_registry_version END,
         carbon_gwp_basis=CASE WHEN $22 THEN NULL ELSE carbon_gwp_basis END,
         carbon_boundary=CASE WHEN $22 THEN NULL ELSE carbon_boundary END,
         carbon_canonical_input_hash=CASE WHEN $22 THEN NULL ELSE carbon_canonical_input_hash END,
         carbon_factor_snapshot=CASE WHEN $22 THEN '[]'::jsonb ELSE carbon_factor_snapshot END,
         carbon_allocation_method=CASE WHEN $22 THEN NULL ELSE carbon_allocation_method END,
         package_refs=$23::jsonb, metadata=$24::jsonb, updated_at=now()
       WHERE id=$25 AND shipment_id=$26 AND company_id=$27 RETURNING *`,
      [merged.lineNumber, text(merged.sku), text(merged.goodsDescription), normalizedHsCode,
        text(merged.originCountry), numberOrNull(merged.quantity), text(merged.unit), numberOrNull(merged.unitPrice),
        text(merged.currency).toUpperCase() || null, numberOrNull(merged.netWeightKg), numberOrNull(merged.grossWeightKg),
        numberOrNull(merged.embeddedCo2eKg), text(merged.styleCode) || null, text(merged.sizeLabel) || null,
        text(merged.colorLabel) || null, text(merged.lotNumber) || null,
        hsCodeSource || null, hsCodeRuleset || null, hsCodeEffectiveDate, hsCodeConfirmed,
        userId, carbonChanged, JSON.stringify(merged.packageRefs || []), JSON.stringify(merged.metadata || {}),
        lineId, shipmentId, companyId]
    );
    return lineFromRow(result.rows[0]);
  }

  async deleteLine(companyId, shipmentId, lineId) {
    if (!UUID_REGEX.test(String(lineId || ''))) return false;
    const result = await this.database.query(
      'DELETE FROM shipment_export_lines WHERE id=$1 AND shipment_id=$2 AND company_id=$3 RETURNING id',
      [lineId, shipmentId, companyId]
    );
    return Boolean(result.rows[0]);
  }

  async createContainer(companyId, shipmentId, input) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `INSERT INTO shipment_containers (company_id, shipment_id, container_number, seal_number,
         equipment_type, marks_and_numbers, tare_weight_kg, max_gross_weight_kg, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING *`,
      [companyId, shipmentId, text(input.containerNumber || input.container_number),
        text(input.sealNumber || input.seal_number), text(input.equipmentType || input.equipment_type),
        text(input.marksAndNumbers || input.marks_and_numbers) || null,
        numberOrNull(input.tareWeightKg ?? input.tare_weight_kg),
        numberOrNull(input.maxGrossWeightKg ?? input.max_gross_weight_kg),
        JSON.stringify(object(input.metadata))]
    );
    return containerFromRow(result.rows[0]);
  }

  async updateContainer(companyId, shipmentId, containerId, input) {
    if (!UUID_REGEX.test(String(containerId || ''))) return null;
    const current = await this.database.query(
      'SELECT * FROM shipment_containers WHERE id=$1 AND shipment_id=$2 AND company_id=$3',
      [containerId, shipmentId, companyId]
    );
    if (!current.rows[0]) return null;
    const merged = { ...containerFromRow(current.rows[0]), ...input };
    const result = await this.database.query(
      `UPDATE shipment_containers SET container_number=$1, seal_number=$2, equipment_type=$3,
         marks_and_numbers=$4, tare_weight_kg=$5, max_gross_weight_kg=$6, metadata=$7::jsonb,
         updated_at=now() WHERE id=$8 AND shipment_id=$9 AND company_id=$10 RETURNING *`,
      [text(merged.containerNumber), text(merged.sealNumber), text(merged.equipmentType),
        text(merged.marksAndNumbers) || null, numberOrNull(merged.tareWeightKg),
        numberOrNull(merged.maxGrossWeightKg), JSON.stringify(object(merged.metadata)),
        containerId, shipmentId, companyId]
    );
    return containerFromRow(result.rows[0]);
  }

  async deleteContainer(companyId, shipmentId, containerId) {
    if (!UUID_REGEX.test(String(containerId || ''))) return false;
    const result = await this.database.query(
      'DELETE FROM shipment_containers WHERE id=$1 AND shipment_id=$2 AND company_id=$3 RETURNING id',
      [containerId, shipmentId, companyId]
    );
    return Boolean(result.rows[0]);
  }

  async createPackage(companyId, shipmentId, input) {
    if (!(await this._assertShipment(companyId, shipmentId))) return null;
    const result = await this.database.query(
      `INSERT INTO shipment_packages (company_id, shipment_id, package_number, package_type,
         marks_and_numbers, quantity, net_weight_kg, gross_weight_kg, length_cm, width_cm, height_cm, contents,
         container_id, parent_package_id, sequence_no, weight_measurement_basis, dimension_measurement_basis)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17) RETURNING *`,
      [companyId, shipmentId, text(input.packageNumber || input.package_number), text(input.packageType || input.package_type),
        text(input.marksAndNumbers || input.marks_and_numbers) || null, Number(input.quantity ?? 1),
        numberOrNull(input.netWeightKg || input.net_weight_kg), numberOrNull(input.grossWeightKg || input.gross_weight_kg),
        numberOrNull(input.lengthCm || input.length_cm), numberOrNull(input.widthCm || input.width_cm),
        numberOrNull(input.heightCm || input.height_cm), JSON.stringify(Array.isArray(input.contents) ? input.contents : []),
        input.containerId || input.container_id || null, input.parentPackageId || input.parent_package_id || null,
        numberOrNull(input.sequenceNo ?? input.sequence_no),
        measurementBasis(input.weightMeasurementBasis || input.weight_measurement_basis),
        measurementBasis(input.dimensionMeasurementBasis || input.dimension_measurement_basis)]
    );
    return this.getPackage(companyId, shipmentId, result.rows[0].id);
  }

  async getPackage(companyId, shipmentId, packageId) {
    const result = await this.database.query(
      `SELECT p.*, c.container_number, c.seal_number, parent.package_number AS parent_package_number
       FROM shipment_packages p
       LEFT JOIN shipment_containers c ON c.id=p.container_id AND c.company_id=p.company_id AND c.shipment_id=p.shipment_id
       LEFT JOIN shipment_packages parent ON parent.id=p.parent_package_id AND parent.company_id=p.company_id AND parent.shipment_id=p.shipment_id
       WHERE p.id=$1 AND p.shipment_id=$2 AND p.company_id=$3`, [packageId, shipmentId, companyId]
    );
    return result.rows[0] ? packageFromRow(result.rows[0]) : null;
  }

  async updatePackage(companyId, shipmentId, packageId, input) {
    if (!UUID_REGEX.test(String(packageId || ''))) return null;
    const current = await this.database.query(
      'SELECT * FROM shipment_packages WHERE id=$1 AND shipment_id=$2 AND company_id=$3', [packageId, shipmentId, companyId]
    );
    if (!current.rows[0]) return null;
    const merged = { ...packageFromRow(current.rows[0]), ...input };
    const result = await this.database.query(
      `UPDATE shipment_packages SET package_number=$1, package_type=$2, marks_and_numbers=$3,
         quantity=$4, net_weight_kg=$5, gross_weight_kg=$6, length_cm=$7, width_cm=$8, height_cm=$9,
         contents=$10::jsonb, container_id=$11, parent_package_id=$12, sequence_no=$13,
         weight_measurement_basis=$14, dimension_measurement_basis=$15,
         updated_at=now() WHERE id=$16 AND shipment_id=$17 AND company_id=$18 RETURNING *`,
      [text(merged.packageNumber), text(merged.packageType), text(merged.marksAndNumbers) || null,
        Number(merged.quantity || 1), numberOrNull(merged.netWeightKg), numberOrNull(merged.grossWeightKg),
        numberOrNull(merged.lengthCm), numberOrNull(merged.widthCm), numberOrNull(merged.heightCm),
        JSON.stringify(merged.contents || []), merged.containerId || null, merged.parentPackageId || null,
        numberOrNull(merged.sequenceNo), measurementBasis(merged.weightMeasurementBasis),
        measurementBasis(merged.dimensionMeasurementBasis), packageId, shipmentId, companyId]
    );
    return result.rows[0] ? this.getPackage(companyId, shipmentId, packageId) : null;
  }

  async deletePackage(companyId, shipmentId, packageId) {
    if (!UUID_REGEX.test(String(packageId || ''))) return false;
    const result = await this.database.query(
      'DELETE FROM shipment_packages WHERE id=$1 AND shipment_id=$2 AND company_id=$3 RETURNING id',
      [packageId, shipmentId, companyId]
    );
    return Boolean(result.rows[0]);
  }

  _validateSnapshot(snapshot) {
    const profile = snapshot.profile || {};
    const lines = snapshot.lines || [];
    const packages = snapshot.packages || [];
    const containers = snapshot.containers || [];
    const leafPackages = packages.filter((pkg) => text(pkg.packageType).toLowerCase() !== 'pallet');
    const carriers = snapshot.carrierDocuments || [];
    const results = [];
    const need = (type, code, value, pathName, label) => results.push(requirement(
      type, code, text(value) ? 'ready' : 'missing', pathName, text(value) ? null : `${label} is required.`
    ));
    const party = (type, key, value) => {
      need(type, `${key}_name`, value?.name, `profile.${key}.name`, `${key} name`);
      need(type, `${key}_address`, value?.address, `profile.${key}.address`, `${key} address`);
      need(type, `${key}_country`, value?.country, `profile.${key}.country`, `${key} country`);
      if (text(value?.country)) {
        const validCountry = /^[A-Z]{2}$/.test(text(value.country).toUpperCase());
        results.push(requirement(type, `${key}_country_format`, validCountry ? 'ready' : 'invalid', `profile.${key}.country`, validCountry ? null : `${key} country must be a 2-letter ISO code.`));
      }
    };
    ['commercial_invoice', 'packing_list'].forEach((type) => {
      party(type, 'exporter', profile.exporter);
      party(type, type === 'commercial_invoice' ? 'importer' : 'consignee', type === 'commercial_invoice' ? profile.importer : profile.consignee);
      need(type, 'po_contract_id', profile.poContractId, 'profile.poContractId', 'PO/contract ID');
      need(type, 'incoterm', profile.incotermCode, 'profile.incotermCode', 'Incoterm');
      need(type, 'incoterm_location', profile.incotermLocation, 'profile.incotermLocation', 'Incoterm location');
    });
    need('commercial_invoice', 'invoice_number', profile.invoiceNumber, 'profile.invoiceNumber', 'Invoice number');
    need('commercial_invoice', 'invoice_date', profile.invoiceDate, 'profile.invoiceDate', 'Invoice date');
    if (profile.invoiceDate) results.push(requirement('commercial_invoice', 'invoice_date_format', isIsoDate(profile.invoiceDate) ? 'ready' : 'invalid', 'profile.invoiceDate', isIsoDate(profile.invoiceDate) ? null : 'Invoice date must be a valid YYYY-MM-DD date.'));
    need('commercial_invoice', 'invoice_issue_place', profile.invoiceIssuePlace, 'profile.invoiceIssuePlace', 'Invoice issue place');
    need('commercial_invoice', 'exporter_contact', profile.exporter?.contact, 'profile.exporter.contact', 'Exporter contact');
    need('commercial_invoice', 'importer_contact', profile.importer?.contact, 'profile.importer.contact', 'Importer contact');
    need('commercial_invoice', 'currency', profile.currency, 'profile.currency', 'Currency');
    if (text(profile.currency)) {
      const validCurrency = /^[A-Z]{3}$/.test(text(profile.currency).toUpperCase());
      results.push(requirement('commercial_invoice', 'currency_format', validCurrency ? 'ready' : 'invalid', 'profile.currency', validCurrency ? null : 'Currency must be a 3-letter ISO 4217 code.'));
    }
    need('commercial_invoice', 'payment_terms', profile.paymentTerms, 'profile.paymentTerms', 'Payment terms');
    need('commercial_invoice', 'exporter_tax_id', profile.exporterTaxId, 'profile.exporterTaxId', 'Exporter tax ID');
    const destinationCountry = text(snapshot.shipment?.destinationCountry).toUpperCase();
    const euImport = text(profile.targetMarket).toUpperCase() === 'EU' || EU_COUNTRY_CODES.has(destinationCountry);
    if (euImport) {
      need('commercial_invoice', 'importer_eori', profile.importerEori, 'profile.importerEori', 'Importer/declarant EORI for the EU destination');
    }
    if (text(profile.importerEori)) {
      const validEori = /^[A-Z]{2}[A-Z0-9]{1,15}$/i.test(text(profile.importerEori));
      results.push(requirement('commercial_invoice', 'importer_eori_format', validEori ? 'ready' : 'invalid', 'profile.importerEori', validEori ? null : 'Importer EORI must start with a 2-letter country code followed by up to 15 letters/digits.'));
    }
    const vatRequired = profile.metadata?.buyerInstructionRequiresVat === true;
    if (vatRequired) {
      need('commercial_invoice', 'importer_vat_id', profile.importerVatId, 'profile.importerVatId', 'Importer VAT ID required by buyer instruction');
    }
    if (text(profile.importerVatId)) {
      const validVat = /^[A-Z]{2}[A-Z0-9]{2,14}$/i.test(text(profile.importerVatId));
      results.push(requirement('commercial_invoice', 'importer_vat_id_format', validVat ? 'ready' : 'invalid', 'profile.importerVatId', validVat ? null : 'Importer VAT ID must start with a 2-letter country code followed by letters/digits.'));
    }
    if (profile.metadata?.consigneeRequired === true) party('commercial_invoice', 'consignee', profile.consignee);
    need('commercial_invoice', 'transport_mode', profile.transportMode, 'profile.transportMode', 'Transport mode');
    need('commercial_invoice', 'port_of_loading', profile.portOfLoading, 'profile.portOfLoading', 'Port/place of loading');
    need('commercial_invoice', 'port_of_discharge', profile.portOfDischarge, 'profile.portOfDischarge', 'Port/place of discharge');
    need('packing_list', 'packing_list_number', profile.packingListNumber, 'profile.packingListNumber', 'Packing list number');
    need('packing_list', 'packing_list_date', profile.packingListDate, 'profile.packingListDate', 'Packing list date');
    if (profile.packingListDate) results.push(requirement('packing_list', 'packing_list_date_format', isIsoDate(profile.packingListDate) ? 'ready' : 'invalid', 'profile.packingListDate', isIsoDate(profile.packingListDate) ? null : 'Packing list date must be a valid YYYY-MM-DD date.'));
    need('packing_list', 'transport_mode', profile.transportMode, 'profile.transportMode', 'Transport mode');
    need('packing_list', 'carrier_name', profile.carrierName, 'profile.carrierName', 'Carrier/transport company');
    const incoterm = text(profile.incotermCode).toUpperCase();
    if (incoterm) {
      ['commercial_invoice', 'packing_list'].forEach((type) => results.push(requirement(type, 'incoterm_format', INCOTERMS_2020.has(incoterm) ? 'ready' : 'invalid', 'profile.incotermCode', INCOTERMS_2020.has(incoterm) ? null : 'Incoterm must be one of the 11 Incoterms 2020 codes.')));
    }
    const transportMode = text(profile.transportMode).toLowerCase();
    if (transportMode) {
      ['commercial_invoice', 'packing_list'].forEach((type) => results.push(requirement(type, 'transport_mode_format', TRANSPORT_MODES.has(transportMode) ? 'ready' : 'invalid', 'profile.transportMode', TRANSPORT_MODES.has(transportMode) ? null : 'Transport mode is not supported.')));
    }
    ['freightAmount', 'insuranceAmount', 'discountAmount', 'surchargeAmount'].forEach((field) => {
      if (profile[field] === null || profile[field] === undefined || profile[field] === '') return;
      const valid = Number.isFinite(Number(profile[field])) && Number(profile[field]) >= 0;
      results.push(requirement('commercial_invoice', `${field}_nonnegative`, valid ? 'ready' : 'invalid', `profile.${field}`, valid ? null : `${field} must be a non-negative number.`));
    });
    if (['CFR', 'CIF', 'CPT', 'CIP'].includes(incoterm)) {
      const validFreight = profile.freightAmount !== null && Number(profile.freightAmount) >= 0;
      results.push(requirement('commercial_invoice', 'freight_amount', validFreight ? 'ready' : 'missing', 'profile.freightAmount', validFreight ? null : `Freight amount is required for ${incoterm}.`));
    }
    if (['CIF', 'CIP'].includes(incoterm)) {
      const validInsurance = profile.insuranceAmount !== null && Number(profile.insuranceAmount) >= 0;
      results.push(requirement('commercial_invoice', 'insurance_amount', validInsurance ? 'ready' : 'missing', 'profile.insuranceAmount', validInsurance ? null : `Insurance amount is required for ${incoterm}.`));
    }
    results.push(requirement('commercial_invoice', 'lines', lines.length ? 'ready' : 'missing', 'lines', lines.length ? null : 'At least one export line is required.'));
    lines.forEach((line, index) => {
      const prefix = `lines[${index}]`;
      [['goods_description', line.goodsDescription], ['hs_code', line.hsCode], ['origin_country', line.originCountry],
        ['quantity', line.quantity], ['unit', line.unit], ['unit_price', line.unitPrice]].forEach(([key, value]) => {
        const valid = value !== null && value !== undefined && String(value).trim() !== ''
          && (key !== 'unit_price' || Number(value) >= 0)
          && (key !== 'quantity' || Number(value) > 0);
        results.push(requirement('commercial_invoice', `line_${index + 1}_${key}`, valid ? 'ready' : 'missing', `${prefix}.${key}`, valid ? null : `${key} is required for line ${index + 1}.`));
      });
      const normalizedHs = normalizeHsCode(line.hsCode);
      const validHs = normalizedHs.length >= 6 && normalizedHs.length <= 10;
      results.push(requirement('commercial_invoice', `line_${index + 1}_hs_code_format`, validHs ? 'ready' : 'invalid', `${prefix}.hsCode`, validHs ? null : `HS/CN code for line ${index + 1} must contain 6 to 10 digits.`));
      need('commercial_invoice', `line_${index + 1}_hs_code_source`, line.hsCodeSource, `${prefix}.hsCodeSource`, `HS/CN source for line ${index + 1}`);
      need('commercial_invoice', `line_${index + 1}_hs_code_ruleset`, line.hsCodeRuleset, `${prefix}.hsCodeRuleset`, `HS/CN ruleset/version for line ${index + 1}`);
      need('commercial_invoice', `line_${index + 1}_hs_code_effective_date`, line.hsCodeEffectiveDate, `${prefix}.hsCodeEffectiveDate`, `HS/CN effective date for line ${index + 1}`);
      if (line.hsCodeEffectiveDate) results.push(requirement('commercial_invoice', `line_${index + 1}_hs_code_effective_date_format`, isIsoDate(line.hsCodeEffectiveDate) ? 'ready' : 'invalid', `${prefix}.hsCodeEffectiveDate`, isIsoDate(line.hsCodeEffectiveDate) ? null : `HS/CN effective date for line ${index + 1} must be a valid YYYY-MM-DD date.`));
      results.push(requirement('commercial_invoice', `line_${index + 1}_hs_code_confirmed`, line.hsCodeConfirmed ? 'ready' : 'missing', `${prefix}.hsCodeConfirmed`, line.hsCodeConfirmed ? null : `HS/CN code requires explicit confirmation for line ${index + 1}.`));
    });
    results.push(requirement('packing_list', 'lines', lines.length ? 'ready' : 'missing', 'lines', lines.length ? null : 'At least one goods line is required.'));
    lines.forEach((line, index) => {
      [['quantity', line.quantity], ['net_weight_kg', line.netWeightKg], ['gross_weight_kg', line.grossWeightKg]].forEach(([key, value]) => {
        const valid = value !== null && value !== undefined && Number(value) > 0;
        results.push(requirement('packing_list', `line_${index + 1}_${key}`, valid ? 'ready' : 'missing', `lines[${index}].${key}`, valid ? null : `${key} is required for packing line ${index + 1}.`));
      });
    });
    results.push(requirement('packing_list', 'containers', containers.length ? 'ready' : 'missing', 'containers', containers.length ? null : 'At least one container/load unit is required.'));
    containers.forEach((container, index) => {
      [['container_number', container.containerNumber], ['seal_number', container.sealNumber], ['equipment_type', container.equipmentType]]
        .forEach(([key, value]) => results.push(requirement(
          'packing_list', `container_${index + 1}_${key}`, text(value) ? 'ready' : 'missing',
          `containers[${index}].${key}`, text(value) ? null : `${key} is required for container ${index + 1}.`
        )));
      const hasPallet = packages.some((pkg) => pkg.containerId === container.id && text(pkg.packageType).toLowerCase() === 'pallet');
      results.push(requirement('packing_list', `container_${index + 1}_pallet`, hasPallet ? 'ready' : 'missing',
        `containers[${index}]`, hasPallet ? null : `Container ${container.containerNumber || index + 1} requires at least one pallet.`));
      if (container.maxGrossWeightKg !== null && container.maxGrossWeightKg !== undefined && container.maxGrossWeightKg !== '') {
        const cargoGross = leafPackages.filter((pkg) => pkg.containerId === container.id)
          .reduce((sum, pkg) => sum + packageGrossTotal(pkg), 0);
        const loadedGross = cargoGross + Number(container.tareWeightKg || 0);
        const withinLimit = loadedGross <= Number(container.maxGrossWeightKg);
        results.push(requirement('packing_list', `container_${index + 1}_max_gross`, withinLimit ? 'ready' : 'invalid',
          `containers[${index}].maxGrossWeightKg`, withinLimit ? null : `Container ${container.containerNumber || index + 1} loaded gross weight (${loadedGross} kg) exceeds its maximum (${container.maxGrossWeightKg} kg).`));
      }
    });
    results.push(requirement('packing_list', 'packages', leafPackages.length ? 'ready' : 'missing', 'packages', leafPackages.length ? null : 'At least one carton/package is required.'));
    packages.forEach((pkg, index) => {
      [['package_number', pkg.packageNumber], ['package_type', pkg.packageType], ['marks_and_numbers', pkg.marksAndNumbers],
        ['quantity', pkg.quantity], ['net_weight_kg', pkg.netWeightKg], ['gross_weight_kg', pkg.grossWeightKg],
        ['length_cm', pkg.lengthCm], ['width_cm', pkg.widthCm], ['height_cm', pkg.heightCm]].forEach(([key, value]) => {
        const numeric = ['quantity', 'net_weight_kg', 'gross_weight_kg', 'length_cm', 'width_cm', 'height_cm'].includes(key);
        const valid = value !== null && value !== undefined && String(value).trim() !== '' && (!numeric || Number(value) > 0);
        results.push(requirement('packing_list', `package_${index + 1}_${key}`, valid ? 'ready' : 'missing', `packages[${index}].${key}`, valid ? null : `${key} is required for package ${index + 1}.`));
      });
      results.push(requirement('packing_list', `package_${index + 1}_weight_basis`, MEASUREMENT_BASES.has(pkg.weightMeasurementBasis) ? 'ready' : 'invalid', `packages[${index}].weightMeasurementBasis`, MEASUREMENT_BASES.has(pkg.weightMeasurementBasis) ? null : `Weight basis for package ${index + 1} must be per_package or group_total.`));
      results.push(requirement('packing_list', `package_${index + 1}_dimension_basis`, MEASUREMENT_BASES.has(pkg.dimensionMeasurementBasis) ? 'ready' : 'invalid', `packages[${index}].dimensionMeasurementBasis`, MEASUREMENT_BASES.has(pkg.dimensionMeasurementBasis) ? null : `Dimension basis for package ${index + 1} must be per_package or group_total.`));
      const contents = Array.isArray(pkg.contents) ? pkg.contents : [];
      results.push(requirement('packing_list', `package_${index + 1}_sequence`, Number(pkg.sequenceNo) > 0 ? 'ready' : 'missing',
        `packages[${index}].sequenceNo`, Number(pkg.sequenceNo) > 0 ? null : `A positive sequence number is required for package ${pkg.packageNumber || index + 1}.`));
      const isPallet = text(pkg.packageType).toLowerCase() === 'pallet';
      const validContents = isPallet || (contents.length > 0 && contents.every((item) => {
        const ref = text(item?.lineId || item?.sku || item?.lineNumber);
        return ref && Number(item?.quantity) > 0;
      }));
      results.push(requirement('packing_list', `package_${index + 1}_contents`, validContents ? 'ready' : 'missing', `packages[${index}].contents`, validContents ? null : `Product allocation is required for package ${index + 1}.`));
      const container = containers.find((item) => item.id === pkg.containerId);
      results.push(requirement('packing_list', `package_${index + 1}_container`, container ? 'ready' : 'missing',
        `packages[${index}].containerId`, container ? null : `Package ${pkg.packageNumber || index + 1} must reference a container in this shipment.`));
      if (isPallet) {
        results.push(requirement('packing_list', `package_${index + 1}_parent`, pkg.parentPackageId ? 'invalid' : 'ready',
          `packages[${index}].parentPackageId`, pkg.parentPackageId ? 'A pallet cannot be nested under another package.' : null));
      } else {
        const parent = packages.find((item) => item.id === pkg.parentPackageId);
        const validParent = parent && text(parent.packageType).toLowerCase() === 'pallet' && parent.containerId === pkg.containerId;
        results.push(requirement('packing_list', `package_${index + 1}_parent`, validParent ? 'ready' : 'missing',
          `packages[${index}].parentPackageId`, validParent ? null : `Package ${pkg.packageNumber || index + 1} must reference a pallet in the same container.`));
      }
    });
    const currencyMismatch = lines.some((line) => line.currency && profile.currency && line.currency !== profile.currency);
    results.push(requirement('commercial_invoice', 'currency_reconciliation', currencyMismatch ? 'invalid' : 'ready', 'lines[].currency', currencyMismatch ? 'Line currencies must match the invoice currency.' : null));
    const goodsTotal = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitPrice || 0), 0);
    const invoiceTotal = goodsTotal + Number(profile.freightAmount || 0) + Number(profile.insuranceAmount || 0)
      + Number(profile.surchargeAmount || 0) - Number(profile.discountAmount || 0);
    results.push(requirement('commercial_invoice', 'invoice_total_nonnegative', invoiceTotal >= 0 ? 'ready' : 'invalid', 'profile.discountAmount', invoiceTotal >= 0 ? null : 'Discount cannot make the invoice total negative.'));
    const customsValue = numberOrNull(profile.customsValueAmount);
    results.push(requirement('commercial_invoice', 'customs_value_amount', customsValue !== null && customsValue >= 0 ? 'ready' : 'missing', 'profile.customsValueAmount', customsValue !== null && customsValue >= 0 ? null : 'A non-negative customs value is required for reconciliation.'));
    need('commercial_invoice', 'customs_value_basis', profile.customsValueBasis, 'profile.customsValueBasis', 'Customs value basis/adjustment explanation');
    if (customsValue !== null) {
      const matchesInvoice = Math.abs(customsValue - invoiceTotal) <= Math.max(0.01, Math.abs(invoiceTotal) * 0.001);
      const explained = text(profile.customsValueBasis);
      results.push(requirement('commercial_invoice', 'customs_value_reconciliation', matchesInvoice || explained ? 'ready' : 'invalid', 'profile.customsValueBasis', matchesInvoice || explained ? null : `Customs value (${customsValue}) differs from invoice total (${invoiceTotal}) and requires an adjustment explanation.`));
    }
    const invalidLineWeight = lines.some((line) => line.netWeightKg !== null && line.grossWeightKg !== null && line.grossWeightKg < line.netWeightKg);
    results.push(requirement('packing_list', 'line_weight_reconciliation', invalidLineWeight ? 'invalid' : 'ready', 'lines[].grossWeightKg', invalidLineWeight ? 'Gross line weight cannot be lower than net weight.' : null));
    const invalidPackageWeight = packages.some((pkg) => pkg.netWeightKg !== null && pkg.grossWeightKg !== null && packageGrossTotal(pkg) < packageNetTotal(pkg));
    results.push(requirement('packing_list', 'package_weight_reconciliation', invalidPackageWeight ? 'invalid' : 'ready', 'packages[].grossWeightKg', invalidPackageWeight ? 'Gross package weight cannot be lower than net weight.' : null));
    if (lines.length && leafPackages.length && lines.every((line) => line.netWeightKg !== null) && leafPackages.every((pkg) => pkg.netWeightKg !== null)) {
      const lineNet = lines.reduce((sum, line) => sum + Number(line.netWeightKg), 0);
      const packageNet = leafPackages.reduce((sum, pkg) => sum + packageNetTotal(pkg), 0);
      const matches = Math.abs(lineNet - packageNet) <= Math.max(0.01, lineNet * 0.001);
      results.push(requirement('packing_list', 'net_weight_cross_document', matches ? 'ready' : 'invalid', 'packages[].netWeightKg', matches ? null : `Line net weight (${lineNet}) does not match package net weight (${packageNet}).`));
    }
    if (lines.length && leafPackages.length && lines.every((line) => line.grossWeightKg !== null) && leafPackages.every((pkg) => pkg.grossWeightKg !== null)) {
      const lineGross = lines.reduce((sum, line) => sum + Number(line.grossWeightKg), 0);
      const packageGross = leafPackages.reduce((sum, pkg) => sum + packageGrossTotal(pkg), 0);
      const matches = Math.abs(lineGross - packageGross) <= Math.max(0.01, lineGross * 0.001);
      results.push(requirement('packing_list', 'gross_weight_cross_document', matches ? 'ready' : 'invalid', 'packages[].grossWeightKg', matches ? null : `Line gross weight (${lineGross}) does not match package gross weight (${packageGross}).`));
    }
    if (lines.length && leafPackages.length) {
      const allocations = new Map();
      let unknownReference = false;
      leafPackages.forEach((pkg) => (Array.isArray(pkg.contents) ? pkg.contents : []).forEach((item) => {
        const line = lines.find((candidate) => candidate.id === item?.lineId || candidate.sku === item?.sku || candidate.lineNumber === Number(item?.lineNumber));
        if (!line) { unknownReference = true; return; }
        allocations.set(line.id, (allocations.get(line.id) || 0) + Number(item.quantity || 0));
      }));
      const allocationMismatch = unknownReference || lines.some((line) => Math.abs(Number(line.quantity) - Number(allocations.get(line.id) || 0)) > 0.0001);
      results.push(requirement('packing_list', 'quantity_allocation_reconciliation', allocationMismatch ? 'invalid' : 'ready', 'packages[].contents', allocationMismatch ? 'Package contents must allocate the full quantity of every shipment line exactly once.' : null));
    }
    const today = new Date().toISOString().slice(0, 10);
    const approvedCarriers = carriers.filter((doc) => doc.structured?.status === 'confirmed'
      && ['locked', 'third_party_verified'].includes(doc.status)
      && doc.approvedBy
      && (!doc.validTo || dateOnly(doc.validTo) >= today)
      && doc.latestReconciliation?.status === 'passed'
      && doc.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
      && doc.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, doc));
    results.push(requirement('carbon_annex', 'carrier_document', approvedCarriers.length ? 'ready' : 'missing', 'carrierDocuments', approvedCarriers.length ? null : 'A structured, confirmed, non-expired and currently reconciled carrier B/L/FBL/AWB/CMR/CIM is required.', true, approvedCarriers.map((doc) => doc.id)));
    need('carbon_annex', 'bill_of_lading_no', profile.billOfLadingNo, 'profile.billOfLadingNo', 'Carrier document number');
    const hasCarbon = lines.length > 0 && lines.every((line) => line.embeddedCo2eKg !== null);
    results.push(requirement('carbon_annex', 'carbon_values', hasCarbon ? 'ready' : 'missing', 'lines[].embeddedCo2eKg', hasCarbon ? null : 'Every line requires server-authoritative embedded CO2e.'));
    lines.forEach((line, index) => {
      const authority = line.carbonAuthority;
      const complete = Boolean(authority?.authoritative && authority.snapshotId && authority.snapshotVersion
        && text(authority.engineVersion) && text(authority.methodologyVersion)
        && text(authority.factorRegistryVersion) && text(authority.gwpBasis)
        && text(authority.boundary) && /^[a-f0-9]{64}$/i.test(text(authority.canonicalInputHash))
        && Array.isArray(authority.factorSnapshot) && authority.factorSnapshot.length > 0
        && text(authority.allocationMethod));
      results.push(requirement('carbon_annex', `line_${index + 1}_carbon_provenance`, complete ? 'ready' : 'missing',
        `lines[${index}].carbonAuthority`, complete ? null : `Carbon line ${index + 1} must be synchronized from a non-legacy authoritative calculation with methodology, boundary and factor provenance.`));
    });
    const ics2Validation = validateIcs2Handoff(snapshot, {
      isCarrierCurrent: (item) => item.latestReconciliation?.status === 'passed'
        && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item)
    });
    ics2Validation.checks.forEach((check) => results.push(requirement(
      'ics2_dataset', check.code, check.status, check.fieldPath, check.message,
      true, check.code === 'carrier_document_reconciliation'
        ? approvedCarriers.map((item) => item.id)
        : []
    )));
    const vnCustoms = validateVnCustomsHandoff(snapshot, {
      isCarrierCurrent: (item) => item.latestReconciliation?.status === 'passed'
        && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item),
      isSupportingDocumentCurrent: (document) => isCurrentIssuedSupportingDocument(snapshot, document)
    });
    vnCustoms.checks.forEach((check) => results.push(requirement(
      'vn_customs_handoff', check.code, check.status, check.fieldPath, check.message,
      true, check.code === 'carrier_document_reconciliation'
        ? approvedCarriers.map((item) => item.id)
        : []
    )));
    const euImportValidation = validateEuImportHandoff(snapshot, {
      isCarrierCurrent: (item) => item.latestReconciliation?.status === 'passed'
        && item.latestReconciliation?.rulesetVersion === CARRIER_RULESET_VERSION
        && item.latestReconciliation?.sourceSnapshotSha256 === carrierReconciliationSha256(snapshot, item),
      isSupportingDocumentCurrent: (document) => isCurrentIssuedSupportingDocument(snapshot, document)
    });
    euImportValidation.checks.forEach((check) => results.push(requirement(
      'eu_import_handoff', check.code, check.status, check.fieldPath, check.message,
      true, check.code === 'carrier_document_reconciliation'
        ? approvedCarriers.map((item) => item.id)
        : []
    )));
    const originValidation = validateOriginHandoff(snapshot);
    if (originValidation.status === 'not_applicable') {
      results.push(requirement('origin_workbook', 'preferential_claim', 'not_applicable',
        'profile.preferentialOriginClaim', null, false));
    } else {
      const originEvidenceIds = (snapshot.carrierDocuments || [])
        .filter((doc) => doc.type === 'origin_support').map((doc) => doc.id);
      originValidation.checks.forEach((check) => results.push(requirement(
        'origin_workbook', check.code, check.status, check.fieldPath, check.message,
        true, check.code.endsWith('_evidence') ? originEvidenceIds : []
      )));
    }
    return results;
  }

  async getReadiness(companyId, shipmentId) {
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (!snapshot) return null;
    const requirements = this._validateSnapshot(snapshot);
    const documentTypes = [...DOCUMENT_TYPES].map((type) => {
      const scoped = requirements.filter((item) => item.documentType === type && item.applicable);
      const missing = scoped.filter((item) => !['ready', 'not_applicable'].includes(item.status));
      return {
        type, applicable: scoped.length > 0,
        status: scoped.length === 0 ? 'not_applicable' : (missing.length ? 'blocked' : 'ready'),
        missingFields: missing.map((item) => item.fieldPath).filter(Boolean),
        messages: missing.map((item) => item.message).filter(Boolean)
      };
    });
    const core = documentTypes.filter((item) => CORE_DOCUMENT_TYPES.includes(item.type));
    const readyCount = core.filter((item) => item.status === 'ready').length;
    const total = core.length;
    const hsCodes = snapshot.lines.map((line) => line.hsCode);
    const cbamMatches = hsCodes.filter(isCbamApplicable);
    return {
      shipmentId, rulesetVersion: RULESET_VERSION,
      status: readyCount === total ? 'ready_to_issue' : (readyCount ? 'internal_review' : 'blocked'),
      documentCompleteness: total ? Math.round((readyCount / total) * 100) : 0,
      documents: documentTypes,
      requirements,
      cbam: {
        applicable: cbamMatches.length > 0,
        status: cbamMatches.length ? 'REVIEW_ANNEX_I_MATCH' : 'CBAM_NOT_APPLICABLE',
        matchedHsCodes: cbamMatches,
        rulesetVersion: CBAM_RULESET.version,
        effectiveFrom: CBAM_RULESET.effectiveFrom
      }
    };
  }

  async persistReadiness(companyId, shipmentId, readiness) {
    if (!readiness) return;
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'DELETE FROM export_requirement_results WHERE company_id=$1 AND shipment_id=$2 AND ruleset_version=$3',
        [companyId, shipmentId, RULESET_VERSION]
      );
      for (const item of readiness.requirements) {
        await client.query(
          `INSERT INTO export_requirement_results (
             company_id, shipment_id, document_type, requirement_code, ruleset_version,
             applicable, status, field_path, message, evidence_document_ids
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
          [companyId, shipmentId, item.documentType, item.code, RULESET_VERSION,
            item.applicable, item.status, item.fieldPath || null, item.message || null,
            JSON.stringify(item.evidenceDocumentIds || [])]
        );
      }
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  }

  async createDocumentJob(companyId, shipmentId, userId, documentType, options = {}) {
    if (!DOCUMENT_TYPES.has(documentType)) {
      const error = new Error('Unsupported export document type.'); error.code = 'INVALID_DOCUMENT_TYPE'; throw error;
    }
    const defaultFormat = ['ics2_dataset', 'vn_customs_handoff', 'eu_import_handoff', 'origin_workbook']
      .includes(documentType) ? 'json' : 'xlsx';
    const outputFormat = text(options.outputFormat || options.output_format || options.format || defaultFormat).toLowerCase();
    if (!DOCUMENT_FORMATS[documentType]?.has(outputFormat)) {
      const error = new Error(`Unsupported ${documentType} output format.`);
      error.code = 'INVALID_DOCUMENT_FORMAT';
      throw error;
    }
    const readiness = await this.getReadiness(companyId, shipmentId);
    if (!readiness) return null;
    await this.persistReadiness(companyId, shipmentId, readiness);
    const documentReadiness = readiness.documents.find((item) => item.type === documentType);
    if (!documentReadiness || !['ready', 'not_applicable'].includes(documentReadiness.status) || documentReadiness.status === 'not_applicable') {
      return { blocked: true, readiness };
    }
    const snapshot = await this.getProfile(companyId, shipmentId);
    if (['carbon_annex', 'ics2_dataset', 'vn_customs_handoff', 'eu_import_handoff'].includes(documentType)) {
      const evidenceVerification = await this._verifyCurrentCarrierEvidence(companyId, shipmentId, snapshot);
      if (evidenceVerification.error) {
        return {
          blocked: true,
          code: evidenceVerification.error,
          message: 'Current carrier evidence bytes could not be verified.',
          readiness
        };
      }
    }
    if (documentType === 'origin_workbook') {
      const originVerification = await this._verifyCurrentOriginEvidence(companyId, shipmentId, snapshot);
      if (originVerification.error) {
        return {
          blocked: true,
          code: originVerification.error,
          message: 'Current origin-support evidence bytes could not be verified.',
          readiness
        };
      }
    }
    if (documentType === 'vn_customs_handoff') {
      const supportingVerification = await this._verifyCurrentSupportingExportDocuments(companyId, shipmentId, snapshot);
      if (supportingVerification.error) {
        return {
          blocked: true,
          code: supportingVerification.error,
          message: `Current issued ${supportingVerification.documentType || 'supporting'} file could not be verified.`,
          readiness
        };
      }
    }
    if (documentType === 'eu_import_handoff') {
      const supportingVerification = await this._verifyCurrentEuSupportingDocuments(companyId, shipmentId, snapshot);
      if (supportingVerification.error) {
        return {
          blocked: true,
          code: supportingVerification.error,
          message: `Current issued ${supportingVerification.documentType || 'supporting'} file could not be verified.`,
          readiness
        };
      }
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const versionResult = await client.query(
        `SELECT COALESCE(MAX(version),0)+1 AS version,
                (ARRAY_AGG(id ORDER BY version DESC))[1] AS previous_id
         FROM export_documents WHERE shipment_id=$1 AND document_type=$2`,
        [shipmentId, documentType]
      );
      const version = Number(versionResult.rows[0].version);
      const reportResult = await client.query(
        `INSERT INTO reports (company_id, report_type, title, target_market, file_format, status, created_by, metadata)
         VALUES ($1, 'export_declaration', $2, 'EU', $3, 'processing', $4, '{}'::jsonb)
         RETURNING id, status`,
        [companyId, `${documentType} - ${snapshot.shipment.referenceNumber || shipmentId} - v${version}`, outputFormat, userId]
      );
      const payload = {
        ...snapshot,
        readiness,
        generatedAt: new Date().toISOString(),
        rulesetVersion: RULESET_VERSION,
        sourceSnapshotSha256: documentSourceSnapshotSha256(snapshot, documentType)
      };
      const payloadHash = sha256(JSON.stringify(payload));
      const documentResult = await client.query(
        `INSERT INTO export_documents (company_id, shipment_id, report_id, document_type, version,
           status, payload, validation_results, payload_sha256, created_by, supersedes_id, output_format)
         VALUES ($1,$2,$3,$4,$5,'ready',$6::jsonb,$7::jsonb,$8,$9,$10,$11) RETURNING *`,
        [companyId, shipmentId, reportResult.rows[0].id, documentType, version,
          JSON.stringify(payload), JSON.stringify(documentReadiness), payloadHash, userId,
          versionResult.rows[0].previous_id || null, outputFormat]
      );
      await client.query('UPDATE reports SET metadata=$1::jsonb WHERE id=$2', [JSON.stringify({
        export_document_id: documentResult.rows[0].id, shipment_id: shipmentId,
        document_type: documentType, document_version: version
      }), reportResult.rows[0].id]);
      await client.query('COMMIT');
      const queue = this.queue || require('../services/reportJobQueue');
      await queue.enqueue({
        type: 'shipment_export_document', reportId: reportResult.rows[0].id,
        exportDocumentId: documentResult.rows[0].id, shipmentId, companyId
      });
      return this._formatDocument({ ...documentResult.rows[0], report_status: 'processing', download_url: null });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  _documentRows(type, payload) {
    return buildDocumentRows(type, payload);
  }

  async _buildDocumentBuffer(type, payload, issued, outputFormat = null) {
    return buildDocumentBuffer(type, payload, issued, outputFormat, {
      rulesetVersion: RULESET_VERSION,
      carrierRulesetVersion: CARRIER_RULESET_VERSION,
      carrierReconciliationSha256,
      isCurrentIssuedSupportingDocument,
      originHandoffSchema: ORIGIN_HANDOFF_SCHEMA,
      ics2HandoffSchema: ICS2_HANDOFF_SCHEMA,
      vnCustomsHandoffSchema: VN_CUSTOMS_HANDOFF_SCHEMA,
      euImportHandoffSchema: EU_IMPORT_HANDOFF_SCHEMA
    });
  }

  async generateDocumentFile(reportId, exportDocumentId, companyId) {
    const result = await this.database.query(
      `SELECT ed.*, r.file_format FROM export_documents ed JOIN reports r ON r.id=ed.report_id
       WHERE ed.id=$1 AND ed.report_id=$2 AND ed.company_id=$3`, [exportDocumentId, reportId, companyId]
    );
    const document = result.rows[0];
    if (!document) throw new Error('Export document job target not found.');
    const payload = { ...document.payload, documentVersion: document.version };
    const ext = document.output_format || document.file_format
      || (['ics2_dataset', 'vn_customs_handoff', 'eu_import_handoff', 'origin_workbook']
        .includes(document.document_type) ? 'json' : 'xlsx');
    const buffer = await this._buildDocumentBuffer(document.document_type, payload, false, ext);
    const filename = `${document.document_type}_${document.shipment_id}_v${document.version}.${ext}`;
    const storageKey = `reports/${companyId}/exports/${document.shipment_id}/${filename}`;
    const filePath = path.resolve(this.uploadsRoot, storageKey);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, buffer);
    const storedBuffer = await fs.promises.readFile(filePath);
    const storedStat = await fs.promises.stat(filePath);
    if (!storedStat.isFile() || storedStat.size !== buffer.length) {
      throw new Error('Generated export file failed size verification.');
    }
    const digest = sha256(storedBuffer);
    const mime = ext === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : (ext === 'pdf' ? 'application/pdf' : (ext === 'json' ? 'application/json' : 'text/csv'));
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE export_documents SET storage_provider='local', storage_key=$1, original_filename=$2,
           mime_type=$3, file_size_bytes=$4, file_sha256=$5, updated_at=now() WHERE id=$6 AND company_id=$7`,
        [storageKey, filename, mime, buffer.length, digest, exportDocumentId, companyId]
      );
      await client.query(
        `UPDATE reports SET status='completed', storage_provider='local', storage_key=$1,
           original_filename=$2, download_url=$3, file_size_bytes=$4, file_format=$5,
           records=$6, generated_at=now(), updated_at=now() WHERE id=$7 AND company_id=$8`,
        [storageKey, filename, `/api/reports/${reportId}/download`, buffer.length, ext,
          Array.isArray(payload.lines) ? payload.lines.length : 0, reportId, companyId]
      );
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
    return { storageKey, filename, fileSize: buffer.length, sha256: digest };
  }

  async markDocumentFailed(reportId, exportDocumentId, companyId, error) {
    const message = String(error?.message || error || 'Export document generation failed.').slice(0, 2000);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE export_documents SET status='failed', updated_at=now()
         WHERE id=$1 AND report_id=$2 AND company_id=$3 AND status <> 'issued'`,
        [exportDocumentId, reportId, companyId]
      );
      await client.query(
        `UPDATE reports SET status='failed', error_message=$1, updated_at=now()
         WHERE id=$2 AND company_id=$3 AND status <> 'completed'`,
        [message, reportId, companyId]
      );
      await client.query('COMMIT');
    } catch (updateError) {
      await client.query('ROLLBACK').catch(() => {});
      throw updateError;
    } finally { client.release(); }
  }

  async getDocumentReviews(companyId, shipmentId, documentId) {
    if (!UUID_REGEX.test(String(documentId || ''))) return null;
    const document = await this.database.query(
      'SELECT id FROM export_documents WHERE id=$1 AND shipment_id=$2 AND company_id=$3',
      [documentId, shipmentId, companyId]
    );
    if (!document.rows[0]) return null;
    const result = await this.database.query(
      `SELECT * FROM export_document_reviews
       WHERE export_document_id=$1 AND shipment_id=$2 AND company_id=$3
       ORDER BY reviewed_at DESC, id DESC`,
      [documentId, shipmentId, companyId]
    );
    return result.rows.map((row) => this._formatReview(row));
  }

  async reviewDocument(companyId, shipmentId, documentId, userId, input = {}) {
    if (!UUID_REGEX.test(String(documentId || ''))) return null;
    const documentResult = await this.database.query(
      `SELECT ed.*, r.status AS report_status
       FROM export_documents ed JOIN reports r ON r.id=ed.report_id
       WHERE ed.id=$1 AND ed.shipment_id=$2 AND ed.company_id=$3`,
      [documentId, shipmentId, companyId]
    );
    const document = documentResult.rows[0];
    if (!document) return null;
    const requiredRole = REVIEW_ROLE_BY_DOCUMENT[document.document_type];
    if (!requiredRole) return { blocked: true, code: 'DOCUMENT_REVIEW_NOT_SUPPORTED', message: 'Business review is not configured for this document type.' };
    const reviewerRole = text(input.reviewerRole || input.reviewer_role);
    const decision = text(input.decision).toLowerCase();
    if (reviewerRole !== requiredRole) {
      return { blocked: true, code: 'DOCUMENT_REVIEW_ROLE_INVALID', message: `This document requires the ${requiredRole} reviewer role.` };
    }
    if (!REVIEW_DECISIONS.has(decision)) {
      return { blocked: true, code: 'DOCUMENT_REVIEW_DECISION_INVALID', message: 'Decision must be approved, rejected or changes_requested.' };
    }
    if (document.report_status !== 'completed' || !document.file_sha256 || !document.payload_sha256) {
      return { blocked: true, code: 'DOCUMENT_FILE_NOT_READY', message: 'The generated review file and checksums must exist before review.' };
    }
    if (document.status !== 'ready') {
      return { blocked: true, code: 'DOCUMENT_REVIEW_STATUS_INVALID', message: 'Only a ready, non-issued document can be reviewed.' };
    }
    const currentSnapshot = await this.getProfile(companyId, shipmentId);
    const currentSnapshotHash = documentSourceSnapshotSha256(currentSnapshot, document.document_type);
    const documentSnapshotHash = document.payload?.sourceSnapshotSha256;
    if (!documentSnapshotHash || documentSnapshotHash !== currentSnapshotHash) {
      return { blocked: true, code: 'DOCUMENT_SNAPSHOT_STALE', message: 'Shipment data changed after this review file was generated. Generate a new version before review.' };
    }
    const userResult = await this.database.query(
      'SELECT id, email, full_name FROM users WHERE id=$1', [userId]
    );
    const reviewer = userResult.rows[0];
    if (!reviewer) return { blocked: true, code: 'DOCUMENT_REVIEWER_NOT_FOUND', message: 'Authenticated reviewer identity was not found.' };
    const reviewerName = text(reviewer.full_name) || text(reviewer.email);
    const inserted = await this.database.query(
      `INSERT INTO export_document_reviews (
         company_id, shipment_id, export_document_id, document_type, reviewer_role, decision, notes,
         document_payload_sha256, document_file_sha256, source_snapshot_sha256,
         reviewed_by, reviewer_name_snapshot, reviewer_email_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [companyId, shipmentId, documentId, document.document_type, reviewerRole, decision,
        text(input.notes) || null, document.payload_sha256, document.file_sha256, documentSnapshotHash,
        userId, reviewerName, text(reviewer.email) || null]
    );
    return this._formatReview(inserted.rows[0]);
  }

  async issueDocument(companyId, shipmentId, documentId, userId) {
    if (!UUID_REGEX.test(String(documentId || ''))) return null;
    const result = await this.database.query(
      `SELECT ed.*, r.status AS report_status, r.file_format FROM export_documents ed JOIN reports r ON r.id=ed.report_id
       WHERE ed.id=$1 AND ed.shipment_id=$2 AND ed.company_id=$3`, [documentId, shipmentId, companyId]
    );
    const document = result.rows[0];
    if (!document) return null;
    if (document.status === 'issued') return this._formatDocument(document);
    if (document.report_status !== 'completed') {
      return { blocked: true, code: 'DOCUMENT_FILE_NOT_READY', message: 'Generated file is not ready.' };
    }
    const readiness = await this.getReadiness(companyId, shipmentId);
    const docReadiness = readiness.documents.find((item) => item.type === document.document_type);
    if (!docReadiness || docReadiness.status !== 'ready') return { blocked: true, code: 'DOCUMENT_NOT_READY', readiness };
    const currentSnapshot = await this.getProfile(companyId, shipmentId);
    const currentSnapshotHash = documentSourceSnapshotSha256(currentSnapshot, document.document_type);
    if (!document.payload?.sourceSnapshotSha256 || document.payload.sourceSnapshotSha256 !== currentSnapshotHash) {
      return {
        blocked: true,
        code: 'DOCUMENT_SNAPSHOT_STALE',
        message: 'Shipment data or approved evidence changed after this review file was generated. Generate a new version before issuing.',
        readiness
      };
    }
    if (['carbon_annex', 'ics2_dataset', 'vn_customs_handoff', 'eu_import_handoff'].includes(document.document_type)) {
      const evidenceVerification = await this._verifyCurrentCarrierEvidence(companyId, shipmentId, currentSnapshot);
      if (evidenceVerification.error) {
        return {
          blocked: true,
          code: evidenceVerification.error,
          message: 'Current carrier evidence bytes could not be verified before issue.',
          readiness
        };
      }
    }
    if (document.document_type === 'origin_workbook') {
      const originVerification = await this._verifyCurrentOriginEvidence(companyId, shipmentId, currentSnapshot);
      if (originVerification.error) {
        return {
          blocked: true,
          code: originVerification.error,
          message: 'Current origin-support evidence bytes could not be verified before issue.',
          readiness
        };
      }
    }
    if (document.document_type === 'vn_customs_handoff') {
      const supportingVerification = await this._verifyCurrentSupportingExportDocuments(companyId, shipmentId, currentSnapshot);
      if (supportingVerification.error) {
        return {
          blocked: true,
          code: supportingVerification.error,
          message: `Current issued ${supportingVerification.documentType || 'supporting'} file could not be verified before issue.`,
          readiness
        };
      }
    }
    if (document.document_type === 'eu_import_handoff') {
      const supportingVerification = await this._verifyCurrentEuSupportingDocuments(companyId, shipmentId, currentSnapshot);
      if (supportingVerification.error) {
        return {
          blocked: true,
          code: supportingVerification.error,
          message: `Current issued ${supportingVerification.documentType || 'supporting'} file could not be verified before issue.`,
          readiness
        };
      }
    }
    const requiredReviewRole = REVIEW_ROLE_BY_DOCUMENT[document.document_type];
    if (requiredReviewRole) {
      const reviewResult = await this.database.query(
        `SELECT * FROM export_document_reviews
         WHERE export_document_id=$1 AND shipment_id=$2 AND company_id=$3
         ORDER BY reviewed_at DESC, id DESC LIMIT 1`,
        [documentId, shipmentId, companyId]
      );
      const review = reviewResult.rows[0];
      if (!review) {
        return { blocked: true, code: 'DOCUMENT_REVIEW_REQUIRED', message: `An approved ${requiredReviewRole} review is required before issue.` };
      }
      if (review.decision !== 'approved' || review.reviewer_role !== requiredReviewRole) {
        return { blocked: true, code: 'DOCUMENT_REVIEW_NOT_APPROVED', message: `The latest ${requiredReviewRole} review must approve this exact file.` };
      }
      if (review.document_payload_sha256 !== document.payload_sha256
        || review.document_file_sha256 !== document.file_sha256
        || review.source_snapshot_sha256 !== currentSnapshotHash) {
        return { blocked: true, code: 'DOCUMENT_REVIEW_STALE', message: 'The approval does not match the current payload, file checksum and shipment snapshot.' };
      }
    }
    const ext = document.output_format || document.file_format
      || (['ics2_dataset', 'vn_customs_handoff', 'eu_import_handoff', 'origin_workbook']
        .includes(document.document_type) ? 'json' : 'xlsx');
    if (!document.storage_key || document.storage_provider !== 'local') {
      return { blocked: true, code: 'DOCUMENT_SOURCE_FILE_MISSING', message: 'The approved local source file is unavailable.' };
    }
    const sourcePath = path.resolve(this.uploadsRoot, document.storage_key);
    const uploadsRoot = path.resolve(this.uploadsRoot);
    if (sourcePath !== uploadsRoot && !sourcePath.startsWith(`${uploadsRoot}${path.sep}`)) {
      return { blocked: true, code: 'DOCUMENT_STORAGE_KEY_INVALID', message: 'The document storage key is outside the controlled uploads directory.' };
    }
    let buffer;
    try {
      buffer = await fs.promises.readFile(sourcePath);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return { blocked: true, code: 'DOCUMENT_SOURCE_FILE_MISSING', message: 'The approved source file no longer exists.' };
      }
      throw error;
    }
    const sourceDigest = sha256(buffer);
    if (sourceDigest !== document.file_sha256 || buffer.length !== Number(document.file_size_bytes)) {
      return { blocked: true, code: 'DOCUMENT_SOURCE_FILE_TAMPERED', message: 'The approved source file checksum or size no longer matches the database record.' };
    }
    const filename = `${document.document_type}_${shipmentId}_v${document.version}_issued.${ext}`;
    const storageKey = `reports/${companyId}/exports/${shipmentId}/${filename}`;
    const filePath = path.resolve(this.uploadsRoot, storageKey);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, buffer);
    const storedBuffer = await fs.promises.readFile(filePath);
    const storedStat = await fs.promises.stat(filePath);
    if (!storedStat.isFile() || storedStat.size !== buffer.length) {
      throw new Error('Issued export file failed size verification.');
    }
    const digest = sha256(storedBuffer);
    if (digest !== sourceDigest) {
      throw new Error('Issued export file no longer matches the approved source checksum.');
    }
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE export_documents SET status='superseded', updated_at=now()
         WHERE company_id=$1 AND shipment_id=$2 AND document_type=$3 AND status='issued' AND id<>$4`,
        [companyId, shipmentId, document.document_type, documentId]
      );
      const updated = await client.query(
        `UPDATE export_documents SET status='issued', approved_by=$1, issued_by=$1, issued_at=now(), storage_key=$2,
           original_filename=$3, mime_type=$4, file_size_bytes=$5, file_sha256=$6, updated_at=now()
         WHERE id=$7 AND company_id=$8 AND shipment_id=$9 RETURNING *`, [userId, storageKey, filename,
          ext === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : (ext === 'pdf' ? 'application/pdf' : (ext === 'json' ? 'application/json' : 'text/csv')),
          buffer.length, digest, documentId, companyId, shipmentId]
      );
      await client.query(
        `UPDATE reports SET storage_key=$1, original_filename=$2, file_size_bytes=$3,
           generated_at=now(), updated_at=now() WHERE id=$4 AND company_id=$5`,
        [storageKey, filename, buffer.length, document.report_id, companyId]
      );
      await client.query('COMMIT');
      return this._formatDocument({ ...updated.rows[0], report_status: 'completed', download_url: `/api/reports/${document.report_id}/download` });
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  }
}

attachPrototypeMethods(
  ExportShipmentService.prototype,
  complianceDossierMethods,
  handoffMethods,
  carrierAndEvidenceMethods,
  formatterMethods
);

const service = new ExportShipmentService();
module.exports = service;
module.exports.ExportShipmentService = ExportShipmentService;
module.exports.createExportShipmentService = (dependencies) => new ExportShipmentService(dependencies);
module.exports.isCbamApplicable = isCbamApplicable;
module.exports.CBAM_RULESET = CBAM_RULESET;
module.exports.sourceSnapshotSha256 = sourceSnapshotSha256;
module.exports.documentSourceSnapshotSha256 = documentSourceSnapshotSha256;
module.exports.carrierReconciliationSha256 = carrierReconciliationSha256;
module.exports.CARRIER_RULESET_VERSION = CARRIER_RULESET_VERSION;
module.exports.ENVIRONMENTAL_CLAIM_RULESET = ENVIRONMENTAL_CLAIM_RULESET;
module.exports.TEXTILE_FIBRE_LABEL_RULESET = TEXTILE_FIBRE_LABEL_RULESET;
module.exports.GPSR_TECHNICAL_FILE_RULESET = GPSR_TECHNICAL_FILE_RULESET;
module.exports.REACH_SVHC_RULESET = REACH_SVHC_RULESET;
module.exports.PCF_STUDY_RULESET = PCF_STUDY_RULESET;
module.exports.VN_CUSTOMS_HANDOFF_SCHEMA = VN_CUSTOMS_HANDOFF_SCHEMA;
module.exports.EU_IMPORT_HANDOFF_SCHEMA = EU_IMPORT_HANDOFF_SCHEMA;
module.exports.ICS2_HANDOFF_SCHEMA = ICS2_HANDOFF_SCHEMA;
module.exports.COMPLIANCE_APPLICABILITY_RULESET = COMPLIANCE_APPLICABILITY_RULESET;
module.exports.RULESET_VERSION = RULESET_VERSION;
