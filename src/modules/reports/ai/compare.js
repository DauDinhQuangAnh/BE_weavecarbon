/** Period-over-period comparison between two AI Reports of the same definition_code. */

function round(v, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
  const f = 10 ** digits;
  return Math.round(Number(v) * f) / f;
}

function compareAiReports(baseRow, targetRow) {
  if (!baseRow || !targetRow) return { error: 'NOT_FOUND', message: 'Không tìm thấy một hoặc cả hai báo cáo.' };
  if (baseRow.definition_code !== targetRow.definition_code) {
    return { error: 'TYPE_MISMATCH', message: 'Chỉ so sánh được hai báo cáo cùng mã loại (vd. BC-01 với BC-01).' };
  }
  if (!baseRow.snapshot || !targetRow.snapshot) {
    return { error: 'NOT_READY', message: 'Cả hai báo cáo phải có số liệu (snapshot) để so sánh.' };
  }

  const baseKpis = new Map((baseRow.snapshot.kpis || []).map((k) => [k.id, k]));
  const kpiDiffs = (targetRow.snapshot.kpis || []).map((t) => {
    const b = baseKpis.get(t.id);
    const bv = b && typeof b.value === 'number' ? b.value : null;
    const tv = typeof t.value === 'number' ? t.value : null;
    const delta = bv !== null && tv !== null ? round(tv - bv, 3) : null;
    const deltaPct = bv !== null && tv !== null && bv !== 0 ? round(((tv - bv) / Math.abs(bv)) * 100, 1) : null;
    return {
      id: t.id,
      label: t.label,
      unit: t.unit,
      baseValue: bv,
      targetValue: tv,
      delta,
      deltaPct,
      baseStatus: b?.status || null,
      targetStatus: t.status || null
    };
  });

  const bq = baseRow.snapshot.quality || {};
  const tq = targetRow.snapshot.quality || {};
  const qDiff = (key) => (typeof bq[key] === 'number' && typeof tq[key] === 'number' ? round(tq[key] - bq[key], 1) : null);

  const baseGapSet = new Set((bq.gaps || []).map((g) => g.group));
  const targetGapSet = new Set((tq.gaps || []).map((g) => g.group));
  const gapsResolved = (bq.gaps || []).filter((g) => !targetGapSet.has(g.group)).map((g) => ({ group: g.group, risk: g.risk }));
  const gapsAdded = (tq.gaps || []).filter((g) => !baseGapSet.has(g.group)).map((g) => ({ group: g.group, risk: g.risk }));

  return {
    code: targetRow.definition_code,
    base: {
      id: baseRow.id,
      periodLabel: baseRow.period_label,
      subjectLabel: baseRow.subject_label,
      locale: baseRow.locale || 'vi',
      createdAt: baseRow.created_at
    },
    target: {
      id: targetRow.id,
      periodLabel: targetRow.period_label,
      subjectLabel: targetRow.subject_label,
      locale: targetRow.locale || 'vi',
      createdAt: targetRow.created_at
    },
    kpiDiffs,
    qualityDiff: {
      l3PlusPct: { base: bq.l3PlusPct ?? null, target: tq.l3PlusPct ?? null, delta: qDiff('l3PlusPct') },
      evidencePct: { base: bq.evidencePct ?? null, target: tq.evidencePct ?? null, delta: qDiff('evidencePct') },
      verifiedPct: { base: bq.verifiedPct ?? null, target: tq.verifiedPct ?? null, delta: qDiff('verifiedPct') },
      gapCount: { base: (bq.gaps || []).length, target: (tq.gaps || []).length, delta: (tq.gaps || []).length - (bq.gaps || []).length }
    },
    gapsResolved,
    gapsAdded
  };
}

module.exports = { compareAiReports };
