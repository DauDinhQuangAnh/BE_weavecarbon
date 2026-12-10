/**
 * Bộ kiểm tra đầu ra AI (spec §1.9): số phải khớp gói số liệu, mã tham chiếu phải tồn tại,
 * không dùng từ cấm, giới hạn độ dài. Câu vi phạm bị bỏ; quá 50% câu bị bỏ thì không xuất PDF.
 */

const BANNED_PHRASES = [
  'đạt chuẩn', 'tuân thủ', 'được chứng nhận', 'đã xác minh', 'đã thẩm tra', 'trung hòa carbon',
  'net zero', 'không phát thải', 'thân thiện môi trường', 'chắc chắn', 'đảm bảo'
];
// Các cụm này được phép khi đi sau từ phủ định (vd. "chưa chắc chắn", "chưa được chứng nhận").
const NEGATABLE = new Set(['chắc chắn', 'được chứng nhận', 'đảm bảo']);
const NEGATIONS = ['chưa ', 'không ', 'chưa được ', 'không được ', 'để '];

// Danh sách cụm từ cấm tương đương cho báo cáo tiếng Anh (Wave A — không nới lỏng Guard).
const BANNED_PHRASES_EN = [
  'compliant', 'certified', 'verified', 'audited', 'carbon neutral',
  'net zero', 'zero emission', 'eco-friendly', 'guaranteed', 'assured'
];
const NEGATABLE_EN = new Set(['compliant', 'certified', 'verified', 'audited', 'guaranteed', 'assured']);
const NEGATIONS_EN = ['not ', 'not yet ', 'not independently ', 'un', 'no ', 'without ', 'non-', 'to be ', 'never '];

const MAX_CONCLUSION_WORDS = 25;
const MAX_ANSWER_WORDS = 120;
const MAX_RECOMMENDATIONS = 5;
const STATUSES = ['ok', 'watch', 'risk', 'missing'];
const CONFIDENCES = ['high', 'medium', 'low'];
const UNIT_PATTERN = /^\s*(%|t\s?co₂e|t\s?co2e|kg\s?co₂e|kg\s?co2e|kgco|tco|kg|tấn|tonnes?|tons?|mwh|kwh|lít|liters?|litres?|điểm|points?|mục|items?|nguồn|sources?|sản phẩm|products?|sp|đ)/i;
const REMOVED_TEXT = 'Không tạo được nhận định tự động cho câu này.';
const REMOVED_TEXT_EN = 'Unable to generate an automated assessment for this question.';

