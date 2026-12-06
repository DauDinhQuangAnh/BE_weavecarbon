# Báo cáo AI — Đợt 4 (BC-11, BC-12, BC-15) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Thêm 3 báo cáo Đợt 4 vào khung Báo cáo AI: BC-11 Nhà cung cấp & mức độ trọng yếu, BC-12 Rủi ro khí hậu, BC-15 Vận hành WeaveNode & đo lường.

**Architecture:** Như Đợt 2–3 — mỗi báo cáo: định nghĩa (wave 4) + chuẩn hóa tham số + loader SQL chỉ đọc + builder thuần + nguồn mẫu + đánh giá mẫu + khối PDF riêng. Khung chung (XLSX, Guard, prompt, job, API, FE) không đổi.

**Spec:** `docs/superpowers/specs/2026-12-04-ai-reports-design.md` — Phần 3: BC-11, BC-12, BC-15. Spec ghi các module này "còn ở mức nền tảng, cần dữ liệu thật và chuyên gia trước"; người dùng chốt làm bộ khung trước (06/12/2026).

## Global Constraints
- Chỉ tiếng Việt. Guard và `BANNED_PHRASES` không nới. Không sửa file đóng băng.
- Mọi truy vấn chỉ đọc, lọc `company_id = $1`.
- Tên sheet ≤ 20 ký tự, ≤ 7 sheet; khoảng trống xếp Cao → Trung bình → Thấp, việc cần làm không trùng, không lộ mã thô.
- Mọi số in trong PDF phải có trong XLSX; kết luận mẫu ≤ 25 từ, bắt đầu bằng chữ hoa.

## Quyết định (rulings)
1. BC-11 chỉ dùng mô hình trọng số **đã duyệt** (`approval_status = 'approved'`); để trống = bản đã duyệt mới nhất. Không có mô hình đã duyệt → chặn (AI_REPORT_NO_APPROVED_MODEL). Không có nhà cung cấp nào được chấm theo mô hình đó → chặn (AI_REPORT_NO_SUPPLIER_SCORE).
2. BC-11 lấy điểm mới nhất của mỗi nhà cung cấp theo mô hình đã chọn (kỳ đánh giá giao với kỳ, nếu có chọn kỳ năm / quý). Nhóm nhà cung cấp = `procurement_category` của quan hệ cung cấp.
3. BC-11 "số liệu thật từ nhà cung cấp" = phần phát thải có nguồn `supplier_specific`; ước tính / thay thế tách riêng. Yêu cầu dữ liệu ghép với nhà cung cấp theo tên (không phân biệt hoa thường); "chưa phản hồi" = đã gửi / đang chờ / quá hạn.
4. BC-11 ma trận trong PDF: lưới 3 × 3 (điểm carbon thấp / trung bình / cao × điểm phụ thuộc thấp / trung bình / cao, ngưỡng theo mô hình). AI không khuyên ngừng hợp tác.
5. BC-12 gồm cơ sở và địa điểm nhà cung cấp; lấy đánh giá mới nhất cho mỗi (địa điểm, hiểm họa) theo loại kịch bản đã chọn (quan trắc lịch sử mặc định, hoặc dự phóng). Hệ thống mới có nắng nóng, hạn hán, mưa cực đoan; ngập và bão chưa có (ghi rõ phạm vi). Mọi kết quả gắn nhãn "sàng lọc ban đầu — cần chuyên gia rà soát". Không có con số thiệt hại bằng tiền.
6. BC-12 danh sách ưu tiên: mức ưu tiên (cao → thấp), rồi phơi nhiễm × dễ tổn thương, rồi mức phụ thuộc (cơ sở: `business_dependency_percent`; nhà cung cấp: `production_dependency_percent` lớn nhất của quan hệ).
7. BC-15 theo kỳ tháng hoặc quý; cơ sở và thiết bị là tùy chọn (để trống = mọi cơ sở có WeaveNode). Giờ mất dữ liệu = thời gian trong kỳ (tính từ lúc đăng ký đến lúc thu hồi, nếu có) không được gói dữ liệu nào phủ. Không bao giờ coi giờ mất dữ liệu là tiêu thụ bằng 0.
8. BC-15 tình trạng thiết bị: Đã thu hồi → Lỗi cảm biến (báo cáo sức khỏe mới nhất `fault`) → Mất kết nối (không có gói nào trong 24 giờ cuối kỳ) → Cảnh báo (`warning` hoặc lệch giờ > 60 giây) → Hoạt động.
9. BC-15 đồng hồ so với hóa đơn: theo tháng, tổng điện năng của các điểm đo điện không là đồng hồ nhánh của điểm nào, so với `electricity_invoices` cùng tên cơ sở và tháng; lệch ≤ 2% = khớp. Tháng có giờ mất dữ liệu ghi "đồng hồ thiếu dữ liệu" thay vì kết luận lệch.

## Tasks
- [ ] BC-11 (test trước): định nghĩa, tham số, loader, builder, mẫu, đánh giá mẫu, khối PDF.
- [ ] BC-12 (test trước): như trên.
- [ ] BC-15 (test trước): như trên.
- [ ] Tích hợp: test chung, EXPLAIN SQL, test đầu-cuối dịch vụ, verify:full BE/FE, xem PDF mẫu, FE (mã, "Đợt 4", mẫu Demo), gitleaks, bundle.
