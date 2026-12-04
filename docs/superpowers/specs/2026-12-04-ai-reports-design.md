# WeaveCarbon — Cơ chế Báo cáo AI & Đề xuất bộ báo cáo (v0.1)

> Nguồn: WeaveCarbon_CoCheBaoCaoAI_v0.1.docx. Đợt 1 được duyệt triển khai ngày 04/12/2026 với các đề xuất trong tài liệu làm mặc định.


**WEAVECARBON**

**Cơ chế Báo cáo AI & Đề xuất bộ báo cáo**

Tài liệu thiết kế để bàn và thống nhất trước khi triển khai

**Phiên bản:** 0.1 — bản nháp đề xuất

**Ngày:** 04/12/2026

**Phạm vi:** toàn bộ báo cáo của nền tảng WeaveCarbon (web app, backend, hồ sơ xuất khẩu R01–R20)

**Trạng thái:** ĐỀ XUẤT — chưa thống nhất, chưa triển khai

**Cách đọc tài liệu này**

Phần 1 mô tả cơ chế chung áp dụng cho mọi báo cáo. Phần 2 rà soát các báo cáo đang có và đề xuất giữ / gộp / bỏ. Phần 3 là đặc tả từng báo cáo trong danh mục mới: tham số, câu hỏi cho AI, cấu trúc XLSX, khối riêng trong PDF. Phần 4 là lộ trình và danh sách điểm cần bàn.

Những chỗ ghi **(đề xuất)** là lựa chọn của người viết, chưa được thống nhất — cần anh/chị xác nhận hoặc sửa.

**Mục lục**

**Tóm tắt**

**Phần 1. Cơ chế hoạt động chung**

> 1.1 Mục tiêu · 1.2 Tám nguyên tắc · 1.3 Các thành phần · 1.4 Luồng xử lý
>
> 1.5 Tham số chung · 1.6 Gói số liệu gửi AI · 1.7 Bộ câu hỏi · 1.8 Kết quả AI trả về
>
> 1.9 Bộ kiểm tra (Guard) · 1.10 Khung XLSX · 1.11 Khung PDF · 1.12–1.15 Giọng văn, lỗi, truy vết, bảo mật

**Phần 2. Rà soát và danh mục báo cáo mới**

> 2.1 Hiện trạng · 2.2 Tiêu chí · 2.3 Bảng rà soát 50 mục · 2.4 Danh mục 15 báo cáo · 2.5 Sắp xếp khu vực Báo cáo

**Phần 3. Đặc tả từng báo cáo**

> Nhóm I — Carbon: BC-01 → BC-08
>
> Nhóm II — Dữ liệu & bằng chứng: BC-09, BC-10
>
> Nhóm III — Chuỗi cung ứng & rủi ro: BC-11, BC-12
>
> Nhóm IV — Xuất khẩu & tuân thủ: BC-13, BC-14
>
> Nhóm V — Vận hành: BC-15

**Phần 4. Lộ trình và các điểm cần bàn**

> Phụ lục A. Quy tắc chung gửi cho AI · B. Thuật ngữ · C. Nguồn đã dùng

# Tóm tắt

WeaveCarbon sẽ thay toàn bộ phần báo cáo bằng một cơ chế thống nhất gọi là **Báo cáo AI**. Mỗi lần xuất một báo cáo, người dùng nhận hai file:

- **Bản 1 — XLSX số liệu:** toàn bộ con số do hệ thống tính. Sheet đầu tiên luôn là **Tổng quan** giải thích file gồm những sheet nào và đọc thế nào.

- **Bản 2 — PDF đánh giá & đề xuất:** AI đọc gói số liệu, trả lời một **bộ câu hỏi cố định do WeaveCarbon soạn cho từng loại báo cáo**, rồi đưa ra đề xuất. Kết quả được chèn vào một template PDF chung.

Những điểm chính của đề xuất:

- **AI không tính số.** Mọi con số do hệ thống tính và có trong XLSX; AI chỉ diễn giải. Mỗi nhận định của AI phải chỉ ra nó dựa vào số nào, ở sheet nào. Một bộ kiểm tra tự động loại bỏ câu có số không khớp hoặc dùng từ ngữ cấm (ví dụ “đạt chuẩn”, “được chứng nhận”).

- **Một khung chung cho mọi báo cáo** (hướng A đã chọn). Mỗi loại báo cáo chỉ khác ở bộ câu hỏi, tham số và một vài bảng/biểu đồ riêng.

- **Rút gọn danh mục:** từ 50 loại báo cáo, hồ sơ và trang có nội dung báo cáo đang nằm rải rác ở nhiều nơi, còn **15 báo cáo** (BC-01 → BC-15), cộng một nhóm **Xuất dữ liệu** (không có AI) và 3 mục **hoãn**.

- **Đợt 1 đề xuất:** BC-01 Báo cáo carbon định kỳ, BC-02 Kiểm kê KNK cấp cơ sở (Mẫu 06), BC-04 Dấu chân carbon sản phẩm, BC-09 Chất lượng dữ liệu & khoảng trống.

## Những điều đã thống nhất

| **Chủ đề** | **Đã thống nhất** |
|---|---|
| Đầu ra | Mỗi báo cáo ra 2 bản: XLSX (số liệu) và PDF (đánh giá, đề xuất của AI). |
| Bộ câu hỏi cho AI | WeaveCarbon soạn sẵn, cố định theo từng loại báo cáo. Người dùng không tự sửa. Câu hỏi đặt theo điều người dùng muốn biết nhất, viết dễ hiểu. |
| Template | Hướng A: một khung chung cho mọi báo cáo, mỗi loại cắm thêm phần riêng. |
| XLSX | Trình bày rõ, không rối. Nhiều sheet thì sheet đầu là Tổng quan (dashboard) giải thích các sheet khác. |
| Người đọc PDF | Không phân biệt người đọc; chủ yếu là nội bộ doanh nghiệp, nhưng ai cũng có thể xem → viết sao cho an toàn khi bị chuyển tiếp ra ngoài. |
| Duyệt trước khi xuất | Không bắt buộc. (đề xuất) Có ô tùy chọn “Đã xem bởi … / ngày …” trong PDF. |
| Thiết kế giao diện | Template XLSX/PDF sẽ được thiết kế sau bằng Claude Design, dựa trên tài liệu này. |
| Flow | Cơ chế và flow bàn riêng cho từng báo cáo (Phần 3). |

# Phần 1. Cơ chế hoạt động chung

## 1.1 Mục tiêu

- Người dùng nhận được không chỉ con số mà cả **ý nghĩa của con số và việc nên làm tiếp theo**.

- Mọi báo cáo có **cùng một cách đọc**: đọc quen một báo cáo là đọc được các báo cáo khác.

- **Dễ mở rộng:** thêm một loại báo cáo mới = thêm một “định nghĩa báo cáo” (tham số, câu hỏi, cấu trúc file), không phải viết lại hệ thống.

- **Đáng tin:** số trong PDF luôn khớp số trong XLSX; AI không bịa số, không tự tuyên bố pháp lý hay chứng nhận.

## 1.2 Tám nguyên tắc

| **\#** | **Nguyên tắc** | **Ý nghĩa thực tế** |
|---|---|---|
| 1 | **Hệ thống tính số, AI chỉ diễn giải** | AI không tính, không làm tròn lại, không sửa số. Các phép so sánh (chênh lệch %, xếp hạng, dự phóng) do hệ thống tính sẵn và đưa vào gói số liệu. |
| 2 | **Mỗi nhận định có dẫn chứng** | Mỗi kết luận kèm số liệu và mã tham chiếu tới sheet/dòng trong XLSX. Người đọc luôn kiểm tra ngược được. |
| 3 | **Thiếu thì nói thiếu** | Khi không đủ dữ liệu, AI trả lời “Chưa đủ dữ liệu để kết luận”, nói rõ thiếu gì và cách bổ sung. Không đoán. |
| 4 | **Không tuyên bố pháp lý, chứng nhận** | AI không được viết “đạt chuẩn”, “tuân thủ”, “được chứng nhận”, “đã thẩm tra”… (danh sách ở mục 1.9). |
| 5 | **Truy vết được** | Mỗi bản báo cáo lưu phiên bản định nghĩa, phiên bản bộ câu hỏi, mô hình AI, mã băm gói số liệu. |
| 6 | **XLSX luôn giao được** | Nếu AI lỗi, người dùng vẫn nhận XLSX ngay; PDF có thể tạo lại sau. |
| 7 | **Ngôn ngữ phổ thông** | Tiếng Việt, câu ngắn, cho người quản lý không chuyên carbon. Thuật ngữ được giải thích lần đầu xuất hiện. |
| 8 | **Không thay mẫu pháp lý** | Với báo cáo có mẫu theo luật (Mẫu 06, hóa đơn, phiếu đóng gói, hồ sơ hải quan…), chứng từ giữ nguyên; PDF của AI là tài liệu **đi kèm riêng**, không chèn vào chứng từ. |

## 1.3 Các thành phần

Cơ chế gồm 9 thành phần. Cột cuối cho biết phần nào tận dụng được từ code hiện có.

| **Thành phần** | **Vai trò** | **Tận dụng / mới** |
|---|---|---|
| Định nghĩa báo cáo | Khai báo cho mỗi loại báo cáo: mã, tên, tham số, điều kiện tạo, dữ liệu cần lấy, cấu trúc XLSX, bộ câu hỏi, khối riêng trong PDF, phiên bản. | Mới. (đề xuất) Lưu dạng file cấu hình có phiên bản trong repo backend. |
| Bộ tính số liệu | Lấy dữ liệu theo tham số, tính KPI, so sánh kỳ trước, tạo **ảnh chụp số liệu** (snapshot) không sửa được kèm mã băm. | Tận dụng engine tính toán và cơ chế snapshot bất biến đã có. |
| Bộ dựng XLSX | Dựng file theo khung chung (mục 1.10). | Tận dụng bộ định dạng Excel hiện có (khối tiêu đề, dải KPI, bảng). |
| Bộ đóng gói cho AI | Rút gọn snapshot thành gói số liệu gọn (data pack) cho AI. | Mới. |
| Dịch vụ đánh giá AI | Gửi gói số liệu + bộ câu hỏi, nhận về JSON có cấu trúc. | Tận dụng tích hợp Gemini đã có ở backend (chat, đọc chứng từ). Nhà cung cấp cấu hình được. |
| Bộ kiểm tra đầu ra (Guard) | Đối chiếu số, kiểm tra dẫn chứng, lọc từ cấm, giới hạn độ dài. | Mới. |
| Bộ dựng PDF | Đổ kết quả vào template PDF chung. | Mới. Template thiết kế bằng Claude Design. (đề xuất) Dựng HTML → PDF ở backend. |
| Bản ghi báo cáo | Lưu trạng thái, hai file, tham số, phiên bản, mã băm. | Mở rộng bảng reports hiện có. |
| Hàng đợi xử lý nền | Chạy các bước tốn thời gian không chặn giao diện. | Tận dụng hàng đợi báo cáo hiện có. |

## 1.4 Luồng xử lý (flow chung)

Người dùng chọn loại báo cáo + tham số

|

[B1] Kiểm tra điều kiện tạo ---- không đạt --> báo lý do, dừng

|

