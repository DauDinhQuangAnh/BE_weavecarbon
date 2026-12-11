'use strict';

/**
 * Tiêu đề phân tích chuyên môn (VI/EN) cho từng mã câu hỏi BC-01..BC-15,
 * giúp phần phân tích trong PDF mang văn phong báo cáo doanh nghiệp / kiểm toán ESG
 * thay vì dạng hỏi–đáp chatbot.
 */
const ANALYSIS_TITLES = {
  // BC-01 — Báo cáo carbon định kỳ
  'BC01-Q1': { vi: 'Diễn biến tổng phát thải kỳ báo cáo', en: 'Period total emissions overview' },
  'BC01-Q2': { vi: 'Cơ cấu nguồn phát thải trọng yếu & biến động', en: 'Primary emission sources and key drivers' },
  'BC01-Q3': { vi: 'Hiệu suất năng lượng & cường độ phát thải', en: 'Energy efficiency and emissions intensity' },
  'BC01-Q4': { vi: 'Điểm bất thường số liệu cần đối chiếu', en: 'Data anomalies requiring verification' },
  'BC01-Q5': { vi: 'Phân bổ phát thải theo cơ sở & dây chuyền', en: 'Facility and production-line attribution' },
  'BC01-Q6': { vi: 'Đánh giá mức độ tin cậy của bộ số liệu', en: 'Overall data reliability assessment' },
  'BC01-Q7': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-02 — Kiểm kê KNK cấp cơ sở (Mẫu 06)
  'BC02-Q1': { vi: 'Tổng phát thải cơ sở & mức độ sẵn sàng Mẫu 06', en: 'Facility total emissions and Form 06 readiness' },
  'BC02-Q2': { vi: 'Các hạng mục Mẫu 06 còn thiếu hoặc chưa đủ chứng từ', en: 'Incomplete Form 06 items and evidence gaps' },
  'BC02-Q3': { vi: 'Biến động so với năm trước & yêu cầu giải trình', en: 'Year-on-year variance and disclosure notes' },
  'BC02-Q4': { vi: 'Tính cập nhật & nguồn gốc hệ số phát thải', en: 'Emission factor currency and provenance' },
  'BC02-Q5': { vi: 'Độ bao phủ của kế hoạch đo lường & giám sát', en: 'Monitoring plan coverage across sources' },
  'BC02-Q6': { vi: 'Đánh giá mức độ tin cậy của hồ sơ kiểm kê', en: 'Inventory data reliability assessment' },
  'BC02-Q7': { vi: 'Kế hoạch hoàn thiện trước thời hạn nộp', en: 'Pre-submission completion plan' },

  // BC-03 — Kiểm kê KNK cấp doanh nghiệp
  'BC03-Q1': { vi: 'Tổng quan phát thải toàn doanh nghiệp theo Scope', en: 'Enterprise emissions overview by Scope' },
  'BC03-Q2': { vi: 'So sánh năm cơ sở & điều kiện tính lại', en: 'Base-year comparison and recalculation review' },
  'BC03-Q3': { vi: 'Đối chiếu Scope 2 theo lưới điện và theo hợp đồng', en: 'Location-based vs market-based Scope 2 analysis' },
  'BC03-Q4': { vi: 'Phạm vi Scope 3 & đánh giá trọng yếu phần loại trừ', en: 'Scope 3 coverage and exclusion materiality' },
  'BC03-Q5': { vi: 'Trọng điểm rủi ro khi thẩm tra độc lập', en: 'Key scrutiny areas for third-party verification' },
  'BC03-Q6': { vi: 'Đánh giá mức độ tin cậy của dữ liệu kiểm kê', en: 'Inventory data reliability assessment' },
  'BC03-Q7': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-04 — Dấu chân carbon sản phẩm (PCF)
  'BC04-Q1': { vi: 'Dấu chân carbon đơn vị & giai đoạn trọng yếu', en: 'Unit carbon footprint and dominant lifecycle stage' },
  'BC04-Q2': { vi: 'Đóng góp nguyên liệu & tiềm năng thay thế', en: 'Material hotspots and substitution potential' },
  'BC04-Q3': { vi: 'Ranh giới hệ thống & phạm vi loại trừ', en: 'System boundary and excluded stages' },
  'BC04-Q4': { vi: 'Nguyên nhân biến động so với lần tính trước', en: 'Variance drivers vs prior calculation' },
  'BC04-Q5': { vi: 'Mức sẵn sàng cung cấp số liệu cho đối tác mua hàng', en: 'Buyer disclosure readiness and caveats' },
  'BC04-Q6': { vi: 'Đánh giá mức độ tin cậy của hồ sơ PCF', en: 'PCF data reliability assessment' },
  'BC04-Q7': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-05 — Carbon theo lô hàng
  'BC05-Q1': { vi: 'Tổng phát thải lô hàng & cường độ đơn vị', en: 'Shipment total emissions and unit intensity' },
  'BC05-Q2': { vi: 'Cơ cấu sản xuất — vận chuyển & chặng trọng yếu', en: 'Production vs transport split and heaviest leg' },
  'BC05-Q3': { vi: 'Phương pháp phân bổ phát thải cho từng sản phẩm', en: 'Product-level emissions allocation method' },
  'BC05-Q4': { vi: 'So sánh hiệu suất carbon với các lô hàng trước', en: 'Benchmark against prior comparable shipments' },
  'BC05-Q5': { vi: 'Đánh giá mức độ tin cậy của dữ liệu lô hàng', en: 'Shipment data reliability assessment' },
  'BC05-Q6': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-06 — Hạn ngạch & MRV
  'BC06-Q1': { vi: 'Tỷ lệ sử dụng hạn ngạch phát thải lũy kế', en: 'Cumulative quota utilization to date' },
  'BC06-Q2': { vi: 'Dự phóng vị thế thừa / thiếu hạn ngạch cuối kỳ', en: 'Projected end-of-period quota position' },
  'BC06-Q3': { vi: 'Đóng góp của các sáng kiến giảm phát thải vào vị thế', en: 'Mitigation initiative contribution to position' },
  'BC06-Q4': { vi: 'Đánh giá mức độ tin cậy của dữ liệu MRV', en: 'MRV data reliability assessment' },
  'BC06-Q5': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-07 — Lộ trình giảm phát thải
  'BC07-Q1': { vi: 'Đánh giá tiến độ chung so với mục tiêu giảm phát thải', en: 'Overall trajectory against reduction targets' },
  'BC07-Q2': { vi: 'Hiệu quả sáng kiến trọng điểm & hạng mục chậm tiến độ', en: 'Leading initiatives and delayed actions' },
  'BC07-Q3': { vi: 'Phân tách kết quả đã có bằng chứng và mức dự kiến', en: 'Evidenced reductions vs planned estimates' },
  'BC07-Q4': { vi: 'Khoảng cách còn lại tới mục tiêu', en: 'Remaining gap to emissions target' },
  'BC07-Q5': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-08 — CBAM (Phụ lục I)
  'BC08-Q1': { vi: 'Sàng lọc phạm vi hàng hóa theo Phụ lục I CBAM', en: 'CBAM Annex I scope screening assessment' },
  'BC08-Q2': { vi: 'Phát thải nội hàm đơn vị & cơ cấu số liệu thực tế', en: 'Embedded emissions intensity and actual-data share' },
  'BC08-Q3': { vi: 'Hạng mục thông tin còn thiếu theo yêu cầu nhà nhập khẩu EU', en: 'Missing disclosures required by EU importers' },
  'BC08-Q4': { vi: 'Đánh giá mức độ tin cậy của bộ số liệu CBAM', en: 'CBAM dataset reliability assessment' },
  'BC08-Q5': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-09 — Chất lượng dữ liệu & khoảng trống
  'BC09-Q1': { vi: 'Tổng quan mức độ đầy đủ và chất lượng dữ liệu', en: 'Overall data completeness and quality profile' },
  'BC09-Q2': { vi: 'Các khoảng trống dữ liệu có tác động trọng yếu nhất', en: 'Highest-impact data gaps on emissions accuracy' },
  'BC09-Q3': { vi: 'Hạng mục bổ sung đã quá hạn hoặc sắp đến hạn', en: 'Overdue and upcoming remediation deadlines' },
  'BC09-Q4': { vi: 'Cơ hội thay thế số ước tính bằng dữ liệu đo thực tế', en: 'Opportunities to replace estimates with primary data' },
  'BC09-Q5': { vi: 'Xu hướng cải thiện chất lượng dữ liệu theo kỳ', en: 'Month-on-month data quality trajectory' },
  'BC09-Q6': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-10 — Gói bằng chứng
  'BC10-Q1': { vi: 'Đánh giá mức độ sẵn sàng phát hành gói bằng chứng', en: 'Evidence pack release readiness' },
  'BC10-Q2': { vi: 'Các hạng mục tính toán còn thiếu chứng từ đối chiếu', en: 'Calculation items lacking supporting evidence' },
  'BC10-Q3': { vi: 'Mức đáp ứng danh mục kiểm tra của bên nhận', en: 'Alignment with recipient inquiry checklist' },
  'BC10-Q4': { vi: 'Rà soát hiệu lực chứng từ & đồng bộ phiên bản tính', en: 'Document validity and calculation version parity' },
  'BC10-Q5': { vi: 'Hạng mục bắt buộc bổ sung trước khi gửi đi', en: 'Mandatory remediation before dispatch' },

  // BC-11 — Nhà cung cấp & mức độ trọng yếu
  'BC11-Q1': { vi: 'Nhóm nhà cung cấp trọng yếu cần ưu tiên quản trị', en: 'Priority suppliers requiring focused engagement' },
  'BC11-Q2': { vi: 'Tỷ lệ phát thải chuỗi cung ứng dùng dữ liệu thực tế', en: 'Primary supplier emissions data coverage' },
  'BC11-Q3': { vi: 'Tình trạng phản hồi yêu cầu dữ liệu từ nhà cung cấp', en: 'Supplier data request response gaps' },
  'BC11-Q4': { vi: 'Rủi ro gián đoạn sản xuất từ sự cố khí hậu chuỗi cung ứng', en: 'Production exposure to supplier climate disruptions' },
  'BC11-Q5': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-12 — Rủi ro khí hậu
  'BC12-Q1': { vi: 'Địa điểm & loại hiểm họa có mức rủi ro cao nhất', en: 'Highest-risk locations and primary climate hazards' },
  'BC12-Q2': { vi: 'Độ phân giải dữ liệu & giới hạn tin cậy của sàng lọc', en: 'Screening data resolution and confidence limits' },
  'BC12-Q3': { vi: 'Điểm giao giữa rủi ro khí hậu cao và mức phụ thuộc sản xuất', en: 'High-risk, high-dependency operational nodes' },
  'BC12-Q4': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-13 — Bộ hồ sơ lô hàng xuất khẩu
  'BC13-Q1': { vi: 'Đánh giá độ đầy đủ chứng từ của bộ hồ sơ xuất khẩu', en: 'Export dossier completeness assessment' },
  'BC13-Q2': { vi: 'Kết quả đối chiếu chéo số liệu giữa các chứng từ', en: 'Cross-document consistency reconciliation' },
  'BC13-Q3': { vi: 'Các trường thông tin bắt buộc còn thiếu', en: 'Missing mandatory customs and trade fields' },
  'BC13-Q4': { vi: 'Chứng từ ở trạng thái nháp hoặc chờ phê duyệt', en: 'Draft and unapproved export documents' },
  'BC13-Q5': { vi: 'Hạng mục cần hoàn tất trước khi bàn giao hồ sơ', en: 'Pre-handover checklist for broker / importer' },

  // BC-14 — Tuân thủ sản phẩm theo thị trường
  'BC14-Q1': { vi: 'Các yêu cầu tuân thủ trọng yếu tại thị trường mục tiêu', en: 'Key product compliance requirements in target market' },
  'BC14-Q2': { vi: 'Tình trạng đáp ứng hồ sơ theo từng yêu cầu', en: 'Dossier coverage across applicable requirements' },
  'BC14-Q3': { vi: 'Yêu cầu sắp có hiệu lực cần chuẩn bị trước', en: 'Upcoming regulatory requirements to prepare for' },
  'BC14-Q4': { vi: 'Hồ sơ chứng minh cho các tuyên bố môi trường đang sử dụng', en: 'Substantiation status of active environmental claims' },
  'BC14-Q5': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' },

  // BC-15 — Vận hành WeaveNode & đo lường
  'BC15-Q1': { vi: 'Thiết bị đo lường gặp sự cố hoặc cảnh báo vận hành', en: 'Metering devices with faults or operational alerts' },
  'BC15-Q2': { vi: 'Thời lượng mất dữ liệu đo & ảnh hưởng tới kỳ báo cáo', en: 'Telemetry data loss duration and reporting impact' },
  'BC15-Q3': { vi: 'Đối chiếu tổng công tơ nhánh với đồng hồ tổng & hóa đơn', en: 'Sub-meter reconciliation vs main meter and utility bills' },
  'BC15-Q4': { vi: 'Trọng tâm hành động trong 30 ngày tới', en: 'Priority actions for the next 30 days' }
};

