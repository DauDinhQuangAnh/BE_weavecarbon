const { getDefinition } = require('../definitions');
const { GLOSSARY, round, kpi, sheet, qualityFrom, gapFromRow, gapSheet, methodSheet, formatDateVi } = require('./common');

const VN_OFFSET_MS = 7 * 3600 * 1000; // Giờ Việt Nam (UTC+7), không đổi giờ theo mùa.
const HOUR_MS = 3600 * 1000;
const OFFLINE_MS = 24 * HOUR_MS;
const DRIFT_WARNING_SECONDS = 60;
const INVOICE_TOLERANCE_PCT = 2;
const CALIBRATION_SOON_DAYS = 60;
const STAGE_LABELS = { staged: 'Chuẩn bị', canary: 'Thử trên ít thiết bị', production: 'Đã phát hành', rollback: 'Thu hồi bản cập nhật' };
const KIND_LABELS = { firmware: 'Firmware', configuration: 'Cấu hình' };
const RECON_LABELS = { reconciled: 'Khớp', outside_tolerance: 'Vượt ngưỡng', missing_data: 'Thiếu dữ liệu' };
const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };

const ms = (iso) => Date.parse(iso);
const pad = (n) => String(n).padStart(2, '0');

/** Kỳ 'YYYY-MM' hoặc 'YYYY-Qn' → khoảng [start, end) theo giờ Việt Nam, kèm các tháng trong kỳ. */
function periodWindow(period) {
  const s = String(period || '').toUpperCase();
  const q = /^(\d{4})-Q([1-4])$/.exec(s);
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  let year; let first; let count; let label;
  if (q) { year = Number(q[1]); first = Number(q[2]) * 3 - 2; count = 3; label = `Quý ${q[2]}/${q[1]}`; }
  else if (m) { year = Number(m[1]); first = Number(m[2]); count = 1; label = `Tháng ${m[2]}/${m[1]}`; }
  else return null;
  const start = new Date(Date.UTC(year, first - 1, 1) - VN_OFFSET_MS).toISOString();
  const end = new Date(Date.UTC(year, first - 1 + count, 1) - VN_OFFSET_MS).toISOString();
  const months = Array.from({ length: count }, (_, i) => `${year}-${pad(first + i)}`);
  return { start, end, label, months };
}