[B2] Tính số liệu -> ảnh chụp bất biến + mã băm

|

[B3] Dựng XLSX ----------------------------> giao ngay (Bản 1)

|

[B4] Đóng gói số liệu cho AI

|

[B5] AI trả lời bộ câu hỏi cố định (JSON)

|

[B6] Guard kiểm tra ---- lỗi --> thử lại tối đa 2 lần

|

[B7] Dựng PDF từ template chung --------------> Bản 2

|

[B8] Lưu bản ghi, trạng thái Hoàn tất

| **Bước** | **Việc xảy ra** | **Ghi chú** |
|---|---|---|
| B1 | Kiểm tra tham số bắt buộc và điều kiện áp dụng của loại báo cáo. | Ví dụ: CBAM chỉ cho tạo khi có mã hàng thuộc Phụ lục I; kỳ không có dữ liệu thì báo trước. |
| B2 | Lấy dữ liệu, tính KPI, so sánh kỳ, lưu ảnh chụp số liệu + mã băm SHA-256. | Mọi bước sau chỉ đọc từ ảnh chụp này, nên XLSX và PDF luôn khớp nhau. |
| B3 | Dựng XLSX theo khung chung và cho tải ngay. | Trạng thái: “Đã có số liệu”. |
| B4 | Lọc và rút gọn ảnh chụp thành gói số liệu (mục 1.6). | Bỏ thông tin cá nhân, không gửi file chứng từ gốc. |
| B5 | Gửi AI: quy tắc chung + mô tả báo cáo + bộ câu hỏi + gói số liệu. Yêu cầu trả JSON đúng cấu trúc (mục 1.8). | Trạng thái: “AI đang đánh giá”. |
| B6 | Guard kiểm tra (mục 1.9). Lỗi thì gửi lại kèm danh sách lỗi, tối đa 2 lần. | Câu vẫn lỗi được thay bằng “Không tạo được nhận định tự động cho câu này”. |
| B7 | Dựng PDF: phần văn bản lấy từ JSON của AI; KPI, bảng, biểu đồ lấy **thẳng từ ảnh chụp số liệu**, không qua AI. | Số trên biểu đồ không thể sai do AI. |
| B8 | Lưu hai file, phiên bản, mã băm, kết quả kiểm tra. | Người dùng có thể ghi “Đã xem bởi”. |
| Tạo lại | Dữ liệu đổi → tạo phiên bản mới. Cùng mã băm ảnh chụp → dùng lại kết quả AI cũ, trừ khi người dùng bấm “Đánh giá lại”. | Tiết kiệm chi phí AI. |

**Trạng thái của một bản báo cáo:** Chờ xử lý → Đang tính → Đã có số liệu (XLSX) → AI đang đánh giá → **Hoàn tất**. Hai trạng thái kết thúc khác: **Hoàn tất một phần** (có XLSX, AI lỗi — có nút tạo lại đánh giá) và **Thất bại** (lỗi khi tính số liệu).

## 1.5 Tham số chung

Mọi báo cáo dùng các tham số dưới đây. Tham số riêng của từng loại nằm ở Phần 3.

| **Tham số** | **Bắt buộc** | **Mô tả / mặc định** |
|---|---|---|
| Loại báo cáo | Có | Một trong BC-01 → BC-15. |
| Đối tượng | Có | Tùy loại: doanh nghiệp, cơ sở, sản phẩm (SKU), lô sản xuất, lô hàng, nhà cung cấp, thiết bị. |
| Kỳ báo cáo | Có | Tháng / quý / năm / khoảng ngày. |
| Kỳ so sánh | Không | Mặc định: kỳ liền trước có cùng độ dài. Báo cáo năm: năm trước và năm cơ sở (nếu có). |
| Ngôn ngữ | Không | Mặc định tiếng Việt. (đề xuất) Tiếng Anh ở giai đoạn sau cho các báo cáo gửi buyer. |
| Mức chi tiết PDF | Không | Tóm tắt (2–3 trang) hoặc Đầy đủ (mặc định, 4–8 trang). |
| Đơn vị | Không | Tự chọn tCO₂e hoặc kgCO₂e theo độ lớn; XLSX luôn ghi đơn vị ở tiêu đề cột. |
| Dữ liệu demo | Tự động | Nếu dữ liệu là mô phỏng: gắn dấu “DEMO” trên mọi trang XLSX và PDF. |

## 1.6 Gói số liệu gửi cho AI

AI chỉ nhìn thấy gói số liệu này, không truy cập cơ sở dữ liệu. Gói gồm 7 phần:

| **Phần** | **Nội dung** |
|---|---|
| meta | Mã báo cáo, phiên bản định nghĩa, đối tượng, kỳ, ngành (Industry Pack), mã băm ảnh chụp. |
| kpis | Danh sách chỉ số: mã, tên dễ hiểu, giá trị, đơn vị, giá trị kỳ trước, chênh lệch % (đã tính), mã tham chiếu tới sheet/ô. |
| tables | Các bảng đã tổng hợp. Tối đa khoảng 50 dòng mỗi bảng: lấy top N, phần còn lại gộp thành “Khác”. |
| quality | Phân bố mức chất lượng dữ liệu L1–L5, % số liệu có chứng từ, % dữ liệu sơ cấp, danh sách khoảng trống. |
| rules | Các ngưỡng của loại báo cáo, ví dụ biến động trên 15% so với trung bình 3 kỳ thì coi là đáng chú ý. |
| context | Khung tham chiếu áp dụng (ví dụ Mẫu 06 theo TT 17/2022/TT-BTNMT), giới hạn phạm vi, những điều báo cáo không bao gồm. |
| glossary | Thuật ngữ và cách giải thích ngắn để AI dùng thống nhất. |

**Quy tắc đóng gói:** không gửi họ tên, email, số điện thoại; không gửi file chứng từ gốc, chỉ gửi mã chứng từ; (đề xuất) giới hạn kích thước gói khoảng 30–50 nghìn token để kiểm soát chi phí và độ chính xác.

## 1.7 Bộ câu hỏi

### Nguyên tắc đặt câu hỏi

- Mỗi báo cáo có **5–8 câu**. Câu đầu luôn là “bức tranh chung”, câu cuối luôn là “nên làm gì trước”.

- Viết đúng như người dùng sẽ hỏi, không dùng thuật ngữ. Ví dụ: “Phát thải tăng là do sản xuất nhiều hơn hay do dùng năng lượng kém hiệu quả hơn?” thay vì “Phân tích cường độ phát thải”.

- Câu nào cũng phải **trả lời được bằng dữ liệu có trong gói**. Câu hỏi cần dữ liệu không có thì không đưa vào.

- Thứ tự câu hỏi cố định, nên PDF có bố cục cố định.

### Ba câu hỏi chung

Dùng cho hầu hết báo cáo (mã dùng lại trong Phần 3):

| **Mã** | **Câu hỏi** | **AI dựa vào** |
|---|---|---|
| Q-TQ | Tóm lại, kết quả kỳ này thế nào? | kpis, so sánh kỳ |
| Q-DL | Số liệu này tin được đến đâu? | quality: L1–L5, % chứng từ, % dữ liệu sơ cấp, khoảng trống |
| Q-HD | Nên làm gì trước trong 30 ngày tới? | Tổng hợp từ các câu trả lời trước và danh sách khoảng trống |

### Khuôn trả lời cho mọi câu

| **Thành phần** | **Quy định** |
|---|---|
| Kết luận | Một câu, tối đa 25 từ, trả lời thẳng câu hỏi. |
| Dẫn chứng | 1–3 số liệu, mỗi số kèm mã tham chiếu tới sheet trong XLSX. |
| Việc nên làm | 0–2 hành động cụ thể (ai/cái gì), không chung chung. |
| Mức tin cậy | Cao / Trung bình / Thấp — dựa trên chất lượng dữ liệu của phần liên quan, không phải cảm nhận của AI. |
| Trạng thái | Ổn / Cần chú ý / Rủi ro / Thiếu dữ liệu — hiển thị thành đèn màu trong PDF. |

**Ví dụ một câu trả lời:**

**Kỳ này phát thải tăng hay giảm, vì sao?**

Tăng 12% so với kỳ trước (sheet “Theo nguồn”, dòng Điện). Nguyên nhân chính: điện tại dây chuyền nhuộm tăng 18% trong khi sản lượng chỉ tăng 5%.

→ Kiểm tra lịch vận hành máy nhuộm tháng 11. Tin cậy: Trung bình Trạng thái: Cần chú ý

## 1.8 Kết quả AI trả về

AI phải trả về đúng một cấu trúc JSON chung cho mọi báo cáo. Nhờ vậy một template PDF dùng được cho tất cả.

{

"summary": [ // 3-5 kết luận chính cho trang tóm tắt

{ "statement": "...", "status": "ok|watch|risk|missing", "refs": ["KPI-01"] }

],

"answers": [ // đúng thứ tự bộ câu hỏi

{ "question_id": "BC01-Q2", "conclusion": "...",

"evidence": [ { "text": "...", "value": 1234.5,

"unit": "tCO2e", "ref": "S2!R5" } ],

"actions": ["..."], "confidence": "high|medium|low", "status": "..." }

],

"recommendations": [ // tối đa 5, xếp theo ưu tiên

{ "title": "...", "why": "...", "impact": "high|medium|low",

"effort": "high|medium|low", "horizon": "30d|quarter|year", "refs": ["..."] }

],

"data_quality_notes": ["..."],

"cannot_answer": [ { "question_id": "...", "missing": "...", "how_to_fix": "..." } ]

}

## 1.9 Bộ kiểm tra đầu ra (Guard)

Mỗi kết quả AI phải qua các kiểm tra sau trước khi vào PDF:

| **Kiểm tra** | **Quy tắc** | **Không đạt thì** |
|---|---|---|
| Số khớp | Mọi con số trong văn bản phải khớp (sau làm tròn hiển thị) với một giá trị trong gói số liệu. | Gửi lại cho AI kèm lỗi; vẫn sai thì bỏ câu đó. |
| Dẫn chứng | Mỗi mã tham chiếu phải tồn tại trong XLSX. | Như trên. |
| Từ ngữ cấm | “đạt chuẩn”, “tuân thủ” (khi khẳng định), “được chứng nhận”, “đã xác minh”, “đã thẩm tra” (trừ khi gói số liệu có bản ghi thẩm tra thật), “trung hòa carbon”, “net zero”, “không phát thải”, “thân thiện môi trường”, “chắc chắn”, “đảm bảo”. | Như trên. |
| Độ dài | Kết luận ≤ 25 từ; mỗi câu trả lời ≤ 120 từ; tóm tắt ≤ 5 ý. | Như trên. |
| Thông tin cá nhân | Không nêu tên người. | Như trên. |
| Tỷ lệ lỗi | Nếu hơn 50% số câu bị bỏ. | Không xuất PDF; báo “Hoàn tất một phần” và ghi lỗi để đội WeaveCarbon kiểm tra. |

Kết quả kiểm tra được lưu kèm bản ghi báo cáo để rà soát sau.

## 1.10 Khung XLSX chung

### Thứ tự sheet

