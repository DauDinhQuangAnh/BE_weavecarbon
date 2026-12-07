/**
 * Bộ đánh giá "sample" — không gọi AI. Sinh câu trả lời theo quy tắc cố định từ gói số liệu.
 * Dùng khi tạo file demo, khi chạy test, và khi bật AI_REPORTS_SAMPLE_PROVIDER=sample cho dữ liệu mẫu.
 */

function fmt(value, digits = 1) {
  if (value === null || value === undefined) return '—';
  return Number(value).toLocaleString('vi-VN', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function direction(pct) {
  if (pct === null || pct === undefined) return null;
  return pct >= 0 ? `tăng ${fmt(pct)}%` : `giảm ${fmt(Math.abs(pct))}%`;
}

/** Chứng từ hoặc phần đã xác nhận dưới mức này thì độ tin cậy không được là "Cao". */
const WEAK_PROOF_PCT = 50;

function confidenceFrom(quality) {
  const p = quality?.l3PlusPct;
  if (p === null || p === undefined) return 'low';
  const base = p >= 80 ? 'high' : (p >= 60 ? 'medium' : 'low');
  const weak = (v) => v !== null && v !== undefined && v < WEAK_PROOF_PCT;
  return base === 'high' && (weak(quality.evidencePct) || weak(quality.verifiedPct)) ? 'medium' : base;
}

function answer(questionId, conclusion, evidence, actions, status, confidence) {
  return { question_id: questionId, conclusion, evidence, actions, status, confidence };
}

function qualityAnswer(id, pack) {
  const q = pack.quality;
  const parts = [];
  if (q.l3PlusPct !== null) parts.push(`${fmt(q.l3PlusPct)}% dữ liệu đạt mức L3 trở lên`);
  if (q.evidencePct !== null) parts.push(`${fmt(q.evidencePct)}% số liệu có chứng từ`);
  if (q.verifiedPct !== null) parts.push(`${fmt(q.verifiedPct)}% đã xác nhận`);
  const weakProof = (q.evidencePct !== null && q.evidencePct < WEAK_PROOF_PCT) || (q.verifiedPct !== null && q.verifiedPct < WEAK_PROOF_PCT);
  const status = q.l3PlusPct === null ? 'missing' : (q.l3PlusPct >= 80 && !weakProof ? 'ok' : 'watch');
  const level = status === 'ok' ? 'khá' : 'vừa phải';
  const conclusion = parts.length ? `Tin được ở mức ${level}: ${parts.join(', ')}.` : 'Chưa có đánh giá chất lượng dữ liệu cho phần này.';
  // Chứng từ hoặc phần đã xác nhận dưới 50%: không "Ổn"; độ tin cậy đã được confidenceFrom giới hạn.
  const confidence = confidenceFrom(q);
  const gap = q.gaps[0];
  return answer(id, conclusion, [{ text: `Còn ${q.gaps.length} khoảng trống dữ liệu`, ref: 'QUALITY' }],
    gap ? [`${gap.action} (${gap.group})`] : [], status, confidence);
}

/** Mã dòng GAP-n của một khoảng trống trong sheet "Khoảng trống dữ liệu" (cùng thứ tự với quality.gaps). */
function gapRef(pack, gap) {
  const rows = table(pack, 'GAP');
  const row = rows.find((r) => r.group === gap.group && r.action === gap.action) || rows[pack.quality.gaps.indexOf(gap)];
  return row ? row.ref : 'QUALITY';
}

const RISK_ORDER = { Cao: 0, 'Trung bình': 1, Thấp: 2 };

function actionAnswer(id, pack, extra = []) {
  const gaps = [...pack.quality.gaps].sort((a, b) => (RISK_ORDER[a.risk] ?? 3) - (RISK_ORDER[b.risk] ?? 3));
  const seen = new Set();
  const picked = [...extra.map((text) => ({ text, gap: null })), ...gaps.map((g) => ({ text: `${g.action} — ${g.group}`, gap: g }))]
    .filter((a) => { const key = a.text.split(' — ')[0]; if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, 2);
  const actions = picked.map((a) => a.text);
  const top = gaps[0]?.risk;
  const conclusion = !actions.length ? 'Không có việc gấp; tiếp tục cập nhật dữ liệu đúng hạn.'
    : (top === 'Cao' ? 'Ưu tiên xử lý khoảng trống dữ liệu có ảnh hưởng cao trước.'
      : `Chưa có khoảng trống mức cao; nên xử lý trước các khoảng trống mức ${String(top || 'thấp').toLowerCase()}.`);
  // Dẫn thẳng mã GAP-n của từng việc được chọn (không chỉ "QUALITY").
  const evidence = picked.filter((a) => a.gap).map((a) => ({ text: `${a.gap.group}: mức ${String(a.gap.risk).toLowerCase()}`, ref: gapRef(pack, a.gap) }));
  return answer(id, conclusion,
    evidence.length ? evidence : [{ text: 'Danh sách khoảng trống dữ liệu', ref: 'QUALITY' }], actions, actions.length ? 'watch' : 'ok', confidenceFrom(pack.quality));
}

const table = (pack, key) => pack.tables.find((t) => t.key === key)?.rows || [];
const kpi = (pack, id) => pack.kpis.find((k) => k.id === id);

function bc01(pack) {
  const total = kpi(pack, 'KPI-01');
  const sources = table(pack, 'NGUON');
  const top = sources[0];
  const mover = [...sources].filter((s) => s.changePct !== null).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))[0];
  const intensity = table(pack, 'CUONGDO').find((r) => r.item === 'Cường độ phát thải');
  const anomalies = table(pack, 'BATTHUONG');
  const facility = table(pack, 'COSO')[0];
  const change = direction(total.changePct);
  const answers = [
    answer('BC01-Q1', change ? `Kỳ này phát thải ${fmt(total.value)} tCO₂e, ${change} so với kỳ trước.` : `Kỳ này phát thải ${fmt(total.value)} tCO₂e; chưa có kỳ trước để so sánh.`,
      [{ text: `Tổng phát thải ${fmt(total.value)} tCO₂e`, ref: 'KPI-01' }], [], total.status, 'high'),
    answer('BC01-Q2', top ? `${top.source} lớn nhất, chiếm ${fmt(top.sharePct)}% tổng phát thải.` : 'Chưa có nguồn phát thải trong kỳ.',
      [top && { text: `${top.source}: ${fmt(top.tco2e)} tCO₂e`, ref: top.ref }, mover && { text: `${mover.source} ${direction(mover.changePct)}`, ref: mover.ref }].filter(Boolean),
      mover ? [`Rà soát nguyên nhân thay đổi của ${mover.source}`] : [], mover && Math.abs(mover.changePct) > 15 ? 'watch' : 'ok', 'high'),
    intensity && intensity.current !== null && intensity.changePct !== null
      ? answer('BC01-Q3', intensity.changePct > 0 ? `Cường độ phát thải ${direction(intensity.changePct)}, nên phần tăng không chỉ do sản lượng.` : `Cường độ phát thải ${direction(intensity.changePct)}, hiệu quả năng lượng đang tốt lên.`,
        [{ text: `Cường độ ${fmt(intensity.current, 4)} kgCO₂e/sản phẩm`, ref: intensity.ref }],
        intensity.changePct > 0 ? ['Kiểm tra lịch vận hành và hiệu suất thiết bị tiêu thụ điện lớn'] : [], intensity.changePct > 5 ? 'watch' : 'ok', 'medium')
      : answer('BC01-Q3', 'Chưa đủ dữ liệu sản lượng để tách ảnh hưởng của sản lượng và hiệu quả năng lượng.', [{ text: 'Thiếu số liệu sản lượng', ref: 'QUALITY' }], ['Nhập sản lượng theo tháng'], 'missing', 'low'),
    answer('BC01-Q4', anomalies.length ? `Có ${anomalies.length} điểm cần kiểm tra lại, nhiều nhất ở ${anomalies[0].item}.` : 'Không thấy điểm bất thường trong kỳ.',
      anomalies.slice(0, 2).map((a) => ({ text: `${a.item}: ${a.kind}`, ref: a.ref })),
      anomalies.length ? [`Đối chiếu số liệu ${anomalies[0].item} với chứng từ gốc`] : [], anomalies.length ? 'watch' : 'ok', 'medium'),
    answer('BC01-Q5', facility ? `${facility.facility} có phát thải lớn nhất kỳ này (${fmt(facility.tco2e)} tCO₂e).` : 'Chưa có dữ liệu theo cơ sở.',
      facility ? [{ text: `${facility.facility}: ${fmt(facility.tco2e)} tCO₂e`, ref: facility.ref }] : [], [], 'watch', 'medium'),
    qualityAnswer('BC01-Q6', pack),
    actionAnswer('BC01-Q7', pack, anomalies.length ? [`Kiểm tra số liệu ${anomalies[0].item}`] : [])
  ];
  return answers;
}

function bc02(pack) {
  const total = kpi(pack, 'KPI-01');
  const okGroups = kpi(pack, 'KPI-04');
  const checklist = table(pack, 'MAU06');
  const notOk = checklist.filter((c) => c.status !== 'Đủ');
  const allFactors = table(pack, 'HESO');
  const factors = allFactors.filter((f) => f.factorType !== 'Công bố chính thức');
  const planRows = table(pack, 'KEHOACH');
  const planItem = checklist.find((c) => /kế hoạch đo lường/i.test(c.item));
  const hasPlan = planRows.length > 0 && (!planItem || planItem.status === 'Đủ');
  const notInPlan = planRows.filter((p) => p.inPlan !== 'Có');
  const change = direction(total.changePct);
  const hasTotal = total.value !== null && total.value !== undefined;

  const q1 = hasTotal
    ? answer('BC02-Q1', `Tổng phát thải năm ${fmt(total.value)} tCO₂e; ${fmt(okGroups.value, 0)} nhóm nội dung Mẫu 06 đã đủ.`,
      [{ text: `Tổng ${fmt(total.value)} tCO₂e`, ref: 'KPI-01' }, { text: `${fmt(okGroups.value, 0)} nhóm đủ`, ref: 'KPI-04' }], [], okGroups.status, 'medium')
    : answer('BC02-Q1', `Chưa có kết quả kiểm kê năm nên chưa có tổng phát thải; ${fmt(okGroups.value, 0)} nhóm nội dung Mẫu 06 đã đủ.`,
      [{ text: 'Chưa có kết quả kiểm kê', ref: 'KPI-01' }, { text: `${fmt(okGroups.value, 0)} nhóm đủ`, ref: 'KPI-04' }],
      ['Lập kiểm kê khí nhà kính cho năm báo cáo'], 'risk', 'medium');

  let q4;
  if (!allFactors.length) {
    q4 = answer('BC02-Q4', 'Chưa có hệ số phát thải nào được ghi nhận cho kỳ kiểm kê này.', [{ text: 'Chưa có hệ số', ref: 'HESO' }],
      ['Chọn hệ số công bố chính thức khi lập kiểm kê'], 'missing', 'low');
  } else {
    q4 = answer('BC02-Q4', factors.length ? `Có ${factors.length} hệ số chưa phải loại công bố chính thức, cần thay trước khi nộp.` : 'Các hệ số đang dùng là loại công bố chính thức.',
      factors.slice(0, 2).map((f) => ({ text: `${f.sourceReference}: ${f.factorType}`, ref: f.ref })), factors.length ? [`Thay hệ số của nguồn ${factors[0].sourceReference}`] : [], factors.length ? 'watch' : 'ok', 'medium');
  }

  const q5 = !hasPlan
    ? answer('BC02-Q5', 'Chưa có kế hoạch đo lường cho kỳ này.', [{ text: planItem ? `${planItem.item}: ${planItem.status}` : 'Chưa có kế hoạch', ref: planItem ? planItem.ref : 'KEHOACH' }],
      ['Lập kế hoạch đo lường cho các nguồn phát thải'], 'risk', 'medium')
    : answer('BC02-Q5', notInPlan.length ? `Kế hoạch đo lường còn thiếu ${notInPlan.length} nguồn phát thải.` : 'Kế hoạch đo lường đã bao phủ mọi nguồn phát thải.',
      notInPlan.slice(0, 3).map((p) => ({ text: `${p.sourceReference} chưa có trong kế hoạch`, ref: p.ref })), notInPlan.length ? ['Bổ sung các nguồn còn thiếu vào kế hoạch đo lường'] : [], notInPlan.length ? 'watch' : 'ok', 'medium');

  const checklistActions = notOk.map((c) => `Hoàn thiện ${c.item.charAt(0).toLowerCase()}${c.item.slice(1)} — Bảng kiểm Mẫu 06`);
  const q7 = actionAnswer('BC02-Q7', pack, checklistActions);
  if (checklistActions.length) q7.conclusion = `Hoàn thiện ${notOk.length} nhóm nội dung Mẫu 06 còn thiếu, bắt đầu từ nhóm đầu bảng kiểm.`;

  return [
    q1,
    answer('BC02-Q2', notOk.length ? `Còn ${notOk.length} nhóm chưa đủ, gồm ${notOk[0].item.toLowerCase()}.` : 'Các nhóm nội dung đều đã có dữ liệu.',
      notOk.slice(0, 3).map((c) => ({ text: `${c.item}: ${c.status}`, ref: c.ref })), notOk.length ? [notOk[0].note] : [], notOk.length ? 'risk' : 'ok', 'medium'),
    change ? answer('BC02-Q3', `So với năm trước, phát thải ${change}; nên ghi rõ nguyên nhân khi nộp.`, [{ text: `Năm trước ${fmt(total.previous)} tCO₂e`, ref: 'KPI-01' }], [], Math.abs(total.changePct) > 5 ? 'watch' : 'ok', 'medium')
      : answer('BC02-Q3', 'Chưa có dữ liệu năm trước để so sánh.', [{ text: 'Thiếu kiểm kê năm trước', ref: 'KPI-01' }], [], 'missing', 'low'),
    q4,
    q5,
    qualityAnswer('BC02-Q6', pack),
    q7
  ];
}

function bc03(pack) {
  const gross = kpi(pack, 'KPI-01');
  const s1 = kpi(pack, 'KPI-02');
  const s2 = kpi(pack, 'KPI-03');
  const s3 = kpi(pack, 'KPI-05');
  const base = kpi(pack, 'KPI-06');
  const scopes = [s1, s2, s3].filter((k) => k && k.value !== null && k.value !== undefined);
  const largest = scopes.reduce((a, b) => (b.value > a.value ? b : a), scopes[0]);
  const change = direction(gross.changePct);
  const q1 = answer('BC03-Q1',
    `Scope 1 + 2 năm nay ${fmt(gross.value)} tCO₂e${change ? ` (${change})` : ''}; ${largest.label} lớn nhất: ${fmt(largest.value)} tCO₂e.`,
    [{ text: `Scope 1 + 2: ${fmt(gross.value)} tCO₂e`, ref: 'KPI-01' }, { text: `${largest.label}: ${fmt(largest.value)} tCO₂e`, ref: largest.id }],
    [], gross.status, 'medium');

  const baseRows = table(pack, 'NAMCOSO');
  const recalc = baseRows.find((r) => r.item === 'Cần xem xét tính lại năm cơ sở');
  const needsRecalc = /^Có/.test(recalc?.note || '');
  const q2 = base.value === null || base.value === undefined
    ? answer('BC03-Q2', 'Chưa có số liệu năm cơ sở nên chưa so sánh được.', [{ text: 'Thiếu năm cơ sở', ref: 'KPI-06' }], ['Chọn năm cơ sở và ghi phát thải năm cơ sở trong bản kiểm kê'], 'missing', 'low')
    : answer('BC03-Q2',
      `Scope 1 + 2 ${direction(base.value)} so với năm cơ sở; ${needsRecalc ? 'có thay đổi cấu trúc nên cần xem xét tính lại năm cơ sở' : 'chưa ghi nhận thay đổi cấu trúc hay phương pháp'}.`,
      [{ text: `Thay đổi ${fmt(base.value)}%`, ref: 'KPI-06' }, ...(recalc ? [{ text: recalc.note, ref: recalc.ref }] : [])],
      needsRecalc ? ['Đánh giá ảnh hưởng của thay đổi cấu trúc so với ngưỡng tính lại năm cơ sở'] : [], needsRecalc ? 'watch' : base.status, 'medium');

  const [loc, mkt] = table(pack, 'SCOPE2');
  const q3 = !mkt || mkt.tco2e === null || mkt.tco2e === undefined
    ? answer('BC03-Q3', 'Mới có Scope 2 theo lưới điện; cách tính theo hợp đồng mua điện chưa áp dụng.', [{ text: `Theo lưới điện ${fmt(loc?.tco2e)} tCO₂e`, ref: loc?.ref || 'SCOPE2' }],
      ['Ghi nhận hợp đồng mua điện hoặc chứng chỉ điện tái tạo nếu có'], 'watch', 'medium')
    : answer('BC03-Q3',
      `Theo hợp đồng ${fmt(mkt.tco2e)} tCO₂e, ${mkt.diffTco2e < 0 ? 'thấp' : 'cao'} hơn theo lưới điện ${fmt(Math.abs(mkt.diffTco2e))} tCO₂e do dùng hệ số theo hợp đồng / chứng chỉ điện.`,
      [{ text: `Theo lưới điện ${fmt(loc.tco2e)} tCO₂e`, ref: loc.ref }, { text: `Theo hợp đồng ${fmt(mkt.tco2e)} tCO₂e`, ref: mkt.ref }], [], 'ok', 'medium');

  const s3rows = table(pack, 'SCOPE3');
  const counted = s3rows.filter((r) => r.decision === 'Đã tính');
  const excluded = s3rows.filter((r) => r.decision === 'Loại trừ');
  // Chỉ lấy ước tính của nguồn loại trừ thuộc chính các hạng mục Scope 3 bị loại trừ (không lẫn nguồn Scope 1).
  const estimates = excluded.map((e) => s3rows.find((r) => r.decision === 'Nguồn loại trừ' && r.category.startsWith(e.category)
    && r.impactPct !== null && r.impactPct !== undefined)).filter(Boolean);
  const threshold = baseRows.find((r) => r.item === 'Ngưỡng tính lại năm cơ sở')?.value;
  const significant = estimates.some((r) => threshold !== null && threshold !== undefined && r.impactPct >= threshold);
  let verdict = '';
  if (excluded.length) {
    if (estimates.length < excluded.length) verdict = ', chưa có ước tính ảnh hưởng để đánh giá';
    else if (threshold === null || threshold === undefined) verdict = ', chưa có ngưỡng đáng kể để so sánh';
    else verdict = significant ? `, từ ngưỡng ${fmt(threshold)}% trở lên nên đáng kể` : `, dưới ngưỡng ${fmt(threshold)}% nên chưa đáng kể`;
  }
  const exclusionText = excluded.length
    ? `; loại trừ ${excluded.map((e) => {
      const est = estimates.find((r) => r.category.startsWith(e.category));
      return `${e.category.toLowerCase()}${est ? ` (ước tính ${fmt(est.impactPct)}%)` : ''}`;
    }).join(', ')}${verdict}`
    : '; không loại trừ hạng mục nào';
  const q4 = !s3rows.length
    ? answer('BC03-Q4', 'Bản kiểm kê không gồm Scope 3.', [{ text: 'Không có hạng mục Scope 3', ref: 'KPI-05' }], ['Sàng lọc các hạng mục Scope 3 lớn nhất (nguyên liệu mua vào, vận chuyển)'], 'missing', 'low')
    : answer('BC03-Q4',
      `Đã tính ${counted.length} hạng mục Scope 3${exclusionText}.`,
      [...counted.map((r) => ({ text: `${r.category}: ${fmt(r.tco2e)} tCO₂e`, ref: r.ref })),
        ...estimates.map((r) => ({ text: `${r.category}: ước tính ${fmt(r.impactPct)}%`, ref: r.ref }))],
      excluded.length ? [`Ước tính lại phần loại trừ: ${excluded[0].category}`] : [], significant || estimates.length < excluded.length ? 'risk' : (excluded.length ? 'watch' : 'ok'), 'medium');

  const high = pack.quality.gaps.filter((g) => g.risk === 'Cao');
  const q5gaps = (high.length ? high : pack.quality.gaps).slice(0, 2);
  const q5 = answer('BC03-Q5',
    q5gaps.length ? `Phần dễ bị hỏi nhất là ${q5gaps.map((g) => g.group.charAt(0).toLowerCase() + g.group.slice(1)).join(' và ')}.` : 'Chưa thấy điểm yếu lớn; vẫn nên chuẩn bị chứng từ gốc cho từng nguồn.',
    [{ text: `Còn ${pack.quality.gaps.length} khoảng trống dữ liệu`, ref: 'QUALITY' }], q5gaps.map((g) => g.action), q5gaps.length ? 'watch' : 'ok', confidenceFrom(pack.quality));

  return [q1, q2, q3, q4, q5, qualityAnswer('BC03-Q6', pack), actionAnswer('BC03-Q7', pack)];
}

function bc04(pack) {
  const portfolio = table(pack, 'DANHMUC');
  const stage = kpi(pack, 'KPI-02');
  if (portfolio.length) {
    const top = portfolio[0];
    return [
      answer('BC04-Q1', `${top.name} phát thải cao nhất: ${fmt(top.perKg, 2)} kgCO₂e mỗi kg sản phẩm.`, [{ text: `${top.sku}: ${fmt(top.perKg, 2)} kgCO₂e/kg`, ref: top.ref }], [], 'watch', 'medium'),
      answer('BC04-Q2', `Nên ưu tiên nhóm ${String(top.category || top.name).toLowerCase()} vì có phát thải trên mỗi kg cao nhất.`, [{ text: `Giai đoạn lớn nhất: ${top.largestStage}`, ref: top.ref }], [`Rà soát nguyên liệu của ${top.name}`], 'watch', 'medium'),
      answer('BC04-Q3', 'Đã tính nguyên liệu, sản xuất, vận chuyển và bao bì; chưa tính giai đoạn sử dụng và thải bỏ.', [{ text: 'Ranh giới tính', ref: 'PP' }], [], 'ok', 'high'),
      answer('BC04-Q4', 'Xem từng sản phẩm ở chế độ một sản phẩm để so với lần tính trước.', [{ text: 'Danh mục sản phẩm', ref: 'DANHMUC' }], [], 'ok', 'medium'),
      answer('BC04-Q5', 'Có thể gửi kèm ghi chú ranh giới và nêu rõ chưa được xác minh độc lập.', [{ text: 'Độ tin cậy trung bình', ref: 'KPI-04' }], ['Ghi rõ ranh giới tính khi gửi buyer'], 'watch', 'medium'),
      qualityAnswer('BC04-Q6', pack),
      actionAnswer('BC04-Q7', pack)
    ];
  }
  const total = kpi(pack, 'KPI-01');
  const confidence = kpi(pack, 'KPI-04');
  const scenario = kpi(pack, 'KPI-05');
  const material = table(pack, 'BOM')[0];
  const compare = table(pack, 'SOSANH').filter((r) => r.item !== 'Tổng' && r.change).sort((a, b) => Math.abs(b.change) - Math.abs(a.change))[0];
  return [
    answer('BC04-Q1', `Mỗi sản phẩm phát thải ${fmt(total.value, 2)} kgCO₂e; ${stage.label.replace('Giai đoạn lớn nhất: ', '').toLowerCase()} chiếm ${fmt(stage.value)}%.`,
      [{ text: `PCF ${fmt(total.value, 2)} kgCO₂e/sp`, ref: 'KPI-01' }, { text: `${fmt(stage.value)}% tổng`, ref: 'KPI-02' }], [], stage.status, 'medium'),
    answer('BC04-Q2', material ? `${material.material} đóng góp nhiều nhất trong nguyên liệu.` + (scenario.value !== null ? ` Kịch bản tính sẵn giảm ${fmt(scenario.value, 2)} kgCO₂e/sp.` : '') : 'Chưa có định mức nguyên liệu.',
      [material && { text: `${material.material}: ${fmt(material.percentage)}% khối lượng`, ref: material.ref }, scenario.value !== null && { text: 'Kịch bản tính sẵn', ref: 'KPI-05' }].filter(Boolean),
      material ? [`Xin báo giá phương án thay thế ${material.material.toLowerCase()}`] : ['Khai báo định mức nguyên liệu'], material ? 'watch' : 'missing', 'medium'),
    answer('BC04-Q3', 'Đã tính nguyên liệu, sản xuất, vận chuyển và bao bì; chưa tính giai đoạn sử dụng và thải bỏ.', [{ text: 'Ranh giới tính', ref: 'PP' }], [], 'ok', 'high'),
    compare ? answer('BC04-Q4', `So với lần trước, thay đổi lớn nhất ở giai đoạn ${compare.item.toLowerCase()} (${direction(compare.changePct)}).`, [{ text: `${compare.item}: ${fmt(compare.change, 2)} kgCO₂e`, ref: compare.ref }], [], 'ok', 'medium')
      : answer('BC04-Q4', 'Chưa có lần tính trước để so sánh.', [{ text: 'Không có phiên bản trước', ref: 'SOSANH' }], [], 'missing', 'low'),
    answer('BC04-Q5', confidence.value !== null && confidence.value >= 70 ? 'Có thể gửi buyer, kèm ghi chú ranh giới và nêu rõ chưa được xác minh độc lập.' : 'Nên bổ sung dữ liệu trước khi gửi buyer vì độ tin cậy còn thấp.',
      [{ text: `Độ tin cậy ${fmt(confidence.value, 0)}%`, ref: 'KPI-04' }], ['Ghi rõ ranh giới tính khi gửi buyer'], confidence.status, 'medium'),
    qualityAnswer('BC04-Q6', pack),
    actionAnswer('BC04-Q7', pack)
  ];
}

function bc05(pack) {
  const total = kpi(pack, 'KPI-01');
  const perUnit = kpi(pack, 'KPI-02');
  const perKg = kpi(pack, 'KPI-03');
  const production = kpi(pack, 'KPI-04');
  const transport = kpi(pack, 'KPI-05');
  const legs = table(pack, 'VANCHUYEN').filter((l) => l.co2eKg !== null && l.co2eKg !== undefined);
  const heaviest = legs.reduce((a, b) => (!a || b.co2eKg > a.co2eKg ? b : a), null);
  const allocation = table(pack, 'PHANBO').find((r) => r.item === 'Cách chia vận chuyển');

  const hasPerKg = perKg.value !== null && perKg.value !== undefined;
  const q1 = answer('BC05-Q1',
    `Lô này phát thải ${fmt(total.value, 2)} tCO₂e, tức ${fmt(perUnit.value, 2)} kgCO₂e mỗi sản phẩm${hasPerKg ? ` và ${fmt(perKg.value, 2)} kgCO₂e mỗi kg hàng` : ''}.`,
    [{ text: `Tổng ${fmt(total.value, 2)} tCO₂e`, ref: 'KPI-01' }, { text: `${fmt(perUnit.value, 2)} kgCO₂e/sản phẩm`, ref: 'KPI-02' },
      ...(hasPerKg ? [{ text: `${fmt(perKg.value, 2)} kgCO₂e/kg hàng`, ref: 'KPI-03' }] : [])], [], 'ok', 'medium');
  const q2 = !heaviest
    ? answer('BC05-Q2', `Sản xuất ${fmt(production.value)} tCO₂e; chưa có chặng vận chuyển nào được ghi cho lô.`, [{ text: 'Chưa có chặng vận chuyển', ref: 'KPI-05' }],
      ['Nhập các chặng vận chuyển của lô'], 'missing', 'low')
    : answer('BC05-Q2',
      `Sản xuất ${fmt(production.value, 2)} tCO₂e, vận chuyển ${fmt(transport.value, 2)} tCO₂e; ${heaviest.mode.toLowerCase()} nặng nhất (${fmt(heaviest.sharePct)}% phần vận chuyển).`,
      [{ text: `Sản xuất ${fmt(production.value, 2)} tCO₂e`, ref: 'KPI-04' }, { text: `Vận chuyển ${fmt(transport.value, 2)} tCO₂e`, ref: 'KPI-05' },
        { text: `${heaviest.mode}: ${fmt(heaviest.co2eKg, 2)} kgCO₂e`, ref: heaviest.ref }], [], 'ok', 'medium');
  const q3 = answer('BC05-Q3',
    `Sản xuất tính theo số lượng × PCF từng sản phẩm; vận chuyển chia ${String(allocation?.value || 'theo số lượng').charAt(0).toLowerCase()}${String(allocation?.value || 'theo số lượng').slice(1)}.`,
    [{ text: allocation ? allocation.value : 'Theo số lượng', ref: allocation?.ref || 'PHANBO' }], [], 'ok', 'medium');
  const q4 = perUnit.previous === null || perUnit.previous === undefined
    ? answer('BC05-Q4', 'Chưa có lô trước cùng sản phẩm để so sánh.', [{ text: 'Không có lô trước', ref: 'KPI-02' }], [], 'missing', 'low')
    : answer('BC05-Q4',
      `Mỗi sản phẩm ${direction(perUnit.changePct)} so với trung bình các lô trước; nên xem lại cơ cấu sản phẩm và các chặng của lô.`,
      [{ text: `Lô này ${fmt(perUnit.value, 2)} kgCO₂e/sp; trung bình các lô trước ${fmt(perUnit.previous, 2)}`, ref: 'KPI-02' },
        ...table(pack, 'SOSANH').slice(1, 3).map((r) => ({ text: `${r.reference}: ${fmt(r.perUnitKg, 2)} kgCO₂e/sp`, ref: r.ref }))],
      [], perUnit.status, 'medium');
  return [q1, q2, q3, q4, qualityAnswer('BC05-Q5', pack), actionAnswer('BC05-Q6', pack)];
}

function bc09(pack) {
  const ready = kpi(pack, 'KPI-01');
  const open = kpi(pack, 'KPI-02');
  const avg = kpi(pack, 'KPI-04');
  const gaps = table(pack, 'GAP');
  const openGaps = gaps.filter((g) => g.status !== 'Đã xác nhận');
  const highRisk = openGaps.filter((g) => g.risk === 'Cao');
  const urgent = openGaps.filter((g) => /Quá hạn|Còn/.test(g.timing));
  const estimated = openGaps.filter((g) => ['Ước tính', 'Tự khai'].includes(g.status));
  return [
    answer('BC09-Q1', `Mức sẵn sàng ${fmt(ready.value)}%, còn ${fmt(open.value, 0)} khoảng trống mở.`,
      [{ text: `Sẵn sàng ${fmt(ready.value)}%`, ref: 'KPI-01' }, { text: `${fmt(open.value, 0)} khoảng trống`, ref: 'KPI-02' }], [], ready.status, confidenceFrom(pack.quality)),
    answer('BC09-Q2', (highRisk[0] || openGaps[0]) ? `${(highRisk[0] || openGaps[0]).group} ảnh hưởng lớn nhất.` : 'Không còn khoảng trống mở.',
      (highRisk.length ? highRisk : openGaps).slice(0, 2).map((g) => ({ text: `${g.group}: mức ${g.risk.toLowerCase()}`, ref: g.ref })),
      (highRisk[0] || openGaps[0]) ? [(highRisk[0] || openGaps[0]).action] : [], highRisk.length ? 'risk' : 'watch', 'medium'),
    answer('BC09-Q3', urgent.length ? `Có ${urgent.length} việc quá hạn hoặc sắp đến hạn.` : 'Không có việc quá hạn hoặc sắp đến hạn.',
      urgent.slice(0, 3).map((g) => ({ text: `${g.group}: ${g.timing}`, ref: g.ref })), urgent.length ? [urgent[0].action] : [], urgent.length ? 'risk' : 'ok', 'high'),
    answer('BC09-Q4', estimated.length ? `${estimated.length} mục đang dùng số ước tính hoặc tự khai.` : 'Không có mục dùng số ước tính hoặc tự khai.',
      estimated.slice(0, 3).map((g) => ({ text: `${g.group}: ${g.status.toLowerCase()}`, ref: g.ref })), estimated.length ? [estimated[0].action] : [], estimated.length ? 'watch' : 'ok', 'medium'),
    avg.changePct !== null
      ? answer('BC09-Q5', `Điểm chất lượng trung bình ${avg.changePct >= 0 ? 'tốt lên' : 'xấu đi'}: ${fmt(avg.value, 2)} so với ${fmt(avg.previous, 2)} lần trước.`, [{ text: `Điểm hiện tại ${fmt(avg.value, 2)}`, ref: 'KPI-04' }], [], avg.changePct >= 0 ? 'ok' : 'watch', 'medium')
      : answer('BC09-Q5', 'Chưa có lần đánh giá trước để so sánh.', [{ text: 'Thiếu lần đánh giá trước', ref: 'KPI-04' }], [], 'missing', 'low'),
    actionAnswer('BC09-Q6', pack, urgent.length ? [urgent[0].action] : [])
  ];
}

function bc10(pack) {
  const coverage = kpi(pack, 'KPI-01');
  const problems = kpi(pack, 'KPI-03');
  const met = kpi(pack, 'KPI-04');
  const stale = kpi(pack, 'KPI-06');
  const requests = table(pack, 'YEUCAU');
  const notMet = requests.filter((r) => r.status !== 'Đủ');
  const terms = table(pack, 'DOPHU').filter((r) => r.status !== 'Đủ');
  const evidence = table(pack, 'MUCLUC').filter((r) => r.issue);
  const factors = table(pack, 'HESO');

  const q1 = notMet.length
    ? answer('BC10-Q1', `Chưa nên gửi ngay: mới đáp ứng ${fmt(met.value, 0)} yêu cầu của bên nhận, ${fmt(coverage.value)}% mục tính đủ chứng từ.`,
      [{ text: `${fmt(met.value, 0)} yêu cầu đã đáp ứng`, ref: 'KPI-04' }, { text: `${fmt(coverage.value)}% mục tính đủ chứng từ`, ref: 'KPI-01' }],
      [notMet[0].action || notMet[0].request], 'risk', 'medium')
    : answer('BC10-Q1', 'Gói đã có câu trả lời cho các yêu cầu bên nhận thường hỏi; người phụ trách nên xem lại lần cuối trước khi gửi.',
      [{ text: `${fmt(met.value, 0)} yêu cầu đã đáp ứng`, ref: 'KPI-04' }], [], 'ok', 'medium');
  const q2 = terms.length
    ? answer('BC10-Q2', `Còn ${terms.length} mục tính thiếu chứng từ, gồm ${terms[0].detail.charAt(0).toLowerCase()}${terms[0].detail.slice(1)} (${terms[0].stage.toLowerCase()}).`,
      terms.slice(0, 3).map((t) => ({ text: `Mục ${t.term}: ${t.missing}`, ref: t.ref })),
      [pack.quality.gaps.find((g) => g.group.startsWith(`Mục tính ${terms[0].term}:`))?.action || `Bổ sung chứng từ cho mục tính ${terms[0].term}`], 'risk', 'medium')
    : answer('BC10-Q2', 'Mọi mục tính đều đã có chứng từ hoạt động và chứng từ hệ số.', [{ text: `${fmt(coverage.value)}% mục tính đủ chứng từ`, ref: 'KPI-01' }], [], 'ok', 'medium');
  const q3 = notMet.length
    ? answer('BC10-Q3', `Bên nhận nhiều khả năng sẽ hỏi: ${notMet.slice(0, 2).map((r) => r.request.charAt(0).toLowerCase() + r.request.slice(1)).join('; ')}.`,
      notMet.slice(0, 3).map((r) => ({ text: `${r.request}: ${r.status}`, ref: r.ref })), notMet.slice(0, 2).map((r) => r.action).filter(Boolean), 'watch', 'medium')
    : answer('BC10-Q3', 'Gói đã có câu trả lời cho các câu hỏi thường gặp của bên nhận.', [{ text: 'Mọi yêu cầu đã đáp ứng', ref: 'KPI-04' }], [], 'ok', 'medium');
  const staleRow = factors.find((r) => /^Lần tính PCF của gói/.test(r.item));
  const issues = [
    ...(stale.value ? [{ text: `Gói dùng lần tính cũ: ${staleRow ? staleRow.status : ''}`.trim(), ref: staleRow?.ref || 'KPI-06' }] : []),
    ...evidence.map((e) => ({ text: `${e.name}: ${e.issue}`, ref: e.ref }))
  ];
  const q4 = issues.length
    ? answer('BC10-Q4', `Có ${fmt(problems.value, 0)} chứng từ có vấn đề${stale.value ? ' và gói chưa khớp lần tính PCF mới nhất' : ''}.`, issues,
      stale.value ? ['Tạo lại gói từ lần tính PCF mới nhất'] : [`Thay hoặc khóa chứng từ ${evidence[0].name}`], 'risk', 'medium')
    : answer('BC10-Q4', 'Không có chứng từ hết hạn, bị từ chối hay chưa khóa; gói khớp lần tính hiện tại.', [{ text: 'Không có chứng từ có vấn đề', ref: 'KPI-03' }], [], 'ok', 'medium');
  const q5 = actionAnswer('BC10-Q5', pack);
  return [q1, q2, q3, q4, q5];
}

function bc06(pack) {
  const used = kpi(pack, 'KPI-01');
  const gross = kpi(pack, 'KPI-02');
  const quota = kpi(pack, 'KPI-03');
  const runRate = kpi(pack, 'KPI-04');
  const gapRun = kpi(pack, 'KPI-05');
  const gapPlan = kpi(pack, 'KPI-06');
  const has = (k) => k && k.value !== null && k.value !== undefined;
  const side = (v) => (v > 0 ? 'thiếu' : 'thừa');
  const q1 = !has(used)
    ? answer('BC06-Q1', 'Chưa tính được tỷ lệ vì chưa có hạn ngạch do cơ quan phân bổ.', [{ text: 'Thiếu hạn ngạch', ref: 'KPI-03' }], ['Nhập hạn ngạch theo quyết định phân bổ'], 'missing', 'low')
    : answer('BC06-Q1', `Đến nay cơ sở đã dùng ${fmt(used.value)}% hạn ngạch: ${fmt(gross.value)} trên ${fmt(quota.value)} tCO₂e.`,
      [{ text: `Đã dùng ${fmt(used.value)}%`, ref: 'KPI-01' }, { text: `Phát thải ${fmt(gross.value)} tCO₂e`, ref: 'KPI-02' }, { text: `Hạn ngạch ${fmt(quota.value)} tCO₂e`, ref: 'KPI-03' }],
      [], used.status, 'medium');
  const projection = table(pack, 'DUPHONG');
  const row = (item) => projection.find((r) => r.item === item);
  const draft = row('Tín chỉ chưa xác nhận (nháp / chưa có chứng từ / khác năm)');
  const runNoDraft = row('Thiếu (+) / thừa (−) nếu giữ tốc độ, không tính tín chỉ chưa xác nhận');
  const planNoDraft = row('Thiếu (+) / thừa (−) nếu đạt giảm dự kiến, không tính tín chỉ chưa xác nhận');
  const creditRows = table(pack, 'VITHE').filter((r) => draft && String(draft.note || '').split(', ').includes(r.reference));
  const q2 = !has(gapRun)
    ? answer('BC06-Q2', 'Chưa dự phóng được vì thiếu hạn ngạch hoặc dữ liệu theo tháng.', [{ text: 'Thiếu dữ liệu dự phóng', ref: 'KPI-04' }], [], 'missing', 'low')
    : answer('BC06-Q2', draft && runNoDraft && runNoDraft.value !== null
      ? `Nếu giữ tốc độ, cả năm khoảng ${fmt(runRate.value)} tCO₂e, ${side(gapRun.value)} ${fmt(Math.abs(gapRun.value))} tCO₂e; bỏ ${fmt(draft.value)} tCO₂e tín chỉ nháp thì ${side(runNoDraft.value)} ${fmt(Math.abs(runNoDraft.value))} tCO₂e.`
      : `Nếu giữ tốc độ, cả năm khoảng ${fmt(runRate.value)} tCO₂e, ${side(gapRun.value)} khoảng ${fmt(Math.abs(gapRun.value))} tCO₂e so với hạn ngạch và tín chỉ.`,
      [{ text: `Dự phóng ${fmt(runRate.value)} tCO₂e`, ref: 'KPI-04' }, { text: `${gapRun.value > 0 ? 'Thiếu' : 'Thừa'} ${fmt(Math.abs(gapRun.value))} tCO₂e (đã trừ cả tín chỉ chưa xác nhận)`, ref: 'KPI-05' },
        ...(draft ? [...creditRows.map((r) => ({ text: `${r.reference}: ${String(r.status).toLowerCase()}, ${fmt(r.quantity)} tCO₂e, năm ${r.vintage}, chứng từ: ${String(r.evidence).toLowerCase()}`, ref: r.ref })),
          { text: `Không tính tín chỉ chưa xác nhận: ${side(runNoDraft.value)} ${fmt(Math.abs(runNoDraft.value))} tCO₂e`, ref: runNoDraft.ref }] : [])],
      [...(gapRun.value > 0 || (runNoDraft && runNoDraft.value > 0) ? ['Rà soát các nguồn phát thải lớn nhất của cơ sở trong các tháng còn lại'] : []),
        ...(draft ? ['Xác nhận hoặc bỏ tín chỉ bản nháp trước khi dùng vị thế để ra quyết định'] : [])],
      draft && runNoDraft && runNoDraft.value > 0 ? 'risk' : gapRun.status, 'medium');
  const scenarios = table(pack, 'SANGKIEN');
  const planned = table(pack, 'DUPHONG').find((r) => r.item === 'Giảm dự kiến theo kịch bản');
  const q3 = !scenarios.length
    ? answer('BC06-Q3', 'Chưa có sáng kiến giảm phát thải nào được tính vào vị thế hạn ngạch.', [{ text: 'Không có kịch bản gắn với vị thế', ref: 'KPI-06' }], [], 'watch', 'medium')
    : answer('BC06-Q3', draft && planNoDraft && planNoDraft.value !== null
      ? `${scenarios.map((r) => r.initiative).join(', ')} giảm ${fmt(planned?.value)} tCO₂e; nếu đạt, ${side(gapPlan.value)} ${fmt(Math.abs(gapPlan.value))} tCO₂e, bỏ tín chỉ nháp thì ${side(planNoDraft.value)} ${fmt(Math.abs(planNoDraft.value))} tCO₂e.`
      : `${scenarios.map((r) => r.initiative).join(', ')} được tính giảm ${fmt(planned?.value)} tCO₂e; nếu đạt, cuối năm ${side(gapPlan.value)} khoảng ${fmt(Math.abs(gapPlan.value))} tCO₂e.`,
      [...scenarios.slice(0, 2).map((r) => ({ text: `${r.initiative} — ${r.title}: ${fmt(r.reduction)} tCO₂e`, ref: r.ref })),
        { text: `Sau giảm dự kiến: ${gapPlan.value > 0 ? 'thiếu' : 'thừa'} ${fmt(Math.abs(gapPlan.value))} tCO₂e`, ref: 'KPI-06' },
        ...(draft && planNoDraft ? [{ text: `Không tính tín chỉ chưa xác nhận: ${side(planNoDraft.value)} ${fmt(Math.abs(planNoDraft.value))} tCO₂e`, ref: planNoDraft.ref }] : [])],
      [], draft && planNoDraft && planNoDraft.value > 0 ? 'watch' : gapPlan.status, 'medium');
  return [q1, q2, q3, qualityAnswer('BC06-Q4', pack), actionAnswer('BC06-Q5', pack)];
}

function bc07(pack) {
  const target = kpi(pack, 'KPI-01');
  const plannedK = kpi(pack, 'KPI-02');
  const achievedK = kpi(pack, 'KPI-03');
  const progress = kpi(pack, 'KPI-04');
  const lateK = kpi(pack, 'KPI-06');
  const rows = table(pack, 'MUCTIEU');
  const row = (item) => rows.find((r) => r.item === item);
  const shortfall = row('Kịch bản dự kiến còn thiếu so với mục tiêu');
  const unproven = row('Phần dự kiến chưa có bằng chứng');
  const initiatives = table(pack, 'SANGKIEN').filter((r) => r.status !== 'Đã hủy');
  const top = initiatives.filter((r) => r.planned !== null && r.planned !== undefined).reduce((a, b) => (!a || b.planned > a.planned ? b : a), null);
  const late = initiatives.filter((r) => r.late);

  const q1 = answer('BC07-Q1',
    `Đã có bằng chứng cho ${fmt(progress.value)}% mục tiêu; ${shortfall?.value ? `kịch bản dự kiến còn thiếu ${fmt(shortfall.value)} tCO₂e so với mục tiêu` : 'kịch bản dự kiến đã đủ mục tiêu'}.`,
    [{ text: `Đã có bằng chứng ${fmt(progress.value)}% mục tiêu`, ref: 'KPI-04' },
      ...(shortfall ? [{ text: `Còn thiếu ${fmt(shortfall.value)} tCO₂e`, ref: shortfall.ref }] : []),
      { text: `Mục tiêu ${fmt(target.value)} tCO₂e`, ref: 'KPI-01' }, { text: `Đã có bằng chứng ${fmt(achievedK.value)} tCO₂e`, ref: 'KPI-03' }],
    [], progress.status === 'ok' && !shortfall?.value ? 'ok' : 'watch', 'medium');
  const q2 = answer('BC07-Q2',
    `${top ? `${top.reference} giảm nhiều nhất (${fmt(top.planned)} tCO₂e dự kiến)` : 'Chưa có sáng kiến nào có kịch bản'}${late.length ? `; ${late.map((r) => r.reference).join(', ')} đang trễ hạn` : '; chưa có sáng kiến trễ hạn'}.`,
    [...(top ? [{ text: `${top.reference} — ${top.title}: ${fmt(top.planned)} tCO₂e`, ref: top.ref }] : []),
      ...late.slice(0, 2).map((r) => ({ text: `${r.reference} — ${r.title}: kết thúc ${r.end}`, ref: r.ref }))],
    late.length ? [`Cập nhật tiến độ hoặc kế hoạch mới cho ${late[0].reference}`] : [], lateK.status, 'medium');
  const proven = initiatives.filter((r) => r.achieved !== null && r.achieved !== undefined);
  // Sáng kiến đã ghi hoàn thành nhưng chưa có bằng chứng (thiếu chứng từ theo dõi, có thể thiếu cả kịch bản).
  const doneUnproven = initiatives.filter((r) => r.status === 'Hoàn thành' && (r.achieved === null || r.achieved === undefined));
  const missingWhat = (r) => (r.planned === null || r.planned === undefined ? 'kịch bản, chứng từ theo dõi' : 'chứng từ theo dõi');
  const q3 = answer('BC07-Q3',
    proven.length
      ? (doneUnproven.length
        ? `Chỉ ${proven.map((r) => r.reference).join(', ')} có bằng chứng giám sát (${fmt(achievedK.value)} tCO₂e); ${doneUnproven.map((r) => r.reference).join(', ')} đã hoàn thành nhưng chưa có ${missingWhat(doneUnproven[0])}.`
        : `Chỉ ${proven.map((r) => r.reference).join(', ')} đã có bằng chứng giám sát (${fmt(achievedK.value)} tCO₂e); ${fmt(unproven?.value)} tCO₂e còn lại mới là dự kiến.`)
      : `Chưa sáng kiến nào có bằng chứng giám sát; toàn bộ ${fmt(plannedK.value)} tCO₂e mới là dự kiến.`,
    [{ text: `Đã có bằng chứng ${fmt(achievedK.value)} tCO₂e`, ref: 'KPI-03' },
      ...proven.slice(0, 2).map((r) => ({ text: `${r.reference} — ${r.title}: ${fmt(r.achieved)} tCO₂e có bằng chứng`, ref: r.ref })),
      ...doneUnproven.slice(0, 2).map((r) => ({ text: `${r.reference} — ${r.title}: hoàn thành, mục tiêu ${fmt(r.target)} tCO₂e, chưa có ${missingWhat(r)}`, ref: r.ref })),
      ...(unproven ? [{ text: `Chưa có bằng chứng ${fmt(unproven.value)} tCO₂e`, ref: unproven.ref }] : [])],
    doneUnproven.length ? [`Tải chứng từ giám sát cho ${doneUnproven[0].reference}`] : [], proven.length ? 'watch' : 'risk', 'medium');
  const q4 = answer('BC07-Q4',
    shortfall?.value
      ? `Kịch bản dự kiến còn thiếu ${fmt(shortfall.value)} tCO₂e so với mục tiêu; phần đã có bằng chứng mới đạt ${fmt(progress.value)}%.`
      : `Kịch bản dự kiến đã đủ mục tiêu; phần đã có bằng chứng đạt ${fmt(progress.value)}%.`,
    [...(shortfall ? [{ text: `Còn thiếu ${fmt(shortfall.value)} tCO₂e`, ref: shortfall.ref }] : []), { text: `Tiến độ có bằng chứng ${fmt(progress.value)}%`, ref: 'KPI-04' }],
    shortfall?.value ? ['Bổ sung sáng kiến hoặc kịch bản để bù phần còn thiếu so với mục tiêu'] : [], shortfall?.value ? 'watch' : 'ok', 'medium');
  return [q1, q2, q3, q4, actionAnswer('BC07-Q5', pack)];
}

function bc13(pack) {
  const ready = kpi(pack, 'KPI-01');
  const docs = table(pack, 'DANHMUC');
  const checks = table(pack, 'DOICHIEU');
  const fields = table(pack, 'TRUONG');
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const upper = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
  const missingDocs = docs.filter((d) => d.required === 'Cần có' && (d.status === 'Chưa tạo' || d.status === 'Chưa có'));
  const code = (d) => (d.document.match(/\((R\d+)\)$/) || [])[1] || lower(d.document);
  const name = (d) => lower(d.document.replace(/ \(R\d+\)$/, ''));
  const staleDocs = docs.filter((d) => String(d.note || '').startsWith('Có thể đã cũ'));
  const staleK = kpi(pack, 'KPI-05');
  const staleText = staleDocs.length ? `; ${name(staleDocs[0])} có thể đã cũ` : '';
  const q1 = answer('BC13-Q1',
    missingDocs.length ? `Bộ hồ sơ chưa đủ: ${fmt(ready.value, 0)} chứng từ sẵn sàng, còn thiếu ${missingDocs.slice(0, 3).map(code).join(', ').replace(/, ([^,]*)$/, ' và $1')}${staleText}.`
      : `Đã có đủ chứng từ cần có; ${fmt(ready.value, 0)} chứng từ đã sẵn sàng${staleText}.`,
    [{ text: `${fmt(ready.value, 0)} chứng từ cần có đã sẵn sàng`, ref: 'KPI-01' }, ...missingDocs.slice(0, 3).map((d) => ({ text: `${d.document}: ${lower(d.status)}`, ref: d.ref })),
      ...(staleDocs.length ? [{ text: `${staleK.value} chứng từ có thể đã cũ`, ref: 'KPI-05' }, ...staleDocs.slice(0, 2).map((d) => ({ text: `${d.document}: ${lower(d.note)}`, ref: d.ref }))] : [])],
    staleDocs.length ? [`Tạo lại ${name(staleDocs[0])} theo dữ liệu lô mới nhất`] : [], ready.status, 'medium');
  const diffs = checks.filter((c) => c.status === 'Lệch');
  const hsRow = checks.find((c) => c.indicator === 'Mã HS');
  const value = (v) => (v === null || v === undefined ? '—' : fmt(v, 0));
  const q2 = answer('BC13-Q2',
    `${diffs.length ? `${upper(diffs.map((c) => lower(c.indicator.replace(/ \(.*\)$/, ''))).join(', '))} đang lệch giữa các chứng từ` : 'Số kiện, trọng lượng và giá trị khớp nhau'}${hsRow && hsRow.status !== 'Khớp' ? '; mã HS còn dòng chưa xác nhận' : ''}.`,
    [...diffs.map((c) => ({ text: `${c.indicator}: phiếu đóng gói ${value(c.b)}, vận đơn ${value(c.c)}`, ref: c.ref })),
      ...(hsRow && hsRow.status !== 'Khớp' ? [{ text: hsRow.note, ref: hsRow.ref }] : []),
      ...(!diffs.length ? checks.filter((c) => c.status === 'Khớp').slice(0, 1).map((c) => ({ text: `${c.indicator}: khớp`, ref: c.ref })) : [])],
    diffs.length ? ['Đối chiếu lại số kiện trên phiếu đóng gói và vận đơn'] : [], diffs.length ? 'risk' : (hsRow?.status === 'Khớp' ? 'ok' : 'watch'), 'medium');
  const q3 = answer('BC13-Q3',
    fields.length ? `Còn ${fmt(kpi(pack, 'KPI-03').value, 0)} trường bắt buộc thiếu, gồm ${fields.slice(0, 2).map((f) => lower(f.field)).join(' và ')}.` : 'Không còn trường bắt buộc nào bị thiếu.',
    fields.length ? [{ text: `${fmt(kpi(pack, 'KPI-03').value, 0)} trường bắt buộc còn thiếu`, ref: 'KPI-03' }, ...fields.slice(0, 3).map((f) => ({ text: `${f.document}: ${f.field}`, ref: f.ref }))]
      : [{ text: 'Không thiếu trường bắt buộc', ref: 'KPI-03' }],
    [], fields.length ? 'risk' : 'ok', 'high');
  const pending = docs.filter((d) => ['Nháp', 'Sẵn sàng, chưa phát hành', 'Bị chặn', 'Lỗi tạo file'].includes(d.status) || ['Yêu cầu sửa', 'Từ chối'].includes(d.review));
  const q4 = answer('BC13-Q4',
    pending.length ? `${pending.map((d) => d.document.replace(/ \(R\d+\)$/, '')).join(' và ')} chưa phát hành hoặc chưa được duyệt.` : 'Không còn chứng từ nháp hay chưa duyệt.',
    pending.length ? pending.slice(0, 3).map((d) => ({ text: `${d.document}: ${d.status}${d.review ? `, ${lower(d.review)}` : ''}`, ref: d.ref })) : [{ text: 'Mọi chứng từ đã duyệt', ref: 'KPI-04' }],
    [], pending.length ? 'watch' : 'ok', 'high');
  return [q1, q2, q3, q4, actionAnswer('BC13-Q5', pack)];
}

function bc14(pack) {
  const applicable = kpi(pack, 'KPI-01');
  const specialist = kpi(pack, 'KPI-02');
  const have = kpi(pack, 'KPI-03');
  const reqs = table(pack, 'YEUCAU');
  const docs = table(pack, 'HOSO');
  const claims = table(pack, 'TUYENBO');
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const q1 = answer('BC14-Q1',
    applicable.value === null ? 'Chưa có đánh giá khả năng áp dụng cho thị trường này nên chưa biết cần lưu ý yêu cầu nào.'
      : `Có ${fmt(applicable.value, 0)} yêu cầu có khả năng áp dụng, trong đó ${fmt(specialist.value, 0)} yêu cầu cần chuyên gia xác nhận.`,
    applicable.value === null ? [{ text: 'Chưa có đánh giá khả năng áp dụng', ref: 'KPI-01' }]
      : [{ text: `${fmt(applicable.value, 0)} yêu cầu có khả năng áp dụng`, ref: 'KPI-01' }, { text: `${fmt(specialist.value, 0)} yêu cầu cần chuyên gia xác nhận`, ref: 'KPI-02' },
        ...reqs.filter((r) => r.decision === 'Cần chuyên gia xác nhận').map((r) => ({ text: `${r.requirement}: cần chuyên gia xác nhận`, ref: r.ref }))],
    [], applicable.value === null ? 'missing' : 'watch', 'medium');
  const absent = /^(Chưa có|Hết hạn|Bị từ chối)/;
  const missing = docs.filter((d) => d.required === 'Bắt buộc' && absent.test(d.status));
  const missingRec = docs.filter((d) => d.required !== 'Bắt buộc' && absent.test(d.status));
  const present = docs.filter((d) => !absent.test(d.status));
  const q2 = answer('BC14-Q2',
    missing.length ? `Mới có ${fmt(have.value, 0)} hồ sơ bắt buộc; còn thiếu ${lower(missing[0].document)}${missingRec.length ? ' và hồ sơ khuyến nghị' : ''}.`
      : `Đã có đủ ${fmt(have.value, 0)} hồ sơ bắt buộc${missingRec.length ? '; còn thiếu hồ sơ khuyến nghị' : ' trong danh mục'}.`,
    [{ text: `${fmt(have.value, 0)} hồ sơ bắt buộc đã có`, ref: 'KPI-03' },
      ...missing.map((d) => ({ text: `Bắt buộc, còn thiếu: ${d.document} (${lower(d.status)})`, ref: d.ref })),
      ...missingRec.map((d) => ({ text: `Khuyến nghị, còn thiếu: ${d.document}`, ref: d.ref })),
      ...present.map((d) => ({ text: `Đã có: ${d.document} (${lower(d.status)})`, ref: d.ref }))],
    missing.length ? [`Chuẩn bị ${lower(missing[0].document)}`] : [], missing.length ? 'risk' : (missingRec.length ? 'watch' : 'ok'), 'high');
  // Câu 3 hỏi về quy định sắp có hiệu lực: bộ quy tắc chưa theo dõi lịch hiệu lực (ghi trong phạm vi) — tách riêng hồ sơ sắp hết hạn.
  const soon = docs.filter((d) => /^(Sắp hết hạn|Hết hạn)/.test(d.status));
  const scopeRow = table(pack, 'PP').find((r) => r.item === 'Phạm vi & giới hạn' && /chưa có trong bộ quy tắc/.test(r.value));
  const soonText = soon.length ? `; riêng một hồ sơ ${lower(soon[0].status.replace(/ \((.*)\)$/, ' $1'))}, cần gia hạn trước` : '';
  const q3 = answer('BC14-Q3',
    `Bộ quy tắc chưa theo dõi quy định sắp hiệu lực${soonText}.`,
    [scopeRow ? { text: scopeRow.value, ref: scopeRow.ref } : { text: 'Bộ quy tắc chưa có lịch hiệu lực của quy định mới', ref: 'CONTEXT' },
      ...soon.slice(0, 2).map((d) => ({ text: `${d.document}: hiệu lực đến ${d.validTo}`, ref: d.ref }))],
    ['Nhờ chuyên gia rà soát các quy định sắp có hiệu lực cho thị trường này', ...(soon.length ? [`Gia hạn ${lower(soon[0].document)} trước khi giao hàng`] : [])],
    'watch', 'medium');
  const blocked = claims.filter((c) => /^Bị chặn|^Thiếu/.test(c.status));
  const ready = claims.filter((c) => /^Sẵn sàng/.test(c.status));
  const q4 = answer('BC14-Q4',
    !claims.length ? 'Chưa có tuyên bố môi trường nào được đăng ký cho sản phẩm này.'
      : (blocked.length ? `Tuyên bố ${blocked[0].reference} chưa dùng được; ${ready.length ? `${ready[0].reference} đã sẵn sàng cho pháp chế rà soát.` : 'chưa tuyên bố nào sẵn sàng.'}`
        : 'Các tuyên bố đã có hồ sơ chứng minh và chờ pháp chế rà soát.'),
    claims.length ? claims.slice(0, 3).map((c) => ({ text: `${c.reference}: ${lower(c.status)}`, ref: c.ref })) : [{ text: 'Không có tuyên bố môi trường', ref: 'KPI-05' }],
    blocked.length ? [`Bỏ hoặc viết lại tuyên bố ${blocked[0].reference} trước khi dùng`] : [], blocked.length ? 'risk' : (claims.length ? 'ok' : 'missing'), 'medium');
  return [q1, q2, q3, q4, actionAnswer('BC14-Q5', pack)];
}

function bc08(pack) {
  const rows = table(pack, 'PHAMVI');
  const field = (name) => rows.find((r) => r.item === name);
  const code = field('Mã CN');
  const entry = field('Mục khớp trong Phụ lục I');
  const level = field('Mức khớp');
  const conclusion = field('Kết luận');
  const group = field('Nhóm hàng');
  const prefixOnly = level.value === 'Chỉ khớp tiền tố';
  const q1 = answer('BC08-Q1',
    prefixOnly ? `Mã CN ${code.value} chỉ khớp tiền tố ${entry.value} (${group.value.toLowerCase()}); có thể thuộc phạm vi CBAM, cần hải quan / pháp lý rà soát.`
      : `Mã CN ${code.value} khớp mục ${entry.value} của Phụ lục I (${group.value.toLowerCase()}), thuộc phạm vi theo bảng mã.`,
    [{ text: `Mục khớp trong Phụ lục I: ${entry.value}`, ref: entry.ref }, { text: `${level.value}: ${conclusion.value.charAt(0).toLowerCase()}${conclusion.value.slice(1)}`, ref: conclusion.ref }],
    prefixOnly ? [`Nhờ hải quan / pháp lý xác nhận mã CN ${code.value}`] : [], prefixOnly ? 'watch' : 'ok', prefixOnly ? 'medium' : 'high');
  const total = kpi(pack, 'KPI-01');
  const parts = table(pack, 'PHATTHAI');
  const lines = table(pack, 'HOATDONG');
  const proxies = lines.filter((l) => l.dataSource === 'Hệ số thay thế (proxy)');
  const precursor = parts.find((p) => p.component === 'Tiền chất');
  const byFactor = lines.some((l) => l.part === 'Tiền chất' && l.dataSource !== 'Số liệu thực tế của cơ sở') && precursor && precursor.sharePct;
  const q2 = answer('BC08-Q2',
    byFactor ? `Khoảng ${fmt(total.value, 3)} tCO₂e/tấn; ${fmt(precursor.sharePct, 1)}% là tiền chất tính theo hệ số gói ngành, phần còn lại từ số liệu cơ sở.`
      : `Khoảng ${fmt(total.value, 3)} tCO₂e mỗi tấn; ${proxies.length ? `có ${proxies.length} dòng dùng hệ số thay thế` : 'tính từ số liệu thực tế của cơ sở, chưa dùng giá trị mặc định'}.`,
    // Mã đỡ "36,9%" (PHATTHAI tiền chất) và "hệ số gói ngành" (TIENCHAT) đứng ngay sau KPI-01.
    [{ text: `${fmt(total.value, 3)} tCO₂e/tấn nội hàm`, ref: 'KPI-01' },
      ...parts.slice(0, 3).filter((p) => p.component === 'Tiền chất').map((p) => ({ text: `${p.component}: ${fmt(p.perTonne, 3)} tCO₂e/tấn, ${fmt(p.sharePct, 1)}% tổng nội hàm`, ref: p.ref })),
      ...table(pack, 'TIENCHAT').map((t) => ({ text: `${t.source}: ${t.note.charAt(0).toLowerCase()}${t.note.slice(1)}`, ref: t.ref })),
      ...parts.slice(0, 3).filter((p) => p.component !== 'Tiền chất').map((p) => ({ text: `${p.component}: ${fmt(p.perTonne, 3)} tCO₂e/tấn`, ref: p.ref }))],
    byFactor ? ['Đề nghị nhà cung cấp tiền chất gửi số liệu phát thải nội hàm thực tế'] : [], byFactor || proxies.length ? 'watch' : 'ok', 'medium');
  const reqs = table(pack, 'YEUCAU');
  const missing = reqs.filter((r) => r.status === 'Chưa có');
  const review = reqs.filter((r) => r.status === 'Cần rà soát');
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const SHORT = { 'Mã CN của hàng': 'mã CN', 'Tiền chất và phát thải nội hàm của tiền chất': 'tiền chất' };
  const reviewText = review.length ? `; ${review.map((r) => SHORT[r.item] || lower(r.item)).join(' và ')} cần rà soát` : '';
  const key = missing.find((r) => r.item === 'Báo cáo thẩm tra độc lập') || missing[0];
  const q3 = answer('BC08-Q3',
    missing.length ? `Còn thiếu ${missing.length} thông tin, quan trọng nhất là ${lower(key.item)}${reviewText}.`
      : (review.length ? `Đủ thông tin cơ bản${reviewText}.` : 'Đã có đủ các thông tin nhà nhập khẩu thường cần.'),
    [...(missing.length ? [{ text: `${missing.length} thông tin chưa có`, ref: 'KPI-06' }, { text: `${key.item}: chưa có`, ref: key.ref }] : []),
      ...review.map((r) => ({ text: `${r.item}: cần rà soát — ${lower(r.note || '')}`.replace(/ — $/, ''), ref: r.ref })),
      ...missing.filter((r) => r !== key).map((r) => ({ text: `${r.item}: chưa có`, ref: r.ref }))]
      .concat(!missing.length && !review.length ? [{ text: 'Không thiếu thông tin', ref: 'KPI-06' }] : []),
    [], missing.length ? 'risk' : (review.length ? 'watch' : 'ok'), 'high');
  return [q1, q2, q3, qualityAnswer('BC08-Q4', pack), actionAnswer('BC08-Q5', pack)];
}

function bc11(pack) {
  const rows = table(pack, 'NCC');
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const top = rows.find((r) => r.band === 'Cao') || rows[0];
  const q1 = answer('BC11-Q1',
    `${top.supplier} cần chú ý nhất: điểm tổng ${fmt(top.weightedScore, 1)}${top.singleSource === 'Có' ? ', là nguồn duy nhất' : ''}${top.dependencyPct !== null ? `, ${fmt(top.dependencyPct, 1)}% sản xuất phụ thuộc` : ''}.`,
    [{ text: `${kpi(pack, 'KPI-01').value} nhà cung cấp ưu tiên cao`, ref: 'KPI-01' }, ...rows.slice(0, 2).map((r) => ({ text: `${r.supplier}: điểm tổng ${fmt(r.weightedScore, 1)}, mức ${lower(r.band)}`, ref: r.ref }))],
    [], top.band === 'Cao' ? 'risk' : 'watch', 'medium');
  const share = kpi(pack, 'KPI-03');
  const sources = table(pack, 'NGUONSL');
  const noCarbon = kpi(pack, 'KPI-04');
  const missingRow = sources.find((r) => r.tco2e === null);
  const others = sources.filter((r) => r.tco2e !== null && r !== sources[0]);
  const q2 = answer('BC11-Q2',
    share.value === null ? 'Chưa có số liệu carbon của nhà cung cấp nào.'
      : `Mới ${fmt(share.value, 1)}% phát thải có số liệu thật từ nhà cung cấp${noCarbon.value ? `; ${fmt(noCarbon.value, 0)} nhà cung cấp chưa có số liệu carbon` : '; phần còn lại là ước tính, hệ số thay thế'}.`,
    [{ text: `${fmt(share.value, 1)}% có số liệu thật từ nhà cung cấp`, ref: 'KPI-03' },
      ...(noCarbon.value ? [{ text: `${fmt(noCarbon.value, 0)} nhà cung cấp chưa có số liệu carbon`, ref: 'KPI-04' }] : []),
      ...others.map((r) => ({ text: `${r.source}: ${fmt(r.tco2e, 1)} tCO₂e, ${fmt(r.sharePct, 1)}% tổng đã có`, ref: r.ref })),
      ...(missingRow ? [{ text: `${missingRow.source}: ${fmt(missingRow.suppliers, 0)} nhà cung cấp`, ref: missingRow.ref }] : []),
      ...(sources[0] && sources[0].tco2e !== null ? [{ text: `${sources[0].source}: ${fmt(sources[0].tco2e, 1)} tCO₂e`, ref: sources[0].ref }] : [])],
    noCarbon.value ? ['Gửi yêu cầu số liệu carbon cho nhà cung cấp chưa có số liệu'] : [], share.value !== null && share.value >= 80 && !noCarbon.value ? 'ok' : 'watch', 'medium');
  const reqs = table(pack, 'YEUCAU').filter((r) => ['Quá hạn', 'Đang chờ', 'Đã gửi'].includes(r.status));
  const q3 = answer('BC11-Q3',
    reqs.length ? reqs.slice(0, 2).map((r) => `${r.supplier} ${r.status === 'Quá hạn' ? 'đã quá hạn gửi dữ liệu' : `${lower(r.status)}, hạn ${r.deadline}`}`).join('; ') + '.'
      : 'Mọi yêu cầu dữ liệu đã gửi đều đã có phản hồi.',
    reqs.length ? reqs.slice(0, 3).map((r) => ({ text: `${r.supplier}: ${lower(r.status)}`, ref: r.ref })) : [{ text: 'Không có yêu cầu chưa phản hồi', ref: 'KPI-05' }],
    [], reqs.some((r) => r.status === 'Quá hạn') ? 'risk' : (reqs.length ? 'watch' : 'ok'), 'high');
  const critical = rows.slice().sort((a, b) => (b.dependencyScore || 0) - (a.dependencyScore || 0))[0];
  // Nhà cung cấp thứ hai: điểm khí hậu cao nhất trong số còn lại (ưu tiên nguồn duy nhất).
  const exposed = rows.filter((r) => r !== critical).sort((a, b) => ((b.singleSource === 'Có') - (a.singleSource === 'Có')) || ((b.climateScore || 0) - (a.climateScore || 0)))[0];
  const q4 = answer('BC11-Q4',
    exposed
      ? `Sự cố tại ${critical.supplier} (${critical.singleSource === 'Có' ? 'nguồn duy nhất, ' : ''}${fmt(critical.dependencyPct, 1)}% sản xuất) hoặc ${exposed.supplier} (điểm khí hậu ${fmt(exposed.climateScore, 1)}) ảnh hưởng nhiều nhất.`
      : `${critical.supplier}${critical.singleSource === 'Có' ? ` là nguồn duy nhất cho ${lower(critical.category)}` : ''}, ${fmt(critical.dependencyPct, 1)}% sản xuất phụ thuộc; điểm khí hậu ${fmt(critical.climateScore, 1)}.`,
    [{ text: `${critical.supplier}: ${critical.singleSource === 'Có' ? 'nguồn duy nhất, ' : ''}${fmt(critical.dependencyPct, 1)}% sản xuất phụ thuộc, ${critical.skus ?? '—'} mã hàng, điểm phụ thuộc ${fmt(critical.dependencyScore, 1)}, điểm khí hậu ${fmt(critical.climateScore, 1)}${critical.hazards ? ` (${lower(critical.hazards)})` : ''}`, ref: critical.ref },
      ...(exposed ? [{ text: `${exposed.supplier}: ${exposed.singleSource === 'Có' ? 'nguồn duy nhất, ' : ''}${fmt(exposed.dependencyPct, 1)}% sản xuất phụ thuộc, ${exposed.skus ?? '—'} mã hàng, điểm khí hậu ${fmt(exposed.climateScore, 1)}${exposed.hazards ? ` (${lower(exposed.hazards)})` : ''}`, ref: exposed.ref }] : [])],
    [...(critical.singleSource === 'Có' ? [`Lập kế hoạch dự phòng nguồn cung cho ${lower(critical.category)}`] : []),
      ...(exposed && exposed.singleSource === 'Có' ? [`Đánh giá phương án dự phòng cho phần việc của ${exposed.supplier}`] : [])],
    critical.band === 'Cao' ? 'risk' : 'watch', 'medium');
  return [q1, q2, q3, q4, actionAnswer('BC11-Q5', pack)];
}

function bc12(pack) {
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const prio = table(pack, 'UUTIEN');
  const top = prio[0];
  const high = kpi(pack, 'KPI-01');
  const q1 = answer('BC12-Q1',
    `${top.location} rủi ro cao nhất, với ${lower(top.hazard)} (phơi nhiễm × tổn thương ${top.score}); có ${high.value} địa điểm ở mức cao.`,
    [{ text: `${high.value} địa điểm rủi ro mức cao`, ref: 'KPI-01' },
      ...prio.filter((r) => r.band === 'Cao').map((r) => ({ text: `${r.location}: ${lower(r.hazard)}, mức ${lower(r.band)}, phơi nhiễm × tổn thương ${r.score}`, ref: r.ref })),
      ...(prio.some((r) => r.band === 'Cao') ? [] : [{ text: `${top.location}: ${lower(top.hazard)}, mức ${lower(top.band)}`, ref: top.ref }])],
    [], top.band === 'Cao' ? 'risk' : 'watch', 'low');
  const sources = table(pack, 'NGUON');
  const q2 = answer('BC12-Q2',
    `Sàng lọc ban đầu từ ${sources[0].source}, ô lưới thô, chưa có chuyên gia rà soát.`,
    sources.slice(0, 2).map((r) => ({ text: `${r.dataset}, độ phân giải ${r.spatial}`, ref: r.ref })),
    ['Nhờ chuyên gia khí hậu rà soát các địa điểm mức cao'], 'watch', 'low');
  const critical = prio.filter((r) => r.band === 'Cao' && (r.dependencyPct || 0) >= 50);
  const q3 = answer('BC12-Q3',
    critical.length ? `${kpi(pack, 'KPI-04').value} địa điểm vừa rủi ro cao vừa quan trọng, đứng đầu là ${critical[0].location} (${fmt(critical[0].dependencyPct, 1)}% sản xuất).`
      : 'Chưa có địa điểm nào vừa rủi ro cao vừa có mức phụ thuộc lớn.',
    critical.length ? [{ text: `${kpi(pack, 'KPI-04').value} địa điểm rủi ro cao và phụ thuộc lớn`, ref: 'KPI-04' },
      ...critical.slice(0, 3).map((r) => ({ text: `${r.location}: ${lower(r.hazard)}, ${fmt(r.dependencyPct, 1)}% sản xuất phụ thuộc`, ref: r.ref }))]
      : [{ text: 'Không có địa điểm rủi ro cao và phụ thuộc lớn', ref: 'KPI-04' }],
    [], critical.length ? 'risk' : 'ok', 'low');
  return [q1, q2, q3, actionAnswer('BC12-Q4', pack)];
}

function bc15(pack) {
  const lower = (t) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const SEVERITY = { 'Lỗi cảm biến': 0, 'Mất kết nối': 1, 'Cảnh báo': 2 };
  const devices = table(pack, 'THIETBI');
  const problems = devices.filter((d) => SEVERITY[d.status] !== undefined).sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status]);
  const problemK = kpi(pack, 'KPI-01');
  const deviceK = kpi(pack, 'KPI-02');
  const short = (d) => {
    const drift = /Lệch giờ (\d+(?:[.,]\d+)?) giây/.exec(d.issues || '');
    if (d.status === 'Cảnh báo') return `${d.device} lệch giờ ${drift ? drift[1] : ''} giây`.replace(' lệch giờ  giây', ' cảnh báo cảm biến');
    return `${d.device} ${lower(d.status)}${/hiệu chuẩn hết hạn/.test(d.issues || '') ? ', hiệu chuẩn hết hạn' : ''}`;
  };
  const q1 = answer('BC15-Q1',
    problems.length ? `${problems.slice(0, 2).map(short).join('; ')}; ${fmt(problemK.value, 0)} trong ${fmt(deviceK.value, 0)} thiết bị cần xử lý.`
      : 'Mọi thiết bị đang hoạt động bình thường trong kỳ.',
    problems.length ? [{ text: `${fmt(problemK.value, 0)} thiết bị đang có vấn đề`, ref: 'KPI-01' }, { text: `${fmt(deviceK.value, 0)} thiết bị đã đăng ký`, ref: 'KPI-02' },
      ...problems.slice(0, 3).map((d) => ({ text: `${d.device} — ${lower(d.status)}: ${lower(d.issues || d.status)}`, ref: d.ref }))]
      : [{ text: `${devices.length} thiết bị hoạt động`, ref: 'KPI-02' }],
    [], problems.some((d) => SEVERITY[d.status] < 2) ? 'risk' : (problems.length ? 'watch' : 'ok'), 'high');
  const missing = kpi(pack, 'KPI-03');
  const worst = devices.slice().sort((a, b) => (b.missingHours || 0) - (a.missingHours || 0))[0];
  const q2 = answer('BC15-Q2',
    missing.value > 0 ? `Mất ${fmt(missing.value, 1)} giờ dữ liệu đo, nhiều nhất ở ${worst.device} (${fmt(worst.missingHours, 1)} giờ); điện năng tại các điểm đo này thiếu số đo.`
      : 'Kỳ này không mất giờ dữ liệu đo nào.',
    missing.value > 0 ? [{ text: `${fmt(missing.value, 1)} giờ mất dữ liệu đo trong kỳ`, ref: 'KPI-03' },
      ...table(pack, 'MATDL').slice().sort((a, b) => (b.hours || 0) - (a.hours || 0)).slice(0, 3).map((g) => ({ text: `${g.device}: ${fmt(g.hours, 1)} giờ, từ ${g.from}`, ref: g.ref }))]
      : [{ text: 'Không có khoảng trống dữ liệu đo', ref: 'KPI-03' }],
    [], missing.value >= 24 ? 'risk' : (missing.value > 0 ? 'watch' : 'ok'), 'high');
  const recon = table(pack, 'DOISOAT')[0];
  const invoice = table(pack, 'HOADON')[0];
  const reconText = recon ? (recon.status === 'Khớp' ? 'Tổng nhánh khớp đồng hồ tổng' : `Tổng nhánh lệch ${fmt(recon.diffPct, 2)}% so với đồng hồ tổng (ngưỡng ${fmt(recon.tolerancePct, 2)}%)`)
    : 'Chưa có bản đối soát đồng hồ tổng – nhánh';
  const invoiceText = !invoice ? 'chưa có hóa đơn để so' : (invoice.status === 'Đồng hồ thiếu dữ liệu' ? 'chưa so được với hóa đơn vì đồng hồ thiếu dữ liệu'
    : (invoice.status === 'Khớp' ? 'khớp hóa đơn' : `lệch hóa đơn ${fmt(invoice.diffPct, 2)}%`));
  const q3 = answer('BC15-Q3', `${reconText}; ${invoiceText}.`,
    [...(recon ? [{ text: `${recon.parent}: lệch ${fmt(recon.diffPct, 2)}%, ${lower(recon.status)}`, ref: recon.ref }] : []),
      ...(invoice ? [{ text: `Tháng ${invoice.month}: ${lower(invoice.status)}`, ref: invoice.ref }] : [])].concat(!recon && !invoice ? [{ text: 'Chưa có số liệu đối soát', ref: 'KPI-05' }] : []),
    [], recon && recon.status === 'Vượt ngưỡng' ? 'risk' : 'watch', 'medium');
  return [q1, q2, q3, actionAnswer('BC15-Q4', pack)];
}

