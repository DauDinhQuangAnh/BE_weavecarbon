/** English translations for all 15 AI Report definitions, PDF/XLSX UI labels, and standard domain terms. */

const UI_EN = {
  aiReportBadge: 'AI REPORT',
  demoBanner: 'DEMO · sample data, not actual company figures',
  demoTag: 'DEMO',
  demoXlsxSuffix: ' — DEMO (sample data)',
  banner: 'AI-generated assessment — not independently verified',
  tocTitle: 'Contents',
  tocItems: ['1. Summary & key metrics', '2. Findings & assessment', '3. Priority recommendations', '4. Data quality & scope'],
  metaTitle: 'Report details',
  metaLabels: {
    company: 'Company',
    scope: 'Scope',
    period: 'Reporting period',
    created: 'Generated on',
    file: 'Companion file'
  },
  purposeTitle: 'What this report is for',
  audiencePrefix: 'Audience:',
  disclaimerTitle: 'AI-generated assessment — not independently verified',
  disclaimerBody: 'All figures are calculated by WeaveCarbon from company records; AI only interprets them. This is not a certification or assurance opinion. Every figure can be traced in the companion XLSX workbook.',
  summaryTitle: 'Executive Summary',
  bigPictureTitle: 'Key highlights',
  kpisTitle: 'Key Indicators',
  topActionsTitle: 'Immediate actions',
  findingsChapter: 'Findings & Assessment',
  findingsSubtitle: (count, title) => `${count} fixed questions for the ${title} report. Every answer cites reference codes traceable in the companion XLSX workbook.`,
  inThisSection: 'In this section',
  questionPrefix: 'QUESTION',
  confidencePrefix: 'Confidence:',
  actionPrefix: 'Action:',
  recsTitle: 'Priority Recommendations',
  recsSubtitle: 'Derived directly from report figures and ranked by impact. Each action cites its reference code for verification.',
  priorityMatrixTitle: 'Priority order',
  priorityMatrixNote: 'Tackle high-impact, low-effort items first (top-left quadrant). Numbers correspond to the recommendations above.',
  highImpact: 'High impact',
  medLowImpact: 'Medium / low impact',
  lowEffort: 'Lower effort',
  moreEffort: 'Higher effort',
  impactLabel: 'Impact:',
  effortLabel: 'Effort:',
  qualityTitle: 'Data Quality & Scope',
  l3PlusLabel: 'Data at L3 or higher',
  evidenceLabel: 'Figures with evidence',
  verifiedLabel: 'Confirmed or approved',
  assessedLine: (n, lv) => `Assessed ${n} data groups: L1 ${lv.L1} · L2 ${lv.L2} · L3 ${lv.L3} · L4 ${lv.L4} · L5 ${lv.L5}.`,
  noQualityLine: 'No data quality evaluation recorded yet.',
  gapsTitle: 'Data gaps to close',
  gapHeaders: { group: 'Gap', status: 'Status', risk: 'Impact', action: 'Recommended action', deadline: 'Due' },
  cannotAnswerTitle: 'Questions AI could not answer',
  qualityNotesTitle: 'Data notes',
  scopeMethodTitle: 'Scope & Methodology',
  scopeLabel: 'Scope',
  refsLabel: 'Reference frameworks',
  neverLabel: 'This report does not',
  versionTitle: 'Version information',
  questionSetLabel: 'Question set',
  modelLabel: 'Assessment model',
  reportIdLabel: 'Report ID',
  shaLabel: 'Data checksum (SHA-256)',
  reviewedByLabel: 'Reviewed by',
  dateLabel: 'Date:',
  status: { ok: 'OK', watch: 'Watch', risk: 'Risk', missing: 'Missing data' },
  level: { high: 'High', medium: 'Medium', low: 'Low' },
  horizon: { '30d': 'Within 30 days', quarter: 'This quarter', year: 'This year' },
  changeUp: 'Up',
  changeDown: 'Down',
  xlsx: {
    overviewSheet: 'Overview',
    kpisHeader: 'KEY INDICATORS',
    kpiCols: ['Indicator', 'Value', 'Unit', 'Previous period', 'Change (%)', 'Status'],
    qualityHeader: 'DATA QUALITY (ref QUALITY)',
    qualityRows: {
      l3: 'Data at L3 or higher (%)',
      ev: 'Figures with evidence (%)',
      ver: 'Confirmed or approved (%)',
      assessed: 'Assessed data groups',
      levelPrefix: 'Level',
      avg: 'Average quality score (1–5)',
      gaps: 'Data gaps count'
    },
    noData: 'No data',
    contentsHeader: 'WORKBOOK CONTENTS',
    contentsCols: ['Sheet', 'Contents', 'Purpose'],
    howToHeader: 'HOW TO READ',
    howToLines: [
      'The "Key Indicators" table provides an overview; green = OK, amber = Watch, red = Risk, grey = Missing data.',
      'Click any sheet name in "Workbook Contents" to inspect details. Each row carries a "Ref" code matched in the PDF assessment.',
      'All figures are computed by WeaveCarbon from recorded data; the PDF only interprets these numbers.'
    ],
    notesHeader: 'NOTES',
    demoNote: 'This is SAMPLE DATA for evaluation and does not reflect an actual company.',
    refHeader: 'Ref',
    purposePrefix: 'Purpose:',
    footer: (code, ver, sha, id) => `Report ${code} · Version ${ver} · Data SHA-256 ${sha.slice(0, 16)}… · ID ${id}`
  }
};

