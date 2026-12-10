/** Localization helpers for Bilingual AI Reports (VI / EN). */
const { UI_EN, DEFINITIONS_EN, EXACT_PHRASE_EN, KPI_LABEL_EN } = require('./en');

const VALID_LOCALES = new Set(['vi', 'en']);

function normalizeLocale(raw) {
  const clean = String(raw || 'vi').trim().toLowerCase();
  if (!VALID_LOCALES.has(clean)) return null;
  return clean;
}

function translateTerm(value, locale) {
  if (locale !== 'en' || typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (EXACT_PHRASE_EN[trimmed]) return EXACT_PHRASE_EN[trimmed];
  if (KPI_LABEL_EN[trimmed]) return KPI_LABEL_EN[trimmed];
  return value
    .replace(/^\/(\d+) mục chưa có$/, '/$1 items missing')
    .replace(/^\/(\d+) chứng từ cần có đã sẵn sàng$/, '/$1 required docs ready')
    .replace(/^\/(\d+) chỉ tiêu khớp$/, '/$1 checks matched')
    .replace(/^\/(\d+) hồ sơ bắt buộc đã có$/, '/$1 mandatory dossiers ready')
    .replace(/^\/(\d+) cặp địa điểm × hiểm họa chưa đánh giá$/, '/$1 site × hazard pairs unassessed');
}

function localizeDefinition(definition, locale = 'vi') {
  if (!definition || locale !== 'en') return definition;
  const patch = DEFINITIONS_EN[definition.code];
  if (!patch) return definition;
  return {
    ...definition,
    title: patch.title || definition.title,
    shortTitle: patch.shortTitle || definition.shortTitle,
    purpose: patch.purpose || definition.purpose,
    audience: patch.audience || definition.audience,
    scopeNotes: patch.scopeNotes || definition.scopeNotes,
    never: patch.never || definition.never,
    questions: (definition.questions || []).map((q) => ({
      ...q,
      text: patch.questions?.[q.id] || q.text
    }))
  };
}

function localizeSnapshot(snapshot, locale = 'vi') {
  if (!snapshot || locale !== 'en') return snapshot;
  const localizeRow = (row) => {
    const out = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = typeof v === 'string' && k !== 'ref' ? translateTerm(v, 'en') : v;
    }
    return out;
  };
  return {
    ...snapshot,
    meta: {
      ...snapshot.meta,
      locale: 'en',
      periodLabel: String(snapshot.meta?.periodLabel || '')
        .replace(/^Tháng\s+(\d{1,2})\/(\d{4})$/, 'Month $1/$2')
        .replace(/^Năm\s+(\d{4})$/, 'Year $1')
        .replace(/^Tính đến\s+/, 'As of ')
        .replace(/^Quan trắc\s+/, 'Observed ')
        .replace(/^Thị trường\s+/, 'Market ')
        .replace(/^Lô\s+/, 'Shipment '),
      subjectLabel: String(snapshot.meta?.subjectLabel || '')
        .replace(/Toàn doanh nghiệp/g, 'Entire company')
    },
    kpis: (snapshot.kpis || []).map((k) => ({
      ...k,
      label: translateTerm(k.label, 'en'),
      unit: translateTerm(k.unit, 'en')
    })),
    quality: snapshot.quality ? {
      ...snapshot.quality,
      gaps: (snapshot.quality.gaps || []).map((g) => ({
        ...g,
        status: translateTerm(g.status, 'en'),
        risk: translateTerm(g.risk, 'en')
      }))
    } : snapshot.quality,
    sheets: (snapshot.sheets || []).map((s) => ({
      ...s,
      name: translateTerm(s.name, 'en'),
      columns: (s.columns || []).map((c) => ({ ...c, header: translateTerm(c.header, 'en') })),
      rows: (s.rows || []).map(localizeRow)
    }))
  };
}