function words(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function parseVariants(token) {
  const variants = [];
  const add = (str) => {
    const n = Number(str);
    if (!Number.isFinite(n)) return;
    const dot = str.indexOf('.');
    variants.push({ value: n, decimals: dot === -1 ? 0 : str.length - dot - 1 });
  };
  add(token.replace(/\./g, '').replace(',', '.')); // kiểu Việt Nam: 1.060,99
  add(token.replace(/,/g, '')); // kiểu quốc tế: 1,060.99
  return variants;
}

function collectAllowedNumbers(value, out = []) {
  if (typeof value === 'number' && Number.isFinite(value)) out.push(value);
  else if (typeof value === 'string') {
    for (const match of value.matchAll(/\d[\d.,]*\d|\d/g)) for (const v of parseVariants(match[0])) out.push(v.value);
  } else if (Array.isArray(value)) value.forEach((v) => collectAllowedNumbers(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectAllowedNumbers(v, out));
  return out;
}

function numberAllowed(variants, allowed) {
  return variants.some(({ value, decimals }) => {
    const tolerance = 0.5 * 10 ** -decimals + 1e-9;
    return allowed.some((a) => Math.abs(Math.abs(a) - Math.abs(value)) <= tolerance);
  });
}

/** Trả về danh sách số trong câu không có trong gói số liệu. */
function unknownNumbers(text, allowed) {
  const bad = [];
  const s = String(text || '');
  for (const match of s.matchAll(/\d[\d.,]*\d|\d/g)) {
    const token = match[0];
    const before = s[match.index - 1] || ' ';
    const after = s.slice(match.index + token.length);
    if (/[\p{L}\-/_:]/u.test(before) || /^[/\-:]\d/.test(after)) continue; // mã (L3, BC-01, KPI-01), ngày, số hiệu văn bản
    const variants = parseVariants(token.replace(/[.,]$/, ''));
    if (!variants.length) continue;
    const hasUnit = UNIT_PATTERN.test(after);
    const hasDecimals = /[.,]\d/.test(token);
    const integer = variants[0].value;
    const isYear = !hasDecimals && integer >= 1990 && integer <= 2100;
    if (!hasUnit && !hasDecimals && (integer <= 31 || isYear)) continue;
    if (!numberAllowed(variants, allowed)) bad.push(token);
  }
  return bad;
}

function findBannedInList(lower, phrases, negatable, negations, wordBoundary = false) {
  for (const phrase of phrases) {
    let index = lower.indexOf(phrase);
    while (index !== -1) {
      const beforeChar = index > 0 ? lower[index - 1] : ' ';
      const afterChar = lower[index + phrase.length] || ' ';
      const boundaryOk = !wordBoundary || (!/[a-z]/.test(beforeChar) && !/[a-z]/.test(afterChar));
      if (boundaryOk) {
        const prefix = lower.slice(Math.max(0, index - 22), index);
        const negated = negatable.has(phrase) && negations.some((n) => prefix.endsWith(n));
        if (!negated) return phrase;
      }
      index = lower.indexOf(phrase, index + phrase.length);
    }
  }
  return null;
}

function bannedPhrase(text, locale = 'vi') {
  const lower = String(text || '').toLowerCase();
  const viHit = findBannedInList(lower, BANNED_PHRASES, NEGATABLE, NEGATIONS, false);
  if (viHit) return viHit;
  if (locale === 'en') {
    const enHit = findBannedInList(lower, BANNED_PHRASES_EN, NEGATABLE_EN, NEGATIONS_EN, true);
    if (enHit) return enHit;
  }
  return null;
}

/** Mã tham chiếu đặc biệt ngoài mã KPI/mã dòng: khối chất lượng dữ liệu và khối phạm vi/phương pháp. */
const SPECIAL_REFS = ['QUALITY', 'CONTEXT'];

/**
 * Chuẩn hóa danh sách mã tham chiếu: tách "NGUON-1, NGUON-2" / "KPI-01;KPI-02", bỏ khoảng trắng, viết HOA, bỏ rỗng.
 * @returns {string[]}
 */
function expandRefs(refs) {
  const list = Array.isArray(refs) ? refs : [refs];
  return list.flatMap((r) => (r === null || r === undefined ? [] : String(r).split(/[,;]+/)))
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean);
}

function allowedRefs(dataPack) {
  const refs = new Set(SPECIAL_REFS);
  const add = (r) => { if (r) refs.add(String(r).trim().toUpperCase()); };
  for (const k of dataPack.kpis) add(k.id);
  for (const t of dataPack.tables) {
    add(t.key);
    for (const r of t.rows) add(r.ref);
  }
  return refs;
}

function textViolation(text, allowed, locale = 'vi') {
  const phrase = bannedPhrase(text, locale);
  if (phrase) return locale === 'en' ? `uses banned phrase "${phrase}"` : `dùng cụm bị cấm "${phrase}"`;
  const numbers = unknownNumbers(text, allowed);
  if (numbers.length) return locale === 'en' ? `numbers absent from data pack: ${numbers.join(', ')}` : `số không có trong gói số liệu: ${numbers.join(', ')}`;
  return null;
}

/** Mỗi mã con (sau khi tách) phải có trong gói số liệu; chỉ cần một mã bịa là vi phạm. */
function refsViolation(refs, known) {
  const unknown = expandRefs(refs).filter((r) => !known.has(r));
  return unknown.length ? `mã tham chiếu không tồn tại: ${unknown.join(', ')}` : null;
}

/** Mã của một dòng dẫn chứng sau khi chuẩn hóa ("NGUON-1, NGUON-2"), hoặc null. */
function evidenceRef(ref) {
  const refs = expandRefs(ref);
  return refs.length ? refs.join(', ') : null;
}

function checkAnswer(answer, allowed, known, locale = 'vi') {
  if (words(answer.conclusion) > MAX_CONCLUSION_WORDS) return `kết luận dài hơn ${MAX_CONCLUSION_WORDS} từ`;
  const evidence = Array.isArray(answer.evidence) ? answer.evidence : [];
  const actions = Array.isArray(answer.actions) ? answer.actions : [];
  const allText = [answer.conclusion, ...evidence.map((e) => e.text), ...actions];
  if (words(allText.join(' ')) > MAX_ANSWER_WORDS) return `câu trả lời dài hơn ${MAX_ANSWER_WORDS} từ`;
  for (const text of allText) {
    const v = textViolation(text, allowed, locale);
    if (v) return v;
  }
  return refsViolation(evidence.map((e) => e.ref), known);
}

function pick(value, options, fallback) {
  return options.includes(value) ? value : fallback;
}

/**
 * @returns {{assessment:object, removed:{questionId:string,reason:string}[], removedRatio:number, ok:boolean}}
 */
function guardAssessment(definition, dataPack, raw, { locale = 'vi' } = {}) {
  const lang = locale === 'en' ? 'en' : 'vi';
  const removedText = lang === 'en' ? REMOVED_TEXT_EN : REMOVED_TEXT;
  const allowed = collectAllowedNumbers(dataPack);
  const known = allowedRefs(dataPack);
  const rawAnswers = Array.isArray(raw?.answers) ? raw.answers : [];
  const removed = [];
  const cannotAnswer = (Array.isArray(raw?.cannot_answer) ? raw.cannot_answer : [])
    .filter((c) => definition.questions.some((q) => q.id === c.question_id) && !textViolation(`${c.missing} ${c.how_to_fix}`, allowed, lang))
    .map((c) => ({ question_id: c.question_id, missing: String(c.missing || ''), how_to_fix: String(c.how_to_fix || '') }));

  const answers = definition.questions.map((q) => {
    const a = rawAnswers.find((x) => x && x.question_id === q.id);
    if (!a) {
      if (!cannotAnswer.some((c) => c.question_id === q.id)) {
        cannotAnswer.push(lang === 'en'
          ? { question_id: q.id, missing: 'AI did not answer this question.', how_to_fix: 'Click "Re-run assessment".' }
          : { question_id: q.id, missing: 'AI không trả lời câu này.', how_to_fix: 'Bấm "Tạo lại đánh giá".' });
      }
      return {
        question_id: q.id, question: q.text,
        conclusion: lang === 'en' ? 'Insufficient data to conclude.' : 'Chưa đủ dữ liệu để kết luận.',
        evidence: [], actions: [], confidence: 'low', status: 'missing', unanswered: true
      };
    }
    const violation = checkAnswer(a, allowed, known, lang);
    if (violation) {
      removed.push({ questionId: q.id, reason: violation });
      return { question_id: q.id, question: q.text, conclusion: removedText, evidence: [], actions: [], confidence: 'low', status: 'missing', removed: true };
    }
    return {
      question_id: q.id, question: q.text, conclusion: String(a.conclusion || ''),
      evidence: (a.evidence || []).map((e) => ({ text: String(e.text || ''), ref: evidenceRef(e.ref) })),
      actions: (a.actions || []).slice(0, 2).map(String),
      confidence: pick(a.confidence, CONFIDENCES, 'medium'), status: pick(a.status, STATUSES, 'watch')
    };
  });

  const summary = (Array.isArray(raw?.summary) ? raw.summary : [])
    .filter((s) => s && !textViolation(s.statement, allowed, lang) && !refsViolation(s.refs, known) && words(s.statement) <= MAX_CONCLUSION_WORDS + 10)
    .slice(0, 5)
    .map((s) => ({ statement: String(s.statement), status: pick(s.status, STATUSES, 'watch'), refs: expandRefs(s.refs || []) }));
  const recommendations = (Array.isArray(raw?.recommendations) ? raw.recommendations : [])
    .filter((r) => r && !textViolation(`${r.title} ${r.why}`, allowed, lang) && !refsViolation(r.refs, known))
    .slice(0, MAX_RECOMMENDATIONS)
    .map((r) => ({
      title: String(r.title || ''), why: String(r.why || ''), impact: pick(r.impact, CONFIDENCES, 'medium'),
      effort: pick(r.effort, CONFIDENCES, 'medium'), horizon: pick(r.horizon, ['30d', 'quarter', 'year'], '30d'), refs: expandRefs(r.refs || [])
    }));
  const notes = (Array.isArray(raw?.data_quality_notes) ? raw.data_quality_notes : []).map(String).filter((n) => !textViolation(n, allowed, lang)).slice(0, 5);

  const unanswered = answers.filter((a) => a.unanswered).length;
  const removedRatio = definition.questions.length ? (removed.length + unanswered) / definition.questions.length : 0;
  return {
    assessment: { summary, answers, recommendations, data_quality_notes: notes, cannot_answer: cannotAnswer },
    removed,
    removedRatio: Math.round(removedRatio * 1000) / 1000,
    ok: removedRatio <= 0.5
  };
}

module.exports = { guardAssessment, expandRefs, SPECIAL_REFS, BANNED_PHRASES, BANNED_PHRASES_EN, unknownNumbers, bannedPhrase, REMOVED_TEXT, REMOVED_TEXT_EN };