const BY_CODE = { 'BC-01': bc01, 'BC-02': bc02, 'BC-03': bc03, 'BC-04': bc04, 'BC-05': bc05, 'BC-06': bc06, 'BC-07': bc07, 'BC-08': bc08, 'BC-09': bc09, 'BC-10': bc10, 'BC-11': bc11, 'BC-12': bc12, 'BC-13': bc13, 'BC-14': bc14, 'BC-15': bc15 };

function sampleAssessment(definition, pack) {
  const answers = BY_CODE[definition.code](pack);
  const summary = answers
    .filter((a) => a.status !== 'missing')
    .slice(0, 4)
    // Tối đa 4 mã, giữ đúng thứ tự dẫn chứng (mã đỡ con số trong kết luận luôn đứng đầu).
    .map((a) => ({ statement: a.conclusion, status: a.status, refs: [...new Set(a.evidence.map((e) => e.ref).filter(Boolean))].slice(0, 4) }));
  const topGaps = pack.quality.gaps.slice(0, 4);
  const repeated = (action) => topGaps.filter((g) => g.action === action).length > 1;
  const recommendations = topGaps.map((g) => ({
    // Hai khoảng trống cùng một việc cần làm: thêm tên khoảng trống để tiêu đề không lặp.
    title: repeated(g.action) ? `${g.action} — ${g.group}` : g.action, why: `${g.group} — trạng thái: ${String(g.status).toLowerCase()}.`,
    impact: g.risk === 'Cao' ? 'high' : (g.risk === 'Thấp' ? 'low' : 'medium'), effort: 'low', horizon: '30d', refs: [gapRef(pack, g)]
  }));
  return {
    summary: summary.length >= 3 ? summary : [...summary, ...answers.slice(0, 3 - summary.length).map((a) => ({ statement: a.conclusion, status: a.status, refs: ['QUALITY'] }))],
    answers,
    recommendations,
    data_quality_notes: pack.quality.gaps.slice(0, 3).map((g) => `${g.group}: ${String(g.status).toLowerCase()}.`),
    cannot_answer: []
  };
}

module.exports = { sampleAssessment, confidenceFrom };
