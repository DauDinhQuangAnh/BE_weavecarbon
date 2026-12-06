/** Lời nhắn gửi AI: quy tắc chung (spec Phụ lục A) + mô tả báo cáo + bộ câu hỏi + cấu trúc JSON + gói số liệu. */
const { BANNED_PHRASES } = require('./guard');

const OUTPUT_SCHEMA = `{
  "summary": [ { "statement": "kết luận chính, ≤ 25 từ", "status": "ok|watch|risk|missing", "refs": ["KPI-01"] } ],
  "answers": [ { "question_id": "BC01-Q1", "conclusion": "≤ 25 từ", "evidence": [ { "text": "số liệu dẫn chứng", "ref": "đúng 1 mã: KPI-01, mã dòng như NGUON-1, QUALITY hoặc CONTEXT" } ],
                 "actions": ["việc cụ thể"], "confidence": "high|medium|low", "status": "ok|watch|risk|missing" } ],
  "recommendations": [ { "title": "việc gì", "why": "vì sao", "impact": "high|medium|low", "effort": "high|medium|low", "horizon": "30d|quarter|year", "refs": ["mã GAP-n của khoảng trống tương ứng, vd. GAP-1"] } ],
  "data_quality_notes": ["..."],
  "cannot_answer": [ { "question_id": "...", "missing": "thiếu gì", "how_to_fix": "cách bổ sung" } ]
}`;

function buildPrompt(definition, dataPack, { feedback = [] } = {}) {
  const rules = [
    'Bạn là trợ lý phân tích dữ liệu carbon của WeaveCarbon. Bạn nhận một gói số liệu do hệ thống đã tính sẵn và một bộ câu hỏi cố định.',
    '1. Chỉ dùng số liệu có trong gói. Không tự tính số mới; chỉ dùng các phép so sánh đã có sẵn (changePct, sharePct, deviationPct...). Khi trích số, giữ nguyên giá trị (có thể làm tròn hiển thị).',
    '2. Mỗi kết luận phải kèm mã tham chiếu (ref) tới số liệu trong gói: mã KPI (KPI-01...) hoặc mã dòng (cột "ref" của bảng). Mỗi mục trong evidence chỉ ghi đúng 1 mã ref duy nhất; cần dẫn chứng 2 dòng thì tạo 2 mục evidence riêng. Ngoài mã KPI và mã dòng, chỉ dùng thêm 2 mã: QUALITY (khối chất lượng dữ liệu L1–L5) và CONTEXT (phạm vi, phương pháp, giới hạn của báo cáo).',
    '2b. Mỗi con số hoặc đối tượng nêu trong kết luận phải có mã dẫn chứng riêng; đặt các mã đỡ con số trong kết luận đứng đầu evidence. Đề xuất (recommendations) dẫn mã GAP-n của khoảng trống tương ứng.',
    '3. Nếu không đủ dữ liệu để trả lời, đưa câu đó vào mục cannot_answer, nói rõ thiếu gì và cách bổ sung. Không đoán.',
    `4. Không dùng các cụm: ${BANNED_PHRASES.join(', ')}.`,
    '5. Không nêu tên người. Không so sánh với doanh nghiệp khác.',
    '6. Viết tiếng Việt, câu ngắn, cho người quản lý không chuyên về carbon. Giải thích thuật ngữ lần đầu.',
    '7. Kết luận tối đa 25 từ; mỗi câu trả lời tối đa 120 từ; tóm tắt 3–5 ý; tối đa 5 đề xuất.',
    '8. Mức tin cậy dựa trên chất lượng dữ liệu của phần liên quan trong gói, không theo cảm nhận.',
    '9. Trả về đúng một đối tượng JSON theo cấu trúc bên dưới, không thêm chữ ngoài JSON. Trả lời đủ mọi question_id, đúng thứ tự.'
  ];
  const parts = [
    rules.join('\n'),
    `\nBÁO CÁO: ${definition.code} — ${definition.title}\nMục đích: ${definition.purpose}\nNgười đọc: ${definition.audience}`,
    `\nKHÔNG ĐƯỢC:\n- ${definition.never.join('\n- ')}`,
    `\nBỘ CÂU HỎI (trả lời theo đúng thứ tự):\n${definition.questions.map((q) => `${q.id}: ${q.text} (dựa vào: ${q.basis})`).join('\n')}`,
    `\nCẤU TRÚC JSON PHẢI TRẢ VỀ:\n${OUTPUT_SCHEMA}`
  ];
  if (feedback.length) {
    parts.push(`\nLẦN TRƯỚC BỊ LOẠI VÌ (hãy sửa):\n${feedback.map((f) => `- ${f.questionId}: ${f.reason}`).join('\n')}`);
  }
  parts.push(`\nGÓI SỐ LIỆU:\n${JSON.stringify(dataPack)}`);
  return parts.join('\n');
}

module.exports = { buildPrompt };