const DEFINITIONS_EN = {
  'BC-01': {
    title: 'Periodic Carbon Report',
    shortTitle: 'Periodic Carbon',
    purpose: 'Summarizes period emissions, main drivers, anomalies, and immediate actions.',
    audience: 'Executive leadership, ESG manager — monthly or quarterly.',
    questions: {
      'BC01-Q1': 'In summary, what were total emissions this period and how did they change vs the prior period?',
      'BC01-Q2': 'Which facilities and energy sources accounted for the largest share of emissions?',
      'BC01-Q3': 'Was the change driven by production volume or energy efficiency?',
      'BC01-Q4': 'Are there any unusual invoices, readings, or spikes to review?',
      'BC01-Q5': 'Which data points are still estimated or missing supporting evidence?',
      'BC01-Q6': 'How reliable are these figures overall?',
      'BC01-Q7': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Scope 1 + Scope 2 (location-based) calculated from uploaded invoices and approved activities.',
      'Scope 3 and emission offsets are excluded from the Scope 1 + 2 total.'
    ],
    never: [
      'Claim compliance, certification, or independent verification',
      'Invent figures absent from the data pack',
      'Name individuals or compare against other companies'
    ]
  },
  'BC-02': {
    title: 'Facility GHG Inventory (Form 06)',
    shortTitle: 'Facility GHG (Form 06)',
    purpose: 'Assesses facility-level GHG inventory readiness under Vietnam Form 06 for submission or verification.',
    audience: 'Environmental / ESG lead — annual reporting cycle.',
    questions: {
      'BC02-Q1': 'In summary, how ready is the Form 06 facility GHG dossier?',
      'BC02-Q2': 'What are total Scope 1 and Scope 2 emissions, and which sources dominate?',
      'BC02-Q3': 'Which mandatory Form 06 checklist items are still missing or incomplete?',
      'BC02-Q4': 'Which emission factors are still secondary or pending approval?',
      'BC02-Q5': 'Is supporting evidence complete and locked for verification?',
      'BC02-Q6': 'How reliable are these inventory figures?',
      'BC02-Q7': 'What should be fixed first before submission or third-party review?'
    },
    scopeNotes: [
      'Prepared for internal readiness review under Decree 06/2022/ND-CP and Decree 119/2025/ND-CP.',
      'Does not replace official regulatory filings or accredited verification.'
    ],
    never: [
      'Declare the dossier compliant with Form 06 or accepted by regulators',
      'Invent figures absent from the data pack',
      'Name individuals or compare against other companies'
    ]
  },
  'BC-03': {
    title: 'Corporate GHG Inventory',
    shortTitle: 'Corporate GHG Inventory',
    purpose: 'Full-year corporate GHG picture across Scope 1, dual Scope 2, and separately disclosed Scope 3.',
    audience: 'Board, ESG lead, international buyers — annual.',
    questions: {
      'BC03-Q1': 'In summary, what are total corporate Scope 1 + 2 emissions and how do they compare to the base year?',
      'BC03-Q2': 'How do location-based and market-based Scope 2 emissions compare?',
      'BC03-Q3': 'How are emissions distributed across Scope 1, Scope 2, and separately reported Scope 3?',
      'BC03-Q4': 'Are offsets, removals, or biogenic CO₂ properly separated from gross emissions?',
      'BC03-Q5': 'Are there structural changes requiring base-year recalculation or excluded categories?',
      'BC03-Q6': 'How reliable are these inventory figures and is there an assurance record?',
      'BC03-Q7': 'What should be prioritized before external disclosure?'
    },
    scopeNotes: [
      'Gross total includes Scope 1 + Scope 2 (location-based); Scope 3 is disclosed separately.',
      'Offsets, removals, and biogenic CO₂ are never netted against gross emissions.'
    ],
    never: [
      'Claim GHG Protocol or ISO 14064-1 compliance, certification, or verification without an assurance record',
      'Net offsets or removals against gross Scope 1 + 2 totals',
      'Merge Scope 3 into the Scope 1 + 2 gross total'
    ]
  },
  'BC-04': {
    title: 'Product Carbon Footprint (PCF)',
    shortTitle: 'Product PCF',
    purpose: 'Shows per-unit and per-kg carbon footprint by lifecycle stage, material hotspots, and data quality.',
    audience: 'R&D, merchandisers, EU/US buyers — per product or collection.',
    questions: {
      'BC04-Q1': 'In summary, what is the carbon footprint per unit and per kg of this product?',
      'BC04-Q2': 'Which lifecycle stages (materials, manufacturing, packaging, transport) drive emissions most?',
      'BC04-Q3': 'Which raw materials or components are the largest hotspots?',
      'BC04-Q4': 'How much of the footprint relies on primary data vs secondary/proxy factors?',
      'BC04-Q5': 'How does this product compare against prior versions or the portfolio?',
      'BC04-Q6': 'How reliable is this PCF figure for buyer disclosure?',
      'BC04-Q7': 'Which actions will reduce this product footprint or improve data quality fastest?'
    },
    scopeNotes: [
      'Cradle-to-gate or cradle-to-destination boundary as declared in the PCF study.',
      'Secondary emission factors are flagged separately from supplier-specific primary data.'
    ],
    never: [
      'Claim ISO 14067 compliance, certification, or independent verification',
      'Claim the product is carbon neutral, net zero, or eco-friendly',
      'Invent figures absent from the data pack'
    ]
  },
  'BC-05': {
    title: 'Shipment Carbon Report',
    shortTitle: 'Shipment Carbon',
    purpose: 'Calculates total shipment emissions (cradle-to-gate production + actual transport legs) for export buyers.',
    audience: 'Export logistics, international buyers — per shipment.',
    questions: {
      'BC05-Q1': 'In summary, what are total shipment emissions (production + transport) per unit and per kg?',
      'BC05-Q2': 'How are emissions split between production and transport legs?',
      'BC05-Q3': 'Which transport leg contributes the most emissions?',
      'BC05-Q4': 'How does this shipment compare against the previous shipment?',
      'BC05-Q5': 'Are there missing legs, weight gaps, or unverified data points?',
      'BC05-Q6': 'What should be done before sharing this report with the buyer?'
    },
    scopeNotes: [
      'Production part excludes built-in product transport estimates to avoid double counting with actual shipment legs.',
      'Textiles/apparel are outside EU CBAM Annex I scope.'
    ],
    never: [
      'Mention CBAM as applicable to apparel/textile shipments',
      'Treat missing leg distances or weights as zero emissions',
      'Claim certification or independent verification'
    ]
  },
  'BC-06': {
    title: 'Allowance & MRV Position',
    shortTitle: 'Allowance & MRV',
    purpose: 'Tracks inventoried Scope 1 + 2 emissions against allocated allowances and projects year-end surplus or shortfall.',
    audience: 'Facility environmental lead — quarterly and year-end.',
    questions: {
      'BC06-Q1': 'In summary, what share of the allocated allowance has been used so far?',
      'BC06-Q2': 'At the current run rate, what is the projected year-end surplus or shortfall?',
      'BC06-Q3': 'Which mitigation initiatives affect this allowance position?',
      'BC06-Q4': 'How reliable are these figures?',
      'BC06-Q5': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Emissions = Scope 1 + Scope 2 (location-based) from the linked facility inventory.',
      'Run-rate projection = YTD emissions ÷ months with data × 12. Positive = shortfall, negative = surplus.',
      'Reference credit records are for internal tracking only and do not establish registry ownership.'
    ],
    never: [
      'Advise buying or selling allowances or carbon credits',
      'State allowance shortfall/surplus without disclosing unconfirmed draft or prior-year credits',
      'Claim compliance or verification'
    ]
  },
  'BC-07': {
    title: 'Mitigation Roadmap',
    shortTitle: 'Mitigation Roadmap',
    purpose: 'Tracks active decarbonization initiatives: planned scenario reductions vs completed, evidenced progress.',
    audience: 'Leadership, ESG lead — quarterly or annually.',
    questions: {
      'BC07-Q1': 'In summary, is the company on track to meet its emission reduction target?',
      'BC07-Q2': 'Which initiatives deliver the largest reductions and which are behind schedule?',
      'BC07-Q3': 'Which reductions have monitoring evidence and which remain projected?',
      'BC07-Q4': 'How far is the roadmap from the target?',
      'BC07-Q5': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Target = sum of active initiative targets (cancelled initiatives excluded).',
      'Evidenced reductions require completed status plus monitoring or verification documentation.'
    ],
    never: [
      'Merge projected scenario reductions with evidenced completed reductions',
      'Subtract initiative reductions from gross inventoried emissions',
      'Estimate CapEx or payback without cost data'
    ]
  },
  'BC-08': {
    title: 'CBAM Embedded Emissions (Annex I Goods Only)',
    shortTitle: 'CBAM Embedded Emissions',
    purpose: 'Prepares specific embedded emissions per tonne for EU CBAM Annex I goods (iron/steel, cement, aluminium, fertilizers, electricity, hydrogen).',
    audience: 'Export & environmental teams in Annex I sectors — quarterly or on importer request.',
    questions: {
      'BC08-Q1': 'In summary, which goods fall under CBAM Annex I scope and why?',
      'BC08-Q2': 'What are specific embedded emissions per tonne, and what share uses actual facility data vs sector/default factors?',
      'BC08-Q3': 'Which importer-required CBAM items are missing or need review?',
      'BC08-Q4': 'How reliable are these embedded emission figures?',
      'BC08-Q5': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Scope screening uses versioned Annex I CN codes; prefix-only matches require customs/legal confirmation.',
      'Does not calculate CBAM financial liability or certificate prices.'
    ],
    never: [
      'Confirm CBAM applicability when a CN code is only a prefix match',
      'Conclude all emissions are actual facility data when precursors use sector factors',
      'Calculate CBAM certificate costs or financial obligations'
    ]
  },
  'BC-09': {
    title: 'Data Quality & Gap Assessment',
    shortTitle: 'Data Quality & Gaps',
    purpose: 'Pinpoints missing evidence, low-tier L1–L2 records, and prioritized data closure actions before deadlines.',
    audience: 'ESG operations & data owners — monthly.',
    questions: {
      'BC09-Q1': 'In summary, what is the current overall data quality tier and evidence coverage?',
      'BC09-Q2': 'Which high-impact data gaps pose the greatest risk right now?',
      'BC09-Q3': 'Which data streams rely on L1–L2 estimates or proxy factors?',
      'BC09-Q4': 'Which deadlines are most urgent?',
      'BC09-Q5': 'How has data quality trended compared with the previous period?',
      'BC09-Q6': 'What should be closed first over the next 30 days?'
    },
    scopeNotes: [
      'WeaveCarbon uses a 5-tier quality scale where L5 is highest (>= 4.5) and L1 is lowest (< 1.5).'
    ],
    never: [
      'Claim audit readiness or verification approval',
      'Name individuals or compare against other companies'
    ]
  },
  'BC-10': {
    title: 'Evidence Pack Readiness (Buyer / Verifier)',
    shortTitle: 'Evidence Pack',
    purpose: 'Audits product evidence bundle completeness, document expiry, PCF version sync, and share links before external handoff.',
    audience: 'ESG lead, buyers, third-party verifiers — before sending a bundle.',
    questions: {
      'BC10-Q1': 'In summary, how ready is this evidence pack for the target recipient?',
      'BC10-Q2': 'Are any documents expired, rejected, unlocked, or tied to an outdated PCF calculation?',
      'BC10-Q3': 'What questions or follow-ups is the recipient most likely to raise?',
      'BC10-Q4': 'What is the status of active share links and evidence coverage?',
      'BC10-Q5': 'What must be fixed before issuing or sharing the pack?'
    },
    scopeNotes: [
      'Verifier recipient mode enforces stricter checks than Buyer mode (formal issuance, locked evidence, period metadata, prior assurance).'
    ],
    never: [
      'Promise or predict that the buyer or verifier will accept the pack',
      'Count expired or revoked share links as active'
    ]
  },
  'BC-11': {
    title: 'Supplier Carbon & Materiality',
    shortTitle: 'Supplier Materiality',
    purpose: 'Ranks suppliers by carbon, climate risk, and production dependency, and tracks Scope 3 primary data coverage.',
    audience: 'Procurement, ESG lead — quarterly or annually.',
    questions: {
      'BC11-Q1': 'In summary, which suppliers require the highest attention and why?',
      'BC11-Q2': 'What share of supply-chain emissions comes from primary supplier data vs estimates or proxies?',
      'BC11-Q3': 'Which suppliers have overdue or pending data requests?',
      'BC11-Q4': 'If a critical supplier faces a climate disruption, how would production be affected?',
      'BC11-Q5': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Materiality scores follow the approved weighted model; supplier scores await specialist review.',
      'Primary supplier data, estimates, and proxy factors are tracked separately.'
    ],
    never: [
      'Recommend terminating contracts with any supplier',
      'Invent figures absent from the data pack'
    ]
  },
  'BC-12': {
    title: 'Physical Climate Risk Screening',
    shortTitle: 'Climate Risk',
    purpose: 'Screens facilities and supplier sites for physical climate hazards (heat, drought, extreme rainfall).',
    audience: 'Executive leadership — annually or when opening new sites.',
    questions: {
      'BC12-Q1': 'In summary, which sites face the highest climate risk and from which hazards?',
      'BC12-Q2': 'How certain is this screening (dataset, spatial resolution, specialist review)?',
      'BC12-Q3': 'Which facilities or suppliers combine high climate risk with high production dependency?',
      'BC12-Q4': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Climate datasets are uncalibrated locally and not specialist-approved: all outputs are initial screening only.',
      'Flooding and cyclones are not yet included in the screening dataset.'
    ],
    never: [
      'Forecast specific weather events (date, location, intensity)',
      'Estimate financial damages without loss data'
    ]
  },
  'BC-13': {
    title: 'Export Shipment Dossier',
    shortTitle: 'Export Dossier',
    purpose: 'Single-pass review of shipment export documents: completeness, cross-checks, missing mandatory fields, and broker status.',
    audience: 'Export operations — per shipment prior to broker handoff.',
    questions: {
      'BC13-Q1': 'In summary, is the export dossier complete and up to date?',
      'BC13-Q2': 'Do documents match across package count, weight, invoice value, and HS codes?',
      'BC13-Q3': 'Which mandatory document fields are still missing?',
      'BC13-Q4': 'Which documents remain in draft or unapproved status?',
      'BC13-Q5': 'What must be resolved before handing the dossier to the broker or importer?'
    },
    scopeNotes: [
      'Cross-check tolerances: gross/net weight <= 0.5%, invoice value <= 0.1%, package count exact match.',
      'WeaveCarbon prepares handoff data for brokers/importers and does not file directly with customs.'
    ],
    never: [
      'State that documents are valid for customs clearance or will be accepted by customs',
      'Imply WeaveCarbon submits directly to customs authorities'
    ]
  },
  'BC-14': {
    title: 'Product Market Compliance',
    shortTitle: 'Market Compliance',
    purpose: 'Screens potentially applicable market rules, compliance dossier status, and environmental claims for a product.',
    audience: 'Export & quality teams — before entering a target market.',
    questions: {
      'BC14-Q1': 'In summary, which regulatory requirements may apply to this product in the target market?',
      'BC14-Q2': 'Which requirements have dossiers in place and which are still missing?',
      'BC14-Q3': 'Are there upcoming requirements taking effect or expiring dossiers to prepare for?',
      'BC14-Q4': 'Do registered environmental claims have sufficient substantiation?',
      'BC14-Q5': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Automated screening has limited scope; every requirement is flagged as potentially applicable pending legal/specialist confirmation.'
    ],
    never: [
      'Draw legal conclusions such as "compliant" or "no action needed"',
      'Confirm a requirement does not apply without specialist review'
    ]
  },
  'BC-15': {
    title: 'WeaveNode Telemetry & Metering',
    shortTitle: 'WeaveNode Operations',
    purpose: 'Monitors IoT meter uptime, missing telemetry hours, main-vs-submeter variance, and utility bill reconciliation.',
    audience: 'Engineering & energy leads — monthly.',
    questions: {
      'BC15-Q1': 'In summary, which metering devices currently have issues?',
      'BC15-Q2': 'How many metering hours were lost this period and which streams are affected?',
      'BC15-Q3': 'Do submeters reconcile with the main meter and the utility electricity bill?',
      'BC15-Q4': 'What should be prioritized over the next 30 days?'
    },
    scopeNotes: [
      'Missing telemetry hours are computed over each device active window (Vietnam time) and are never treated as zero consumption.',
      'Months with missing main-meter telemetry are not concluded as bill mismatches.'
    ],
    never: [
      'Treat missing telemetry intervals as zero energy consumption',
      'Claim calibration or verification approval'
    ]
  }
};

