# Báo cáo AI — Đợt 3 (BC-07, BC-06, BC-13, BC-14, BC-08) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Thêm 5 báo cáo Đợt 3 vào khung Báo cáo AI: BC-07 Lộ trình giảm phát thải, BC-06 Hạn ngạch & MRV, BC-13 Bộ hồ sơ lô hàng xuất khẩu, BC-14 Tuân thủ sản phẩm theo thị trường, BC-08 CBAM.

**Architecture:** Như Đợt 2 — mỗi báo cáo: định nghĩa (wave 3) + chuẩn hóa tham số + loader SQL chỉ đọc + builder thuần + nguồn mẫu + đánh giá mẫu + khối PDF riêng. Khung chung (XLSX, Guard, prompt, job, API, FE) không đổi.

**Spec:** `docs/superpowers/specs/2026-12-04-ai-reports-design.md` — Phần 3: BC-06, BC-07, BC-08, BC-13, BC-14.

## Global Constraints
- Chỉ tiếng Việt. Guard và `BANNED_PHRASES` không nới. Không sửa file đóng băng.
- Mọi số in trong PDF phải có trong XLSX (test `pdfXlsxNumbers` chạy cho mọi mã).
- Module chỉ ra ngoài `src/modules` qua `src/modules/shared`.

## Rulings (quyết định — chi phí nếu sai)
1. BC-07 "đã đạt" = lượng giảm dự kiến của sáng kiến **đã hoàn thành và có chứng từ giám sát/xác minh**; không có cột đo thực tế nên không bao giờ gộp với "dự kiến". Mục tiêu = tổng mục tiêu giảm của các sáng kiến còn hiệu lực. Sai: thêm số đo thực tế khi hệ thống có.
2. BC-07 phạm vi = toàn doanh nghiệp (mọi sáng kiến, bản mới nhất mỗi mã); không có tham số bắt buộc.
3. BC-06 theo năm (tham số năm); dùng bản vị thế hạn ngạch mới nhất của năm. Kỳ quý để sau (vị thế chỉ lập theo năm). Vị thế = phát thải − giảm dự kiến − hạn ngạch − tín chỉ (dương = thiếu, âm = thừa) — đúng công thức dịch vụ hiện có.
4. BC-06 phát thải theo tháng lấy từ dòng hoạt động của bản kiểm kê gắn với vị thế (Scope 1 + Scope 2 lưới điện của cơ sở); dự phóng "giữ tốc độ hiện tại" = lũy kế ÷ số tháng có dữ liệu × 12.
5. BC-13 dùng bản mới nhất của từng loại chứng từ (không tính bản bị thay thế); đối chiếu chéo so số kiện, trọng lượng, giá trị, mã HS giữa các chứng từ có trong payload và với dòng hàng hiện tại.
6. BC-14 theo sản phẩm × thị trường: danh mục yêu cầu của thị trường + chứng từ tuân thủ đã gắn với sản phẩm + kết quả đánh giá khả năng áp dụng và hồ sơ tuyên bố môi trường của lô hàng gần nhất có sản phẩm đó. Nghị định 37/2026, 372/2026 chưa đưa vào bộ quy tắc (theo spec "cân nhắc").
7. BC-08: tham số mã CN bắt buộc; sàng lọc bằng quy tắc CBAM hiện có của hệ thống. CN 61/62/64 và mã không thuộc Phụ lục I bị chặn kèm giải thích; khớp tiền tố → nhãn "cần hải quan / pháp lý rà soát". Số liệu nội hàm lấy từ bản tính thí điểm ngành nặng; phần biểu mẫu chính thức để sau.
8. BC-08 sàng lọc mã CN (quy tắc `EU-CBAM-ANNEX-I-2026.01`): mã thuộc chương 61/62/64 bị chặn với giải thích riêng; mã không khớp mục nào bị chặn; khớp mục cấp chương (2 chữ số, vd. 72) hoặc mã nhập ngắn hơn mục (vd. 2716 so với 27160000) → "chỉ khớp tiền tố — cần hải quan / pháp lý rà soát"; khớp mục cấp nhóm (≥ 4 chữ số) → "thuộc phạm vi theo bảng mã". Sai: phải thêm danh sách loại trừ chi tiết của Phụ lục I.
9. BC-08 tách phát thải nội hàm từ bản tính thí điểm mới nhất của gói ngành tương ứng (72/73 → thép, 76 → nhôm, 2507/2523 → xi măng, 2808/2814/2834/3102/3105 → phân bón): trực tiếp = quá trình + nhiên liệu + nguyên liệu đầu vào cháy/phản ứng + hơi/nhiệt mua vào; gián tiếp = điện; tiền chất = vật liệu mua vào; vận chuyển, chất thải, nước nằm ngoài ranh giới CBAM. Chia cho sản lượng kỳ → tCO₂e/tấn. Hệ thống không có giá trị mặc định của EU, nên "số thực tế" = số liệu hoạt động của cơ sở; dòng dùng hệ số thay thế (proxy) được đánh dấu. Điện, hydro chưa có gói tính → chặn kèm hướng dẫn. Kỳ (năm hoặc quý) là tùy chọn: chọn bản tính có kỳ giao với kỳ đã chọn. Không bao giờ tính nghĩa vụ tài chính hay giá chứng chỉ.

## Tasks
- [ ] BC-07 · [ ] BC-06 · [ ] BC-13 · [ ] BC-14 · [ ] BC-08
- [ ] Tích hợp: mẫu 12 báo cáo, test chung, EXPLAIN SQL trên Postgres, verify:full BE/FE, xem PDF, FE "Đợt 3"
- [ ] Giao: commit, gitleaks, bundle, áp vào máy, cập nhật tài liệu dự án
