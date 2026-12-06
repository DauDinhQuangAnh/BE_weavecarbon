const { buildSnapshot, checkGate } = require('../../../../src/modules/reports/ai/builders');
const { getSampleSource } = require('../../../../src/modules/reports/ai/sampleSources');
const { getDefinition } = require('../../../../src/modules/reports/ai/definitions');

const PARAMS = { market: 'EU' };
const kpi = (snapshot, id) => snapshot.kpis.find((k) => k.id === id);
const sheet = (snapshot, key) => snapshot.sheets.find((s) => s.key === key);
const sampleWith = (mutate) => { const s = JSON.parse(JSON.stringify(getSampleSource('BC-14', PARAMS))); mutate(s); return s; };

describe('BC-14 Tuân thủ sản phẩm theo thị trường', () => {
  const snapshot = buildSnapshot('BC-14', getSampleSource('BC-14', PARAMS), PARAMS);

  test('definition: 5 fixed questions, wave 3, bans legal conclusions', () => {
    const d = getDefinition('BC-14');
    expect(d.wave).toBe(3);
    expect(d.questions.map((q) => q.id)).toEqual(['BC14-Q1', 'BC14-Q2', 'BC14-Q3', 'BC14-Q4', 'BC14-Q5']);
    expect(d.questions[3].text).toBe('Các tuyên bố môi trường đang dùng (ví dụ “tái chế”) đã có hồ sơ chứng minh chưa?');
    expect(d.never.join(' ')).toMatch(/đã tuân thủ/);
    expect(d.never.join(' ')).toMatch(/không cần làm gì/);
    expect(d.scopeNotes.join(' ')).toMatch(/37\/2026/);
  });

  test('requirement matrix: Vietnamese names, "likely applies" vs "needs a specialist", legal basis and evidence needed', () => {
    const rows = sheet(snapshot, 'YEUCAU').rows;
    expect(rows[0]).toMatchObject({ requirement: 'Nhãn thành phần sợi dệt', decision: 'Có khả năng áp dụng', risk: 'Cao', basis: 'Regulation (EU) No 1007/2011 — textile fibre names and labelling' });
    expect(rows[2]).toMatchObject({ requirement: 'Rà soát hóa chất theo REACH', decision: 'Cần chuyên gia xác nhận' });
    expect(rows[1].evidence).toBe('Đánh giá rủi ro sản phẩm; Thông tin đơn vị chịu trách nhiệm tại EU; Hồ sơ truy xuất nguồn gốc; Cảnh báo bằng ngôn ngữ nước bán');
    expect(kpi(snapshot, 'KPI-01')).toMatchObject({ value: 5, unit: 'yêu cầu', status: 'watch' });
    expect(kpi(snapshot, 'KPI-02')).toMatchObject({ value: 2, status: 'watch' });
  });

  test('dossier status per required document: verified, missing, expiring within 90 days', () => {
    const rows = sheet(snapshot, 'HOSO').rows;
    expect(rows.map((r) => [r.document, r.status])).toEqual([
      ['Hồ sơ nhãn thành phần sợi', 'Đã duyệt nội bộ'],
      ['Hồ sơ kỹ thuật an toàn sản phẩm (GPSR)', 'Chưa có'],
      ['Cam kết REACH / kết quả thử nghiệm hóa chất', 'Sắp hết hạn (31/12/2026)'],
      ['Đăng ký EPR bao bì tại nước bán', 'Chưa có']
    ]);
    expect(kpi(snapshot, 'KPI-03')).toMatchObject({ value: 2, unit: '/3 hồ sơ bắt buộc đã có', status: 'risk' });
    expect(kpi(snapshot, 'KPI-04')).toMatchObject({ value: 1 });
    const expired = buildSnapshot('BC-14', sampleWith((s) => { s.productDocs[1].valid_to = '2026-11-30'; }), PARAMS);
    expect(sheet(expired, 'HOSO').rows[2].status).toBe('Hết hạn (30/11/2026)');
    expect(kpi(expired, 'KPI-03').value).toBe(1);
  });

  test('environmental claims: status in Vietnamese; blocked claims are high-impact gaps', () => {
    const rows = sheet(snapshot, 'TUYENBO').rows;
    expect(rows.map((r) => r.status)).toEqual(['Sẵn sàng cho pháp chế rà soát', 'Bị chặn — cách diễn đạt không được phép']);
    expect(kpi(snapshot, 'KPI-05')).toMatchObject({ value: 1, status: 'risk' });
    expect(snapshot.quality.gaps.map((g) => g.group)).toContain('Tuyên bố TB-02 bị chặn');
  });

  test('gaps ordered by impact, unique, Vietnamese; missing inputs and specialist items included', () => {
    const groups = snapshot.quality.gaps.map((g) => g.group);
    expect(groups).toEqual(expect.arrayContaining(['Chưa có: Hồ sơ kỹ thuật an toàn sản phẩm (GPSR)', 'Cần chuyên gia xác nhận: Rà soát hóa chất theo REACH',
      'Thiếu thông tin đầu vào: thành phần vật liệu bao bì']));
    const order = { Cao: 0, 'Trung bình': 1, Thấp: 2 };
    const ranks = snapshot.quality.gaps.map((g) => order[g.risk]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(snapshot.quality.gaps.map((g) => g.action)).size).toBe(snapshot.quality.gaps.length);
    expect(snapshot.quality.gaps.every((g) => !/[a-z]+_[a-z]+|[a-z][A-Z]/.test(`${g.group} ${g.action}`))).toBe(true);
    // Cột trạng thái của bảng khoảng trống hẹp: chỉ ghi chữ ngắn, ngày nằm trong việc cần làm.
    expect(snapshot.quality.gaps.find((g) => g.group.startsWith('Sắp hết hạn'))).toMatchObject({ status: 'Sắp hết hạn', action: expect.stringMatching(/trước ngày 31\/12\/2026$/) });
  });

  test('without an applicability evaluation, the matrix is empty and that is a high-impact gap', () => {
    const none = buildSnapshot('BC-14', sampleWith((s) => { s.evaluation = null; }), PARAMS);
    expect(sheet(none, 'YEUCAU').rows).toEqual([]);
    expect(none.quality.gaps[0]).toMatchObject({ group: 'Chưa có đánh giá khả năng áp dụng cho thị trường EU', risk: 'Cao' });
    expect(kpi(none, 'KPI-01')).toMatchObject({ value: null, status: 'missing' });
  });

  test('no Guard-banned phrase in any label the AI could quote', () => {
    const { bannedPhrase } = require('../../../../src/modules/reports/ai/guard');
    const cells = snapshot.sheets.filter((s) => s.key !== 'PP').flatMap((s) => s.rows.flatMap((r) => Object.values(r).map(String)));
    expect(cells.filter((c) => bannedPhrase(c))).toEqual([]);
  });

  test('gate: needs a product with an HS / CN code', () => {
    expect(checkGate('BC-14', { product: null }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_PRODUCT' });
    expect(checkGate('BC-14', { product: { sku: 'A', hs_code: '' } }, PARAMS)).toMatchObject({ ok: false, code: 'AI_REPORT_NO_HS_CODE' });
    expect(checkGate('BC-14', getSampleSource('BC-14', PARAMS), PARAMS)).toEqual({ ok: true });
  });

  test('meta', () => {
    expect(snapshot.meta).toMatchObject({ code: 'BC-14', periodLabel: 'Thị trường EU · 20/11/2026', subjectLabel: 'AT-COT-01 · Áo thun cotton · HS 610910', isSample: true });
  });
});