| **Vị trí** | **Sheet** | **Bắt buộc** | **Nội dung** |
|---|---|---|---|
| 1 | Tổng quan | Có | Dashboard: thông tin báo cáo, KPI, mục lục các sheet, cách đọc, lưu ý. |
| 2–6 | Các sheet số liệu | Theo loại | Tối đa 5 sheet, mỗi sheet một bảng chính. |
| Gần cuối | Khoảng trống dữ liệu | Khi có | Danh sách dữ liệu còn thiếu, mức ảnh hưởng, việc cần làm. |
| Cuối | Nguồn & phương pháp | Có | Khung tham chiếu, hệ số phát thải và phiên bản, quy tắc phân bổ, giả định, mã băm. |

Tối đa 8 sheet mỗi file. Tên sheet tiếng Việt ngắn, không quá 20 ký tự.

### Bố cục sheet Tổng quan

A1 TÊN BÁO CÁO [DEMO nếu có]

A2 Đối tượng · Kỳ · Ngày tạo · Trạng thái dữ liệu

A5 ┌──────────┬──────────┬──────────┬──────────┐

│ KPI 1 │ KPI 2 │ KPI 3 │ KPI 4 │ (3-6 ô)

│ 1.234 │ 56,7 % │ ... │ ... │

│ ▲ 12% kỳ │ ▼ 3% │ │ │

└──────────┴──────────┴──────────┴──────────┘

A11 BÁO CÁO NÀY GỒM

Sheet | Nội dung | Dùng để

Theo nguồn (→) | Phát thải theo nguồn... | Xem nguồn nào lớn nhất

...

CÁCH ĐỌC (3-5 dòng) · LƯU Ý / GIỚI HẠN

Mã báo cáo · Phiên bản · Mã băm số liệu

### Quy tắc trình bày

- Mỗi sheet một bảng chính; hàng tiêu đề cố định khi cuộn; có bộ lọc.

- Tiêu đề cột luôn có đơn vị, ví dụ “Phát thải (tCO₂e)”.

- Số lưu dạng số, không phải chữ; số chữ số thập phân thống nhất trong cùng cột.

- Không gộp ô trong bảng dữ liệu (chỉ gộp ở vùng tiêu đề).

- Màu dùng thống nhất: xanh = ổn, vàng = cần chú ý, đỏ = rủi ro, xám = thiếu dữ liệu.

- Khi phù hợp, cột cuối là “Chứng từ” (mã chứng từ) để truy ngược.

- Mục lục ở sheet Tổng quan có liên kết bấm được tới từng sheet.

## 1.11 Khung PDF chung

Khổ A4 dọc, bản Đầy đủ mục tiêu 4–8 trang. Mọi báo cáo theo đúng thứ tự khối dưới đây; chỉ khối 3 khác nhau giữa các loại.

| **\#** | **Khối** | **Nội dung** | **Nguồn** |
|---|---|---|---|
| 1 | Bìa | Tên báo cáo, đối tượng, kỳ, ngày tạo; nhãn “Đánh giá do AI tạo — chưa được xác minh độc lập”. | Hệ thống |
| 2 | Tóm tắt (1 trang) | 3–5 kết luận chính kèm đèn trạng thái; dải KPI. | AI (kết luận) + hệ thống (KPI) |
| 3 | Khối riêng | 1–2 bảng hoặc biểu đồ đặc trưng của loại báo cáo (xem Phần 3). | Hệ thống |
| 4 | Hỏi & đáp | Mỗi câu hỏi một ô: câu hỏi, kết luận, dẫn chứng, việc nên làm, độ tin cậy, đèn trạng thái. | AI |
| 5 | Đề xuất ưu tiên | Bảng tối đa 5 việc: việc gì, vì sao, tác động, công sức, thời hạn. | AI |
| 6 | Chất lượng dữ liệu | Phân bố L1–L5, % có chứng từ, khoảng trống chính; các câu AI chưa trả lời được và cách bổ sung. | Hệ thống + AI |
| 7 | Phạm vi & giới hạn | Khung tham chiếu, những gì báo cáo không bao gồm, cảnh báo cố định của loại báo cáo. | Định nghĩa báo cáo (cố định) |
| 8 | Thông tin phiên bản | Mã báo cáo, phiên bản định nghĩa và bộ câu hỏi, mô hình AI, mã băm số liệu; ô “Đã xem bởi … / ngày …”. | Hệ thống |

Chân trang mỗi trang: tên báo cáo · kỳ · trang x/y · “Đánh giá do AI tạo”.

## 1.12 Giọng văn

- Người đọc là quản lý doanh nghiệp, không chuyên carbon. Viết như đang báo cáo trong cuộc họp giao ban.

- Câu ngắn, chủ động, một ý một câu. Không khen chê cảm tính.

- Giải thích thuật ngữ lần đầu, ví dụ “Scope 2 (phát thải từ điện mua vào)”.

- Trong văn bản làm tròn hợp lý (tối đa 3 chữ số có nghĩa); số chính xác nằm ở XLSX.

- Viết sao cho nếu file bị chuyển cho buyer hay bên xác minh vẫn không gây hiểu lầm.

## 1.13 Lỗi và trường hợp đặc biệt

| **Tình huống** | **Cách xử lý** |
|---|---|
| AI không phản hồi hoặc quá thời gian | Thử lại 2 lần, chuyển sang mô hình dự phòng. Vẫn lỗi: “Hoàn tất một phần”, giao XLSX, có nút “Tạo lại đánh giá”. |
| Kỳ không có dữ liệu | Không gọi AI. Báo ngay ở B1 kèm hướng dẫn nhập dữ liệu. |
| Dữ liệu demo / mô phỏng | Dấu “DEMO” trên mọi trang XLSX và PDF. |
| Báo cáo không áp dụng | Chặn ở B1 và giải thích lý do (ví dụ CBAM với hàng dệt may). |
| Dữ liệu thay đổi sau khi xuất | Bản cũ giữ nguyên. Danh sách báo cáo hiện “Đã có dữ liệu mới — tạo lại?”. |
| Guard loại hơn 50% số câu | Không xuất PDF, báo lỗi nội bộ. |

## 1.14 Lưu trữ và truy vết

Bản ghi mỗi báo cáo cần thêm các trường: mã và phiên bản định nghĩa báo cáo; phiên bản bộ câu hỏi; tham số (JSON); mã băm ảnh chụp số liệu; file XLSX và mã băm; file PDF và mã băm; nhà cung cấp và tên mô hình AI; mã băm lời nhắn gửi AI; kết quả Guard; người và ngày “Đã xem bởi” (nếu có); trạng thái.

## 1.15 Bảo mật và chi phí

- Chỉ gửi số tổng hợp cho AI; dữ liệu của mỗi doanh nghiệp tách biệt; khóa API chỉ nằm ở backend.

- (đề xuất) Chọn gói API có cam kết không dùng dữ liệu khách hàng để huấn luyện.

- (đề xuất) Giới hạn số lần đánh giá AI mỗi tháng theo gói dịch vụ; dùng lại kết quả khi số liệu không đổi.

# Phần 2. Rà soát và danh mục báo cáo mới

## 2.1 Hiện trạng

Báo cáo đang nằm ở **4 hệ thống song song**, không liên kết với nhau:

- Danh sách loại báo cáo cũ ở backend: 10 loại, trong đó có loại trùng nhau.

- Trang “Pháp lý & thị trường”: 9 profile khung tham chiếu.

- Bộ hồ sơ xuất khẩu R01–R20.

- AI Report Builder: báo cáo tháng theo ngành / cơ sở / sản phẩm / lô / lô hàng.

Ngoài ra còn các trang có nội dung dạng báo cáo nhưng chưa xuất được file (khoảng trống dữ liệu, rủi ro khí hậu, nhà cung cấp, giảm phát thải, WeaveNode…).

**Những chỗ trùng hoặc sai rõ nhất:**

- “Kiểm toán carbon” và “Bền vững” sinh ra cùng một file CSV.

- Dấu chân carbon sản phẩm có ở **4 nơi**; phát thải cấp cơ sở / doanh nghiệp có ở **khoảng 5 nơi**.

- “Khai báo xuất khẩu” không phải tờ khai; “Báo cáo Lô Xuất khẩu” đặt dưới tab CBAM.

- Menu “Tạo báo cáo” trộn lẫn xuất dữ liệu thô (người dùng, lịch sử, analytics) với báo cáo.

## 2.2 Tiêu chí rà soát

Một báo cáo chỉ nên tồn tại khi nó có **bộ ba riêng: người dùng + mục đích + đối tượng**.

| **Trường hợp** | **Quyết định** |
|---|---|
| Trùng cả người dùng, mục đích và đối tượng với báo cáo khác | **Gộp** vào báo cáo thể hiện rõ hơn. |
| Không có người dùng hoặc mục đích rõ ràng | **Bỏ**. |
| Chỉ là dữ liệu thô, không có diễn giải | **Chuyển** sang nhóm “Xuất dữ liệu” (không có AI). |
| Chứng từ có định dạng theo luật, khác nhau về pháp lý | **Giữ chứng từ riêng**, nhưng gộp phần đánh giá AI thành một báo cáo chung. |
| Chưa đủ điều kiện (chưa làm, chờ luật) | **Hoãn**, ghi rõ điều kiện để mở lại. |

## 2.3 Bảng rà soát chi tiết

Tổng cộng 50 mục đang có. Cột “Chuyển vào” trỏ tới báo cáo trong danh mục mới (mục 2.4).