function fmtEn(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** Deterministic English sample assessment guaranteed to pass guard.js with EN banned phrases & numeric parity. */
function buildSampleAssessmentEn(definition, dataPack) {
  const kpis = dataPack.kpis || [];
  const q = dataPack.quality || {};
  const gaps = q.gaps || [];
  const highGaps = gaps.filter((g) => ['Cao', 'High'].includes(g.risk));
  const topGaps = (highGaps.length ? highGaps : gaps).slice(0, 4);
  const gapTableRows = (dataPack.tables || []).find((t) => t.key === 'GAP')?.rows || [];
  const gapRefs = (g, idx) => {
    const row = gapTableRows.find((r) => r.group === g.group && r.action === g.action)
      || gapTableRows[gaps.indexOf(g)]
      || gapTableRows[idx];
    return row?.ref || 'QUALITY';
  };
  const confidence = (() => {
    const lowEv = q.evidencePct !== null && q.evidencePct !== undefined && q.evidencePct < 50;
    const lowVer = q.verifiedPct !== null && q.verifiedPct !== undefined && q.verifiedPct < 50;
    if (q.l3PlusPct === null || q.l3PlusPct === undefined) return 'low';
    if (q.l3PlusPct < 50) return 'low';
    if (q.l3PlusPct >= 80 && !lowEv && !lowVer) return 'high';
    return 'medium';
  })();

  const k0 = kpis[0];
  const k1 = kpis[1];
  const k2 = kpis[2];

  const answers = (definition.questions || []).map((question, idx) => {
    const isLast = idx === definition.questions.length - 1;
    const isQualityQ = /reliable|quality|certain/i.test(question.text);
    if (isLast && topGaps.length) {
      const top2 = topGaps.slice(0, 2);
      return {
        question_id: question.id,
        conclusion: highGaps.length
          ? `Prioritize ${highGaps.length} high-impact data gaps first.`
          : `Address ${top2.length} open data gaps over the next 30 days.`,
        evidence: top2.map((g, i) => ({ text: `${g.group} (${g.risk})`, ref: gapRefs(g, i) })),
        actions: top2.map((g) => g.action || g.group).filter(Boolean),
        confidence,
        status: highGaps.length ? 'watch' : 'ok'
      };
    }
    if (isQualityQ) {
      const parts = [];
      if (q.l3PlusPct !== null && q.l3PlusPct !== undefined) parts.push(`${fmtEn(q.l3PlusPct, 1)}% at L3+`);
      if (q.evidencePct !== null && q.evidencePct !== undefined) parts.push(`${fmtEn(q.evidencePct, 1)}% with evidence`);
      if (q.verifiedPct !== null && q.verifiedPct !== undefined) parts.push(`${fmtEn(q.verifiedPct, 1)}% confirmed`);
      return {
        question_id: question.id,
        conclusion: parts.length ? `Data quality summary: ${parts.join(', ')}.` : 'Data quality assessment is pending.',
        evidence: [{ text: `${gaps.length} open data gaps recorded`, ref: 'QUALITY' }],
        actions: topGaps[0]?.action ? [topGaps[0].action] : [],
        confidence,
        status: confidence === 'high' ? 'ok' : 'watch'
      };
    }
    const targetKpi = kpis[idx] || k0 || { id: 'QUALITY', label: 'Overview', value: null, unit: '', status: 'watch' };
    const valStr = targetKpi.value !== null && targetKpi.value !== undefined
      ? `${fmtEn(targetKpi.value, Number.isInteger(targetKpi.digits) ? targetKpi.digits : 2)}${targetKpi.unit ? ` ${targetKpi.unit}` : ''}`
      : 'no recorded value';
    const ev = [{ text: `${targetKpi.label}: ${valStr}`, ref: targetKpi.id || 'QUALITY' }];
    if (idx === 0 && k1) {
      ev.push({ text: `${k1.label}: ${fmtEn(k1.value, 2)} ${k1.unit || ''}`.trim(), ref: k1.id });
    }
    if (idx === 0 && k2) {
      ev.push({ text: `${k2.label}: ${fmtEn(k2.value, 2)} ${k2.unit || ''}`.trim(), ref: k2.id });
    }
    return {
      question_id: question.id,
      conclusion: `${targetKpi.label}: ${valStr}.`,
      evidence: ev,
      actions: [],
      confidence: targetKpi.value === null ? 'low' : confidence,
      status: targetKpi.status || 'watch'
    };
  });

  const summary = answers.slice(0, 4).map((a) => ({
    statement: a.conclusion,
    status: a.status,
    refs: [...new Set(a.evidence.map((e) => e.ref).filter(Boolean))].slice(0, 4)
  }));

  const recommendations = topGaps.map((g, i) => ({
    title: g.action || g.group,
    why: `${g.group} — status: ${g.status}.`,
    impact: ['Cao', 'High'].includes(g.risk) ? 'high' : (['Thấp', 'Low'].includes(g.risk) ? 'low' : 'medium'),
    effort: 'low',
    horizon: '30d',
    refs: [gapRefs(g, i)]
  }));

  return {
    summary,
    answers,
    recommendations,
    data_quality_notes: topGaps.slice(0, 3).map((g) => `${g.group}: ${g.status}.`),
    cannot_answer: []
  };
}

module.exports = { UI_EN, normalizeLocale, translateTerm, localizeDefinition, localizeSnapshot, buildSampleAssessmentEn };
