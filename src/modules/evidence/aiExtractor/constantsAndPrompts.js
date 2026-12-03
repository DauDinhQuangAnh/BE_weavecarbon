const VALID_KINDS = new Set([
  'electricity_bill',
  'fuel_receipt',
  'bom',
  'material_invoice',
  'warehouse_receipt',
  'supplier_certificate',
  'supplier_declaration',
  'logistics_invoice',
  'bill_of_lading',
  'air_waybill',
  'export_invoice',
  'packing_list',
  'emission_factor_source',
  'methodology',
  'pcf_source',
  'other'
]);

const KIND_DISPLAY_NAMES = {
  electricity_bill: 'Hóa đơn tiền điện (EVN)',
  fuel_receipt: 'Hóa đơn nhiên liệu (Xăng/Dầu/Khí)',
  bom: 'Định mức nguyên vật liệu (BOM)',
  material_invoice: 'Hóa đơn nguyên phụ liệu',
  warehouse_receipt: 'Phiếu nhập/xuất kho',
  supplier_certificate: 'Chứng chỉ nhà cung cấp (GOTS/GRS/ISO)',
  supplier_declaration: 'Tờ khai nhà cung cấp',
  logistics_invoice: 'Hóa đơn vận chuyển',
  bill_of_lading: 'Vận đơn đường biển (B/L)',
  air_waybill: 'Vận đơn hàng không (AWB)',
  export_invoice: 'Hóa đơn xuất khẩu',
  packing_list: 'Phiếu đóng gói (Packing List)',
  emission_factor_source: 'Nguồn hệ số phát thải',
  methodology: 'Tài liệu phương pháp tính',
  pcf_source: 'Nguồn PCF bao quát',
  other: 'Chứng từ khác'
};

// Expected core fields configuration for calculating completeness percentage per document kind
const EXPECTED_FIELDS_CONFIG = {
  electricity_bill: [
    { key: 'supplier_name', label: 'Đơn vị phát hành / Điện lực' },
    { key: 'invoice_number', label: 'Số hóa đơn' },
    { key: 'meter_number', label: 'Mã công tơ / Mã điểm đo' },
    { key: 'billing_period', label: 'Kỳ thanh toán' },
    { key: 'period_start', label: 'Ngày bắt đầu kỳ' },
    { key: 'period_end', label: 'Ngày kết thúc kỳ' },
    { key: 'kwh_total', label: 'Sản lượng điện tiêu thụ (kWh)' },
    { key: 'total_amount', label: 'Tổng tiền thanh toán' },
    { key: 'emission_factor', label: 'Hệ số phát thải lưới điện' },
    { key: 'calculated_tco2e', label: 'Dấu chân carbon phát thải (tCO₂e)' }
  ],
  fuel_receipt: [
    { key: 'supplier_name', label: 'Nhà cung cấp / Cây xăng' },
    { key: 'invoice_number', label: 'Số hóa đơn / Phiếu' },
    { key: 'fuel_type', label: 'Loại nhiên liệu' },
    { key: 'fuel_liters', label: 'Số lượng (Lít/Kg)' },
    { key: 'unit_price', label: 'Đơn giá' },
    { key: 'total_amount', label: 'Tổng tiền thanh toán' },
    { key: 'billing_period', label: 'Kỳ / Ngày phát sinh' },
    { key: 'vehicle_plate', label: 'Phương tiện / Biển số xe' },
    { key: 'emission_factor', label: 'Hệ số phát thải nhiên liệu' },
    { key: 'calculated_tco2e', label: 'Phát thải trực tiếp Scope 1 (tCO₂e)' }
  ],
  bom: [
    { key: 'style_number', label: 'Mã hàng / Style No' },
    { key: 'product_name', label: 'Tên sản phẩm' },
    { key: 'materials_count', label: 'Số lượng hạng mục nguyên phụ liệu' },
    { key: 'total_weight_kg', label: 'Trọng lượng tịnh sản phẩm (kg)' },
    { key: 'wastage_rate', label: 'Tỷ lệ hao hụt (%)' },
    { key: 'supplier_name', label: 'Nhà máy / Cơ sở sản xuất' },
    { key: 'buyer_brand', label: 'Nhãn hàng / Khách hàng' },
    { key: 'billing_period', label: 'Kỳ áp dụng / Mùa hàng' },
    { key: 'calculated_tco2e', label: 'Embodied Carbon nguyên liệu (tCO₂e)' }
  ],
  bill_of_lading: [
    { key: 'bl_number', label: 'Số vận đơn (B/L Number)' },
    { key: 'carrier_name', label: 'Hãng vận chuyển (Carrier)' },
    { key: 'port_of_loading', label: 'Cảng bốc hàng (POL)' },
    { key: 'port_of_discharge', label: 'Cảng dỡ hàng (POD)' },
    { key: 'vessel_voyage', label: 'Tên tàu & số chuyến' },
    { key: 'container_numbers', label: 'Số container vận chuyển' },
    { key: 'gross_weight_kg', label: 'Tổng trọng lượng hàng (kg)' },
    { key: 'period_start', label: 'Ngày tàu khởi hành (ETD/B/L Date)' },
    { key: 'estimated_distance_km', label: 'Cự ly vận chuyển biển (km)' },
    { key: 'calculated_tco2e', label: 'Phát thải logistics Scope 3 Cat 4 (tCO₂e)' }
  ],
  supplier_certificate: [
    { key: 'certificate_standard', label: 'Tiêu chuẩn chứng nhận (GOTS/GRS/ISO)' },
    { key: 'certificate_number', label: 'Số chứng chỉ (Cert No)' },
    { key: 'certifying_body', label: 'Tổ chức cấp chứng nhận' },
    { key: 'supplier_name', label: 'Doanh nghiệp được chứng nhận' },
    { key: 'period_start', label: 'Ngày hiệu lực bắt đầu' },
    { key: 'period_end', label: 'Ngày hết hạn hiệu lực' },
    { key: 'scope_description', label: 'Phạm vi chứng nhận' },
    { key: 'carbon_reduction_claim', label: 'Chỉ số giảm phát thải / Xanh' }
  ],
  default: [
    { key: 'document_title', label: 'Tên chứng từ' },
    { key: 'supplier_name', label: 'Đơn vị phát hành' },
    { key: 'invoice_number', label: 'Số hiệu chứng từ' },
    { key: 'billing_period', label: 'Kỳ / Thời gian' },
    { key: 'total_amount', label: 'Giá trị thanh toán' }
  ]
};