| **\#** | **Hiện có** | **Ở đâu** | **Quyết định** | **Chuyển vào** | **Lý do** |
|---|---|---|---|---|---|
| 1 | Kiểm toán carbon (CSV) | Báo cáo đã lưu | Gộp | BC-04 | Thực chất là danh sách carbon sản phẩm. Tên “kiểm toán” gây hiểu lầm. |
| 2 | Bền vững (CSV) | Báo cáo đã lưu | **Bỏ** | — | Sinh ra file **y hệt** “Kiểm toán carbon” (cùng truy vấn). |
| 3 | Khai báo xuất khẩu (CSV) | Báo cáo đã lưu | **Bỏ** | (dữ liệu → BC-14) | Chỉ xuất danh sách thị trường, không phải tờ khai. Tờ khai thật nằm ở R04/R05. |
| 4 | Theo dõi yêu cầu (PDF) | Tab ESG | Gộp | BC-14 | Trùng chức năng sàng lọc yêu cầu thị trường (R20). |
| 5 | Báo cáo PCF Sản phẩm (PDF) | Tab PCF | Gộp | BC-04 | Cùng nội dung với R12 và profile ISO 14067. |
| 6 | Báo cáo Lô Xuất khẩu (PDF) | Tab CBAM | Gộp | BC-05 | Đang đặt sai dưới tab CBAM — CBAM không áp dụng cho dệt may. |
| 7 | Báo cáo Phát thải Cơ sở (PDF) | Tab GHG | Gộp | BC-01, BC-02 | Kỳ tháng/quý → BC-01; kỳ năm → BC-02. |
| 8 | Báo cáo thủ công (manual) | Hệ thống | **Bỏ** | — | Không có nội dung xác định. |
| 9 | Xuất dữ liệu: sản phẩm, hoạt động, nhật ký, người dùng, lịch sử, analytics, công ty | Xuất dữ liệu | Chuyển | Nhóm “Xuất dữ liệu” | Dữ liệu thô, không phải báo cáo; không cần AI. Tách khỏi menu “Tạo báo cáo”. |
| 10 | AI Report Builder (báo cáo tháng) | Tab AI Report Builder | Thay thế | BC-01 (+BC-04, BC-05) | Hiện chạy luật cố định và ghép câu theo mẫu, chưa dùng AI thật. |
| 11 | Profile: Kiểm kê GHG cấp cơ sở — Việt Nam | Pháp lý & thị trường | Gộp | BC-02 | |
| 12 | Profile: MRV & đối soát hạn ngạch | Pháp lý & thị trường | Gộp | BC-06 | |
| 13 | Profile: EU CBAM | Pháp lý & thị trường | Gộp | BC-08 | |
| 14 | Profile: GHG Protocol Corporate | Pháp lý & thị trường | Gộp | BC-03 | Cùng một báo cáo với ISO 14064-1, chỉ khác khung tham chiếu → thành tham số. |
| 15 | Profile: ISO 14064-1 | Pháp lý & thị trường | Gộp | BC-03 | Như trên. |
| 16 | Profile: GHG Protocol Scope 3 | Pháp lý & thị trường | Gộp | BC-03, BC-11 | Scope 3 là một phần của báo cáo doanh nghiệp; dữ liệu nhà cung cấp ở BC-11. |
| 17 | Profile: ISO 14067 PCF | Pháp lý & thị trường | Gộp | BC-04 | |
| 18 | Profile: EU DPP readiness | Pháp lý & thị trường | Hoãn | — | Chờ đạo luật ủy quyền cho từng nhóm sản phẩm (cùng R16). |
| 19 | Profile: Gói bằng chứng cho buyer | Pháp lý & thị trường | Gộp | BC-10 | |
| 20 | R01 Commercial Invoice | Xuất khẩu | Giữ chứng từ | BC-13 | Chứng từ giữ nguyên định dạng và quy trình duyệt; AI rà soát chung cho cả bộ. |
| 21 | R02 Packing List | Xuất khẩu | Giữ chứng từ | BC-13 | Như trên. |
| 22 | R03 Vận đơn (bên ngoài) + Carbon Annex | Xuất khẩu | Giữ chứng từ | BC-13 | Vận đơn do hãng vận tải phát hành; WeaveCarbon chỉ tạo Carbon Annex. |
| 23 | R04 Hồ sơ cho broker — VNACCS | Xuất khẩu | Giữ chứng từ | BC-13 | |
| 24 | R05 Hồ sơ nhập khẩu EU (SAD) | Xuất khẩu | Giữ chứng từ | BC-13 | |
| 25 | R06 Bộ dữ liệu ENS/ICS2 | Xuất khẩu | Giữ chứng từ | BC-13 | |
| 26 | R07 Hồ sơ xuất xứ EVFTA | Xuất khẩu | Giữ chứng từ | BC-13 | |
| 27 | R08 Nhãn thành phần sợi EU | Xuất khẩu | Giữ chứng từ | BC-14 | |
| 28 | R09 Nhãn vật liệu giày dép EU | Chưa có | Hoãn | BC-14 (sau) | Chưa bắt đầu. |
| 29 | R10 Hồ sơ kỹ thuật GPSR | Xuất khẩu | Giữ chứng từ | BC-14 | |
| 30 | R11 Hồ sơ REACH/SVHC | Xuất khẩu | Giữ chứng từ | BC-14 | |
| 31 | R12 Nghiên cứu PCF (ISO 14067) | Xuất khẩu | Gộp | BC-04 | Cùng đối tượng và người dùng với PCF sản phẩm. |
| 32 | R13 Kiểm kê GHG doanh nghiệp | Xuất khẩu / Báo cáo | Gộp | BC-03 | |
| 33 | R14 Audit / Evidence Pack | Xuất khẩu | Gộp | BC-10 | Giữ nguyên gói ZIP bất biến và link chia sẻ có ký số. |
| 34 | R15 PEF/PEFCR | Chưa có | Hoãn | — | Chưa bắt đầu; PCF chỉ khí hậu không phải là PEF. |
| 35 | R16 Digital Product Passport | Nguyên mẫu | Hoãn | — | Chờ luật. |
| 36 | R17 EPR dệt may/giày dép | Xuất khẩu | Giữ chứng từ | BC-14 | |
| 37 | R18 Hồ sơ chứng minh green claim | Xuất khẩu | Giữ chứng từ | BC-14 | |
| 38 | R19 CBAM | Xuất khẩu | Gộp | BC-08 | |
| 39 | R20 Giấy phép / chứng nhận chuyên ngành | Xuất khẩu | Giữ chứng từ | BC-14 | |
| 40 | Kiểm kê Việt Nam — Mẫu 06 (JSON, bản in) | Trang VN MRV | Gộp | BC-02 | Bản in Mẫu 06 vẫn giữ nguyên, AI rà soát đi kèm. |
| 41 | Khoảng trống dữ liệu | Trang Data gap | Gộp | BC-09 | |
| 42 | Chất lượng dữ liệu (L1–L5) | Trang Data quality | Gộp | BC-09 | |
| 43 | Quản trị dữ liệu & hệ số | Trang Data governance | Gộp | BC-09 | |
| 44 | Giảm phát thải (sáng kiến, kịch bản) | Trang Mitigation | Gộp | BC-07 | |
| 45 | Hạn ngạch (phân bổ, vị thế) | Trang Mitigation | Gộp | BC-06 | |
| 46 | Rủi ro khí hậu | Trang Climate risk | Gộp | BC-12 | |
| 47 | Mạng lưới nhà cung cấp & mức trọng yếu | Trang Suppliers | Gộp | BC-11 | |
| 48 | Vận hành WeaveNode | Trang WeaveNode | Gộp | BC-15 | |
| 49 | Trang CBAM report | Trang CBAM | Gộp | BC-08 | |
| 50 | Tổng quan (dashboard) | Trang Overview | Giữ màn hình | BC-01 | Màn hình vẫn giữ; khi cần xuất file thì dùng BC-01. |

## 2.4 Danh mục báo cáo mới

15 báo cáo, chia 5 nhóm. Ưu tiên theo đợt được giải thích ở Phần 4.

| **Mã** | **Tên báo cáo** | **Đối tượng** | **Kỳ** | **Người dùng chính** | **Ưu tiên** |
|---|---|---|---|---|---|
| **I. Carbon** | | | | | |
| BC-01 | Báo cáo carbon định kỳ | Doanh nghiệp / cơ sở | Tháng, quý | Giám đốc nhà máy, phụ trách ESG | **Đợt 1** |
| BC-02 | Kiểm kê KNK cấp cơ sở (Mẫu 06) | Cơ sở | Năm | Phụ trách môi trường | **Đợt 1** |
| BC-03 | Kiểm kê KNK cấp doanh nghiệp (GHG Protocol / ISO 14064-1) | Doanh nghiệp | Năm | Ban giám đốc, ESG, buyer | Đợt 2 |
| BC-04 | Dấu chân carbon sản phẩm (PCF) | SKU / nhóm SKU | Theo yêu cầu | Kinh doanh, R&D, buyer | **Đợt 1** |
| BC-05 | Carbon theo lô sản xuất / lô hàng | Lô, lô hàng | Mỗi lô | Kinh doanh, xuất khẩu | Đợt 2 |
| BC-06 | Hạn ngạch & MRV | Cơ sở được phân bổ hạn ngạch | Quý, năm | Phụ trách môi trường | Đợt 3 |
| BC-07 | Lộ trình giảm phát thải | Doanh nghiệp / cơ sở | Quý, năm | Ban giám đốc | Đợt 3 |
| BC-08 | CBAM (chỉ hàng thuộc Phụ lục I) | Cơ sở sản xuất, hàng hóa | Quý / theo yêu cầu | Xuất khẩu — thép, nhôm, xi măng, phân bón | Đợt 3\* |
| **II. Dữ liệu & bằng chứng** | | | | | |
| BC-09 | Chất lượng dữ liệu & khoảng trống | Doanh nghiệp / cơ sở | Tháng | Người nhập liệu, phụ trách ESG | **Đợt 1** |
| BC-10 | Gói bằng chứng (cho buyer / bên xác minh) | Phạm vi tùy chọn | Theo yêu cầu | ESG, bên xác minh | Đợt 2 |
| **III. Chuỗi cung ứng & rủi ro** | | | | | |
| BC-11 | Nhà cung cấp & mức độ trọng yếu | Nhà cung cấp | Quý, năm | Mua hàng | Đợt 4 |
| BC-12 | Rủi ro khí hậu | Cơ sở, nhà cung cấp | Năm | Ban giám đốc | Đợt 4 |
| **IV. Xuất khẩu & tuân thủ** | | | | | |
| BC-13 | Bộ hồ sơ lô hàng xuất khẩu | Lô hàng | Mỗi lô hàng | Xuất nhập khẩu | Đợt 3 |
| BC-14 | Tuân thủ sản phẩm theo thị trường | SKU × thị trường | Theo yêu cầu | Xuất khẩu, chất lượng | Đợt 3 |
| **V. Vận hành** | | | | | |
| BC-15 | Vận hành WeaveNode & đo lường | Cơ sở, thiết bị | Tháng | Kỹ thuật | Đợt 4 |

*\* BC-08 chuyển lên Đợt 1 nếu khách hàng thí điểm đầu tiên thuộc ngành thép, nhôm, xi măng hoặc phân bón.*

**Ngoài danh mục:**

- **Xuất dữ liệu** (CSV/XLSX, không có AI): sản phẩm, hoạt động, nhật ký thao tác, người dùng, lịch sử, analytics, thông tin công ty.

- **Hoãn:** PEF/PEFCR (R15), Hộ chiếu sản phẩm số (R16), nhãn vật liệu giày dép (R09) — mở lại khi đủ điều kiện.

## 2.5 Đề xuất sắp xếp lại khu vực Báo cáo

Báo cáo

├─ Tạo báo cáo chọn BC-01 … BC-15 theo 5 nhóm

├─ Báo cáo đã tạo lịch sử; mỗi bản có 2 file XLSX + PDF

├─ Xuất dữ liệu dataset thô CSV/XLSX

└─ Thư viện tham chiếu (trang "Pháp lý & thị trường" cũ, chỉ để tra cứu)

Trang “Pháp lý & thị trường” không còn là nơi tạo báo cáo, chỉ dùng tra cứu khung tham chiếu và căn cứ pháp lý. Các trang chứng từ xuất khẩu (R01–R20) vẫn ở khu vực Xuất khẩu như hiện tại. **(đề xuất)**


# Phần 3. Đặc tả từng báo cáo

Mỗi báo cáo được mô tả bằng một **thẻ đặc tả** giống nhau, gồm: mục đích, người dùng, gộp từ đâu, điều kiện tạo, tham số riêng, cấu trúc XLSX, khối riêng trong PDF, flow riêng (nếu có), những điều AI không được nói, việc cần làm thêm, và bộ câu hỏi cố định.

Mọi báo cáo đều dùng tham số chung (mục 1.5), sheet “Tổng quan” ở đầu và sheet “Nguồn & phương pháp” ở cuối (mục 1.10), nên các thẻ dưới đây chỉ liệt kê phần riêng. Ba câu hỏi chung Q-TQ, Q-DL, Q-HD được ghi rõ nơi chúng xuất hiện.

