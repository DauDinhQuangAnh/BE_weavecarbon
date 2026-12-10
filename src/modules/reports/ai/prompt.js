/** Lời nhắn gửi AI: quy tắc chung (spec Phụ lục A) + mô tả báo cáo + bộ câu hỏi + cấu trúc JSON + gói số liệu. */
const { BANNED_PHRASES, BANNED_PHRASES_EN } = require('./guard');

const OUTPUT_SCHEMA = `{
  "summary": [ { "statement": "kết luận chính, ≤ 25 từ", "status": "ok|watch|risk|missing", "refs": ["KPI-01"] } ],
  "answers": [ { "question_id": "BC01-Q1", "conclusion": "≤ 25 từ", "evidence": [ { "text": "số liệu dẫn chứng", "ref": "đúng 1 mã: KPI-01, mã dòng như NGUON-1, QUALITY hoặc CONTEXT" } ],
                 "actions": ["việc cụ thể"], "confidence": "high|medium|low", "status": "ok|watch|risk|missing" } ],
  "recommendations": [ { "title": "việc gì", "why": "vì sao", "impact": "high|medium|low", "effort": "high|medium|low", "horizon": "30d|quarter|year", "refs": ["mã GAP-n của khoảng trống tương ứng, vd. GAP-1"] } ],
  "data_quality_notes": ["..."],
  "cannot_answer": [ { "question_id": "...", "missing": "thiếu gì", "how_to_fix": "cách bổ sung" } ]
}`;

const OUTPUT_SCHEMA_EN = `{
  "summary": [ { "statement": "key finding, ≤ 25 words", "status": "ok|watch|risk|missing", "refs": ["KPI-01"] } ],
  "answers": [ { "question_id": "BC01-Q1", "conclusion": "≤ 25 words", "evidence": [ { "text": "supporting figure", "ref": "exactly 1 code: KPI-01, row ref like NGUON-1, QUALITY, or CONTEXT" } ],
                 "actions": ["concrete action"], "confidence": "high|medium|low", "status": "ok|watch|risk|missing" } ],
  "recommendations": [ { "title": "action title", "why": "rationale", "impact": "high|medium|low", "effort": "high|medium|low", "horizon": "30d|quarter|year", "refs": ["matching GAP-n ref, e.g. GAP-1"] } ],
  "data_quality_notes": ["..."],
  "cannot_answer": [ { "question_id": "...", "missing": "what is missing", "how_to_fix": "how to resolve" } ]
}`;

function buildPrompt(definition, dataPack, { feedback = [], locale = 'vi' } = {}) {
  if (locale === 'en') {
    const rules = [
      'You are the carbon data analysis assistant for WeaveCarbon. You receive a system-calculated data pack and a fixed set of questions.',
      '1. Use ONLY figures present in the data pack. Never calculate or invent new numbers; use only pre-computed comparisons (changePct, sharePct, deviationPct...). Preserve numeric values (display rounding is allowed).',
      '2. Every finding must include a reference code (ref) from the data pack: KPI code (KPI-01...) or table row code ("ref" column). Each evidence item must contain exactly ONE ref code; to cite two rows, create two separate evidence items. Besides KPI and row codes, only two special codes are allowed: QUALITY (data quality L1–L5) and CONTEXT (scope, methodology, limitations).',
      '2b. Every number or entity mentioned in the conclusion must have its own supporting evidence ref listed first. Recommendations must cite the corresponding GAP-n ref when applicable.',
      '3. If data is insufficient, place the question in cannot_answer stating what is missing and how to fix it. Never guess.',
      `4. Never use banned phrases: ${BANNED_PHRASES_EN.join(', ')}.`,
      '5. Do not name individuals. Do not compare against other companies.',
      '6. Write clear, concise English suitable for international buyers and ESG managers.',
      '7. Conclusion ≤ 25 words; each full answer ≤ 120 words; summary 3–5 points; at most 5 recommendations.',
      '8. Set confidence strictly based on the data quality metrics in the data pack, not intuition.',
      '9. Return strictly one JSON object matching the schema below, with no surrounding prose. Answer every question_id in exact order.'
    ];
    const parts = [
      rules.join('\n'),
      `\nREPORT: ${definition.code} — ${definition.title}\nPurpose: ${definition.purpose}\nAudience: ${definition.audience}`,
      `\nPROHIBITED:\n- ${definition.never.join('\n- ')}`,
      `\nQUESTIONS (answer in exact order):\n${definition.questions.map((q) => `${q.id}: ${q.text} (basis: ${q.basis})`).join('\n')}`,
      `\nREQUIRED JSON SCHEMA:\n${OUTPUT_SCHEMA_EN}`
    ];
    if (feedback.length) {
      parts.push(`\nPREVIOUS ATTEMPT HAD REJECTED ITEMS (fix these):\n${feedback.map((f) => `- ${f.questionId}: ${f.reason}`).join('\n')}`);
    }
    parts.push(`\nDATA PACK:\n${JSON.stringify(dataPack)}`);
    return parts.join('\n');
  }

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
