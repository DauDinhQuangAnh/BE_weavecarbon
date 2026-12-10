/**
 * Định nghĩa các loại Báo cáo AI (Đợt 1: BC-01, 02, 04, 09; Đợt 2: BC-03, 05, 10).
 * Nội dung câu hỏi lấy nguyên văn từ docs/superpowers/specs/2026-12-04-ai-reports-design.md (Phần 3).
 */

const Q_DL = { text: 'Số liệu này tin được đến đâu?', basis: 'Mức chất lượng L1–L5, % có chứng từ, khoảng trống' };
const Q_HD = { text: 'Nên làm gì trước trong 30 ngày tới?', basis: 'Tổng hợp các câu trước + khoảng trống' };

function questions(prefix, items) {
  return items.map((item, index) => ({ id: `${prefix}-Q${index + 1}`, text: item.text, basis: item.basis }));
}

const COMMON_NEVER = [
  'Tuyên bố hồ sơ đạt chuẩn, tuân thủ, được chứng nhận hoặc đã thẩm tra',
  'Đưa ra con số không có trong gói số liệu',
  'Nêu tên người hoặc so sánh với doanh nghiệp khác'
];

const DEFINITIONS = [
  {
    code: 'BC-01',
    group: 'Định kỳ',
    title: 'Báo cáo carbon định kỳ',
    shortTitle: 'Carbon định kỳ',
    purpose: 'Kỳ này phát thải bao nhiêu, do đâu, có gì bất thường và nên làm gì.',
    audience: 'Giám đốc nhà máy, phụ trách ESG/sản xuất — họp giao ban tháng hoặc quý.',
    subject: 'company_or_facility',
    params: [
      { key: 'period', label: 'Kỳ báo cáo', type: 'period', required: true, help: 'Tháng (YYYY-MM) hoặc quý (YYYY-Q1…Q4).' },
      { key: 'facilityName', label: 'Cơ sở', type: 'text', required: false, help: 'Để trống = toàn doanh nghiệp.' }
    ],
    questions: questions('BC01', [
      { text: 'Tóm lại, kỳ này phát thải bao nhiêu và tăng hay giảm so với kỳ trước?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Nguồn nào phát thải nhiều nhất, và nguồn nào thay đổi nhiều nhất?', basis: 'Sheet Theo nguồn & Scope' },
      { text: 'Phát thải tăng/giảm là do sản xuất nhiều/ít hơn, hay do dùng năng lượng hiệu quả hơn/kém hơn?', basis: 'Sheet Cường độ phát thải: phát thải so với sản lượng' },
      { text: 'Có số liệu nào bất thường cần kiểm tra lại không?', basis: 'Các dòng vượt ngưỡng; chênh lệch hóa đơn và đồng hồ đo' },
      { text: 'Cơ sở hoặc dây chuyền nào đang kéo phát thải lên?', basis: 'Sheet Theo cơ sở & quy trình' },
      Q_DL,
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Gọi đây là báo cáo kiểm kê chính thức', 'Đưa ra con số dự báo không có trong gói số liệu'],
    scopeNotes: [
      'Báo cáo quản trị nội bộ theo kỳ, không thay thế báo cáo kiểm kê khí nhà kính chính thức.',
      'Phạm vi gồm Scope 1 (nhiên liệu đốt tại cơ sở) và Scope 2 (điện mua vào) từ hóa đơn điện/nhiên liệu đã nhập và các hoạt động Scope 1–2 đã duyệt; hóa đơn trùng chứng từ với hoạt động đã duyệt chỉ tính một lần (cùng quy tắc Kiểm kê GHG).'
    ],
    references: ['GHG Protocol Corporate Standard', 'Hệ số phát thải lưới điện Việt Nam theo nguồn ghi trên từng hóa đơn']
  },
  {
    code: 'BC-02',
    group: 'Kiểm kê KNK',
    title: 'Kiểm kê khí nhà kính cấp cơ sở (Mẫu 06)',
    shortTitle: 'Mẫu 06 cấp cơ sở',
    purpose: 'Hồ sơ kiểm kê KNK cấp cơ sở theo Mẫu 06 đã sẵn sàng để nộp/thẩm tra đến đâu.',
    audience: 'Phụ trách môi trường của cơ sở thuộc danh mục phải kiểm kê — mỗi năm, trước hạn nộp.',
    subject: 'facility',
    params: [
      { key: 'reportingYear', label: 'Năm kiểm kê', type: 'year', required: true },
      { key: 'caseReference', label: 'Mã hồ sơ MRV', type: 'text', required: false, help: 'Để trống = hồ sơ mới nhất của năm.' }
    ],
    questions: questions('BC02', [
      { text: 'Tóm lại, tổng phát thải năm của cơ sở là bao nhiêu và đã đủ dữ liệu để lập Mẫu 06 chưa?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Mục nào trong Mẫu 06 còn trống hoặc chưa có chứng từ?', basis: 'Sheet Mẫu 06 + Khoảng trống dữ liệu' },
      { text: 'Năm nay chênh bao nhiêu so với năm trước, và có cần giải thích khi nộp không?', basis: 'So sánh năm (chỉ hỏi khi có dữ liệu năm trước)' },
      { text: 'Hệ số phát thải đang dùng có đúng phiên bản hiện hành không, có hệ số nào là ước tính hoặc tự khai không?', basis: 'Sheet Hệ số phát thải & GWP' },
      { text: 'Kế hoạch đo lường đã có và đã bao phủ hết các nguồn phát thải chưa?', basis: 'Sheet Kế hoạch đo lường đối chiếu với Nguồn phát thải' },
      Q_DL,
      { text: 'Cần làm gì để kịp hạn nộp?', basis: 'Tổng hợp các câu trước + khoảng trống' }
    ]),
    never: [...COMMON_NEVER, 'Nói hồ sơ hợp lệ hay đã đạt yêu cầu của cơ quan quản lý', 'Khẳng định cơ sở thuộc hoặc không thuộc diện bắt buộc kiểm kê'],
    scopeNotes: [
      'Đây là bản rà soát mức sẵn sàng đi kèm, không phải Mẫu 06 để nộp. Bản in Mẫu 06 xuất riêng và không chứa nội dung AI.',
      'WeaveCarbon không nộp hồ sơ cho cơ quan quản lý và không thay thế đơn vị thẩm định.'
    ],
    references: ['Mẫu 06 — Thông tư 17/2022/TT-BTNMT', 'Thông tư 38/2023/TT-BCT', 'Nghị định 06/2022/NĐ-CP, 119/2025/NĐ-CP, 83/2026/NĐ-CP', 'Quyết định 13/2024/QĐ-TTg, 42/2026/QĐ-TTg']
  },
  {
    code: 'BC-03',
    group: 'Kiểm kê KNK',
    wave: 2,
    title: 'Kiểm kê khí nhà kính cấp doanh nghiệp',
    shortTitle: 'Kiểm kê KNK doanh nghiệp',
    purpose: 'Bức tranh phát thải cả năm của toàn doanh nghiệp theo GHG Protocol / ISO 14064-1, phục vụ buyer, báo cáo ESG và chuẩn bị thẩm tra.',
    audience: 'Ban giám đốc, phụ trách ESG; thường gửi buyer hoặc bên thẩm tra — mỗi năm.',
    subject: 'company',
    params: [
      { key: 'reportingYear', label: 'Năm kiểm kê', type: 'year', required: true },
      { key: 'inventoryReference', label: 'Mã bản kiểm kê', type: 'text', required: false, help: 'Để trống = bản kiểm kê mới nhất của năm.' }
    ],
    questions: questions('BC03', [
      { text: 'Tóm lại, năm nay doanh nghiệp phát thải bao nhiêu, Scope nào lớn nhất?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'So với năm cơ sở, phát thải thay đổi thế nào? Có cần tính lại năm cơ sở không (do đổi ranh giới hoặc phương pháp)?', basis: 'Sheet So với năm cơ sở' },
      { text: 'Scope 2 tính theo hai cách khác nhau bao nhiêu, vì sao?', basis: 'Sheet Scope 2 hai cách + Theo Scope & khí' },
      { text: 'Scope 3 đã tính những hạng mục nào, loại trừ hạng mục nào, phần loại trừ có đáng kể không?', basis: 'Sheet Scope 3 hạng mục' },
      { text: 'Nếu đưa đi thẩm tra độc lập, phần nào dễ bị hỏi nhất?', basis: 'Khoảng trống + chất lượng dữ liệu theo nguồn' },
      Q_DL,
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Trừ lượng bù trừ (offset), lượng loại bỏ hay CO₂ sinh học vào tổng phát thải',
      'Nói bản kiểm kê "đã được thẩm tra" khi chưa có bản ghi thẩm tra thật', 'Gộp Scope 3 sàng lọc với Scope 1–2 thành một con số chung'],
    scopeNotes: [
      'Số liệu lấy nguyên từ bản kiểm kê KNK doanh nghiệp đã lập trên WeaveCarbon (ranh giới, năm cơ sở, Scope 3 theo đúng bản kiểm kê).',
      'Tổng phát thải là tổng gộp; CO₂ sinh học, lượng loại bỏ và tín chỉ bù trừ báo cáo tách riêng, không trừ vào tổng.',
      'Bản kiểm kê nội bộ; chỉ được gọi là đã thẩm tra khi có bản ghi thẩm tra độc lập kèm chứng từ.'
    ],
    references: ['GHG Protocol Corporate Standard (2004)', 'GHG Protocol Scope 2 Guidance (2015)', 'GHG Protocol Scope 3 Standard', 'ISO 14064-1:2018']
  },
  {
    code: 'BC-04',
    group: 'Sản phẩm & lô hàng',
    title: 'Dấu chân carbon sản phẩm (PCF)',
    shortTitle: 'PCF sản phẩm',
    purpose: 'Mỗi sản phẩm phát thải bao nhiêu, phần nào gây ra và con số tin được đến đâu.',
    audience: 'Kinh doanh (trả lời buyer), R&D, phụ trách ESG — khi buyer hỏi hoặc ra sản phẩm mới.',
    subject: 'product',
    params: [
      { key: 'mode', label: 'Chế độ', type: 'select', required: true, options: [{ value: 'single', label: 'Một sản phẩm' }, { value: 'portfolio', label: 'Danh mục sản phẩm' }] },
      { key: 'productId', label: 'Sản phẩm', type: 'product', required: false, help: 'Để trống = sản phẩm phát thải cao nhất.', emptyLabel: 'Sản phẩm phát thải cao nhất' }
    ],
    questions: questions('BC04', [
      { text: 'Tóm lại, sản phẩm này phát thải bao nhiêu trên mỗi đơn vị, giai đoạn nào chiếm nhiều nhất?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Nguyên liệu nào đóng góp nhiều nhất, và nếu thay thế thì giảm được khoảng bao nhiêu?', basis: 'Sheet Định mức nguyên liệu + kịch bản tính sẵn (nếu có)' },
      { text: 'Con số này đã tính những gì và chưa tính những gì?', basis: 'Ranh giới, quy tắc cắt bỏ trong Nguồn & phương pháp' },
      { text: 'So với lần tính trước, kết quả thay đổi vì sao?', basis: 'So sánh phiên bản tính' },
      { text: 'Đã có thể gửi con số này cho buyer chưa, cần ghi chú gì kèm theo?', basis: 'Chất lượng dữ liệu, ranh giới, trạng thái xác minh' },
      Q_DL,
      Q_HD
    ]),
    portfolioQuestions: {
      'BC04-Q1': 'Sản phẩm nào phát thải cao nhất trên mỗi kg?',
      'BC04-Q2': 'Nhóm sản phẩm nào nên ưu tiên cải thiện trước?'
    },
    never: [...COMMON_NEVER, 'Gọi là PCF đã xác minh theo ISO 14067', 'So sánh với sản phẩm của đối thủ', 'Dùng các cụm carbon thấp, thân thiện môi trường'],
    scopeNotes: [
      'Ranh giới mặc định: từ nguyên liệu đến cổng nhà máy (cradle-to-gate) cộng vận chuyển và bao bì đã khai báo.',
      'Kết quả chưa được bên độc lập xác minh theo ISO 14067.'
    ],
    references: ['ISO 14067:2018', 'GHG Protocol Product Standard']
  },
  {
    code: 'BC-05',
    group: 'Sản phẩm & lô hàng',
    wave: 2,
    title: 'Carbon theo lô hàng',
    shortTitle: 'Carbon lô hàng',
    purpose: 'Phát thải gắn với một lô hàng xuất khẩu (sản xuất + vận chuyển), để gửi kèm cho khách hàng hoặc đối chiếu nội bộ.',
    audience: 'Kinh doanh, xuất nhập khẩu — mỗi khi có lô hàng cần số liệu carbon.',
    subject: 'shipment',
    params: [
      { key: 'shipmentReference', label: 'Mã lô hàng', type: 'text', required: false, help: 'Để trống = lô hàng mới nhất.' },
      { key: 'includeTransport', label: 'Tính cả vận chuyển', type: 'select', required: true,
        options: [{ value: 'yes', label: 'Có — sản xuất + vận chuyển' }, { value: 'no', label: 'Không — chỉ phần sản xuất' }] }
    ],
    questions: questions('BC05', [
      { text: 'Tóm lại, lô này phát thải bao nhiêu, tính ra mỗi sản phẩm / mỗi kg là bao nhiêu?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Sản xuất và vận chuyển mỗi phần chiếm bao nhiêu? Chặng nào nặng nhất?', basis: 'Sheet Phân bổ & quy tắc + Các chặng vận chuyển' },
      { text: 'Phát thải của lô được chia cho từng sản phẩm theo cách nào?', basis: 'Sheet Phân bổ & quy tắc (cách chia, phiên bản PCF)' },
      { text: 'Lô này cao hay thấp hơn các lô cùng sản phẩm trước đó?', basis: 'So sánh với các lô trước (hệ thống tính sẵn)' },
      Q_DL,
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Liên hệ lô hàng với CBAM khi hàng không thuộc Phụ lục I (dệt may không thuộc CBAM)',
      'Gọi đây là dấu chân carbon sản phẩm chính thức theo ISO 14067', 'Coi chặng chưa có số liệu là phát thải bằng 0'],
    scopeNotes: [
      'Phần sản xuất = số lượng × phát thải nguyên liệu, sản xuất và bao bì của mỗi sản phẩm theo lần tính PCF mới nhất.',
      'Phần vận chuyển = tổng các chặng đã ghi cho lô (quãng đường × hệ số × khối lượng); ước tính vận chuyển trong PCF sản phẩm không cộng thêm để tránh tính hai lần.',
      'Tính mọi chặng đã ghi đến điểm cuối của lô; báo cáo theo lô sản xuất (phân bổ năng lượng theo lô) chưa có trong bản này.'
    ],
    references: ['GHG Protocol Product Standard', 'ISO 14083:2023 (phát thải vận tải)', 'GLEC Framework v3']
  },
  {
    code: 'BC-06',
    group: 'Kiểm kê KNK',
    wave: 3,
    title: 'Hạn ngạch & MRV',
    shortTitle: 'Hạn ngạch',
    purpose: 'Theo dõi phát thải đã kiểm kê so với hạn ngạch được cơ quan có thẩm quyền phân bổ, và dự phóng thừa / thiếu cuối năm.',
    audience: 'Phụ trách môi trường của cơ sở được phân bổ hạn ngạch — theo quý và cuối năm.',
    subject: 'facility',
    params: [{ key: 'reportingYear', label: 'Năm', type: 'year', required: true }],
    questions: questions('BC06', [
      { text: 'Tóm lại, đến nay cơ sở đã dùng bao nhiêu phần trăm hạn ngạch?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Nếu giữ tốc độ hiện tại, cuối kỳ sẽ thừa hay thiếu khoảng bao nhiêu?', basis: 'Sheet Dự phóng cuối kỳ (tính sẵn)' },
      { text: 'Những sáng kiến giảm phát thải nào đang ảnh hưởng đến kết quả này?', basis: 'Sheet Sáng kiến ảnh hưởng' },
      Q_DL,
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Khuyên mua/bán hạn ngạch hay tín chỉ', 'Nói về sở hữu, chuyển nhượng hay nộp trả hạn ngạch',
      'Trừ hạn ngạch hay tín chỉ vào tổng phát thải đã kiểm kê', 'Nêu mức thiếu / thừa hạn ngạch mà không nói rõ phần tín chỉ còn là bản nháp, chưa có chứng từ hoặc khác năm báo cáo'],
    scopeNotes: [
      'Phát thải = Scope 1 + Scope 2 theo lưới điện của cơ sở, lấy từ bản kiểm kê gắn với vị thế hạn ngạch.',
      'Dự phóng "giữ tốc độ" = lũy kế ÷ số tháng đã có dữ liệu × 12. Dương = thiếu hạn ngạch, âm = thừa.',
      'Bản ghi phân bổ và tín chỉ chỉ để tham chiếu nội bộ; không chứng minh quyền sở hữu, chuyển nhượng hay nộp trả trên hệ thống đăng ký.'
    ],
    references: ['Nghị định 06/2022/NĐ-CP', 'Nghị định 119/2025/NĐ-CP', 'Quyết định 699/QĐ-BNNMT (thí điểm phân bổ)', 'Nghị định 29/2026/NĐ-CP (sàn giao dịch)']
  },
  {
    code: 'BC-07',
    group: 'Định kỳ',
    wave: 3,
    title: 'Lộ trình giảm phát thải',
    shortTitle: 'Giảm phát thải',
    purpose: 'Theo dõi các sáng kiến giảm phát thải: tiến độ, lượng giảm dự kiến so với phần đã hoàn thành và đã có bằng chứng.',
    audience: 'Ban giám đốc, phụ trách ESG — theo quý hoặc năm.',
    subject: 'company',
    params: [],
    questions: questions('BC07', [
      { text: 'Tóm lại, doanh nghiệp có đang đi đúng hướng để đạt mục tiêu giảm phát thải không?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Sáng kiến nào giảm được nhiều nhất, sáng kiến nào đang chậm?', basis: 'Sheet Danh sách sáng kiến' },
      { text: 'Phần giảm nào đã có bằng chứng, phần nào mới là dự kiến?', basis: 'Trạng thái bằng chứng của sáng kiến' },
      { text: 'Còn cách mục tiêu bao xa?', basis: 'Sheet So với mục tiêu' },
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Tính chi phí đầu tư hay thời gian hoàn vốn khi không có dữ liệu chi phí',
      'Gộp lượng giảm dự kiến với lượng đã đạt', 'Trừ lượng giảm của sáng kiến vào tổng phát thải đã kiểm kê'],
    scopeNotes: [
      'Mục tiêu = tổng mục tiêu giảm của các sáng kiến còn hiệu lực (không tính sáng kiến đã hủy); dùng bản mới nhất của mỗi sáng kiến và kịch bản.',
      'Giảm dự kiến = tổng lượng giảm của các kịch bản "theo kế hoạch"; kịch bản thận trọng / bất lợi chỉ để tham khảo.',
      '"Đã hoàn thành, có bằng chứng" = lượng giảm theo kịch bản của sáng kiến đã hoàn thành và có chứng từ giám sát hoặc xác minh — chưa phải số đo thực tế.'
    ],
    references: ['GHG Protocol Mitigation Goal Standard', 'Nghị định 06/2022/NĐ-CP', 'Quyết định 232/QĐ-TTg']
  },
  {
    code: 'BC-08',
    group: 'Thị trường & CBAM',
    wave: 3,
    title: 'CBAM (chỉ hàng thuộc Phụ lục I)',
    shortTitle: 'CBAM',
    purpose: 'Chuẩn bị số liệu phát thải nội hàm trên mỗi tấn cho hàng thuộc Phụ lục I của CBAM (xi măng, sắt thép, nhôm, phân bón, điện, hydro) để cung cấp cho nhà nhập khẩu EU.',
    audience: 'Xuất khẩu, phụ trách môi trường của doanh nghiệp ngành nặng — theo quý hoặc khi nhà nhập khẩu yêu cầu.',
    subject: 'goods',
    params: [
      { key: 'cnCode', label: 'Mã CN của hàng', type: 'text', required: true, placeholder: '7208 51 00', help: 'Mã CN 8 chữ số. Hàng dệt may (chương 61/62) và giày dép (chương 64) không thuộc CBAM.' },
      { key: 'period', label: 'Kỳ', type: 'text', required: false, placeholder: '2026 hoặc 2026-Q2', help: 'Để trống = bản tính thí điểm mới nhất của ngành.' },
      { key: 'importerName', label: 'Nhà nhập khẩu EU', type: 'text', required: false, help: 'Tùy chọn, in trên bìa báo cáo.' }
    ],
    questions: questions('BC08', [
      { text: 'Tóm lại, những mặt hàng nào thuộc phạm vi CBAM và vì sao?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Phát thải nội hàm trên mỗi tấn là bao nhiêu, đang dùng số thực tế hay giá trị mặc định?', basis: 'Sheet Phát thải trực tiếp và gián tiếp' },
      { text: 'Còn thiếu dữ liệu gì mà nhà nhập khẩu EU thường yêu cầu?', basis: 'Khoảng trống dữ liệu theo danh mục yêu cầu' },
      Q_DL,
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Tính nghĩa vụ tài chính hay giá chứng chỉ CBAM', 'Khẳng định hàng thuộc phạm vi CBAM khi mã CN chỉ khớp tiền tố',
      'Kết luận toàn bộ là số liệu thực tế hoặc "chưa dùng giá trị mặc định" khi còn tiền chất tính theo hệ số gói ngành'],
    scopeNotes: [
      'Sàng lọc phạm vi dùng bảng mã Phụ lục I có phiên bản của hệ thống; mã chỉ khớp tiền tố cần hải quan / pháp lý rà soát.',
      'Phát thải nội hàm lấy từ bản tính thí điểm của gói ngành (chưa được chuyên gia phê duyệt); phần biểu mẫu chính thức của EU sẽ làm sau.',
      'Báo cáo không tính nghĩa vụ tài chính hay giá chứng chỉ CBAM.'
    ],
    references: ['Regulation (EU) 2023/956 (CBAM)', 'Implementing Regulation (EU) 2023/1773']
  },
  {
    code: 'BC-09',
    group: 'Đo lường & dữ liệu',
    title: 'Chất lượng dữ liệu & khoảng trống',
    shortTitle: 'Chất lượng dữ liệu',
    purpose: 'Dữ liệu đang thiếu ở đâu, chất lượng thế nào, ai cần bổ sung gì và trước hạn nào.',
    audience: 'Người nhập liệu, phụ trách ESG — hằng tháng hoặc trước một báo cáo lớn.',
    subject: 'company',
    params: [
      { key: 'purpose', label: 'Mục đích kiểm tra', type: 'select', required: true, options: [
        { value: 'general', label: 'Chung' }, { value: 'mau06', label: 'Chuẩn bị Mẫu 06' },
        { value: 'pcf', label: 'Chuẩn bị PCF' }, { value: 'buyer', label: 'Chuẩn bị gói cho buyer' }
      ] },
      { key: 'asOf', label: 'Tính đến ngày', type: 'date', required: false, help: 'Để trống = hôm nay.' }
    ],
    questions: questions('BC09', [
      { text: 'Tóm lại, dữ liệu hiện đủ và tốt đến mức nào?', basis: 'Sheet Tổng quan, Chất lượng dữ liệu' },
      { text: 'Khoảng trống nào ảnh hưởng lớn nhất đến kết quả phát thải?', basis: 'Khoảng trống rủi ro cao gắn với nguồn lớn' },
      { text: 'Việc nào đã quá hạn hoặc sắp đến hạn?', basis: 'Sheet Khoảng trống: hạn, trạng thái' },
      { text: 'Dữ liệu nào đang dùng số ước tính hoặc tự khai mà có thể thay bằng số thực tế?', basis: 'Trạng thái ước tính / tự khai' },
      { text: 'So với tháng trước, chất lượng dữ liệu tốt lên hay xấu đi?', basis: 'So sánh kỳ (tính sẵn)' },
      Q_HD
    ]),
    never: [...COMMON_NEVER],
    scopeNotes: ['Báo cáo nội bộ về độ đầy đủ và chất lượng dữ liệu; không đánh giá tính hợp pháp của hồ sơ.'],
    references: ['Thang chất lượng dữ liệu WeaveCarbon L1–L5 (5 tiêu chí: thời gian, địa lý, công nghệ, độ đầy đủ, độ tin cậy)']
  },
  {
    code: 'BC-10',
    group: 'Đo lường & dữ liệu',
    wave: 2,
    title: 'Gói bằng chứng (cho buyer / bên xác minh)',
    shortTitle: 'Gói bằng chứng',
    purpose: 'Rà soát mức sẵn sàng của gói bằng chứng trước khi gửi buyer hoặc bên xác minh: số liệu, chứng từ, hệ số, lịch sử rà soát.',
    audience: 'Phụ trách ESG; người nhận là buyer hoặc bên thẩm tra — mỗi lần chuẩn bị gửi gói.',
    subject: 'evidence_bundle',
    params: [
      { key: 'productId', label: 'Sản phẩm', type: 'product', required: false, help: 'Để trống = gói bằng chứng hoàn tất gần nhất.', emptyLabel: 'Gói bằng chứng hoàn tất gần nhất' },
      { key: 'recipient', label: 'Người nhận', type: 'select', required: true,
        options: [{ value: 'buyer', label: 'Buyer (khách hàng)' }, { value: 'verifier', label: 'Bên xác minh / thẩm tra' }] }
    ],
    questions: questions('BC10', [
      { text: 'Tóm lại, gói này đã đủ để gửi đi chưa?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Số liệu nào chưa có chứng từ đi kèm?', basis: 'Sheet Độ phủ bằng chứng' },
      { text: 'Bên nhận có thể sẽ hỏi gì, và gói đã có câu trả lời chưa?', basis: 'Sheet Yêu cầu bên nhận (theo loại người nhận)' },
      { text: 'Có chứng từ nào hết hạn, chưa duyệt hoặc không khớp số liệu không?', basis: 'Sheet Mục lục bằng chứng: trạng thái, mã băm; sheet Hệ số & phiên bản' },
      { text: 'Cần bổ sung gì trước khi gửi?', basis: 'Tổng hợp các câu trước + khoảng trống' }
    ]),
    never: [...COMMON_NEVER, 'Nói gói "đạt chuẩn thẩm tra" hay "đủ điều kiện được chấp nhận"', 'Hứa hoặc dự đoán bên nhận sẽ chấp nhận gói',
      'Gọi kết quả thẩm tra khác với bản ghi thẩm tra đã lưu'],
    scopeNotes: [
      'Gói ZIP bất biến và link chia sẻ có thời hạn vẫn tạo ở trang Gói bằng chứng; báo cáo này chỉ rà soát mức sẵn sàng của gói đã tạo.',
      'Bản này áp dụng cho gói bằng chứng theo sản phẩm (dấu chân carbon sản phẩm).',
      'Độ phủ chứng từ theo quy tắc của gói: mỗi mục tính cần chứng từ hoạt động và chứng từ hệ số có ghi kỳ và gắn đúng mục.'
    ],
    references: ['ISO 14067:2018', 'ISO 14064-3:2019 (xác minh)', 'GHG Protocol Product Standard']
  },
  {
    code: 'BC-11',
    group: 'Chuỗi cung ứng',
    wave: 4,
    title: 'Nhà cung cấp & mức độ trọng yếu',
    shortTitle: 'Nhà cung cấp',
    purpose: 'Cho biết nhà cung cấp nào quan trọng nhất xét theo carbon, rủi ro khí hậu và mức phụ thuộc, và dữ liệu nhà cung cấp đã đủ chưa (phục vụ Scope 3).',
    audience: 'Mua hàng, phụ trách ESG — theo quý hoặc năm.',
    subject: 'supplier',
    params: [
      { key: 'period', label: 'Kỳ', type: 'text', required: false, placeholder: '2026 hoặc 2026-Q4', help: 'Để trống = lần chấm điểm mới nhất của mỗi nhà cung cấp.' },
      { key: 'modelReference', label: 'Mô hình trọng số', type: 'text', required: false, help: 'Mã mô hình đã duyệt; để trống = mô hình đã duyệt mới nhất.' },
      { key: 'supplierGroup', label: 'Nhóm nhà cung cấp', type: 'text', required: false, placeholder: 'Vải', help: 'Nhóm mua hàng; để trống = mọi nhóm.' }
    ],
    questions: questions('BC11', [
      { text: 'Tóm lại, những nhà cung cấp nào cần chú ý nhất và vì sao?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Bao nhiêu phần phát thải chuỗi cung ứng đã có số liệu thật từ nhà cung cấp?', basis: 'Sheet Độ phủ dữ liệu' },
      { text: 'Nhà cung cấp nào chưa phản hồi yêu cầu dữ liệu?', basis: 'Sheet Yêu cầu dữ liệu' },
      { text: 'Nếu một nhà cung cấp quan trọng gặp sự cố khí hậu, ảnh hưởng đến sản xuất ra sao?', basis: 'Điểm phụ thuộc và điểm khí hậu' },
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Khuyên ngừng hợp tác với nhà cung cấp'],
    scopeNotes: [
      'Điểm trọng yếu tính theo mô hình trọng số đã duyệt; điểm của từng nhà cung cấp chưa được chuyên gia rà soát.',
      'Số liệu carbon của nhà cung cấp có thể là số do nhà cung cấp gửi, số ước tính hoặc hệ số thay thế — được tách riêng.'
    ],
    references: ['GHG Protocol Scope 3 Standard', 'GHG Protocol Corporate Value Chain (Scope 3) — dữ liệu riêng của nhà cung cấp']
  },
  {
    code: 'BC-12',
    group: 'Chuỗi cung ứng',
    wave: 4,
    title: 'Rủi ro khí hậu',
    shortTitle: 'Rủi ro khí hậu',
    purpose: 'Sàng lọc rủi ro khí hậu vật lý (nắng nóng, hạn hán, mưa cực đoan) cho cơ sở và địa điểm nhà cung cấp.',
    audience: 'Ban giám đốc — mỗi năm hoặc khi mở cơ sở mới.',
    subject: 'location',
    params: [
      { key: 'scenarioKind', label: 'Loại kịch bản', type: 'select', required: true, options: [{ value: 'historical', label: 'Quan trắc (lịch sử)' }, { value: 'projection', label: 'Dự phóng' }] },
      { key: 'subjects', label: 'Địa điểm', type: 'select', required: true, options: [{ value: 'all', label: 'Cơ sở và nhà cung cấp' }, { value: 'facilities', label: 'Chỉ cơ sở' }, { value: 'suppliers', label: 'Chỉ nhà cung cấp' }] }
    ],
    questions: questions('BC12', [
      { text: 'Tóm lại, địa điểm nào có rủi ro cao nhất và với loại hiểm họa nào?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Đánh giá này chắc chắn đến đâu (nguồn dữ liệu, độ phân giải)?', basis: 'Sheet Nguồn & mô hình' },
      { text: 'Cơ sở hoặc nhà cung cấp nào vừa rủi ro cao vừa quan trọng với sản xuất?', basis: 'Danh sách ưu tiên + điểm phụ thuộc' },
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Dự báo một sự kiện cụ thể (ngày, nơi, cường độ)', 'Đưa ra con số thiệt hại bằng tiền khi không có dữ liệu'],
    scopeNotes: [
      'Dữ liệu khí hậu chưa hiệu chỉnh tại chỗ và chưa có chuyên gia duyệt: mọi kết quả là sàng lọc ban đầu.',
      'Hệ thống mới sàng lọc nắng nóng, hạn hán, mưa cực đoan; ngập và bão chưa có trong bộ dữ liệu.',
      'Mức phơi nhiễm và dễ tổn thương (1–5) do doanh nghiệp tự chấm kèm lý do.'
    ],
    references: ['ERA5-Land (Copernicus)', 'CMIP6', 'TCFD — rủi ro vật lý']
  },
  {
    code: 'BC-13',
    group: 'Sản phẩm & lô hàng',
    wave: 3,
    title: 'Bộ hồ sơ lô hàng xuất khẩu',
    shortTitle: 'Hồ sơ lô hàng',
    purpose: 'Rà soát một lần cho cả bộ chứng từ của lô hàng: đủ chưa, các chứng từ có khớp nhau không, còn thiếu gì trước khi giao cho broker hoặc nhà nhập khẩu.',
    audience: 'Xuất nhập khẩu — mỗi lô hàng, trước khi giao hồ sơ.',
    subject: 'shipment',
    params: [{ key: 'shipmentReference', label: 'Mã lô hàng', type: 'text', required: false, help: 'Để trống = lô hàng mới nhất có hồ sơ xuất khẩu.' }],
    questions: questions('BC13', [
      { text: 'Tóm lại, bộ hồ sơ của lô hàng này đã đủ chứng từ chưa?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Các chứng từ có khớp nhau không (số kiện, trọng lượng, giá trị, mã HS)?', basis: 'Sheet Đối chiếu chéo' },
      { text: 'Còn trường thông tin bắt buộc nào bị thiếu?', basis: 'Sheet Trường còn thiếu (trường bắt buộc)' },
      { text: 'Chứng từ nào vẫn đang ở dạng nháp hoặc chưa duyệt?', basis: 'Sheet Danh mục chứng từ' },
      { text: 'Cần làm gì trước khi giao hồ sơ cho broker / nhà nhập khẩu?', basis: 'Tổng hợp các câu trước + khoảng trống' }
    ]),
    never: [...COMMON_NEVER, 'Nói chứng từ "hợp lệ để thông quan" hay sẽ được hải quan chấp nhận', 'Ngụ ý WeaveCarbon nộp trực tiếp cho hải quan'],
    scopeNotes: [
      'Các chứng từ giữ nguyên định dạng, quy trình duyệt và mã kiểm tra hiện có; báo cáo này chỉ rà soát bản mới nhất của từng loại.',
      'Đối chiếu chéo dùng dữ liệu lô hàng hiện tại: trọng lượng cho phép lệch 0,5 %, giá trị lệch 0,1 %, số kiện phải bằng nhau.',
      'WeaveCarbon chuẩn bị dữ liệu để bàn giao cho broker / nhà nhập khẩu, không nộp trực tiếp cho cơ quan hải quan.'
    ],
    references: ['Incoterms 2020', 'Hệ thống VNACCS/VCIS (dữ liệu bàn giao)', 'EU Union Customs Code — ICS2', 'Hiệp định EVFTA — quy tắc xuất xứ']
  },
  {
    code: 'BC-14',
    group: 'Thị trường & CBAM',
    wave: 3,
    title: 'Tuân thủ sản phẩm theo thị trường',
    shortTitle: 'Tuân thủ thị trường',
    purpose: 'Với một sản phẩm và một thị trường: những yêu cầu nào có khả năng áp dụng, yêu cầu nào đã có hồ sơ, còn thiếu gì.',
    audience: 'Xuất khẩu, chất lượng — khi chuẩn bị bán sản phẩm vào một thị trường.',
    subject: 'product',
    params: [
      { key: 'productId', label: 'Sản phẩm', type: 'product', required: false, help: 'Để trống = sản phẩm của lô hàng xuất khẩu gần nhất.', emptyLabel: 'Sản phẩm của lô hàng xuất khẩu gần nhất' },
      { key: 'market', label: 'Thị trường', type: 'select', required: true, options: [{ value: 'EU', label: 'Liên minh châu Âu (EU)' }] },
      { key: 'assessmentDate', label: 'Ngày đánh giá', type: 'date', required: false, help: 'Áp dụng quy định theo ngày hiệu lực; để trống = hôm nay.' }
    ],
    questions: questions('BC14', [
      { text: 'Tóm lại, sản phẩm này khi bán vào thị trường này cần lưu ý những yêu cầu nào?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Yêu cầu nào đã có hồ sơ, yêu cầu nào chưa?', basis: 'Sheet Trạng thái hồ sơ' },
      { text: 'Có yêu cầu nào sắp có hiệu lực cần chuẩn bị trước không?', basis: 'Ngày hiệu lực trong ma trận và hạn của hồ sơ' },
      { text: 'Các tuyên bố môi trường đang dùng (ví dụ “tái chế”) đã có hồ sơ chứng minh chưa?', basis: 'Sheet Tuyên bố môi trường' },
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Kết luận pháp lý "đã tuân thủ" hay "không cần làm gì"', 'Khẳng định một yêu cầu không áp dụng khi chưa có chuyên gia xác nhận'],
    scopeNotes: [
      'Bộ quy tắc sàng lọc khả năng áp dụng cho thị trường EU có phạm vi giới hạn; mỗi yêu cầu chỉ ở mức "có khả năng áp dụng, cần chuyên gia xác nhận".',
      'Đánh giá khả năng áp dụng và tuyên bố môi trường lấy từ lô hàng xuất khẩu gần nhất có sản phẩm này; hồ sơ lấy từ chứng từ tuân thủ đã gắn với sản phẩm.',
      'Quy định truy xuất nguồn gốc trong nước (Nghị định 37/2026 và 372/2026, hiệu lực 01/01/2027) chưa có trong bộ quy tắc.'
    ],
    references: ['Regulation (EU) 1007/2011', 'Regulation (EU) 2023/988 (GPSR)', 'Regulation (EC) 1907/2006 (REACH)', 'Regulation (EU) 2025/40 (PPWR)']
  },
  {
    code: 'BC-15',
    group: 'Đo lường & dữ liệu',
    wave: 4,
    title: 'Vận hành WeaveNode & đo lường',
    shortTitle: 'WeaveNode',
    purpose: 'Cho biết thiết bị đo hoạt động thế nào và dữ liệu đo tin được đến đâu: thiết bị mất kết nối, giờ mất dữ liệu, chênh giữa đồng hồ tổng và đồng hồ nhánh, chênh với hóa đơn.',
    audience: 'Kỹ thuật, phụ trách năng lượng — hằng tháng.',
    subject: 'facility',
    params: [
      { key: 'period', label: 'Kỳ báo cáo', type: 'period', required: true, help: 'Tháng (YYYY-MM) hoặc quý (YYYY-Q1…Q4), theo giờ Việt Nam.' },
      { key: 'facilityReference', label: 'Cơ sở', type: 'text', required: false, placeholder: 'CS-01', help: 'Mã cơ sở; để trống = mọi cơ sở có WeaveNode.' },
      { key: 'deviceReference', label: 'Thiết bị', type: 'text', required: false, placeholder: 'WN-01', help: 'Mã thiết bị; để trống = mọi thiết bị.' }
    ],
    questions: questions('BC15', [
      { text: 'Tóm lại, thiết bị nào đang có vấn đề?', basis: 'Sheet Tổng quan: KPI và so sánh kỳ' },
      { text: 'Kỳ này mất bao nhiêu giờ dữ liệu đo, và ảnh hưởng đến số liệu nào?', basis: 'Sheet Mất dữ liệu đo' },
      { text: 'Tổng các đồng hồ nhánh có khớp với đồng hồ tổng và hóa đơn điện không?', basis: 'Sheet Đối soát đồng hồ + Đồng hồ và hóa đơn' },
      Q_HD
    ]),
    never: [...COMMON_NEVER, 'Coi khoảng thời gian không có dữ liệu là tiêu thụ bằng 0'],
    scopeNotes: [
      'Giờ mất dữ liệu tính trong thời gian thiết bị còn hiệu lực (từ lúc đăng ký đến lúc thu hồi), theo giờ Việt Nam.',
      'Đồng hồ so với hóa đơn: chỉ so đồng hồ tổng điện năng với hóa đơn điện cùng tên cơ sở và tháng; tháng có giờ mất dữ liệu không kết luận lệch.'
    ],
    references: ['GHG Protocol — dữ liệu đo trực tiếp', 'Hồ sơ hiệu chuẩn thiết bị đo']
  }
].map((definition) => Object.freeze({ version: '1.0.0', questionSetVersion: '1.0.0', wave: 1, ...definition }));

const { localizeDefinition } = require('./i18n/localize');

const BY_CODE = new Map(DEFINITIONS.map((definition) => [definition.code, definition]));

function listDefinitions(locale = 'vi') {
  return locale === 'en' ? DEFINITIONS.map((d) => localizeDefinition(d, 'en')) : DEFINITIONS;
}

function getDefinition(code, locale = 'vi') {
  const def = BY_CODE.get(String(code || '').toUpperCase()) || null;
  return def && locale === 'en' ? localizeDefinition(def, 'en') : def;
}

/** Dạng công khai cho API/FE: tham số + câu hỏi, không gồm quy tắc nội bộ cho AI. */
function publicDefinitions(locale = 'vi') {
  return listDefinitions(locale).map((d) => ({
    code: d.code, title: d.title, shortTitle: d.shortTitle, purpose: d.purpose, audience: d.audience, version: d.version, wave: d.wave,
    params: d.params, questions: d.questions.map(({ id, text }) => ({ id, text })), scopeNotes: d.scopeNotes
  }));
}

module.exports = { listDefinitions, getDefinition, publicDefinitions };