| |
|---|
| **Lưu ý chung về con số trong câu hỏi:** những câu như “nếu đổi nguyên liệu thì giảm được bao nhiêu” hay “cuối kỳ thừa hay thiếu hạn ngạch” chỉ được đưa vào khi **hệ thống đã tính sẵn** kịch bản đó trong gói số liệu. AI không tự tính. |

## NHÓM I — CARBON

## BC-01 — Báo cáo carbon định kỳ

**Mục đích**: Cho ban quản lý biết kỳ này phát thải bao nhiêu, do đâu, có gì bất thường và nên làm gì. Đây là báo cáo dùng thường xuyên nhất, là lý do để doanh nghiệp dùng nền tảng hằng tháng.

**Người dùng & lúc dùng**: Giám đốc nhà máy, phụ trách ESG/sản xuất. Dùng trong họp giao ban tháng hoặc quý.

**Gộp từ**: AI Report Builder; Báo cáo Phát thải Cơ sở (kỳ ngắn); Kiểm toán carbon (CSV); nội dung trang Tổng quan.

**Điều kiện tạo**: Có ít nhất một bản ghi dữ liệu hoạt động trong kỳ.

**Tham số riêng**: 
- Phạm vi: toàn doanh nghiệp / một cơ sở / nhóm cơ sở.

- Góc nhìn chính: theo nguồn phát thải / theo quy trình / theo sản phẩm.

- Tính cường độ phát thải (tCO₂e trên đơn vị sản lượng): có / không — cần có số liệu sản lượng.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Theo nguồn & Scope (điện, nhiên liệu, quá trình…; Scope 1/2/3)

3. Theo cơ sở & quy trình

4. Xu hướng 12 tháng

5. Cường độ phát thải (theo sản lượng)

6. Khoảng trống dữ liệu

7. Nguồn & phương pháp

**Khối riêng trong PDF**: Biểu đồ xu hướng 12 tháng; biểu đồ cột 5 nguồn lớn nhất; bảng cường độ phát thải theo cơ sở.

**Flow riêng**: (đề xuất) Cho phép đặt lịch tự tạo vào ngày làm việc đầu tiên của tháng/quý và thông báo khi xong.

**AI không được**: Gọi đây là báo cáo kiểm kê chính thức; so sánh với doanh nghiệp khác; đưa ra con số dự báo không có trong gói số liệu.

**Cần làm thêm / cần chốt**: Chốt ngưỡng “bất thường” mặc định — (đề xuất) chênh hơn ±15% so với trung bình 3 kỳ gần nhất.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, kỳ này phát thải bao nhiêu và tăng hay giảm so với kỳ trước? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Nguồn nào phát thải nhiều nhất, và nguồn nào thay đổi nhiều nhất? | Sheet Theo nguồn & Scope |
| 3 | Phát thải tăng/giảm là do sản xuất nhiều/ít hơn, hay do dùng năng lượng hiệu quả hơn/kém hơn? | Sheet Cường độ phát thải: phát thải so với sản lượng |
| 4 | Có số liệu nào bất thường cần kiểm tra lại không? | Các dòng vượt ngưỡng; chênh lệch hóa đơn và đồng hồ đo |
| 5 | Cơ sở hoặc dây chuyền nào đang kéo phát thải lên? | Sheet Theo cơ sở & quy trình |
| 6 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 7 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-02 — Kiểm kê khí nhà kính cấp cơ sở (Mẫu 06)

**Mục đích**: Chuẩn bị hồ sơ kiểm kê KNK cấp cơ sở theo Mẫu 06 (Thông tư 17/2022/TT-BTNMT; Thông tư 38/2023/TT-BCT với lĩnh vực Công Thương), và cho biết hồ sơ đã sẵn sàng để nộp / thẩm tra đến đâu.

**Người dùng & lúc dùng**: Phụ trách môi trường của cơ sở thuộc danh mục phải kiểm kê (Quyết định 13/2024/QĐ-TTg, cập nhật bởi Quyết định 42/2026/QĐ-TTg). Dùng mỗi năm, trước hạn nộp.

**Gộp từ**: Trang Kiểm kê Việt Nam (Mẫu 06 JSON và bản in); profile Kiểm kê GHG cấp cơ sở; Báo cáo Phát thải Cơ sở (kỳ năm).

**Điều kiện tạo**: Cơ sở đã có hồ sơ MRV cho năm báo cáo và đã khai báo lĩnh vực quản lý.

**Tham số riêng**: 
- Cơ sở.

- Năm kiểm kê.

- Lĩnh vực quản lý (Công Thương, Xây dựng, …).

- Phiên bản bộ hệ số phát thải.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Mẫu 06 — giữ đúng cấu trúc mẫu, không thay đổi

3. Nguồn phát thải & dữ liệu hoạt động

4. Hệ số phát thải & GWP

5. Kế hoạch đo lường (giám sát)

6. Khoảng trống dữ liệu

7. Nguồn & phương pháp

**Khối riêng trong PDF**: Bảng kiểm từng mục của Mẫu 06 (đủ / thiếu / cần kiểm tra); bảng phát thải theo nguồn.

**Flow riêng**: Bản in Mẫu 06 vẫn xuất riêng như hiện nay và **không chứa nội dung AI**. PDF của AI là “Bản rà soát mức sẵn sàng” đi kèm. Ba đầu ra: XLSX, bản in Mẫu 06, PDF rà soát.

**AI không được**: Nói hồ sơ “hợp lệ” hay “đã đạt yêu cầu của cơ quan quản lý”; khẳng định cơ sở thuộc hoặc không thuộc diện bắt buộc (chỉ được nêu dữ kiện từ danh mục).

**Cần làm thêm / cần chốt**: Xác nhận lại hạn nộp và khung pháp lý hiện hành (Nghị định 06/2022, 119/2025, 83/2026) trước khi đưa vào phần “Phạm vi & giới hạn”.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, tổng phát thải năm của cơ sở là bao nhiêu và đã đủ dữ liệu để lập Mẫu 06 chưa? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Mục nào trong Mẫu 06 còn trống hoặc chưa có chứng từ? | Sheet Mẫu 06 + Khoảng trống dữ liệu |
| 3 | Năm nay chênh bao nhiêu so với năm trước, và có cần giải thích khi nộp không? | So sánh năm (chỉ hỏi khi có dữ liệu năm trước) |
| 4 | Hệ số phát thải đang dùng có đúng phiên bản hiện hành không, có hệ số nào là ước tính hoặc tự khai không? | Sheet Hệ số phát thải & GWP |
| 5 | Kế hoạch đo lường đã có và đã bao phủ hết các nguồn phát thải chưa? | Sheet Kế hoạch đo lường đối chiếu với Nguồn phát thải |
| 6 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 7 | Cần làm gì để kịp hạn nộp? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-03 — Kiểm kê khí nhà kính cấp doanh nghiệp

**Mục đích**: Bức tranh phát thải cả năm của toàn doanh nghiệp theo GHG Protocol Corporate hoặc ISO 14064-1, phục vụ buyer, báo cáo ESG và chuẩn bị thẩm tra độc lập.

**Người dùng & lúc dùng**: Ban giám đốc, phụ trách ESG; thường gửi buyer hoặc bên thẩm tra. Dùng mỗi năm.

**Gộp từ**: R13 Kiểm kê GHG doanh nghiệp; profile GHG Protocol Corporate; profile ISO 14064-1; profile GHG Protocol Scope 3.

**Điều kiện tạo**: Đã có bản kiểm kê doanh nghiệp cho kỳ báo cáo.

**Tham số riêng**: 
- Khung tham chiếu: GHG Protocol / ISO 14064-1.

- Ranh giới tổ chức: kiểm soát vận hành / kiểm soát tài chính / tỷ lệ vốn.

- Năm cơ sở.

- Scope 2: luôn trình bày cả hai cách (theo lưới điện và theo hợp đồng mua điện).

- Có Scope 3 không; gồm những hạng mục nào.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Ranh giới & danh sách cơ sở

3. Theo Scope & loại khí

4. Scope 3 theo hạng mục

5. So với năm cơ sở

6. Khoảng trống dữ liệu

7. Nguồn & phương pháp

**Khối riêng trong PDF**: Biểu đồ Scope 1/2/3; bảng so với năm cơ sở; khối riêng “Phát thải sinh học, loại bỏ và bù trừ — báo cáo tách riêng, không trừ vào tổng”.

**AI không được**: Trừ lượng bù trừ (offset) vào tổng phát thải; nói “đã được thẩm tra” khi chưa có bản ghi thẩm tra thật.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, năm nay doanh nghiệp phát thải bao nhiêu, Scope nào lớn nhất? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | So với năm cơ sở, phát thải thay đổi thế nào? Có cần tính lại năm cơ sở không (do đổi ranh giới hoặc phương pháp)? | Sheet So với năm cơ sở |
| 3 | Scope 2 tính theo hai cách khác nhau bao nhiêu, vì sao? | Sheet Theo Scope & loại khí |
| 4 | Scope 3 đã tính những hạng mục nào, loại trừ hạng mục nào, phần loại trừ có đáng kể không? | Sheet Scope 3 theo hạng mục |
| 5 | Nếu đưa đi thẩm tra độc lập, phần nào dễ bị hỏi nhất? | Khoảng trống + chất lượng dữ liệu theo nguồn |
| 6 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 7 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-04 — Dấu chân carbon sản phẩm (PCF)

**Mục đích**: Cho biết mỗi sản phẩm phát thải bao nhiêu (kgCO₂e trên một đơn vị), phần nào gây ra và con số tin được đến đâu — để trả lời buyer và tìm cách giảm.

**Người dùng & lúc dùng**: Kinh doanh (trả lời buyer), R&D, phụ trách ESG. Dùng khi buyer hỏi hoặc khi ra sản phẩm mới.

**Gộp từ**: Báo cáo PCF Sản phẩm (PDF); R12 Nghiên cứu PCF; profile ISO 14067; Kiểm toán carbon (CSV); AI Report Builder cấp sản phẩm.

**Điều kiện tạo**: SKU đã có kết quả tính toán hợp lệ (ảnh chụp tính toán).

**Tham số riêng**: 
- Chế độ: **một sản phẩm** (chi tiết) hoặc **danh mục sản phẩm** (so sánh, tối đa khoảng 50 SKU).

- Đơn vị chức năng (ví dụ 1 chiếc áo, 1 kg vải).

- Ranh giới: từ nguyên liệu đến cổng nhà máy (mặc định) hoặc cả vòng đời nếu có dữ liệu.

- So với lần tính trước: có / không.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Kết quả theo giai đoạn (nguyên liệu, sản xuất, vận chuyển, đóng gói)

3. Định mức nguyên liệu (BOM)

4. Năng lượng & quy trình

5. Quy tắc phân bổ

6. Danh mục sản phẩm (chỉ ở chế độ danh mục)

7. Nguồn & phương pháp

**Khối riêng trong PDF**: Biểu đồ thanh theo giai đoạn; bảng 5 nguyên liệu đóng góp lớn nhất. Chế độ danh mục: bảng xếp hạng sản phẩm theo kgCO₂e/kg.

