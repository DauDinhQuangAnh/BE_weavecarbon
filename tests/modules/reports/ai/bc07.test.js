const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = {};
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-07', PARAMS))); mutate(s); return s; };

describe('BC-07 Lộ trình giảm phát thải', () => {
  const snapshot = buildSnapshot('BC-07', getSampleSource('BC-07', PARAMS), PARAMS);

  test('definition: 5 fixed questions, wave 3, bans cost / payback and mixing planned with achieved', () => {
    const d = getDefinition('BC-07');
    expect(d.wave).toBe(3);
    expect(d.questions.map((q) => q.id)).toEqual(['BC07-Q1', 'BC07-Q2', 'BC07-Q3', 'BC07-Q4', 'BC07-Q5']);
    expect(d.questions[2].text).toBe('Phần giảm nào đã có bằng chứng, phần nào mới là dự kiến?');
    expect(d.never.join(' ')).toMatch(/hoàn vốn/);
    expect(d.never.join(' ')).toMatch(/dự kiến với lượng đã đạt/);
  });

  test('target = active initiatives only (cancelled excluded); planned = planned scenarios only (not conservative)', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 383, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-02')).toMatchObject({ value: 342, unit: 'tCO₂e' });
  });

  test('achieved = completed initiatives WITH monitoring / verification evidence — never mixed with planned', () => {
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 268, unit: 'tCO₂e' });
    expect(kpi(snapshot, 'KPI-04')).toMatchObject({ value: 70, unit: '% mục tiêu' });
    const rows = sheet(snapshot, 'SANGKIEN').rows;
    expect(rows.find((r) => r.reference === 'SK-04')).toMatchObject({ status: 'Hoàn thành', achieved: null, evidence: 'Phê duyệt, Triển khai' });
    expect(rows.find((r) => r.reference === 'SK-02')).toMatchObject({ achieved: 268, planned: 268 });
  });

  test('running and late initiatives (planned end before the as-of date, not completed)', () => {
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 1, unit: 'sáng kiến', label: 'Sáng kiến đang thực hiện' });
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ value: 1, status: 'risk' });
    expect(sheet(snapshot, 'SANGKIEN').rows.find((r) => r.reference === 'SK-01').late).toBe('Trễ hạn');
  });

  test('distance to target and the unproven part are computed values in the XLSX', () => {
    const rows = Object.fromEntries(sheet(snapshot, 'MUCTIEU').rows.map((r) => [r.item, r.value]));
    expect(rows['Mục tiêu giảm']).toBe(383);
    expect(rows['Kịch bản dự kiến còn thiếu so với mục tiêu']).toBe(41);
    expect(rows['Phần dự kiến chưa có bằng chứng']).toBe(74);
    expect(rows['Đã hoàn thành, có bằng chứng (% mục tiêu)']).toBe(70);
  });

  test('pathway: baseline → after planned scenarios → target level', () => {
    expect(snapshot.special.pathway).toEqual([
      { label: 'Phát thải cơ sở của các kịch bản', value: 474 },
      { label: 'Sau các kịch bản đã lập', value: 132 },
      { label: 'Mức nếu đạt mục tiêu', value: 91 }
    ]);
  });

  test('gaps: completed without monitoring evidence, late, missing scenario, scenario without evidence; ordered by impact', () => {
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups.slice(0, 1)).toEqual(['SK-04: hoàn thành nhưng chưa có chứng từ giám sát']);
    expect(groups).toEqual(expect.arrayContaining(['SK-01: trễ hạn kết thúc (31/10/2026)', 'SK-04: chưa có kịch bản', 'KB-03: kịch bản chưa có chứng từ']));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
  });

  test('gate: needs at least one initiative', () => {
    expect(checkGate('BC-07', { initiatives: [], scenarios: [] }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_INITIATIVE' });
    expect(checkGate('BC-07', getSampleSource('BC-07', PARAMS), PARAMS)).toEqual({ ok: true });
  });

  test('without completed + evidenced initiatives, achieved is 0 and progress 0 — not missing', () => {
    const none = buildSnapshot('BC-07', sampleWith((s) => { s.initiatives.forEach((i) => { i.evidence_roles = i.evidence_roles.filter((r) => r !== 'monitoring'); }); }), PARAMS);
    expect(kpi(none, 'KPI-03').value).toBe(0);
    expect(kpi(none, 'KPI-04').value).toBe(0);
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-07', periodLabel: 'Tính đến 04/12/2026', subjectLabel: 'Toàn doanh nghiệp · 4\u00A0sáng kiến còn hiệu lực', isSample: true });
  });
});
