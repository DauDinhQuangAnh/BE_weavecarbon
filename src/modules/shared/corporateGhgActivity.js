/**
 * Cầu nối tới quy tắc của Kiểm kê GHG doanh nghiệp (src/services/corporateGhgInventoryService.js, file đóng băng):
 * cách quy hoạt động đã duyệt về Scope/hệ số và cách bỏ hóa đơn trùng chứng từ. Dùng chung để Báo cáo AI
 * ra cùng con số với Kiểm kê GHG. Hai hàm gốc không dùng `this`.
 */
const { CorporateGhgInventoryService } = require('../../services/corporateGhgInventoryService');

const proto = CorporateGhgInventoryService.prototype;

/** @returns {{scope:string, category:string, emissionFactor:number, factorUnit:string, factorSource:string, factorVersion:string, gwpBasis:string}|null} */
function resolveIndustrialActivityMapping(row, normalized = { scope2Accounting: {} }) {
  return proto._resolveIndustrialActivityMapping.call(null, row, normalized);
}

/** Bỏ hóa đơn có chứng từ đã gắn với hoạt động đã duyệt cùng Scope. Mỗi phần tử cần `scope` và `evidenceDocumentIds`. */
function mergeActivitySources(invoiceRows, industrialRows) {
  return proto._mergeActivitySources.call(null, invoiceRows, industrialRows);
}

module.exports = { resolveIndustrialActivityMapping, mergeActivitySources };
