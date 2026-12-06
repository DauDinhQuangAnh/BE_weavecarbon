const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const BUYER = { recipient: 'buyer' };
const VERIFIER = { recipient: 'verifier' };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);

function sampleWith(params, mutate) {
  const source = JSON.parse(JSON.stringify(getSampleSource('BC-10', params)));
  mutate(source);
  return source;
}

describe('BC-10 Gói bằng chứng', () => {
  const snapshot = buildSnapshot('BC-10', getSampleSource('BC-10', BUYER), BUYER);

  test('definition carries the 5 fixed questions and the "đạt chuẩn thẩm tra" ban', () => {
    const d = getDefinition('BC-10');
    expect(d.questions.map((q) => q.id)).toEqual(['BC10-Q1', 'BC10-Q2', 'BC10-Q3', 'BC10-Q4', 'BC10-Q5']);
    expect(d.questions[0].text).toBe('Tóm lại, gói này đã đủ để gửi đi chưa?');
    expect(d.questions[4].text).toBe('Cần bổ sung gì trước khi gửi?');
    expect(d.never.join(' ')).toMatch(/đạt chuẩn thẩm tra/);
  });

  test('evidence coverage per calculation term: 3 of 6 terms covered → 50%, risk', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 50, unit: '% (3/6 mục tính)', status: 'risk' });
    const rows = sheet(snapshot, 'DOPHU').rows;
    expect(rows).toHaveLength(6);
    expect(rows[1]).toMatchObject({ term: 2, stage: 'Nguyên liệu', detail: 'Sợi elastane 5%', status: 'Thiếu', missing: 'Thiếu chứng từ hệ số' });
    expect(rows[5].missing).toBe('Chứng từ hoạt động chưa gắn với mục tính; Thiếu chứng từ hệ số');
  });

  test('a bundle built from an older PCF calculation is flagged as not matching current figures', () => {
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ value: 1, status: 'risk' });
    expect(snapshot.quality.gaps[0]).toMatchObject({ group: 'Gói dùng lần tính PCF cũ', risk: 'Cao' });
    expect(snapshot.quality.gaps[0].action).toBe('Tạo lại gói bằng chứng từ lần tính PCF mới nhất (lần 3)');
    const current = buildSnapshot('BC-10', sampleWith(BUYER, (s) => { s.currentSnapshot.version = 2; }), BUYER);
    expect(kpi(current, 'KPI-06')).toMatchObject({ value: 0, status: 'ok' });
    expect(current.quality.gaps.map((g) => g.group)).not.toContain('Gói dùng lần tính PCF cũ');
  });

  test('evidence problems: expired (valid_to before the as-of date), rejected, not locked', () => {
    const rows = sheet(snapshot, 'MUCLUC').rows;
    expect(rows.find((r) => r.name === 'Hóa đơn vải Q2/2026')).toMatchObject({ issue: 'Hết hạn (30/06/2026)' });
    expect(rows.find((r) => r.name === 'Cam kết NCC elastane')).toMatchObject({ issue: 'Bị từ chối', period: 'Chưa ghi kỳ' });
    expect(rows.find((r) => r.name === 'Quy cách bao bì')).toMatchObject({ status: 'Đã rà soát', issue: 'Chưa khóa' });
    expect(rows.find((r) => r.name === 'BOM áo thun cotton')).toMatchObject({ issue: '', terms: '1, 2', sha256: '1111111111111111…' });
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 3, status: 'risk' });
  });

  test('share links: expired and revoked links do not count as usable', () => {
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 0, status: 'watch' });
    const history = sheet(snapshot, 'RASOAT').rows;
    expect(history.filter((r) => r.event === 'Link chia sẻ').map((r) => r.state)).toEqual(['Hết hạn', 'Đã thu hồi']);
    expect(snapshot.quality.gaps.map((g) => g.group)).toContain('Chưa có link chia sẻ còn hiệu lực');
  });

  test('recipient checklist: a verifier asks more than a buyer', () => {
    const buyerRows = sheet(snapshot, 'YEUCAU').rows;
    const verifier = buildSnapshot('BC-10', getSampleSource('BC-10', VERIFIER), VERIFIER);
    const verifierRows = sheet(verifier, 'YEUCAU').rows;
    expect(verifierRows.length).toBeGreaterThan(buyerRows.length);
    expect(verifierRows.map((r) => r.request)).toEqual(expect.arrayContaining(['Gói đã phát hành chính thức (có tiêu chí)', 'Mọi chứng từ đã khóa, có mã kiểm tra']));
    expect(kpi(snapshot, 'KPI-04').unit).toBe(`/${buyerRows.length} yêu cầu`);
    expect(kpi(snapshot, 'KPI-04').value).toBe(buyerRows.filter((r) => r.status === 'Đủ').length);
  });

  test('missing internal approval and (for a verifier) missing issuance become high-impact gaps', () => {
    const unreviewed = buildSnapshot('BC-10', sampleWith(VERIFIER, (s) => { s.reviews = []; s.issuance = null; }), VERIFIER);
    const groups = unreviewed.quality.gaps.filter((g) => g.risk === 'Cao').map((g) => g.group);
    expect(groups).toEqual(expect.arrayContaining(['Gói chưa được duyệt nội bộ', 'Gói chưa phát hành']));
    expect(snapshot.quality.gaps.map((g) => g.group)).not.toContain('Gói chưa được duyệt nội bộ');
  });

  test('term gaps are phrased as actions with the term name', () => {
    const actions = snapshot.quality.gaps.filter((g) => g.group.startsWith('Mục tính')).map((g) => g.action);
    expect(actions).toEqual([
      'Tải chứng từ hệ số cho mục tính 2 (Sợi elastane 5%)',
      'Tải chứng từ hoạt động và tải chứng từ hệ số cho mục tính 4 (Hơi nước lò hơi)',
      'Gắn chứng từ hoạt động với mục tính và tải chứng từ hệ số cho mục tính 6 (Vận chuyển nhà máy → cảng)'
    ]);
  });

  test('gaps are unique, ordered by impact and in Vietnamese', () => {
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
    expect(snapshot.quality.gaps.every((g) => !/[a-z]+_[a-z]+/.test(`${g.group} ${g.action}`))).toBe(true);
  });

  test('assurance status is reported as recorded; no record → "Chưa thẩm tra độc lập"', () => {
    expect(snapshot.context.assuranceStatus).toBe('Chưa thẩm tra độc lập');
    const assured = buildSnapshot('BC-10', sampleWith(BUYER, (s) => {
      s.assurance = [{ outcome: 'limited_assurance', provider_name: 'Đơn vị thẩm tra (mẫu)', standard: 'ISO 14064-3', statement_date: '2026-11-20', valid_to: '2027-11-20' }];
    }), BUYER);
    expect(assured.context.assuranceStatus).toBe('Đảm bảo có giới hạn — Đơn vị thẩm tra (mẫu), 20/11/2026');
  });

  test('gate blocks when no completed evidence bundle exists', () => {
    expect(checkGate('BC-10', { bundle: null }, BUYER)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_BUNDLE' });
    expect(checkGate('BC-10', getSampleSource('BC-10', BUYER), BUYER)).toEqual({ ok: true });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-10', periodLabel: 'Gói lần 2 · gửi buyer', isSample: true });
    expect(snapshot.meta.subjectLabel).toBe('AT-COT-01 · Áo thun cotton');
  });
});