**AI không được**: Gọi là “PCF đã xác minh theo ISO 14067”; so sánh với sản phẩm của đối thủ; dùng các cụm “carbon thấp”, “thân thiện môi trường”.

**Cần làm thêm / cần chốt**: Câu 2 chỉ dùng phần “giảm được bao nhiêu” khi hệ thống đã tính sẵn kịch bản thay nguyên liệu; nếu chưa có thì AI chỉ nêu nguyên liệu đóng góp lớn nhất.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, sản phẩm này phát thải bao nhiêu trên mỗi đơn vị, giai đoạn nào chiếm nhiều nhất? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Nguyên liệu nào đóng góp nhiều nhất, và nếu thay thế thì giảm được khoảng bao nhiêu? | Sheet Định mức nguyên liệu + kịch bản tính sẵn (nếu có) |
| 3 | Con số này đã tính những gì và chưa tính những gì? | Ranh giới, quy tắc cắt bỏ trong Nguồn & phương pháp |
| 4 | So với lần tính trước, kết quả thay đổi vì sao? | So sánh phiên bản tính |
| 5 | Đã có thể gửi con số này cho buyer chưa, cần ghi chú gì kèm theo? | Chất lượng dữ liệu, ranh giới, trạng thái xác minh |
| 6 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 7 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

*Chế độ danh mục thay câu 1–2 bằng: “Sản phẩm nào phát thải cao nhất trên mỗi kg?” và “Nhóm sản phẩm nào nên ưu tiên cải thiện trước?”*

## BC-05 — Carbon theo lô sản xuất / lô hàng

**Mục đích**: Phát thải gắn với một lô sản xuất hoặc một lô hàng xuất khẩu (sản xuất + vận chuyển), để gửi kèm cho khách hàng hoặc đối chiếu nội bộ.

**Người dùng & lúc dùng**: Kinh doanh, xuất nhập khẩu. Dùng mỗi khi có lô hàng cần số liệu carbon.

**Gộp từ**: Báo cáo Lô Xuất khẩu (PDF, bỏ khỏi tab CBAM); AI Report Builder cấp lô / lô hàng.

**Điều kiện tạo**: Lô đã liên kết với sản phẩm và đã chạy quy tắc phân bổ.

**Tham số riêng**: 
- Lô sản xuất hoặc lô hàng.

- Có tính vận chuyển: có / không.

- Điểm kết thúc: cảng đi / cảng đến / kho khách hàng.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Sản phẩm trong lô

3. Phân bổ năng lượng & phát thải sản xuất

4. Vận chuyển theo chặng

5. Nguồn & phương pháp

**Khối riêng trong PDF**: Sơ đồ các chặng vận chuyển kèm phát thải mỗi chặng; bảng phân bổ theo sản phẩm.

**AI không được**: Liên hệ lô hàng với CBAM khi hàng không thuộc Phụ lục I.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, lô này phát thải bao nhiêu, tính ra mỗi sản phẩm / mỗi kg là bao nhiêu? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Sản xuất và vận chuyển mỗi phần chiếm bao nhiêu? Chặng nào nặng nhất? | Sheet Phân bổ + Vận chuyển theo chặng |
| 3 | Phát thải của lô được chia cho từng sản phẩm theo cách nào? | Sheet Phân bổ, quy tắc và phiên bản |
| 4 | Lô này cao hay thấp hơn các lô cùng sản phẩm trước đó? | So sánh với các lô trước (hệ thống tính sẵn) |
| 5 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 6 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-06 — Hạn ngạch & MRV

**Mục đích**: Theo dõi phát thải đã rà soát so với hạn ngạch được cơ quan có thẩm quyền phân bổ (giai đoạn thí điểm theo Quyết định 699/QĐ-BNNMT; sàn giao dịch trong nước theo Nghị định 29/2026/NĐ-CP).

**Người dùng & lúc dùng**: Phụ trách môi trường của cơ sở được phân bổ hạn ngạch. Dùng theo quý và cuối năm.

**Gộp từ**: Profile MRV & đối soát hạn ngạch; dữ liệu phân bổ và vị thế hạn ngạch ở trang Giảm phát thải.

**Điều kiện tạo**: Cơ sở đã có bản ghi phân bổ hạn ngạch.

**Tham số riêng**: 
- Cơ sở.

- Kỳ (quý / năm).

- Kịch bản dự phóng (hệ thống tính sẵn).

**Cấu trúc XLSX**: 
1. Tổng quan

2. Vị thế hạn ngạch

3. Phát thải theo tháng

4. Dự phóng cuối kỳ

5. Sáng kiến ảnh hưởng

6. Nguồn & phương pháp

**Khối riêng trong PDF**: Biểu đồ phát thải lũy kế so với hạn ngạch theo tháng.

**AI không được**: Khuyên mua/bán hạn ngạch hay tín chỉ; nói về sở hữu, chuyển nhượng, nộp trả hạn ngạch.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, đến nay cơ sở đã dùng bao nhiêu phần trăm hạn ngạch? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Nếu giữ tốc độ hiện tại, cuối kỳ sẽ thừa hay thiếu khoảng bao nhiêu? | Sheet Dự phóng cuối kỳ (tính sẵn) |
| 3 | Những sáng kiến giảm phát thải nào đang ảnh hưởng đến kết quả này? | Sheet Sáng kiến ảnh hưởng |
| 4 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 5 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-07 — Lộ trình giảm phát thải

**Mục đích**: Theo dõi các sáng kiến giảm phát thải: tiến độ, lượng giảm dự kiến so với lượng đã đạt và đã có bằng chứng.

**Người dùng & lúc dùng**: Ban giám đốc, phụ trách ESG. Dùng theo quý hoặc năm.

**Gộp từ**: Trang Giảm phát thải (sáng kiến, kịch bản).

**Điều kiện tạo**: Có ít nhất một sáng kiến hoặc kịch bản.

**Tham số riêng**: 
- Phạm vi.

- Năm cơ sở.

- Mục tiêu giảm (nếu đã khai báo).

**Cấu trúc XLSX**: 
1. Tổng quan

2. Danh sách sáng kiến (người phụ trách, thời gian, lượng giảm dự kiến, đã đạt)

3. Kịch bản

4. So với mục tiêu

5. Nguồn & phương pháp

**Khối riêng trong PDF**: Biểu đồ đường đi từ năm cơ sở tới mục tiêu; bảng tiến độ sáng kiến.

**AI không được**: Tính chi phí đầu tư hay thời gian hoàn vốn khi không có dữ liệu chi phí; gộp lượng giảm dự kiến với lượng đã đạt.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, doanh nghiệp có đang đi đúng hướng để đạt mục tiêu giảm phát thải không? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Sáng kiến nào giảm được nhiều nhất, sáng kiến nào đang chậm? | Sheet Danh sách sáng kiến |
| 3 | Phần giảm nào đã có bằng chứng, phần nào mới là dự kiến? | Trạng thái bằng chứng của sáng kiến |
| 4 | Còn cách mục tiêu bao xa? | Sheet So với mục tiêu |
| 5 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-08 — CBAM (chỉ hàng thuộc Phụ lục I)

**Mục đích**: Chuẩn bị số liệu phát thải nội hàm cho hàng thuộc Phụ lục I của CBAM (xi măng, sắt thép, nhôm, phân bón, điện, hydro), để cung cấp cho nhà nhập khẩu EU.

**Người dùng & lúc dùng**: Xuất khẩu, phụ trách môi trường của doanh nghiệp ngành nặng. Dùng theo quý hoặc khi nhà nhập khẩu yêu cầu.

**Gộp từ**: R19 CBAM; profile EU CBAM; trang CBAM report.

**Điều kiện tạo**: **Chỉ cho tạo** khi mã CN của hàng khớp Phụ lục I theo bảng mã có phiên bản. Hàng dệt may (CN 61/62) và giày dép (CN 64) bị chặn ở bước B1 kèm giải thích. Mã chỉ khớp tiền tố thì gắn nhãn “cần hải quan / pháp lý rà soát”.

**Tham số riêng**: 
- Cơ sở sản xuất (installation).

- Kỳ.

- Mã CN của hàng.

- Nhà nhập khẩu (tùy chọn).

**Cấu trúc XLSX**: 
1. Tổng quan

2. Sàng lọc phạm vi theo mã CN

3. Phát thải trực tiếp và gián tiếp theo hàng

4. Tiền chất (precursor)

5. Khoảng trống dữ liệu

6. Nguồn & phương pháp

**Khối riêng trong PDF**: Bảng sàng lọc phạm vi; bảng phát thải nội hàm trên mỗi tấn theo hàng.

**AI không được**: Tính nghĩa vụ tài chính hay giá chứng chỉ CBAM; khẳng định hàng thuộc phạm vi khi mã chỉ khớp tiền tố.

**Cần làm thêm / cần chốt**: Hiện mới có bước sàng lọc phạm vi; phần số liệu theo biểu mẫu chính thức cần làm thêm. Đưa lên Đợt 1 nếu khách thí điểm đầu tiên thuộc ngành nặng.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, những mặt hàng nào thuộc phạm vi CBAM và vì sao? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Phát thải nội hàm trên mỗi tấn là bao nhiêu, đang dùng số thực tế hay giá trị mặc định? | Sheet Phát thải trực tiếp và gián tiếp |
| 3 | Còn thiếu dữ liệu gì mà nhà nhập khẩu EU thường yêu cầu? | Khoảng trống dữ liệu theo danh mục yêu cầu |
| 4 | Số liệu này tin được đến đâu? (Q-DL) | Mức chất lượng L1–L5, % có chứng từ, khoảng trống |
| 5 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## NHÓM II — DỮ LIỆU & BẰNG CHỨNG

## BC-09 — Chất lượng dữ liệu & khoảng trống

**Mục đích**: Cho biết dữ liệu đang thiếu ở đâu, chất lượng thế nào, ai cần bổ sung gì và trước hạn nào. Đây là báo cáo “dọn nhà” hằng tháng, làm nền cho mọi báo cáo khác.

**Người dùng & lúc dùng**: Người nhập liệu, phụ trách ESG. Dùng hằng tháng hoặc trước khi làm một báo cáo lớn (Mẫu 06, PCF, gói cho buyer).

**Gộp từ**: Trang Khoảng trống dữ liệu; Chất lượng dữ liệu (L1–L5); Quản trị dữ liệu & hệ số.

**Điều kiện tạo**: Không có điều kiện.

**Tham số riêng**: 
- Phạm vi.

- Mục đích kiểm tra: chung / chuẩn bị Mẫu 06 / chuẩn bị PCF / chuẩn bị gói cho buyer — lọc khoảng trống theo yêu cầu của mục đích đó.

- Kỳ.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Khoảng trống (nhóm dữ liệu, trạng thái: thiếu / ước tính / tự khai / đã tải / đã xác nhận, mức rủi ro, việc cần làm, người phụ trách, hạn)

3. Chất lượng dữ liệu (L1–L5 và 5 tiêu chí: thời gian, địa lý, công nghệ, độ đầy đủ, độ tin cậy)

4. Hệ số phát thải đang dùng

5. Chứng từ chưa duyệt / sắp hết hạn

6. Nguồn & phương pháp

**Khối riêng trong PDF**: Thanh “mức sẵn sàng” theo mục đích kiểm tra; bảng việc cần làm nhóm theo người phụ trách (lấy thẳng từ hệ thống, không qua AI).