const EXACT_PHRASE_EN = {
  // Statuses & risk levels
  'Ổn': 'OK',
  'Cần chú ý': 'Watch',
  'Rủi ro': 'Risk',
  'Thiếu dữ liệu': 'Missing data',
  'Cao': 'High',
  'Trung bình': 'Medium',
  'Thấp': 'Low',
  'Thiếu': 'Missing',
  'Đủ': 'Complete',
  'Có': 'Yes',
  'Không': 'No',
  'Khớp': 'Match',
  'Lệch': 'Mismatch',
  'Vượt': 'Over',
  'Vượt ngưỡng': 'Over threshold',
  'Chưa có': 'Not available',
  'Chưa tạo': 'Not created',
  'Chưa xác nhận': 'Unconfirmed',
  'Chưa áp dụng': 'Not applied',
  'Cần rà soát': 'Needs review',
  'Cần kiểm tra': 'Needs check',
  'Cần xử lý': 'Action required',
  'Chờ duyệt': 'Pending approval',
  'Chờ rà soát': 'Pending review',
  'Nháp': 'Draft',
  'Bản nháp tham chiếu': 'Reference draft',
  'Đã nhận': 'Received',
  'Đang chờ': 'Pending',
  'Quá hạn': 'Overdue',
  'Đã duyệt': 'Approved',
  'Đã duyệt nội bộ': 'Internally approved',
  'Đã phát hành': 'Issued',
  'Sẵn sàng, chưa phát hành': 'Ready, not issued',
  'Yêu cầu sửa': 'Changes requested',
  'Đang thực hiện': 'In progress',
  'Hoàn thành': 'Completed',
  'Đã hủy': 'Cancelled',
  'Trễ hạn': 'Delayed',
  'Hết hạn': 'Expired',
  'Sắp hết hạn': 'Expiring soon',
  'Hoạt động': 'Active',
  'Cảnh báo': 'Warning',
  'Mất kết nối': 'Offline',
  'Đã thu hồi': 'Revoked',
  'Không áp dụng': 'N/A',
  'Bắt buộc': 'Mandatory',
  'Khuyến nghị': 'Recommended',
  'Cần có': 'Required',
  'Tùy chọn': 'Optional',
  'Cơ sở': 'Facility',
  'Nhà cung cấp': 'Supplier',
  'Ước tính': 'Estimated',
  'Hệ số thay thế': 'Proxy factor',
  'Số liệu của nhà cung cấp': 'Supplier-specific data',
  'Chưa có số liệu': 'No data',
  'Số liệu thực tế của cơ sở': 'Facility actual data',
  'Hệ số gói ngành (chưa có số NCC tiền chất)': 'Sector pack factor (no supplier precursor data)',
  'Có khả năng áp dụng': 'Potentially applicable',
  'Cần chuyên gia xác nhận': 'Specialist confirmation required',
  'Đồng hồ thiếu dữ liệu': 'Meter missing telemetry',
  'Ngoài phạm vi dữ liệu': 'Out of dataset scope',
  'Tọa độ thô': 'Coarse coordinates',
  'Phụ thuộc một nguồn': 'Single-source dependency',
  // Common headers & units
  'Mã': 'Ref',
  'Mã dòng': 'Row Ref',
  'Mã bản ghi': 'Record ID',
  'Mã sáng kiến': 'Initiative ID',
  'Mã tuyên bố': 'Claim ID',
  'Mã NCC': 'Supplier ID',
  'Mục': 'Item',
  'Nội dung': 'Details',
  'Chỉ tiêu': 'Metric',
  'Giá trị': 'Value',
  'Đơn vị': 'Unit',
  'Ghi chú': 'Notes',
  'Trạng thái': 'Status',
  'Kết quả': 'Result',
  'Nhóm dữ liệu': 'Data group',
  'Mức ảnh hưởng': 'Impact',
  'Việc cần làm': 'Action required',
  'Hạn': 'Due date',
  'Khoảng trống dữ liệu': 'Data Gaps',
  'Nguồn & phương pháp': 'Sources & Methodology',
  'Khung tham chiếu': 'Reference framework',
  'Phạm vi & giới hạn': 'Scope & limitations',
  'tấn': 't',
  'giờ': 'hrs',
  'tháng': 'months',
  'thiết bị': 'devices',
  'nhà cung cấp': 'suppliers',
  'sáng kiến': 'initiatives',
  'địa điểm': 'sites',
  'yêu cầu': 'items',
  'chứng từ': 'docs',
  'hồ sơ': 'dossiers',
  'tuyên bố': 'claims',
  'thông tin': 'items',
  'trường': 'fields',
  'đánh giá': 'assessments',
  'tCO₂e/tấn': 'tCO₂e/t',
  '% hạn ngạch': '% allowance',
  '% mục tiêu': '% target',
  '% phát thải chuỗi cung ứng': '% supply-chain emissions',
  '% thời gian thiết bị còn hiệu lực': '% active device uptime'
};

