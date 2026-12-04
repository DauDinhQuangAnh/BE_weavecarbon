/** Gói số liệu gửi cho AI (spec §1.6). AI chỉ nhìn thấy gói này, không truy cập database. */

const MAX_TABLE_ROWS = 50;
// Trường có thể chứa thông tin cá nhân — không gửi cho AI.
const PERSONAL_KEYS = new Set(['owner', 'email', 'phone', 'created_by', 'uploaded_by', 'reviewer', 'full_name', 'fullName', 'reviewedBy']);

function stripPersonal(value) {
  if (Array.isArray(value)) return value.map(stripPersonal);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !PERSONAL_KEYS.has(key)).map(([key, v]) => [key, stripPersonal(v)])
  );
}

function buildDataPack(definition, snapshot) {
  const tables = snapshot.sheets.map((s) => {
    const columns = s.columns.filter((c) => !PERSONAL_KEYS.has(c.key)).map((c) => ({ key: c.key, header: c.header }));
    const rows = s.rows.slice(0, MAX_TABLE_ROWS);
    return {
      key: s.key, name: s.name, description: s.description, columns,
      rows: stripPersonal(rows),
      truncated: s.rows.length > MAX_TABLE_ROWS ? s.rows.length - MAX_TABLE_ROWS : 0
    };
  });
  return {
    meta: {
      code: snapshot.meta.code, title: definition.title, purpose: definition.purpose, audience: definition.audience,
      companyName: snapshot.meta.companyName, subject: snapshot.meta.subjectLabel,
      period: snapshot.meta.periodLabel, previousPeriod: snapshot.meta.previousPeriodLabel || null,
      isSample: snapshot.meta.isSample
    },
    kpis: snapshot.kpis.map(({ id, label, value, unit, previous, changePct, status }) => ({ id, label, value, unit, previous, changePct, status })),
    tables,
    quality: stripPersonal(snapshot.quality),
    rules: snapshot.rules,
    context: snapshot.context,
    glossary: snapshot.glossary,
    questions: definition.questions.map(({ id, text, basis }) => ({ id, text, basis }))
  };
}

module.exports = { buildDataPack, PERSONAL_KEYS };
