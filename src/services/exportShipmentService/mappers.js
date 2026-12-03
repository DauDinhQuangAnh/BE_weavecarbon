const crypto = require('crypto');
const { normalizeCarrierDocument } = require('../carrierDocumentControls');
const { HANDOFF_SCHEMA: VN_CUSTOMS_HANDOFF_SCHEMA } = require('../vnCustomsHandoffControls');
const { HANDOFF_SCHEMA: EU_IMPORT_HANDOFF_SCHEMA } = require('../euImportHandoffControls');
const { HANDOFF_SCHEMA: ICS2_HANDOFF_SCHEMA } = require('../ics2HandoffControls');
const { HANDOFF_SCHEMA: ORIGIN_HANDOFF_SCHEMA } = require('../originHandoffControls');
const {
  MEASUREMENT_BASES,
  CBAM_RULESET
} = require('./constants');

function text(value) { return String(value ?? '').trim(); }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function array(value) { return Array.isArray(value) ? value : []; }
function numberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const normalized = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null;
}
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function sourceSnapshotSha256(snapshot) {
  return sha256(JSON.stringify({
    shipment: snapshot?.shipment || null,
    profile: snapshot?.profile || null,
    lines: snapshot?.lines || [],
    containers: snapshot?.containers || [],
    packages: snapshot?.packages || [],
    carrierDocuments: snapshot?.carrierDocuments || []
  }));
}
function documentSourceSnapshotSha256(snapshot, documentType) {
  if (documentType === 'origin_workbook') {
    return sha256(JSON.stringify({
      baseSourceSnapshotSha256: sourceSnapshotSha256(snapshot),
      originProfile: snapshot?.originProfile || null,
      originEvidence: (snapshot?.carrierDocuments || [])
        .filter((item) => item.type === 'origin_support')
        .map((item) => ({
          id: item.id, status: item.status, checksumSha256: item.checksumSha256,
          fileSizeBytes: item.fileSizeBytes, approvedBy: item.approvedBy
        }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id))),
      handoffSchema: ORIGIN_HANDOFF_SCHEMA
    }));
  }
  if (documentType === 'ics2_dataset') {
    return sha256(JSON.stringify({
      baseSourceSnapshotSha256: sourceSnapshotSha256(snapshot),
      ics2Profile: snapshot?.ics2Profile || null,
      handoffSchema: ICS2_HANDOFF_SCHEMA
    }));
  }
  if (!['vn_customs_handoff', 'eu_import_handoff'].includes(documentType)) return sourceSnapshotSha256(snapshot);
  const isEuImport = documentType === 'eu_import_handoff';
  return sha256(JSON.stringify({
    baseSourceSnapshotSha256: sourceSnapshotSha256(snapshot),
    customsProfile: isEuImport ? snapshot?.euImportProfile || null : snapshot?.vnCustomsProfile || null,
    euImportLineDetails: isEuImport ? snapshot?.euImportLineDetails || [] : undefined,
    supportingIssuedDocuments: (snapshot?.documents || [])
      .filter((document) => ['commercial_invoice', 'packing_list'].includes(document.type) && document.status === 'issued')
      .map((document) => ({
        id: document.id, type: document.type, version: document.version,
        payloadSha256: document.payloadSha256, fileSha256: document.fileSha256,
        sourceSnapshotSha256: document.sourceSnapshotSha256
      }))
      .sort((a, b) => a.type.localeCompare(b.type)),
    handoffSchema: isEuImport ? EU_IMPORT_HANDOFF_SCHEMA : VN_CUSTOMS_HANDOFF_SCHEMA
  }));
}
function isCurrentIssuedSupportingDocument(snapshot, document) {
  return Boolean(document
    && ['commercial_invoice', 'packing_list'].includes(document.type)
    && document.status === 'issued'
    && document.payloadSha256
    && document.fileSha256
    && document.sourceSnapshotSha256 === sourceSnapshotSha256(snapshot));
}
function normalizeHsCode(value) { return text(value).replace(/[^0-9]/g, ''); }
function isIsoDate(value) {
  const normalized = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return false;
  const date = new Date(`${normalized}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === normalized;
}
function isCbamApplicable(hsCode) {
  const normalized = normalizeHsCode(hsCode);
  return Boolean(normalized && CBAM_RULESET.prefixes.some((prefix) => normalized.startsWith(prefix)));
}
// Package totals calculation helpers extracted to ./exportPackageTotals

function measurementBasis(value) {
  const normalized = text(value) || 'per_package';
  return MEASUREMENT_BASES.has(normalized) ? normalized : 'per_package';
}

function profileFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    targetMarket: row.target_market,
    invoiceNumber: row.invoice_number || '',
    invoiceDate: dateOnly(row.invoice_date),
    invoiceIssuePlace: row.invoice_issue_place || '',
    packingListNumber: row.packing_list_number || '',
    packingListDate: dateOnly(row.packing_list_date),
    poContractId: row.po_contract_id || '',
    incotermCode: row.incoterm_code || '',
    incotermLocation: row.incoterm_location || '',
    incotermVersion: row.incoterm_version || 'Incoterms 2020',
    currency: row.currency || '',
    paymentTerms: row.payment_terms || '',
    exporter: row.exporter || {},
    importer: row.importer || {},
    consignee: row.consignee || {},
    notifyParty: row.notify_party || {},
    exporterTaxId: row.exporter_tax_id || '',
    importerEori: row.importer_eori || '',
    importerVatId: row.importer_vat_id || '',
    carrierName: row.carrier_name || '',
    portOfLoading: row.port_of_loading || '',
    portOfDischarge: row.port_of_discharge || '',
    placeOfDelivery: row.place_of_delivery || '',
    vesselName: row.vessel_name || '',
    voyageNumber: row.voyage_number || '',
    billOfLadingNo: row.bill_of_lading_no || '',
    containerNo: row.container_no || '',
    sealNo: row.seal_no || '',
    customsDeclarationNo: row.customs_declaration_no || '',
    freightAmount: numberOrNull(row.freight_amount),
    insuranceAmount: numberOrNull(row.insurance_amount),
    discountAmount: numberOrNull(row.discount_amount),
    surchargeAmount: numberOrNull(row.surcharge_amount),
    customsValueAmount: numberOrNull(row.customs_value_amount),
    customsValueBasis: row.customs_value_basis || '',
    transportMode: row.transport_mode || '',
    preferentialOriginClaim: row.preferential_origin_claim === true,
    metadata: row.metadata || {},
    updatedAt: row.updated_at
  };
}

function lineFromRow(row) {
  return {
    id: row.id, shipmentId: row.shipment_id, sourceProductId: row.source_product_id,
    lineNumber: Number(row.line_number), sku: row.sku, goodsDescription: row.goods_description,
    hsCode: row.hs_code, originCountry: row.origin_country, quantity: Number(row.quantity),
    styleCode: row.style_code || '', sizeLabel: row.size_label || '', colorLabel: row.color_label || '',
    lotNumber: row.lot_number || '', hsCodeConfirmed: row.hs_code_confirmed === true,
    hsCodeSource: row.hs_code_source || '', hsCodeRuleset: row.hs_code_ruleset || '',
    hsCodeEffectiveDate: dateOnly(row.hs_code_effective_date),
    hsCodeConfirmedBy: row.hs_code_confirmed_by || null, hsCodeConfirmedAt: row.hs_code_confirmed_at || null,
    unit: row.unit, unitPrice: numberOrNull(row.unit_price), currency: row.currency || '',
    netWeightKg: numberOrNull(row.net_weight_kg), grossWeightKg: numberOrNull(row.gross_weight_kg),
    embeddedCo2eKg: numberOrNull(row.embedded_co2e_kg), packageRefs: row.package_refs || [],
    carbonAuthority: row.carbon_snapshot_id ? {
      authoritative: true,
      snapshotId: row.carbon_snapshot_id,
      snapshotVersion: numberOrNull(row.carbon_snapshot_version),
      engineVersion: row.carbon_engine_version || '',
      methodologyVersion: row.carbon_methodology_version || '',
      factorRegistryVersion: row.carbon_factor_registry_version || '',
      gwpBasis: row.carbon_gwp_basis || '',
      boundary: row.carbon_boundary || '',
      canonicalInputHash: row.carbon_canonical_input_hash || '',
      factorSnapshot: row.carbon_factor_snapshot || [],
      allocationMethod: row.carbon_allocation_method || ''
    } : null,
    metadata: row.metadata || {}
  };
}

function packageFromRow(row) {
  return {
    id: row.id, shipmentId: row.shipment_id, packageNumber: row.package_number,
    packageType: row.package_type, marksAndNumbers: row.marks_and_numbers || '',
    containerId: row.container_id || null, containerNumber: row.container_number || '',
    sealNumber: row.seal_number || '', parentPackageId: row.parent_package_id || null,
    parentPackageNumber: row.parent_package_number || '', sequenceNo: numberOrNull(row.sequence_no),
    quantity: Number(row.quantity), netWeightKg: numberOrNull(row.net_weight_kg),
    grossWeightKg: numberOrNull(row.gross_weight_kg), lengthCm: numberOrNull(row.length_cm),
    widthCm: numberOrNull(row.width_cm), heightCm: numberOrNull(row.height_cm),
    weightMeasurementBasis: row.weight_measurement_basis || 'per_package',
    dimensionMeasurementBasis: row.dimension_measurement_basis || 'per_package',
    contents: row.contents || []
  };
}

function containerFromRow(row) {
  return {
    id: row.id, shipmentId: row.shipment_id, containerNumber: row.container_number,
    sealNumber: row.seal_number, equipmentType: row.equipment_type,
    marksAndNumbers: row.marks_and_numbers || '', tareWeightKg: numberOrNull(row.tare_weight_kg),
    maxGrossWeightKg: numberOrNull(row.max_gross_weight_kg), metadata: row.metadata || {}
  };
}

function carrierDocumentFromRow(row) {
  const value = row.carrier_metadata || null;
  const reconciliation = row.carrier_reconciliation || null;
  const evidence = {
    id: row.id,
    type: row.evidence_type,
    name: row.original_filename || row.document_name,
    status: row.status,
    validFrom: dateOnly(row.valid_from),
    validTo: dateOnly(row.valid_to),
    checksumSha256: row.checksum_sha256 || null,
    fileSizeBytes: Number(row.file_size_bytes || 0),
    mimeType: row.mime_type || null,
    uploadedAt: row.uploaded_at,
    approvedAt: row.locked_at,
    approvedBy: row.approved_by,
    approvalNote: row.approval_note
  };
  if (!value) return { ...evidence, structured: null, latestReconciliation: null };
  return {
    ...evidence,
    structured: {
      id: value.id,
      evidenceDocumentId: value.evidence_document_id,
      documentType: value.document_type,
      contractLevel: value.contract_level,
      transportMode: value.transport_mode,
      documentNumber: value.document_number,
      version: Number(value.version),
      status: value.status,
      issuerName: value.issuer_name || '',
      issuerIdentifier: value.issuer_identifier || '',
      issueDate: dateOnly(value.issue_date),
      issuePlace: value.issue_place || '',
      onBoardDate: dateOnly(value.on_board_date),
      shipper: value.shipper || {},
      consignee: value.consignee || {},
      notifyParty: value.notify_party || {},
      vesselName: value.vessel_name || '',
      voyageNumber: value.voyage_number || '',
      flightNumber: value.flight_number || '',
      vehicleRegistration: value.vehicle_registration || '',
      trainNumber: value.train_number || '',
      placeOfReceipt: value.place_of_receipt || '',
      placeOfLoading: value.place_of_loading || '',
      placeOfDischarge: value.place_of_discharge || '',
      placeOfDelivery: value.place_of_delivery || '',
      goodsDescription: value.goods_description || '',
      packageCount: numberOrNull(value.package_count),
      packageType: value.package_type || '',
      marksAndNumbers: value.marks_and_numbers || '',
      grossWeightKg: numberOrNull(value.gross_weight_kg),
      measurementCbm: numberOrNull(value.measurement_cbm),
      containerNumbers: value.container_numbers || [],
      sealNumbers: value.seal_numbers || [],
      freightTerms: value.freight_terms || '',
      paymentTerms: value.payment_terms || '',
      authenticationMethod: value.authentication_method || '',
      authenticationReference: value.authentication_reference || '',
      authenticityStatus: value.authenticity_status,
      originalStatus: value.original_status,
      negotiable: value.negotiable,
      metadataSource: value.metadata_source,
      metadata: value.metadata || {},
      supersedesId: value.supersedes_id || null,
      confirmedBy: value.metadata_confirmed_by || null,
      confirmerName: value.metadata_confirmer_name_snapshot || null,
      confirmerEmail: value.metadata_confirmer_email_snapshot || null,
      confirmationNote: value.metadata_confirmation_note || null,
      confirmedAt: value.metadata_confirmed_at || null,
      createdAt: value.created_at,
      updatedAt: value.updated_at
    },
    latestReconciliation: reconciliation ? {
      id: reconciliation.id,
      rulesetVersion: reconciliation.ruleset_version,
      sourceSnapshotSha256: reconciliation.source_snapshot_sha256,
      status: reconciliation.status,
      checks: reconciliation.checks || [],
      reconciledBy: reconciliation.reconciled_by,
      reconcilerName: reconciliation.reconciler_name_snapshot,
      reconcilerEmail: reconciliation.reconciler_email_snapshot || null,
      reconciledAt: reconciliation.reconciled_at
    } : null
  };
}

function carrierReconciliationSha256(snapshot, carrierDocument) {
  const structured = carrierDocument?.structured || carrierDocument || {};
  return sha256(JSON.stringify({
    shipment: snapshot?.shipment || null,
    profile: snapshot?.profile || null,
    lines: snapshot?.lines || [],
    containers: snapshot?.containers || [],
    packages: snapshot?.packages || [],
    carrier: {
      id: structured.id || null,
      version: Number(structured.version || 0),
      ...normalizeCarrierDocument(structured)
    },
    evidence: {
      id: carrierDocument?.id || structured.evidenceDocumentId || null,
      type: carrierDocument?.type || null,
      checksumSha256: carrierDocument?.checksumSha256 || null,
      fileSizeBytes: Number(carrierDocument?.fileSizeBytes || 0)
    }
  }));
}

function requirement(documentType, code, status, fieldPath, message, applicable = true, evidenceIds = []) {
  return { documentType, code, status, fieldPath, message, applicable, evidenceDocumentIds: evidenceIds };
}

module.exports = {
  text,
  object,
  array,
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
};