const KPI_LABEL_EN = {
  'Tổng phát thải Scope 1 + 2': 'Total Scope 1 + 2 emissions',
  'Tổng phát thải Scope 1 + 2 (theo lưới điện)': 'Total Scope 1 + 2 emissions (location-based)',
  'Phát thải Scope 1': 'Scope 1 emissions',
  'Phát thải Scope 2 (theo lưới điện)': 'Scope 2 emissions (location-based)',
  'Phát thải Scope 2 (theo hợp đồng)': 'Scope 2 emissions (market-based)',
  'Phát thải Scope 3 (báo riêng)': 'Scope 3 emissions (disclosed separately)',
  'So với năm cơ sở': 'Change vs base year',
  'Đã dùng hạn ngạch': 'Allowance used',
  'Phát thải đã kiểm kê (Scope 1 + 2)': 'Inventoried emissions (Scope 1 + 2)',
  'Hạn ngạch được phân bổ': 'Allocated allowance',
  'Dự phóng cả năm nếu giữ tốc độ': 'Full-year run-rate projection',
  'Thiếu (+) / thừa (−) nếu giữ tốc độ': 'Projected shortfall (+) / surplus (−)',
  'Thiếu (+) / thừa (−) nếu đạt giảm dự kiến': 'Projected position after planned mitigation',
  'Mục tiêu giảm (các sáng kiến còn hiệu lực)': 'Reduction target (active initiatives)',
  'Giảm dự kiến theo kịch bản': 'Planned scenario reductions',
  'Đã hoàn thành, có bằng chứng': 'Completed & evidenced reductions',
  'Tiến độ đã có bằng chứng': 'Evidenced target progress',
  'Sáng kiến đang thực hiện': 'Active initiatives in progress',
  'Sáng kiến trễ hạn': 'Delayed initiatives',
  'Phát thải nội hàm trên mỗi tấn': 'Specific embedded emissions per tonne',
  'Phát thải trực tiếp trên mỗi tấn': 'Specific direct emissions per tonne',
  'Phát thải gián tiếp trên mỗi tấn': 'Specific indirect emissions per tonne',
  'Phát thải của tiền chất trên mỗi tấn': 'Precursor embedded emissions per tonne',
  'Sản lượng của kỳ': 'Period production output',
  'Thông tin nhà nhập khẩu thường cần': 'Importer-required CBAM items',
  'Chứng từ cần có đã sẵn sàng': 'Required export docs ready',
  'Chỉ tiêu đối chiếu khớp': 'Cross-check metrics matched',
  'Trường bắt buộc còn thiếu / sai': 'Missing / invalid mandatory fields',
  'Chứng từ nháp hoặc chưa duyệt': 'Draft or unapproved documents',
  'Chứng từ có thể đã cũ': 'Potentially stale documents',
  'Tổng giá trị hóa đơn': 'Total invoice value',
  'Yêu cầu có khả năng áp dụng': 'Potentially applicable requirements',
  'Cần chuyên gia xác nhận': 'Specialist confirmation needed',
  'Hồ sơ bắt buộc đã có': 'Mandatory dossiers in place',
  'Hồ sơ hết hạn hoặc sắp hết hạn': 'Expired or expiring dossiers',
  'Tuyên bố môi trường chưa sẵn sàng': 'Environmental claims not ready',
  'Thông tin đầu vào còn thiếu': 'Missing screening inputs',
  'Nhà cung cấp ưu tiên cao': 'High-priority suppliers',
  'Nhà cung cấp đã chấm điểm': 'Scored suppliers',
  'Có số liệu thật từ nhà cung cấp': 'Primary supplier-data coverage',
  'Nhà cung cấp chưa có số liệu carbon': 'Suppliers without carbon data',
  'Yêu cầu dữ liệu chưa phản hồi': 'Unanswered data requests',
  'Nhà cung cấp là nguồn duy nhất': 'Single-source suppliers',
  'Địa điểm rủi ro mức cao': 'High-risk sites',
  'Địa điểm đã đánh giá': 'Screened sites',
  'Đánh giá cần chuyên gia rà soát': 'Assessments pending specialist review',
  'Rủi ro cao và phụ thuộc lớn': 'High risk & high dependency sites',
  'Hiểm họa chưa đánh giá': 'Unassessed site-hazard pairs',
  'Địa điểm có tọa độ thô': 'Sites with coarse coordinates',
  'Thiết bị đang có vấn đề': 'Devices with active issues',
  'Thiết bị đã đăng ký': 'Registered metering devices',
  'Giờ mất dữ liệu đo': 'Missing telemetry hours',
  'Thời gian có dữ liệu': 'Active telemetry coverage',
  'Lệch đồng hồ tổng – nhánh': 'Main vs submeter variance',
  'Lệch đồng hồ so với hóa đơn': 'Main meter vs utility bill variance'
};

module.exports = { UI_EN, DEFINITIONS_EN, EXACT_PHRASE_EN, KPI_LABEL_EN };
