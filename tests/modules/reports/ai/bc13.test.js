const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = {};
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-13', PARAMS))); mutate(s); return s; };

describe('BC-13 Bộ hồ sơ lô hàng xuất khẩu', () => {
  const snapshot = buildSnapshot('BC-13', getSampleSource('BC-13', PARAMS), PARAMS);
  const check = (indicator) => sheet(snapshot, 'DOICHIEU').rows.find((r) => r.indicator === indicator);

  test('definition: 5 fixed questions, wave 3, bans customs-clearance claims and direct filing', () => {
    const d = getDefinition('BC-13');
    expect(d.wave).toBe(3);
    expect(d.questions.map((q) => q.id)).toEqual(['BC13-Q1', 'BC13-Q2', 'BC13-Q3', 'BC13-Q4', 'BC13-Q5']);
    expect(d.questions[1].text).toBe('Các chứng từ có khớp nhau không (số kiện, trọng lượng, giá trị, mã HS)?');
    expect(d.never.join(' ')).toMatch(/hợp lệ để thông quan/);
    expect(d.never.join(' ')).toMatch(/nộp trực tiếp/);
  });

  test('document checklist for an EU shipment: required set, latest version status and review in Vietnamese; missing ones listed', () => {
    const rows = sheet(snapshot, 'DANHMUC').rows;
    expect(rows.map((r) => r.document)).toEqual([
      'Hóa đơn thương mại (R01)', 'Phiếu đóng gói (R02)', 'Vận đơn của hãng vận tải (R03)', 'Dữ liệu tờ khai xuất khẩu VNACCS (R04)',
      'Dữ liệu tờ khai nhập khẩu EU (R05)', 'Dữ liệu ENS / ICS2 (R06)', 'Phụ lục carbon kèm vận đơn (R03)'
    ]);
    expect(rows[0]).toMatchObject({ status: 'Đã phát hành', version: 2, review: 'Đã duyệt', required: 'Cần có' });
    expect(rows[1]).toMatchObject({ status: 'Sẵn sàng, chưa phát hành', review: 'Yêu cầu sửa' });
    expect(rows[4]).toMatchObject({ status: 'Chưa tạo', required: 'Cần có' });
    expect(rows[6]).toMatchObject({ required: 'Tùy chọn' });
    expect(rows[2]).toMatchObject({ status: 'Đã nhận', review: '' });
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 2, unit: '/6 chứng từ cần có đã sẵn sàng', status: 'risk' });
  });

  test('cross-check: package count differs (packing list 54 vs B/L 52); weights within 0.5 %; invoice value = customs value; HS not confirmed', () => {
    expect(check('Số kiện')).toMatchObject({ a: null, b: 54, c: 52, status: 'Lệch' });
    expect(check('Trọng lượng cả bì (kg)')).toMatchObject({ a: 1524, b: 1522, c: 1524, status: 'Khớp' });
    expect(check('Trọng lượng tịnh (kg)')).toMatchObject({ a: 1440, b: 1440, status: 'Khớp' });
    expect(check('Giá trị (USD)')).toMatchObject({ a: 48600, b: 48600, status: 'Khớp' });
    expect(check('Mã HS')).toMatchObject({ status: 'Chưa xác nhận', note: 'Dòng 2 (QJ-DEN-02): mã 620342 chưa xác nhận' });
    expect(kpi(snapshot, 'KPI-02')).toMatchObject({ value: 3, unit: '/5 chỉ tiêu khớp' });
  });

  test('missing / invalid required fields translated to Vietnamese field names', () => {
    const rows = sheet(snapshot, 'TRUONG').rows;
    expect(rows.map((r) => r.field)).toEqual(['Mã EORI của nhà nhập khẩu', 'Hãng vận chuyển', 'Dòng 2: nguồn xác định mã HS/CN']);
    expect(rows.every((r) => r.status === 'Thiếu')).toBe(true);
    expect(kpi(snapshot, 'KPI-03').value).toBe(3);
  });

  test('a document created before the shipment data was last changed may be outdated', () => {
    expect(sheet(snapshot, 'DANHMUC').rows[0].note).toBe('Có thể đã cũ: dữ liệu lô sửa ngày 28/10/2026, sau khi tạo chứng từ');
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 1, status: 'watch' });
  });

  test('event history in Vietnamese and gaps ordered by impact, unique, no raw codes', () => {
    expect(sheet(snapshot, 'SUKIEN').rows.map((r) => r.event)).toEqual(['Broker đã nhận', 'Broker trả lại']);
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups[0]).toBe('Lệch số kiện giữa các chứng từ');
    expect(groups).toEqual(expect.arrayContaining(['Chưa tạo: Dữ liệu tờ khai nhập khẩu EU (R05)', 'Broker trả lại hồ sơ (01/11/2026)']));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
    expect(snapshot.quality.gaps.every((g) => !/[a-z]+_[a-z]+|\b(profile|lines)\[?/.test(`${g.group} ${g.action}`))).toBe(true);
  });

  test('preferential origin claim adds the EVFTA origin workbook to the required set', () => {
    const withOrigin = buildSnapshot('BC-13', sampleWith((s) => { s.profile.preferential_origin_claim = true; }), PARAMS);
    expect(sheet(withOrigin, 'DANHMUC').rows.find((r) => r.document === 'Hồ sơ xuất xứ EVFTA (R07)')).toMatchObject({ required: 'Cần có', status: 'Chưa tạo' });
  });

  test('gate: needs a shipment with an export profile', () => {
    expect(checkGate('BC-13', { shipment: null }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_SHIPMENT' });
    expect(checkGate('BC-13', { shipment: { id: 's' }, profile: null }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_EXPORT_PROFILE' });
    expect(checkGate('BC-13', getSampleSource('BC-13', PARAMS), PARAMS)).toEqual({ ok: true });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-13', periodLabel: 'Lô LH-2026-118', subjectLabel: 'Hóa đơn INV-2026-118 · thị trường EU', isSample: true });
  });
});