**AI không được**: Nêu tên người (AI chỉ nói “người phụ trách”; tên hiển thị trong bảng do hệ thống điền).

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, dữ liệu hiện đủ và tốt đến mức nào? (thay cho Q-TQ và Q-DL) | Sheet Tổng quan, Chất lượng dữ liệu |
| 2 | Khoảng trống nào ảnh hưởng lớn nhất đến kết quả phát thải? | Khoảng trống rủi ro cao gắn với nguồn lớn |
| 3 | Việc nào đã quá hạn hoặc sắp đến hạn? | Sheet Khoảng trống: hạn, trạng thái |
| 4 | Dữ liệu nào đang dùng số ước tính hoặc tự khai mà có thể thay bằng số thực tế? | Trạng thái ước tính / tự khai |
| 5 | So với tháng trước, chất lượng dữ liệu tốt lên hay xấu đi? | So sánh kỳ (tính sẵn) |
| 6 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-10 — Gói bằng chứng (cho buyer / bên xác minh)

**Mục đích**: Đóng gói bằng chứng cho một phạm vi (một kỳ kiểm kê, một sản phẩm, một lô hàng) để gửi buyer hoặc bên xác minh: số liệu, chứng từ, hệ số, lịch sử tính và rà soát.

**Người dùng & lúc dùng**: Phụ trách ESG; người nhận là buyer hoặc bên thẩm tra.

**Gộp từ**: R14 Audit / Evidence Pack; profile Gói bằng chứng cho buyer.

**Điều kiện tạo**: Đã có báo cáo nguồn (BC-02, BC-03, BC-04 hoặc BC-05) cho phạm vi được chọn.

**Tham số riêng**: 
- Báo cáo nguồn và phạm vi.

- Người nhận: buyer / bên xác minh.

- Thời hạn link chia sẻ.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Mục lục bằng chứng (mã, loại, kỳ, gắn với số liệu nào, mã băm)

3. Độ phủ bằng chứng theo số liệu

4. Hệ số & phiên bản

5. Lịch sử rà soát

**Khối riêng trong PDF**: Bảng độ phủ bằng chứng theo nhóm số liệu.

**Flow riêng**: Ba đầu ra: gói ZIP bất biến và link chia sẻ có thời hạn (giữ như hiện nay) + XLSX mục lục + PDF “Rà soát mức sẵn sàng của gói”.

**AI không được**: Nói gói “đạt chuẩn thẩm tra” hay “đủ điều kiện được chấp nhận”.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, gói này đã đủ để gửi đi chưa? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Số liệu nào chưa có chứng từ đi kèm? | Sheet Độ phủ bằng chứng |
| 3 | Bên nhận có thể sẽ hỏi gì, và gói đã có câu trả lời chưa? | Khoảng trống theo yêu cầu của người nhận |
| 4 | Có chứng từ nào hết hạn, chưa duyệt hoặc không khớp số liệu không? | Sheet Mục lục bằng chứng: trạng thái, mã băm |
| 5 | Cần bổ sung gì trước khi gửi? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## NHÓM III — CHUỖI CUNG ỨNG & RỦI RO

## BC-11 — Nhà cung cấp & mức độ trọng yếu

**Mục đích**: Cho biết nhà cung cấp nào quan trọng nhất xét theo carbon, rủi ro khí hậu và mức phụ thuộc, và dữ liệu nhà cung cấp đã đủ chưa (phục vụ Scope 3).

**Người dùng & lúc dùng**: Bộ phận mua hàng, phụ trách ESG. Dùng theo quý hoặc năm.

**Gộp từ**: Trang Mạng lưới nhà cung cấp & mức trọng yếu; phần nhà cung cấp của profile Scope 3.

**Điều kiện tạo**: Có mô hình trọng số đã duyệt và ít nhất một nhà cung cấp đã chấm điểm.

**Tham số riêng**: 
- Kỳ.

- Mô hình trọng số (đã duyệt).

- Nhóm nhà cung cấp.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Nhà cung cấp & điểm (carbon, khí hậu, phụ thuộc, tổng)

3. Độ phủ dữ liệu nhà cung cấp

4. Yêu cầu dữ liệu đã gửi / đã nhận

5. Nguồn & mô hình

**Khối riêng trong PDF**: Ma trận nhà cung cấp theo điểm carbon và điểm phụ thuộc.

**AI không được**: Khuyên ngừng hợp tác với nhà cung cấp.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, những nhà cung cấp nào cần chú ý nhất và vì sao? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Bao nhiêu phần phát thải chuỗi cung ứng đã có số liệu thật từ nhà cung cấp? | Sheet Độ phủ dữ liệu |
| 3 | Nhà cung cấp nào chưa phản hồi yêu cầu dữ liệu? | Sheet Yêu cầu dữ liệu |
| 4 | Nếu một nhà cung cấp quan trọng gặp sự cố khí hậu, ảnh hưởng đến sản xuất ra sao? | Điểm phụ thuộc và điểm khí hậu |
| 5 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-12 — Rủi ro khí hậu

**Mục đích**: Sàng lọc rủi ro khí hậu vật lý (ngập, nắng nóng, bão…) cho cơ sở và nhà cung cấp.

**Người dùng & lúc dùng**: Ban giám đốc. Dùng mỗi năm hoặc khi mở cơ sở mới.

**Gộp từ**: Trang Rủi ro khí hậu.

**Điều kiện tạo**: Có ít nhất một địa điểm đã đánh giá.

**Tham số riêng**: 
- Danh sách địa điểm.

- Kịch bản khí hậu.

- Mốc thời gian.

**Cấu trúc XLSX**: 
1. Tổng quan

2. Địa điểm & hiểm họa

3. Mức phơi nhiễm & dễ tổn thương

4. Danh sách ưu tiên

5. Nguồn dữ liệu & mô hình

**Khối riêng trong PDF**: Bảng nhiệt địa điểm × loại hiểm họa.

**AI không được**: Dự báo một sự kiện cụ thể; đưa ra con số thiệt hại bằng tiền khi không có dữ liệu.

**Cần làm thêm / cần chốt**: Dữ liệu khí hậu hiện chưa hiệu chỉnh và chưa có chuyên gia duyệt → mọi kết quả gắn nhãn “sàng lọc ban đầu”.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, địa điểm nào có rủi ro cao nhất và với loại hiểm họa nào? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Đánh giá này chắc chắn đến đâu (nguồn dữ liệu, độ phân giải)? | Sheet Nguồn dữ liệu & mô hình |
| 3 | Cơ sở hoặc nhà cung cấp nào vừa rủi ro cao vừa quan trọng với sản xuất? | Danh sách ưu tiên + điểm phụ thuộc |
| 4 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## NHÓM IV — XUẤT KHẨU & TUÂN THỦ

## BC-13 — Bộ hồ sơ lô hàng xuất khẩu

**Mục đích**: Một lần rà soát cho cả bộ chứng từ của một lô hàng: đủ chưa, các chứng từ có khớp nhau không, còn thiếu gì trước khi giao cho broker hoặc nhà nhập khẩu.

**Người dùng & lúc dùng**: Bộ phận xuất nhập khẩu. Dùng cho mỗi lô hàng.

**Gộp từ**: R01–R07. **Các chứng từ giữ nguyên** định dạng, quy trình duyệt và mã băm hiện có.

**Điều kiện tạo**: Lô hàng đã có hồ sơ xuất khẩu.

**Tham số riêng**: 
- Lô hàng.

- Thị trường đích.

- Các chứng từ cần có (hệ thống gợi ý theo khả năng áp dụng).

**Cấu trúc XLSX**: 
1. Tổng quan

2. Danh mục chứng từ & trạng thái (nháp / đang duyệt / đã phát hành…)

3. Đối chiếu chéo (số kiện, trọng lượng, giá trị, mã HS giữa R01/R02/R03/R04)

4. Trường bắt buộc còn thiếu

5. Lịch sử sự kiện

**Khối riêng trong PDF**: Bảng đối chiếu chéo với đèn khớp / lệch cho từng chỉ tiêu.

**Flow riêng**: Các phép đối chiếu do hệ thống thực hiện (đã có trong cơ chế đối soát R01–R04); AI chỉ giải thích chỗ lệch và việc cần làm.

**AI không được**: Nói chứng từ “hợp lệ để thông quan”; ngụ ý WeaveCarbon nộp trực tiếp cho hải quan.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, bộ hồ sơ của lô hàng này đã đủ chứng từ chưa? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Các chứng từ có khớp nhau không (số kiện, trọng lượng, giá trị, mã HS)? | Sheet Đối chiếu chéo |
| 3 | Còn trường thông tin bắt buộc nào bị thiếu? | Sheet Trường bắt buộc còn thiếu |
| 4 | Chứng từ nào vẫn đang ở dạng nháp hoặc chưa duyệt? | Sheet Danh mục chứng từ |
| 5 | Cần làm gì trước khi giao hồ sơ cho broker / nhà nhập khẩu? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## BC-14 — Tuân thủ sản phẩm theo thị trường

**Mục đích**: Với một sản phẩm và một thị trường (mặc định EU): những yêu cầu nào có khả năng áp dụng, yêu cầu nào đã có hồ sơ, còn thiếu gì.

**Người dùng & lúc dùng**: Xuất khẩu, bộ phận chất lượng. Dùng khi vào thị trường mới hoặc khi luật thay đổi.

**Gộp từ**: R08, R10, R11, R17, R18, R20 (và R09 khi làm); Theo dõi yêu cầu (PDF); dữ liệu thị trường của Khai báo xuất khẩu (CSV).

**Điều kiện tạo**: SKU đã có mã HS/CN.

**Tham số riêng**: 
- SKU.

- Thị trường.

- Ngày đánh giá (áp dụng luật theo ngày hiệu lực).

**Cấu trúc XLSX**: 
1. Tổng quan

2. Ma trận yêu cầu (yêu cầu, có khả năng áp dụng không, căn cứ, ngày hiệu lực)

3. Trạng thái hồ sơ theo từng yêu cầu

4. Tuyên bố môi trường đã đăng ký

5. Nguồn & bộ quy tắc (có phiên bản)

**Khối riêng trong PDF**: Ma trận yêu cầu × trạng thái hồ sơ.

**AI không được**: Kết luận pháp lý “đã tuân thủ” hay “không cần làm gì”. Chỉ được nói “có khả năng áp dụng, cần chuyên gia xác nhận”.

**Cần làm thêm / cần chốt**: Cân nhắc đưa quy định truy xuất nguồn gốc trong nước (Nghị định 37/2026 và 372/2026, hiệu lực 01/01/2027) vào bộ quy tắc — hiện chưa có trong code.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, sản phẩm này khi bán vào thị trường này cần lưu ý những yêu cầu nào? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Yêu cầu nào đã có hồ sơ, yêu cầu nào chưa? | Sheet Trạng thái hồ sơ |
| 3 | Có yêu cầu nào sắp có hiệu lực cần chuẩn bị trước không? | Ngày hiệu lực trong ma trận |
| 4 | Các tuyên bố môi trường đang dùng (ví dụ “tái chế”) đã có hồ sơ chứng minh chưa? | Sheet Tuyên bố môi trường |
| 5 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

