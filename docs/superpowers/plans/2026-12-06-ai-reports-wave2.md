# Báo cáo AI — Đợt 2 (BC-03, BC-05, BC-10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Thêm 3 báo cáo AI Đợt 2 vào khung Đợt 1: BC-03 Kiểm kê KNK cấp doanh nghiệp, BC-05 Carbon theo lô hàng, BC-10 Gói bằng chứng.

**Architecture:** Mỗi báo cáo cắm vào khung có sẵn (`src/modules/reports/ai`): định nghĩa + chuẩn hóa tham số + loader SQL (chỉ đọc) + builder thuần (snapshot, KPI, sheet, khoảng trống) + nguồn mẫu + đánh giá mẫu + khối PDF riêng. XLSX, Guard, prompt, job, API, FE dùng chung.

**Tech Stack:** Node 22, pg, pdfkit, exceljs, Jest; FE Next.js (chỉ thêm mã báo cáo).

**Spec:** `docs/superpowers/specs/2026-12-04-ai-reports-design.md` — Phần 3: BC-03, BC-05, BC-10.

## Global Constraints
- Chỉ tiếng Việt (người dùng 06/12/2026: chưa làm tiếng Anh).
- AI không tính số; mọi số trong snapshot do builder tính; Guard và `BANNED_PHRASES` không nới.
- Không sửa file đóng băng (`FE/docs/protected-pages.snapshot.json`); dữ liệu nguồn đọc bằng SQL trong `dbSources.js`.
- Module chỉ ra ngoài `src/modules` qua `src/modules/shared`.
- Bìa/mục lục/khối PDF theo thiết kế đã duyệt (pdf.js hiện tại).

## Rulings (quyết định của người làm — chi phí nếu sai)
1. BC-03 lấy khung tham chiếu, ranh giới, năm cơ sở, Scope 3 **từ bản kiểm kê đã lập** (R13), không nhận làm tham số tạo báo cáo — báo cáo không được khác bản kiểm kê. Tham số: năm + mã kiểm kê (tùy chọn). Sai: thêm tham số lọc sau.
2. BC-03 Scope 2: luôn có 2 dòng (theo lưới điện / theo hợp đồng); hợp đồng chưa áp dụng → ghi "Chưa áp dụng", không để trống.
3. BC-05 bản này chỉ làm **lô hàng** (bảng `shipments`, `shipment_legs`, `shipment_products`). Lô sản xuất để sau: dòng phân bổ (`industrial_allocation_lines`) mới ở dạng lượng hoạt động (kWh, lít…), chưa quy ra CO₂e. Sai: thêm chế độ lô sản xuất khi có CO₂e theo dòng.
4. BC-05 phần sản xuất = Σ số lượng × (nguyên liệu + sản xuất + bao bì)/sản phẩm theo lần tính PCF mới nhất; **không** cộng `transport_co2e` của sản phẩm để không tính vận chuyển hai lần với các chặng của lô. Tham số "Điểm kết thúc" để sau (chặng chưa đánh dấu cảng/kho) — tính mọi chặng đã ghi.
5. BC-05 chọn lô bằng ô nhập mã lô hàng (để trống = lô mới nhất), không thêm API/ô chọn mới ở FE.
6. BC-10 bản này dùng **gói bằng chứng theo sản phẩm** (R14 `audit_bundles`, loại duy nhất đang có). Gói ZIP + link chia sẻ vẫn tạo ở trang cũ; báo cáo AI đọc gói đã hoàn tất mới nhất và thêm XLSX mục lục + PDF rà soát mức sẵn sàng. Sai: mở rộng sang gói theo kiểm kê/lô hàng khi có.

## Review Focus
- BC-03 có offset/removal: tổng vẫn là tổng gộp, khối tách riêng không trừ.
- BC-03 không có bản ghi thẩm tra: không nói "đã thẩm tra"; có assurance thật: ghi đúng mức.
- BC-05 lô không có khối lượng/chặng: không chia cho 0; không tính vận chuyển = 0 như thể đã đo.
- BC-10 gói được tạo từ lần tính PCF cũ hơn lần tính hiện tại: phải báo "không khớp số liệu".
- BC-10 link chia sẻ hết hạn/thu hồi; chứng từ hết hạn.

## Tasks
- [ ] Task 1 — BC-03: definition, normalizeParams, loader, builder (+ gate), sample source, sample assessment, PDF block; tests: builder (offset không trừ, Scope 2 hai dòng, base year %), gate, PDF layout.
- [ ] Task 2 — BC-05: như trên; tests: production không gồm transport của sản phẩm, chia theo sản phẩm khớp tổng, không chia 0, so lô trước.
- [ ] Task 3 — BC-10: như trên; tests: độ phủ theo term, gói lệch phiên bản tính, link hết hạn, recipient buyer/verifier.
- [ ] Task 4 — Tích hợp: generate samples cả 7 báo cáo, layout tests chạy cho 7 mã, verify:full, FE (mã báo cáo, demo assets, test), xem từng trang PDF.
- [ ] Task 5 — Giao: commit BE/FE, gitleaks, bundle, áp vào máy, cập nhật tài liệu dự án.