const GROUP_HEADER_VI = {
  'Định kỳ': 'BÁO CÁO QUẢN TRỊ ĐỊNH KỲ',
  'Kiểm kê KNK': 'KIỂM KÊ KHÍ NHÀ KÍNH',
  'Sản phẩm & lô hàng': 'DẤU CHÂN SẢN PHẨM & LÔ HÀNG',
  'Thị trường & CBAM': 'THỊ TRƯỜNG & CBAM',
  'Chuỗi cung ứng': 'CHUỖI CUNG ỨNG & RỦI RO',
  'Đo lường & dữ liệu': 'ĐO LƯỜNG & BẰNG CHỨNG'
};

const GROUP_HEADER_EN = {
  'Định kỳ': 'PERIODIC CARBON MANAGEMENT',
  'Kiểm kê KNK': 'GHG INVENTORY',
  'Sản phẩm & lô hàng': 'PRODUCTS & SHIPMENTS',
  'Thị trường & CBAM': 'MARKETS & CBAM',
  'Chuỗi cung ứng': 'SUPPLY CHAIN & CLIMATE RISK',
  'Đo lường & dữ liệu': 'DATA QUALITY & EVIDENCE'
};

function analysisHeading(questionId, fallbackQuestion, locale = 'vi') {
  const entry = ANALYSIS_TITLES[questionId];
  if (entry) return locale === 'en' ? entry.en : entry.vi;
  return String(fallbackQuestion || questionId || '');
}