## NHÓM V — VẬN HÀNH

## BC-15 — Vận hành WeaveNode & đo lường

**Mục đích**: Cho biết thiết bị đo hoạt động thế nào và dữ liệu đo tin được đến đâu: thiết bị mất kết nối, giờ mất dữ liệu, chênh giữa đồng hồ tổng và đồng hồ nhánh, chênh với hóa đơn.

**Người dùng & lúc dùng**: Kỹ thuật, phụ trách năng lượng. Dùng hằng tháng.

**Gộp từ**: Trang WeaveNode (tình trạng thiết bị, cấu trúc đồng hồ, đối soát, cập nhật firmware).

**Điều kiện tạo**: Cơ sở có ít nhất một thiết bị WeaveNode đã đăng ký.

**Tham số riêng**: 
- Cơ sở.

- Kỳ.

- Thiết bị (tùy chọn).

**Cấu trúc XLSX**: 
1. Tổng quan

2. Thiết bị & tình trạng

3. Khoảng trống dữ liệu đo

4. Đối soát đồng hồ tổng – nhánh

5. Đồng hồ so với hóa đơn

6. Cập nhật firmware

**Khối riêng trong PDF**: Dòng thời gian mất dữ liệu theo thiết bị.

**AI không được**: Coi khoảng thời gian không có dữ liệu là tiêu thụ bằng 0.

**Bộ câu hỏi cố định**

| **\#** | **Câu hỏi (đúng như hiển thị trong PDF)** | **AI dựa vào** |
|---|---|---|
| 1 | Tóm lại, thiết bị nào đang có vấn đề? (Q-TQ) | Sheet Tổng quan: KPI và so sánh kỳ |
| 2 | Kỳ này mất bao nhiêu giờ dữ liệu đo, và ảnh hưởng đến số liệu nào? | Sheet Khoảng trống dữ liệu đo |
| 3 | Tổng các đồng hồ nhánh có khớp với đồng hồ tổng và hóa đơn điện không? | Sheet Đối soát + Đồng hồ so với hóa đơn |
| 4 | Nên làm gì trước trong 30 ngày tới? (Q-HD) | Tổng hợp các câu trước + khoảng trống |

# Phần 4. Lộ trình và các điểm cần bàn

## 4.1 Lộ trình đề xuất

| **Đợt** | **Nội dung** | **Vì sao trước / sau** |
|---|---|---|
| Đợt 0 — Khung chung | Định nghĩa báo cáo, bộ tính số liệu, gói số liệu cho AI, dịch vụ AI + Guard, template XLSX và PDF chung (thiết kế bằng Claude Design), mở rộng bản ghi báo cáo. Dọn menu: bỏ / gộp các loại cũ theo Phần 2. | Mọi báo cáo dùng chung; làm một lần. |
| Đợt 1 | BC-01 Báo cáo carbon định kỳ · BC-02 Mẫu 06 · BC-04 PCF sản phẩm · BC-09 Chất lượng dữ liệu | Dùng nhiều nhất; dữ liệu đã có; Mẫu 06 là nghĩa vụ pháp lý; PCF là câu buyer hỏi nhiều nhất; BC-09 là điểm khác biệt và làm nền cho các báo cáo khác. |
| Đợt 2 | BC-03 Kiểm kê doanh nghiệp · BC-05 Carbon theo lô · BC-10 Gói bằng chứng | Phục vụ buyer và thẩm tra, xây trên dữ liệu của Đợt 1. |
| Đợt 3 | BC-13 Hồ sơ lô hàng · BC-14 Tuân thủ thị trường · BC-08 CBAM · BC-06 Hạn ngạch · BC-07 Giảm phát thải | Phụ thuộc ngành và thị trường của khách hàng thí điểm. |
| Đợt 4 | BC-11 Nhà cung cấp · BC-12 Rủi ro khí hậu · BC-15 WeaveNode | Module còn ở mức nền tảng, cần dữ liệu thật và chuyên gia trước. |

Mỗi đợt đi theo ba bước: chạy thử với dữ liệu demo → chạy với một doanh nghiệp thí điểm → chỉnh câu hỏi và template theo phản hồi.

## 4.2 Cách kiểm tra chất lượng báo cáo AI

| **Tiêu chí** | **Cách đo** | **Mục tiêu (đề xuất)** |
|---|---|---|
| Số khớp | So mọi số trong PDF với XLSX trên bộ dữ liệu thử cố định của từng báo cáo. | 100% |
| Không dùng từ cấm | Guard + đọc ngẫu nhiên. | 0 lỗi |
| Người dùng hiểu | Cho 3–5 người dùng thật đọc và trả lời “báo cáo nói gì, cần làm gì”. | ≥ 4/5 hiểu đúng |
| Có ích | Người dùng đánh giá mức hữu ích của phần đề xuất. | ≥ 4/5 điểm |
| Thời gian | Từ lúc bấm tạo đến khi có PDF. | ≤ 2 phút |
| Chi phí | Chi phí AI trên mỗi bản báo cáo. | Chốt sau khi chạy thử |

## 4.3 Các điểm cần bàn và thống nhất

Xếp theo mức ảnh hưởng, kèm đề xuất của người viết:

| **\#** | **Cần chốt** | **Đề xuất** |
|---|---|---|
| 1 | Danh mục 15 báo cáo và các quyết định giữ / gộp / bỏ ở Phần 2, đặc biệt: bỏ “Bền vững”, “Khai báo xuất khẩu”, “Báo cáo thủ công”; biến trang “Pháp lý & thị trường” thành thư viện tra cứu. | Đồng ý như Phần 2. |
| 2 | Bộ câu hỏi từng báo cáo: thêm, bớt hoặc sửa lời. | Rà từng báo cáo của Đợt 1 trước. |
| 3 | Thứ tự ưu tiên Đợt 1, và khách hàng thí điểm đầu tiên thuộc ngành nào (ảnh hưởng tới BC-08). | BC-01, 02, 04, 09. |
| 4 | Mô hình AI: tiếp tục Gemini (đã tích hợp) hay chọn khác. Ảnh hưởng chi phí, chất lượng tiếng Việt và cam kết bảo mật dữ liệu. | Giữ Gemini cho Đợt 1; thiết kế để đổi được. |
| 5 | Có giữ ô “Đã xem bởi … / ngày …” trong PDF không. | Có, tùy chọn. |
| 6 | Tiếng Anh: buyer quốc tế cần bản tiếng Anh cho BC-03, 04, 05, 10. | Đợt 1 chỉ tiếng Việt; thêm tiếng Anh từ Đợt 2. |
| 7 | Giới hạn số lần đánh giá AI theo gói dịch vụ. | Chốt sau khi đo chi phí thực tế. |
| 8 | Các ngưỡng mặc định: “bất thường”, và ranh giới giữa Ổn / Cần chú ý / Rủi ro. | ±15% so với trung bình 3 kỳ; còn lại chốt theo từng báo cáo. |
| 9 | Tự động tạo BC-01 và BC-09 hằng tháng. | Có, từ Đợt 1 hoặc 2. |
| 10 | Cách dựng PDF: chuyển từ thư viện vẽ PDF hiện tại sang dựng HTML → PDF để dùng thẳng template Claude Design. | Chuyển. |
| 11 | Cập nhật khung pháp lý: hạn nộp Mẫu 06; Nghị định 37/2026 và 372/2026 về truy xuất nguồn gốc. | Xác minh nguồn chính thức trước Đợt 1. |

## Phụ lục A. Quy tắc chung gửi cho AI (bản nháp)

Đây là phần “lời nhắn hệ thống” dùng chung cho mọi báo cáo. Mô tả báo cáo, bộ câu hỏi và gói số liệu được gắn thêm phía sau.

Bạn là trợ lý phân tích dữ liệu carbon của WeaveCarbon. Bạn nhận một gói số liệu do hệ thống đã tính sẵn và một bộ câu hỏi cố định.

1. Chỉ dùng số liệu có trong gói. Không tự tính số mới; chỉ dùng các phép so sánh đã có sẵn.

2. Mỗi kết luận phải kèm mã tham chiếu (ref) tới số liệu trong gói.

3. Nếu không đủ dữ liệu để trả lời, đưa câu đó vào mục cannot_answer, nói rõ thiếu gì và cách bổ sung. Không đoán.

4. Không dùng các cụm: đạt chuẩn, tuân thủ, được chứng nhận, đã xác minh, đã thẩm tra, trung hòa carbon, net zero, không phát thải, thân thiện môi trường, chắc chắn, đảm bảo.

5. Không nêu tên người. Không so sánh với doanh nghiệp khác.

6. Viết tiếng Việt, câu ngắn, cho người quản lý không chuyên về carbon. Giải thích thuật ngữ lần đầu.

7. Kết luận tối đa 25 từ; mỗi câu trả lời tối đa 120 từ; tối đa 5 đề xuất.

8. Trả về đúng một đối tượng JSON theo cấu trúc đã cho, không thêm chữ ngoài JSON.

## Phụ lục B. Thuật ngữ

| **Thuật ngữ** | **Nghĩa trong tài liệu này** |
|---|---|
| Ảnh chụp số liệu (snapshot) | Bản lưu cố định toàn bộ số liệu dùng cho một bản báo cáo; không sửa được. |
| Mã băm (SHA-256) | “Dấu vân tay” của dữ liệu hoặc file; dữ liệu đổi một ký tự là mã băm đổi. |
| Gói số liệu (data pack) | Bản rút gọn của ảnh chụp số liệu, là thứ duy nhất AI nhìn thấy. |
| Guard | Bộ kiểm tra tự động đầu ra của AI trước khi đưa vào PDF. |
| L1–L5 | Mức chất lượng dữ liệu của WeaveCarbon, chấm theo 5 tiêu chí: thời gian, địa lý, công nghệ, độ đầy đủ, độ tin cậy. |
| Scope 1 / 2 / 3 | Phát thải trực tiếp tại cơ sở / từ năng lượng mua vào / trong chuỗi giá trị. |
| PCF | Dấu chân carbon của sản phẩm. |
| CBAM | Cơ chế điều chỉnh carbon biên giới của EU, chỉ áp dụng cho các nhóm hàng ở Phụ lục I. |
| Mẫu 06 | Mẫu báo cáo kiểm kê khí nhà kính cấp cơ sở theo Thông tư 17/2022/TT-BTNMT. |

## Phụ lục C. Nguồn đã dùng

- Repo frontend weavecarbon và backend BE_weavecarbon (bản ngày 04/12/2026): loại báo cáo, cách sinh file, trang báo cáo, bộ định dạng XLSX/PDF, tích hợp AI.

- docs/EXPORT_REPORT_MASTER_TRACKER.md (R01–R20 và trạng thái), docs/INDUSTRIAL_PLATFORM_MASTER_TRACKER.md, docs/WEAVECARBON_12_09_IMPLEMENTATION_AUDIT.md.

- lib/industrialPortfolio/legalMarketRegistry.ts (9 profile khung tham chiếu, rà soát ngày 13/09/2026).

- Tài liệu Drive “Bộ Q&A” và hồ sơ kế hoạch kinh doanh WeaveCarbon 2026 (định vị, khách hàng, giá).

- Tài liệu Project: claude/bao-cao-weavecarbon-phan-loai.md.