/** ISO → 'dd/mm/yyyy hh:mm' theo giờ Việt Nam. */
function localDateTime(iso) {
  const d = new Date(ms(iso) + VN_OFFSET_MS);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function compareVersion(a, b) {
  const pa = String(a || '').split('.').map((x) => Number(x) || 0);
  const pb = String(b || '').split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/** Phần không được gói dữ liệu nào phủ trong [from, to). Khoảng phủ đã sắp xếp hoặc chưa đều được. */
function uncovered(islands, from, to) {
  const spans = islands.map(([s, e]) => [Math.max(ms(s), from), Math.min(ms(e), to)]).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let cursor = from;
  for (const [s, e] of spans) {
    if (s > cursor) gaps.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < to) gaps.push([cursor, to]);
  return gaps;
}

function selectDevices(source, params = {}) {
  const device = String(params.deviceReference || '').trim().toLowerCase();
  const facility = String(params.facilityReference || '').trim().toLowerCase();
  return (source.devices || []).filter((d) => (!device || String(d.device_reference).toLowerCase() === device)
    && (!facility || String(d.facility_reference || '').toLowerCase() === facility));
}

function gate(source, params = {}) {
  if (!selectDevices(source, params).length) {
    return { ok: false, code: 'AI_REPORT_NO_WEAVENODE_DEVICE', message: 'Chưa có thiết bị WeaveNode nào được đăng ký (cho cơ sở / thiết bị đã chọn). Hãy đăng ký thiết bị hoặc dùng dữ liệu mẫu.' };
  }
  return { ok: true };
}

function build(source, params) {
  const definition = getDefinition('BC-15');
  const win = periodWindow(params.period || source.period);
  const start = ms(win.start);
  const end = ms(win.end);
  const total = end - start;
  const frac = (t) => round((t - start) / total, 4);

  const devices = selectDevices(source, params).map((d) => {
    const activeFrom = Math.max(start, d.registered_at ? ms(d.registered_at) : start);
    const revokedAt = d.revoked_at ? ms(d.revoked_at) : null;
    const activeTo = Math.min(end, revokedAt === null ? end : revokedAt);
    const active = activeTo > activeFrom;
    const gaps = active ? uncovered(d.islands || [], activeFrom, activeTo) : [];
    const missingMs = gaps.reduce((a, [s, e]) => a + (e - s), 0);
    const lastEnd = (d.islands || []).reduce((a, [, e]) => Math.max(a, ms(e)), 0);
    const revoked = revokedAt !== null && revokedAt <= end;
    const offline = !revoked && active && (!lastEnd || lastEnd < activeTo - OFFLINE_MS);
    const h = d.health || {};
    const drift = h.clock_drift_seconds === null || h.clock_drift_seconds === undefined ? null : Number(h.clock_drift_seconds);
    let status = 'Hoạt động';
    if (revoked) status = 'Đã thu hồi';
    else if (h.sensor_status === 'fault') status = 'Lỗi cảm biến';
    else if (offline) status = 'Mất kết nối';
    else if (h.sensor_status === 'warning' || (drift !== null && Math.abs(drift) > DRIFT_WARNING_SECONDS)) status = 'Cảnh báo';
    const due = d.calibration_due_on ? String(d.calibration_due_on).slice(0, 10) : null;
    const endDay = new Date(end + VN_OFFSET_MS - 1).toISOString().slice(0, 10);
    let calibration = 'Chưa rõ';
    let calibrationState = 'unknown';
    if (d.calibration_status === 'not_applicable') { calibration = 'Không áp dụng'; calibrationState = 'na'; }
    else if (d.calibration_status === 'expired' || (due && due < endDay)) { calibration = `Hết hạn${due ? ` (${formatDateVi(due)})` : ''}`; calibrationState = 'expired'; }
    else if (d.calibration_status === 'current') {
      calibration = `Còn hạn${due ? ` (đến ${formatDateVi(due)})` : ''}`;
      const soon = new Date(Date.parse(`${endDay}T00:00:00Z`) + CALIBRATION_SOON_DAYS * 86400000).toISOString().slice(0, 10);
      calibrationState = due && due <= soon ? 'soon' : 'ok';
    }
    return { d, active, activeFrom, activeTo, gaps, missingHours: round(missingMs / HOUR_MS, 1), activeHours: active ? (activeTo - activeFrom) / HOUR_MS : 0,
      lastEnd, revoked, offline, status, drift, firmware: h.firmware_version || '', calibration, calibrationState, health: h };
  });

  const latestFirmware = devices.map((x) => x.firmware).filter(Boolean).sort(compareVersion).pop() || null;
  const notAcceptedOf = (x) => (x.d.packets_received === null || x.d.packets_received === undefined ? null
    : Math.max(0, Number(x.d.packets_received) - Number(x.d.packets_accepted || 0)));
  /** Lý do cụ thể của từng thiết bị (dùng cho câu trả lời; không tự suy ra ngoài các mốc đã nêu ở phương pháp). */
  const issuesOf = (x) => {
    const list = [];
    if (x.revoked) list.push(`Đã thu hồi ngày ${formatDateVi(new Date(ms(x.d.revoked_at) + VN_OFFSET_MS).toISOString().slice(0, 10))}`);
    if (x.status === 'Lỗi cảm biến') list.push('Báo cáo sức khỏe báo lỗi cảm biến');
    if (x.status === 'Mất kết nối') list.push('Không có dữ liệu 24 giờ cuối kỳ');
    if (!x.revoked && x.drift !== null && Math.abs(x.drift) > DRIFT_WARNING_SECONDS) list.push(`Lệch giờ ${x.drift} giây (ngưỡng ${DRIFT_WARNING_SECONDS} giây)`);
    else if (!x.revoked && x.health.sensor_status === 'warning') list.push('Cảm biến báo cảnh báo');
    if (!x.revoked && x.calibrationState === 'expired') list.push(x.calibration.replace(/^Hết hạn/, 'hiệu chuẩn hết hạn'));
    const na = notAcceptedOf(x);
    if (na) list.push(`${na} gói chưa chấp nhận`);
    if (!x.revoked && latestFirmware && x.firmware && compareVersion(x.firmware, latestFirmware) < 0) list.push(`firmware cũ (${x.firmware})`);
    const text = list.join('; ');
    return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : '';
  };
  const deviceRows = devices.map((x) => ({
    device: x.d.device_reference, point: x.d.point_name || x.d.point_reference, facility: x.d.facility_name || '', status: x.status, firmware: x.firmware,
    driftSeconds: x.drift, lastData: x.lastEnd ? localDateTime(new Date(x.lastEnd).toISOString()) : '', missingHours: x.missingHours,
    received: x.d.packets_received ?? null, accepted: x.d.packets_accepted ?? null, notAccepted: notAcceptedOf(x), calibration: x.calibration, issues: issuesOf(x)
  }));
  const gapRows = devices.flatMap((x) => x.gaps.map(([s, e]) => ({
    device: x.d.device_reference, point: x.d.point_name || x.d.point_reference, from: localDateTime(new Date(s).toISOString()), to: localDateTime(new Date(e).toISOString()),
    hours: round((e - s) / HOUR_MS, 1), affected: `${x.d.measurement_type === 'electricity' || /kwh|mwh/i.test(x.d.canonical_unit || '') ? 'Điện năng' : 'Số đo'} đo tại ${x.d.point_name || x.d.point_reference} — thiếu số đo, không coi là 0`
  })));

  // Đối soát đồng hồ tổng – nhánh (bản đối soát của hệ thống, kỳ giao với kỳ báo cáo).
  const recons = (source.reconciliations || []);
  const reconRows = recons.map((r) => ({
    facility: r.facility_name || '', parent: r.parent_point, unit: r.unit || '', parentQty: Number(r.parent_quantity), childQty: Number(r.child_quantity),
    diffQty: Number(r.difference_quantity), diffPct: round(Number(r.difference_percent), 2), tolerancePct: round(Number(r.tolerance_percent), 2), status: RECON_LABELS[r.status] || r.status
  }));

  // Đồng hồ tổng điện năng so với hóa đơn, theo tháng.
  const toKwh = (qty, unit) => (/^mwh$/i.test(unit || '') ? qty * 1000 : qty);
  const mains = devices.filter((x) => !x.d.is_child && /^(k|m)wh$/i.test(x.d.canonical_unit || ''));
  const facilityNames = new Set(mains.map((x) => String(x.d.facility_name || '').trim().toLowerCase()));
  const monthWindow = (m) => { const w = periodWindow(m); return [ms(w.start), ms(w.end)]; };
  const invoiceRows = win.months.map((m) => {
    const [ms0, ms1] = monthWindow(m);
    const meter = mains.reduce((a, x) => a + (x.d.monthly && x.d.monthly[m] !== undefined ? toKwh(Number(x.d.monthly[m]), x.d.canonical_unit) : 0), 0);
    const hasMeter = mains.some((x) => x.d.monthly && x.d.monthly[m] !== undefined);
    const invoices = (source.invoices || []).filter((i) => i.billing_period === m && facilityNames.has(String(i.facility_name || '').trim().toLowerCase()));
    const invoice = invoices.reduce((a, i) => a + Number(i.kwh), 0);
    const missing = mains.reduce((a, x) => a + x.gaps.reduce((b, [s, e]) => b + Math.max(0, Math.min(e, ms1) - Math.max(s, ms0)), 0), 0) / HOUR_MS;
    const diffPct = hasMeter && invoices.length && invoice > 0 ? round(((meter - invoice) / invoice) * 100, 2) : null;
    let status = 'Chưa đủ dữ liệu';
    if (diffPct !== null) status = missing > 0 ? 'Đồng hồ thiếu dữ liệu' : (Math.abs(diffPct) <= INVOICE_TOLERANCE_PCT ? 'Khớp' : `Lệch quá ${INVOICE_TOLERANCE_PCT}%`);
    return { month: `${m.slice(5)}/${m.slice(0, 4)}`, meterKwh: hasMeter ? round(meter, 1) : null, invoiceKwh: invoices.length ? round(invoice, 1) : null, diffPct,
      missingHours: round(missing, 1), status };
  }).filter((r) => r.meterKwh !== null || r.invoiceKwh !== null);

  // Cập nhật firmware / cấu hình.
  const refs = new Set(devices.map((x) => x.d.device_reference));
  const updateRows = (source.updates || []).filter((u) => refs.has(u.device_reference)).slice()
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .map((u) => ({ device: u.device_reference, kind: KIND_LABELS[u.update_kind] || u.update_kind, target: u.target_version, stage: STAGE_LABELS[u.rollout_stage] || u.rollout_stage,
      date: formatDateVi(String(u.created_at).slice(0, 10)), reason: u.reason || '' }));

  const problem = devices.filter((x) => !x.revoked && x.status !== 'Hoạt động');
  const totalMissing = round(devices.reduce((a, x) => a + x.missingHours, 0), 1);
  const activeHours = devices.reduce((a, x) => a + x.activeHours, 0);
  const coverage = activeHours > 0 ? round((1 - totalMissing / activeHours) * 100, 1) : null;
  const worstRecon = reconRows.slice().sort((a, b) => Math.abs(b.diffPct) - Math.abs(a.diffPct))[0] || null;
  const worstInvoice = invoiceRows.filter((r) => r.diffPct !== null).sort((a, b) => Math.abs(b.diffPct) - Math.abs(a.diffPct))[0] || null;

  const gaps = [
    ...devices.filter((x) => x.status === 'Lỗi cảm biến').map((x) => ({ group: `Lỗi cảm biến: ${x.d.device_reference}`, status: 'Lỗi', risk: 'Cao',
      action: `Kiểm tra và thay cảm biến của ${x.d.device_reference}`, deadline: null })),
    ...devices.filter((x) => x.status === 'Mất kết nối').map((x) => ({ group: `Mất kết nối: ${x.d.device_reference}`, status: 'Không có dữ liệu 24 giờ cuối kỳ', risk: 'Cao',
      action: `Kiểm tra nguồn điện và kết nối của ${x.d.device_reference}`, deadline: null })),
    ...reconRows.filter((r) => r.status === 'Vượt ngưỡng').map((r) => ({ group: `Đồng hồ tổng – nhánh vượt ngưỡng: ${r.parent}`, status: 'Vượt ngưỡng', risk: 'Cao',
      action: `Rà soát các tải chưa có đồng hồ nhánh dưới ${r.parent}`, deadline: null })),
    ...invoiceRows.filter((r) => r.status.startsWith('Lệch')).map((r) => ({ group: `Đồng hồ lệch hóa đơn: ${r.month}`, status: r.status, risk: 'Cao',
      action: `Kiểm tra đồng hồ tổng và hóa đơn điện tháng ${r.month}`, deadline: null })),
    ...devices.filter((x) => x.status !== 'Mất kết nối' && x.missingHours >= 24).map((x) => ({ group: `Mất dữ liệu đo: ${x.d.device_reference}`, status: 'Thiếu số đo', risk: 'Trung bình',
      action: `Tìm nguyên nhân mất dữ liệu của ${x.d.device_reference} và ghi số đọc bù có chứng từ`, deadline: null })),
    ...devices.filter((x) => x.status === 'Cảnh báo').map((x) => ({ group: `Cảnh báo thiết bị: ${x.d.device_reference}`, status: x.drift !== null && Math.abs(x.drift) > DRIFT_WARNING_SECONDS ? 'Lệch giờ' : 'Cảnh báo cảm biến', risk: 'Trung bình',
      action: x.drift !== null && Math.abs(x.drift) > DRIFT_WARNING_SECONDS ? `Đồng bộ lại thời gian của ${x.d.device_reference}` : `Kiểm tra cảm biến của ${x.d.device_reference}`, deadline: null })),
    ...devices.filter((x) => !x.revoked && x.calibrationState === 'expired').map((x) => ({ group: `Hết hạn hiệu chuẩn: ${x.d.device_reference}`, status: 'Hết hạn', risk: 'Trung bình',
      action: `Hiệu chuẩn lại ${x.d.device_reference}`, deadline: null })),
    ...devices.filter((x) => Number(x.d.packets_received) > Number(x.d.packets_accepted)).map((x) => ({ group: `Gói dữ liệu chưa chấp nhận: ${x.d.device_reference}`, status: 'Chưa vào số liệu', risk: 'Trung bình',
      action: `Xử lý các gói dữ liệu đã nhận nhưng chưa chấp nhận của ${x.d.device_reference}`, deadline: null })),
    ...invoiceRows.filter((r) => r.status === 'Đồng hồ thiếu dữ liệu').map((r) => ({ group: `Chưa đối chiếu được với hóa đơn: ${r.month}`, status: 'Đồng hồ thiếu dữ liệu', risk: 'Trung bình',
      action: `Bổ sung dữ liệu đồng hồ tổng tháng ${r.month} rồi đối chiếu lại với hóa đơn`, deadline: null })),
    ...reconRows.filter((r) => r.status === 'Thiếu dữ liệu').map((r) => ({ group: `Thiếu dữ liệu đối soát: ${r.parent}`, status: 'Thiếu dữ liệu', risk: 'Trung bình',
      action: `Bổ sung dữ liệu đồng hồ nhánh dưới ${r.parent}`, deadline: null })),
    ...devices.filter((x) => x.status !== 'Mất kết nối' && x.missingHours > 0 && x.missingHours < 24).map((x) => ({ group: `Mất dữ liệu đo: ${x.d.device_reference}`, status: 'Thiếu số đo', risk: 'Thấp',
      action: `Tìm nguyên nhân mất dữ liệu của ${x.d.device_reference} và ghi số đọc bù có chứng từ`, deadline: null })),
    ...devices.filter((x) => !x.revoked && x.calibrationState === 'soon').map((x) => ({ group: `Sắp đến hạn hiệu chuẩn: ${x.d.device_reference}`, status: x.calibration, risk: 'Thấp',
      action: `Lên lịch hiệu chuẩn ${x.d.device_reference}`, deadline: null })),
    ...devices.filter((x) => !x.revoked && latestFirmware && x.firmware && compareVersion(x.firmware, latestFirmware) < 0).map((x) => ({ group: `Firmware cũ: ${x.d.device_reference}`, status: `Đang dùng ${x.firmware}`, risk: 'Thấp',
      action: `Hoàn tất cập nhật firmware ${latestFirmware} cho ${x.d.device_reference}`, deadline: null })),
    ...(source.dataGaps || []).map(gapFromRow)
  ].map((g, i) => ({ g, i })).sort((a, b) => ((RISK_ORDER[a.g.risk] ?? 3) - (RISK_ORDER[b.g.risk] ?? 3)) || a.i - b.i).map(({ g }) => g);
  const quality = qualityFrom({
    dqlRows: source.dqlRows || [],
    // Thiết bị đo không có chứng từ đính kèm: để trống; thời gian có dữ liệu đã có ở KPI-04.
    evidencePct: null,
    verifiedPct: devices.length ? (devices.filter((x) => x.calibrationState === 'ok' || x.calibrationState === 'soon').length / devices.length) * 100 : null,
    gaps
  });

  const kpis = [
    kpi('KPI-01', 'Thiết bị đang có vấn đề', problem.length, 'thiết bị', { status: problem.some((x) => ['Mất kết nối', 'Lỗi cảm biến'].includes(x.status)) ? 'risk' : (problem.length ? 'watch' : 'ok') }),
    kpi('KPI-02', 'Thiết bị đã đăng ký', devices.length, 'thiết bị'),
    kpi('KPI-03', 'Giờ mất dữ liệu đo', totalMissing, 'giờ', { status: totalMissing >= 24 ? 'risk' : (totalMissing > 0 ? 'watch' : 'ok') }),
    kpi('KPI-04', 'Thời gian có dữ liệu', coverage, '% thời gian thiết bị còn hiệu lực', { status: coverage === null ? 'missing' : (coverage >= 99 ? 'ok' : 'watch'), higherIsWorse: false }),
    kpi('KPI-05', 'Lệch đồng hồ tổng – nhánh', worstRecon ? worstRecon.diffPct : null, '%', {
      status: !worstRecon ? 'missing' : (reconRows.some((r) => r.status === 'Vượt ngưỡng') ? 'risk' : (reconRows.some((r) => r.status === 'Thiếu dữ liệu') ? 'watch' : 'ok')), digits: 2 }),
    kpi('KPI-06', 'Lệch đồng hồ so với hóa đơn', worstInvoice ? worstInvoice.diffPct : null, '%', {
      status: !worstInvoice ? 'missing' : (worstInvoice.status.startsWith('Lệch') ? 'risk' : (worstInvoice.status === 'Khớp' ? 'ok' : 'watch')), digits: 2 })
  ];

  const sheets = [
    sheet('THIETBI', 'Tình trạng thiết bị', 'Mỗi thiết bị WeaveNode: tình trạng, firmware, lệch giờ, lần có dữ liệu cuối, giờ mất dữ liệu, gói đã nhận / đã chấp nhận, hiệu chuẩn.', 'Biết thiết bị nào đang có vấn đề.', [
      { key: 'device', header: 'Thiết bị' }, { key: 'point', header: 'Điểm đo' }, { key: 'facility', header: 'Cơ sở' }, { key: 'status', header: 'Tình trạng' },
      { key: 'firmware', header: 'Firmware' }, { key: 'driftSeconds', header: 'Lệch giờ (giây)', numFmt: '0.0' }, { key: 'lastData', header: 'Dữ liệu cuối' },
      { key: 'missingHours', header: 'Giờ mất dữ liệu', numFmt: '#,##0.0' }, { key: 'received', header: 'Gói đã nhận', numFmt: '#,##0' },
      { key: 'accepted', header: 'Gói đã chấp nhận', numFmt: '#,##0' }, { key: 'notAccepted', header: 'Gói chưa chấp nhận', numFmt: '#,##0' },
      { key: 'calibration', header: 'Hiệu chuẩn' }, { key: 'issues', header: 'Lý do' }
    ], deviceRows),
    sheet('MATDL', 'Mất dữ liệu đo', 'Các khoảng thời gian trong kỳ không có gói dữ liệu nào (giờ Việt Nam).', 'Biết mất dữ liệu lúc nào và ảnh hưởng số liệu nào.', [
      { key: 'device', header: 'Thiết bị' }, { key: 'point', header: 'Điểm đo' }, { key: 'from', header: 'Từ' }, { key: 'to', header: 'Đến' },
      { key: 'hours', header: 'Số giờ', numFmt: '#,##0.0' }, { key: 'affected', header: 'Ảnh hưởng' }
    ], gapRows),
    sheet('DOISOAT', 'Đối soát đồng hồ', 'Đồng hồ tổng so với tổng các đồng hồ nhánh, theo bản đối soát của hệ thống.', 'Biết các đồng hồ nhánh có phủ hết đồng hồ tổng không.', [
      { key: 'facility', header: 'Cơ sở' }, { key: 'parent', header: 'Điểm đo đồng hồ tổng' }, { key: 'unit', header: 'Đơn vị' },
      { key: 'parentQty', header: 'Chỉ số đồng hồ tổng', numFmt: '#,##0.##' }, { key: 'childQty', header: 'Tổng đồng hồ nhánh', numFmt: '#,##0.##' },
      { key: 'diffQty', header: 'Chênh lệch', numFmt: '#,##0.##' }, { key: 'diffPct', header: '% lệch', numFmt: '0.00' },
      { key: 'tolerancePct', header: 'Ngưỡng cho phép (%)', numFmt: '0.00' }, { key: 'status', header: 'Kết quả' }
    ], reconRows),
    sheet('HOADON', 'Đồng hồ và hóa đơn', `Điện năng đồng hồ tổng so với hóa đơn điện cùng tháng; lệch trong ${INVOICE_TOLERANCE_PCT}% là khớp.`, 'Biết số đo có khớp hóa đơn không.', [
      { key: 'month', header: 'Tháng' }, { key: 'meterKwh', header: 'Đồng hồ tổng (kWh)', numFmt: '#,##0.#' }, { key: 'invoiceKwh', header: 'Hóa đơn (kWh)', numFmt: '#,##0.#' },
      { key: 'diffPct', header: '% lệch', numFmt: '0.00' }, { key: 'missingHours', header: 'Giờ đồng hồ thiếu dữ liệu', numFmt: '#,##0.0' }, { key: 'status', header: 'Kết quả' }
    ], invoiceRows),
    sheet('FIRMWARE', 'Cập nhật firmware', 'Bản cập nhật firmware và cấu hình đã tạo cho thiết bị trong phạm vi báo cáo.', 'Biết thiết bị nào đã / chưa cập nhật.', [
      { key: 'device', header: 'Thiết bị' }, { key: 'kind', header: 'Loại' }, { key: 'target', header: 'Phiên bản' }, { key: 'stage', header: 'Giai đoạn' },
      { key: 'date', header: 'Ngày' }, { key: 'reason', header: 'Lý do' }
    ], updateRows),
    gapSheet(gaps),
    methodSheet(definition, [
      { item: 'Kỳ', value: `${win.label} (giờ Việt Nam)` },
      { item: 'Mất kết nối', value: 'Không có gói dữ liệu nào trong 24 giờ cuối kỳ.' },
      { item: 'Cảnh báo', value: `Báo cáo sức khỏe ở mức cảnh báo hoặc lệch giờ trên ${DRIFT_WARNING_SECONDS} giây.` },
      { item: 'Đồng hồ và hóa đơn', value: `Khớp khi lệch trong ${INVOICE_TOLERANCE_PCT}%; tháng đồng hồ thiếu dữ liệu thì không kết luận.` },
      ...(params.facilityReference ? [{ item: 'Cơ sở', value: params.facilityReference }] : []),
      ...(params.deviceReference ? [{ item: 'Thiết bị', value: params.deviceReference }] : [])
    ])
  ];

  const facilities = [...new Set(devices.map((x) => x.d.facility_name).filter(Boolean))];
  return {
    meta: {
      code: 'BC-15', title: definition.title, companyName: source.company?.name || '',
      subjectLabel: `${facilities.length === 1 ? facilities[0] : `${facilities.length} cơ sở`} · ${devices.length} thiết bị`,
      periodLabel: win.label, previousPeriodLabel: null, isSample: Boolean(source.isSample)
    },
    kpis,
    sheets,
    quality,
    rules: { missing: 'Giờ mất dữ liệu không bao giờ được coi là tiêu thụ bằng 0.', offline: 'Mất kết nối = không có gói dữ liệu trong 24 giờ cuối kỳ.' },
    context: { references: definition.references, scopeNotes: definition.scopeNotes, never: definition.never },
    glossary: [...GLOSSARY, { term: 'Đồng hồ tổng', meaning: 'Đồng hồ đo toàn bộ điện năng của cơ sở hoặc khu vực, phía trên các đồng hồ nhánh.' }],
    special: {
      timeline: devices.map((x) => ({ label: x.d.device_reference, status: x.status, active: x.active ? [frac(x.activeFrom), frac(x.activeTo)] : [0, 0], gaps: x.gaps.map(([s, e]) => [frac(s), frac(e)]) })),
      gapsTop: gapRows.slice().sort((a, b) => b.hours - a.hours).slice(0, 8).map(({ affected, ...r }) => r)
    }
  };
}

module.exports = { build, gate, periodWindow };