function groupHeader(group, locale = 'vi') {
  if (locale === 'en') return GROUP_HEADER_EN[group] || 'CARBON MANAGEMENT REPORT';
  return GROUP_HEADER_VI[group] || 'BÁO CÁO QUẢN TRỊ CARBON';
}

/**
 * Gọn câu khuyến nghị nếu bị nối lặp cụm giống hệt ở cuối (vd. "Tải chứng từ cho nguồn X — Chứng từ nguồn X").
 */
function cleanActionText(text) {
  const raw = String(text || '').trim();
  const parts = raw.split(/\s+[—–-]\s+/);
  if (parts.length === 2) {
    const [head, tail] = parts;
    const norm = (s) => s.toLowerCase().replace(/[^a-z0-9à-ỹ]+/gi, ' ').trim();
    const nHead = norm(head);
    const nTail = norm(tail);
    if (nTail && nHead.includes(nTail)) return head.trim();
    const tailWords = nTail.split(' ').filter((w) => w.length > 2);
    if (tailWords.length >= 2 && tailWords.every((w) => nHead.includes(w))) return head.trim();
  }
  return raw;
}

module.exports = {
  ANALYSIS_TITLES,
  GROUP_HEADER_VI,
  GROUP_HEADER_EN,
  analysisHeading,
  groupHeader,
  cleanActionText
};
