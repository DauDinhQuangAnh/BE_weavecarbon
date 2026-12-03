const RULESET_VERSION = 'VN-EU-TEXTILE-2026.09.4';
const CARRIER_RULESET_VERSION = 'R03-CARRIER-RECONCILIATION-2026.09.1';
const DOCUMENT_TYPES = new Set([
  'commercial_invoice', 'packing_list', 'carbon_annex', 'origin_workbook', 'ics2_dataset',
  'vn_customs_handoff', 'eu_import_handoff'
]);
const DOCUMENT_FORMATS = {
  commercial_invoice: new Set(['xlsx', 'pdf']),
  packing_list: new Set(['xlsx', 'pdf']),
  carbon_annex: new Set(['xlsx']),
  origin_workbook: new Set(['json', 'xlsx']),
  ics2_dataset: new Set(['json', 'xlsx']),
  vn_customs_handoff: new Set(['json', 'xlsx']),
  eu_import_handoff: new Set(['json', 'xlsx'])
};
const CORE_DOCUMENT_TYPES = [
  'commercial_invoice', 'packing_list', 'carbon_annex', 'ics2_dataset', 'vn_customs_handoff', 'eu_import_handoff'
];
const CARRIER_EVIDENCE_TYPES = [
  'bill_of_lading', 'carrier_bill_of_lading', 'fbl', 'carrier_fbl',
  'air_waybill', 'airway_bill', 'awb', 'cmr', 'carrier_cmr', 'cim', 'carrier_cim'
];
const INCOTERMS_2020 = new Set(['EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP', 'FAS', 'FOB', 'CFR', 'CIF']);
const TRANSPORT_MODES = new Set(['sea', 'air', 'road', 'rail', 'multimodal']);
const EU_COUNTRY_CODES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR',
  'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'
]);
const REVIEW_ROLE_BY_DOCUMENT = {
  commercial_invoice: 'export_operator',
  packing_list: 'warehouse_reviewer',
  origin_workbook: 'origin_specialist_reviewer',
  ics2_dataset: 'ics2_filing_reviewer',
  vn_customs_handoff: 'customs_declaration_reviewer',
  eu_import_handoff: 'eu_import_declaration_reviewer'
};
const REVIEW_DECISIONS = new Set(['approved', 'rejected', 'changes_requested']);
const MEASUREMENT_BASES = new Set(['per_package', 'group_total']);
const CARRIER_CONTRACT_LEVELS = new Set(['master', 'house', 'direct']);
const CARRIER_METADATA_SOURCES = new Set(['manual', 'ocr_confirmed', 'carrier_api']);
const CARRIER_AUTHENTICITY_STATUSES = new Set(['unverified', 'operator_confirmed', 'issuer_verified', 'rejected']);
const CARRIER_ORIGINAL_STATUSES = new Set(['original', 'copy', 'electronic', 'sea_waybill', 'non_negotiable', 'unknown']);
const CARRIER_FREIGHT_TERMS = new Set(['', 'prepaid', 'collect', 'other']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VN_CUSTOMS_EVENT_EVIDENCE_TYPES = {
  broker_received: new Set(['customs_broker_response']),
  broker_validated: new Set(['customs_broker_response']),
  broker_rejected: new Set(['customs_broker_response']),
  authority_submitted: new Set(['customs_broker_response', 'customs_declaration']),
  authority_accepted: new Set(['customs_authority_response']),
  authority_rejected: new Set(['customs_authority_response']),
  authority_released: new Set(['customs_authority_response']),
  authority_cancelled: new Set(['customs_authority_response']),
  amendment_requested: new Set(['customs_broker_response']),
  amendment_submitted: new Set(['customs_broker_response', 'customs_declaration'])
};
const EU_IMPORT_EVENT_EVIDENCE_TYPES = {
  declarant_received: new Set(['eu_declarant_response']),
  declarant_validated: new Set(['eu_declarant_response']),
  declarant_rejected: new Set(['eu_declarant_response']),
  authority_submitted: new Set(['eu_declarant_response', 'eu_import_declaration']),
  authority_accepted: new Set(['eu_customs_authority_response']),
  authority_rejected: new Set(['eu_customs_authority_response']),
  authority_released: new Set(['eu_customs_authority_response']),
  authority_cancelled: new Set(['eu_customs_authority_response']),
  amendment_requested: new Set(['eu_declarant_response']),
  amendment_submitted: new Set(['eu_declarant_response', 'eu_import_declaration'])
};
const ICS2_EVENT_EVIDENCE_TYPES = {
  filer_received: new Set(['ics2_filer_response']),
  filer_validated: new Set(['ics2_filer_response']),
  filer_rejected: new Set(['ics2_filer_response']),
  authority_registered: new Set(['ics2_customs_response', 'ics2_ens_declaration']),
  authority_rejected: new Set(['ics2_customs_response']),
  risk_referral: new Set(['ics2_customs_response']),
  do_not_load: new Set(['ics2_customs_response']),
  assessment_complete: new Set(['ics2_customs_response']),
  amendment_requested: new Set(['ics2_filer_response']),
  amendment_registered: new Set(['ics2_customs_response', 'ics2_ens_declaration']),
  invalidation_requested: new Set(['ics2_filer_response']),
  invalidated: new Set(['ics2_customs_response'])
};

// Versioned, conservative heading-level gate. It deliberately excludes textile/apparel/footwear
// chapters 61, 62 and 64. A positive match still requires reviewer confirmation against Annex I.
const CBAM_RULESET = {
  version: 'EU-CBAM-ANNEX-I-2026.01',
  effectiveFrom: '2026-01-01',
  prefixes: [
    '2507', '2523', '27160000', '28041000', '2808', '2814', '28342100', '3102', '3105',
    '72', '7301', '7302', '7303', '7304', '7305', '7306', '7307', '7308', '7309', '7310',
    '7311', '7318', '7326', '7601', '7603', '7604', '7605', '7606', '7607', '7608',
    '7609', '7610', '7611', '7612', '7613', '7614', '7616'
  ]
};

module.exports = {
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
  CARRIER_CONTRACT_LEVELS,
  CARRIER_METADATA_SOURCES,
  CARRIER_AUTHENTICITY_STATUSES,
  CARRIER_ORIGINAL_STATUSES,
  CARRIER_FREIGHT_TERMS,
  UUID_REGEX,
  VN_CUSTOMS_EVENT_EVIDENCE_TYPES,
  EU_IMPORT_EVENT_EVIDENCE_TYPES,
  ICS2_EVENT_EVIDENCE_TYPES,
  CBAM_RULESET
};
