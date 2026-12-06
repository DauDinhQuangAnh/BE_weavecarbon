const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { periodWindow } = require('../../../../src/modules/reports/ai/builders/bc15');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { period: '2026-11' };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-15', PARAMS))); mutate(s); return s; };

describe('BC-15 period window (giờ Việt Nam)', () => {
  test('month and quarter', () => {
    expect(periodWindow('2026-11')).toEqual({ start: '2026-10-31T17:00:00.000Z', end: '2026-11-30T17:00:00.000Z', label: 'Tháng 11/2026', months: ['2026-11'] });
    expect(periodWindow('2026-Q4')).toMatchObject({ start: '2026-09-30T17:00:00.000Z', end: '2026-12-31T17:00:00.000Z', label: 'Quý 4/2026', months: ['2026-10', '2026-11', '2026-12'] });
  });
});

describe('BC-15 Vận hành WeaveNode & đo lường', () => {
  const snapshot = buildSnapshot('BC-15', getSampleSource('BC-15', PARAMS), PARAMS);

  test('definition: 4 fixed questions, wave 4, never treat missing data as zero', () => {
    const d = getDefinition('BC-15');
    expect(d.wave).toBe(4);
    expect(d.questions.map((q) => q.id)).toEqual(['BC15-Q1', 'BC15-Q2', 'BC15-Q3', 'BC15-Q4']);
    expect(d.questions[2].text).toBe('Tổng các đồng hồ nhánh có khớp với đồng hồ tổng và hóa đơn điện không?');
    expect(d.never.join(' ')).toMatch(/bằng 0/);
  });

  test('device status: revoked → sensor fault → offline (no data in the last 24 h) → warning → working', () => {
    const rows = sheet(snapshot, 'THIETBI').rows;
    expect(rows.map((r) => [r.device, r.status])).toEqual([['WN-01', 'Hoạt động'], ['WN-02', 'Cảnh báo'], ['WN-03', 'Mất kết nối'], ['WN-04', 'Đã thu hồi']]);
    expect(rows[0]).toMatchObject({ point: 'Đồng hồ tổng xưởng may', firmware: '2.3.1', driftSeconds: 1.2, missingHours: 6, received: 2856, accepted: 2856,
      calibration: 'Còn hạn (đến 30/06/2027)' });
    expect(rows[2]).toMatchObject({ calibration: 'Hết hạn (31/10/2026)', received: 2656, accepted: 2600 });
    const fault = buildSnapshot('BC-15', sampleWith((s) => { s.devices[0].health.sensor_status = 'fault'; }), PARAMS);
    expect(sheet(fault, 'THIETBI').rows[0].status).toBe('Lỗi cảm biến');
  });

  test('missing hours: time in the period not covered by any packet, from registration to revocation', () => {
    expect(sheet(snapshot, 'THIETBI').rows.map((r) => r.missingHours)).toEqual([6, 36, 56, 0]);
    expect(sheet(snapshot, 'MATDL').rows.map((r) => [r.device, r.from, r.to, r.hours])).toEqual([
      ['WN-01', '12/11/2026 09:00', '12/11/2026 15:00', 6], ['WN-02', '20/11/2026 07:00', '21/11/2026 19:00', 36], ['WN-03', '28/11/2026 16:00', '01/12/2026 00:00', 56]]);
    expect(sheet(snapshot, 'MATDL').rows[0].affected).toBe('Điện năng đo tại Đồng hồ tổng xưởng may — thiếu số đo, không coi là 0');
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 98, unit: 'giờ', status: 'risk' });
    expect(kpi(snapshot, 'KPI-04')).toMatchObject({ value: 96.1 });
  });

  test('main vs sub-meter reconciliation and meter vs invoice (no verdict when the main meter has gaps)', () => {
    expect(sheet(snapshot, 'DOISOAT').rows[0]).toMatchObject({ parent: 'Đồng hồ tổng xưởng may', parentQty: 182400, childQty: 173900, diffPct: 4.66, tolerancePct: 3, status: 'Vượt ngưỡng' });
    expect(sheet(snapshot, 'HOADON').rows.map(({ ref, ...r }) => r)).toEqual([{ month: '11/2026', meterKwh: 182400, invoiceKwh: 188900, diffPct: -3.44, missingHours: 6, status: 'Đồng hồ thiếu dữ liệu' }]);
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 4.66, status: 'risk', digits: 2 });
    expect(kpi(snapshot, 'KPI-06')).toMatchObject({ value: -3.44, status: 'watch', digits: 2 });
    const full = buildSnapshot('BC-15', sampleWith((s) => { s.devices[0].islands = [[s.devices[0].islands[0][0], s.devices[0].islands[1][1]]]; }), PARAMS);
    expect(sheet(full, 'HOADON').rows[0].status).toBe('Lệch quá 2%');
  });

  test('firmware and configuration updates', () => {
    expect(sheet(snapshot, 'FIRMWARE').rows.map((r) => [r.device, r.kind, r.target, r.stage, r.date])).toEqual([
      ['WN-03', 'Firmware', '2.3.1', 'Thử trên ít thiết bị', '05/11/2026'], ['WN-02', 'Cấu hình', 'cfg-7', 'Đã phát hành', '18/11/2026']]);
  });

  test('KPIs and gaps ordered by impact, unique actions, Vietnamese', () => {
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 2, status: 'risk' });
    expect(kpi(snapshot, 'KPI-02').value).toBe(4);
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups.slice(0, 2)).toEqual(['Mất kết nối: WN-03', 'Đồng hồ tổng – nhánh vượt ngưỡng: Đồng hồ tổng xưởng may']);
    expect(groups).toEqual(expect.arrayContaining(['Mất dữ liệu đo: WN-02', 'Cảnh báo thiết bị: WN-02', 'Hết hạn hiệu chuẩn: WN-03', 'Gói dữ liệu chưa chấp nhận: WN-03',
      'Chưa đối chiếu được với hóa đơn: 11/2026', 'Mất dữ liệu đo: WN-01', 'Firmware cũ: WN-03']));
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
    const { bannedPhrase } = require('../../../../src/modules/reports/ai/guard');
    const cells = snapshot.sheets.filter((s) => s.key !== 'PP').flatMap((s) => s.rows.flatMap((r) => Object.values(r).map(String)));
    expect(cells.filter((c) => bannedPhrase(c))).toEqual([]);
  });

  test('timeline: active span and gaps as fractions of the period', () => {
    const t = snapshot.special.timeline;
    expect(t.map((r) => r.label)).toEqual(['WN-01', 'WN-02', 'WN-03', 'WN-04']);
    expect(t[2].gaps).toEqual([[0.9222, 1]]);
    expect(t[3].active).toEqual([0, 0.4806]);
  });

  test('device filter, gate, meta', () => {
    const one = buildSnapshot('BC-15', getSampleSource('BC-15', PARAMS), { ...PARAMS, deviceReference: 'WN-02' });
    expect(sheet(one, 'THIETBI').rows.map((r) => r.device)).toEqual(['WN-02']);
    expect(checkGate('BC-15', getSampleSource('BC-15', PARAMS), PARAMS)).toEqual({ ok: true });
    expect(checkGate('BC-15', { devices: [] }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_WEAVENODE_DEVICE' });
    expect(snapshot.meta).toMatchObject({ code: 'BC-15', periodLabel: 'Tháng 11/2026', subjectLabel: 'Nhà máy may Bình Dương · 4 thiết bị', isSample: true });
  });
});