const PROMPT_TEMPLATE = `Bạn là chuyên gia thẩm định hồ sơ kiểm toán carbon theo ISO 14064, ISO 14067 và cơ chế CBAM Châu Âu.
Nhiệm vụ: Phân tích kỹ hình ảnh hoặc tài liệu chứng từ được cung cấp, nhận diện chính xác loại chứng từ và trích xuất toàn bộ dữ liệu định lượng.

Hãy phân loại trường "detected_kind" thành MỘT trong các giá trị sau:
- electricity_bill: Hóa đơn tiền điện (EVN, điện lực...)
- fuel_receipt: Hóa đơn nhiên liệu (xăng, dầu diesel, LPG, than, sinh khối...)
- bom: Bảng định mức nguyên vật liệu sản phẩm (Bill of Materials)
- material_invoice: Hóa đơn mua bán nguyên phụ liệu, hóa chất, sợi, vải...
- warehouse_receipt: Phiếu nhập kho, xuất kho
- supplier_certificate: Chứng chỉ nguồn gốc / môi trường (GOTS, GRS, OEKO-TEX, ISO 14064, ISO 14067...)
- supplier_declaration: Tờ khai phát thải / cam kết nhà cung ứng
- logistics_invoice: Hóa đơn cước vận tải nội địa hoặc quốc tế
- bill_of_lading: Vận đơn đường biển (B/L, Seaway Bill, Booking note)
- air_waybill: Vận đơn hàng không (AWB)
- export_invoice: Hóa đơn thương mại xuất khẩu (Commercial Invoice)
- packing_list: Phiếu đóng gói hàng hóa
- other: Các loại tài liệu khác

Quy tắc trích xuất quan trọng:
1. "document_title": Phải là tên chi tiết, chuẩn mực của chứng từ (ví dụ: "Hóa đơn GTGT tiền điện EVN Bắc Ninh", "Hóa đơn xăng dầu Petrolimex"). TUYỆT ĐỐI KHÔNG ghi chữ "Chứng từ" chung chung.
2. "period_start" & "period_end": BẮT BUỘC định dạng chuẩn ISO YYYY-MM-DD.
3. "billing_period": BẮT BUỘC định dạng YYYY-MM hoặc null.
4. "kwh_total": Trích xuất chính xác tổng số kWh điện tiêu thụ.
5. "supplier_name": Ghi đầy đủ tên đơn vị phát hành hoặc công ty điện lực / xăng dầu.
6. Định dạng số Việt Nam: dấu chấm "." là dấu phân cách HÀNG NGHÌN, dấu phẩy "," là dấu thập phân. Ví dụ "120.000 kWh" = 120000; "259.588.800 đ" = 259588800; "2,5 lít" = 2.5. Mọi trường số trong JSON phải là số thuần (không dấu phân cách hàng nghìn), ví dụ "kwh_total": 120000.
7. Kiểm tra chéo trước khi trả lời: tổng kWh phải xấp xỉ tổng các bộ chỉ số (bình thường + cao điểm + thấp điểm) nếu có; đơn giá điện tại Việt Nam thường 1.500–6.000 đ/kWh. Nếu không chắc chắn, hạ "confidence".
8. BẮT BUỘC trả về ĐÚNG 1 đối tượng JSON duy nhất (KHÔNG bao giờ trả về mảng [...] ở cấp ngoài cùng). Nếu chứng từ có nhiều cơ sở/điểm đo hoặc nhiều dòng nhiên liệu (ví dụ: vừa có dầu Diesel vừa có khí LPG, hoặc điện cho 2 nhà máy), đặt thông tin chính/tổng ở cấp ngoài cùng và liệt kê từng dòng chi tiết trong mảng "line_items".

Trả về định dạng JSON thuần túy (không bọc trong markdown, không thêm lời dẫn giải):
{
  "detected_kind": "loại chứng từ theo danh sách trên",
  "document_title": "tên chi tiết của chứng từ nhận diện được",
  "supplier_name": "tên công ty / đơn vị phát hành hoặc bán hàng (hoặc null)",
  "period_start": "YYYY-MM-DD hoặc null",
  "period_end": "YYYY-MM-DD hoặc null",
  "billing_period": "YYYY-MM hoặc null",
  "facility_name": "tên cơ sở / nhà máy nếu có (hoặc null)",
  "kwh_total": số kWh điện nếu có (hoặc null),
  "kwh_normal": số kWh giờ bình thường nếu có (hoặc null),
  "kwh_peak": số kWh giờ cao điểm nếu có (hoặc null),
  "kwh_offpeak": số kWh giờ thấp điểm nếu có (hoặc null),
  "fuel_type": "diesel | petrol | lpg | cng | coal | biomass | mazut (hoặc null)",
  "fuel_liters": số lượng lít hoặc kg nhiên liệu chính (hoặc null),
  "line_items": [
    {
      "facility_name": "tên hoặc mã cơ sở nếu có (hoặc null)",
      "item_type": "electricity | diesel | petrol | lpg | natural_gas | material | other",
      "quantity": số lượng thuần,
      "unit": "kWh | L | kg | pcs",
      "description": "mô tả ngắn dòng hạng mục"
    }
  ],
  "unit_price": đơn giá nếu có (hoặc null),
  "vehicle_plate": biển số xe nếu có (hoặc null),
  "total_amount": tổng tiền thanh toán dạng số (hoặc null),
  "currency": "VND | USD | EUR (hoặc null)",
  "meter_number": "mã công tơ hoặc mã trạm đo nếu có (hoặc null)",
  "invoice_number": "số hóa đơn hoặc số chứng từ (hoặc null)",
  "serial_number": "ký hiệu mẫu hóa đơn (hoặc null)",
  "bl_number": "số vận đơn nếu là B/L (hoặc null)",
  "carrier_name": "hãng vận tải nếu là logistics/B/L (hoặc null)",
  "port_of_loading": "cảng bốc hàng nếu có (hoặc null)",
  "port_of_discharge": "cảng dỡ hàng nếu có (hoặc null)",
  "gross_weight_kg": khối lượng thô kg nếu có (hoặc null)",
  "style_number": "mã sản phẩm nếu là BOM (hoặc null)",
  "product_name": "tên sản phẩm nếu là BOM (hoặc null)",
  "certificate_standard": "tiêu chuẩn chứng chỉ (GOTS/GRS/ISO...) nếu có",
  "certificate_number": "số chứng chỉ nếu có",
  "confidence": số thực từ 0.0 đến 1.0 biểu thị độ tin cậy nhận diện (0 nếu không đọc được nội dung),
  "summary": "1 câu tóm tắt bằng tiếng Việt mô tả nội dung chứng từ"
}

Nếu tệp không đọc được hoặc không có nội dung liên quan: trả "confidence": 0, mọi trường dữ liệu là null và "summary" nêu rõ lý do. TUYỆT ĐỐI KHÔNG tự đặt tên, số liệu hay mã không có trong tài liệu.`;

const CONTEXT_LIMITS = {
  maxFields: 40,
  keyPattern: /^[A-Za-z][A-Za-z0-9_]{0,63}$/,
  label: 120,
  description: 300,
  option: 80,
  maxOptions: 30,
  instruction: 2000,
  domainKey: 64
};


module.exports = {
  VALID_KINDS,
  KIND_DISPLAY_NAMES,
  EXPECTED_FIELDS_CONFIG,
  PROMPT_TEMPLATE,
  CONTEXT_LIMITS
};
