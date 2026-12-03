const axios = require('axios');
const logger = require('../../utils/logger');

const DEFAULT_GEMINI_MODEL = 'gemini-3-flash-preview';
const DEFAULT_GEMINI_FALLBACK_MODELS = ['gemini-3.1-flash-lite'];

const CATEGORY_LABELS_VI = {
  purchased_electricity: 'Điện lưới mua ngoài',
  stationary_combustion: 'Đốt nhiên liệu cố định (LPG/Diesel/Lò hơi)',
  mobile_combustion: 'Đốt nhiên liệu di động',
  purchased_goods_and_services: 'Nguyên vật liệu & hàng hóa mua vào',
  upstream_transportation: 'Vận chuyển đầu vào',
  downstream_transportation: 'Vận chuyển đầu ra'
};

function foldVietnamese(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function roundTco2e(kg) {
  return Number((Number(kg || 0) / 1000).toFixed(2));
}

function formatViNumber(value, decimals = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('vi-VN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function summarizeCompanyChatData({ companyName, facilities = [], latestInventory = null, productStats = null }) {
  const facilityNameByRef = new Map();
  for (const fac of facilities) {
    if (fac.facility_reference && !facilityNameByRef.has(fac.facility_reference)) {
      facilityNameByRef.set(fac.facility_reference, fac.name || fac.facility_reference);
    }
  }

  const activitySources = Array.isArray(latestInventory?.activity_snapshot)
    ? latestInventory.activity_snapshot
    : [];

  const byFacilityMap = new Map();
  let allSourcesTotalKg = 0;

  for (const item of activitySources) {
    const kg = Number(item.calculatedCo2eKg ?? item.reportedCo2eKg ?? 0);
    if (!Number.isFinite(kg) || kg <= 0) continue;
    allSourcesTotalKg += kg;

    const ref = String(item.facilityReference || 'UNMAPPED').trim();
    const name = facilityNameByRef.get(ref) || (ref === 'UNMAPPED' ? 'Chưa ánh xạ cơ sở' : ref);

    if (!byFacilityMap.has(ref)) {
      byFacilityMap.set(ref, {
        facilityReference: ref,
        facilityName: name,
        totalKg: 0,
        scope1Kg: 0,
        scope2Kg: 0,
        scope3Kg: 0,
        sources: []
      });
    }

    const entry = byFacilityMap.get(ref);
    entry.totalKg += kg;
    const scopeKey = String(item.scope || '').toLowerCase();
    if (scopeKey === 'scope1') entry.scope1Kg += kg;
    else if (scopeKey === 'scope2') entry.scope2Kg += kg;
    else if (scopeKey === 'scope3') entry.scope3Kg += kg;

    entry.sources.push({
      sourceReference: item.sourceReference || null,
      scope: scopeKey || 'unknown',
      category: item.category || 'other',
      categoryLabelVi: CATEGORY_LABELS_VI[item.category] || item.category || 'Khác',
      activityValue: item.activityValue ?? null,
      activityUnit: item.activityUnit || '',
      co2eKg: kg,
      co2eTonnes: roundTco2e(kg)
    });
  }

  const facilitySummaries = [...byFacilityMap.values()]
    .map((entry) => {
      const sortedSources = [...entry.sources].sort((a, b) => b.co2eKg - a.co2eKg);
      const topSource = sortedSources[0] || null;
      return {
        ...entry,
        totalTonnes: roundTco2e(entry.totalKg),
        scope1Tonnes: roundTco2e(entry.scope1Kg),
        scope2Tonnes: roundTco2e(entry.scope2Kg),
        scope3Tonnes: roundTco2e(entry.scope3Kg),
        shareOfCompanyPct: allSourcesTotalKg > 0 ? Number(((entry.totalKg / allSourcesTotalKg) * 100).toFixed(1)) : 0,
        topSource,
        sources: sortedSources
      };
    })
    .sort((a, b) => b.totalKg - a.totalKg);

  const totals = latestInventory?.result_snapshot?.totals || {};
  const scope1Kg = Number(totals.scope1KgCo2e ?? 0);
  const scope2Kg = Number(totals.scope2LocationBasedKgCo2e ?? 0);
  const grossS1S2Kg = Number(totals.grossScope1AndLocationScope2KgCo2e ?? (scope1Kg + scope2Kg));
  const scope3Kg = activitySources
    .filter((s) => String(s.scope || '').toLowerCase() === 'scope3')
    .reduce((sum, s) => sum + Number(s.calculatedCo2eKg ?? s.reportedCo2eKg ?? 0), 0);

  const hasData = facilitySummaries.length > 0 || (productStats?.totalProducts || 0) > 0;

  return {
    hasData,
    companyName: companyName || 'Doanh nghiệp hiện tại',
    facilities: [...facilityNameByRef.entries()].map(([ref, name]) => ({ facilityReference: ref, facilityName: name })),
    inventory: latestInventory
      ? {
          reference: latestInventory.inventory_reference,
          revision: latestInventory.revision,
          periodStart: latestInventory.reporting_period_start,
          periodEnd: latestInventory.reporting_period_end,
          scope1Tonnes: roundTco2e(scope1Kg),
          scope2Tonnes: roundTco2e(scope2Kg),
          grossScope1And2Tonnes: roundTco2e(grossS1S2Kg),
          scope3Tonnes: roundTco2e(scope3Kg),
          combinedAllSourcesTonnes: roundTco2e(allSourcesTotalKg)
        }
      : null,
    facilitySummaries,
    productStats: productStats || { totalProducts: 0, exportProducts: 0, domesticProducts: 0, topProducts: [] }
  };
}

function findMatchingFacility(query, summary) {
  const foldedQuery = foldVietnamese(query);
  if (!foldedQuery || !Array.isArray(summary?.facilitySummaries)) return null;

  for (const fac of summary.facilitySummaries) {
    const foldedRef = foldVietnamese(fac.facilityReference);
    const foldedName = foldVietnamese(fac.facilityName);
    if (foldedRef && foldedQuery.includes(foldedRef)) return fac;
    if (foldedName && foldedQuery.includes(foldedName)) return fac;

    // Match key location / distinctive tokens (e.g. "binh duong", "dong nai")
    const nameTokens = foldedName
      .replace(/nha may|xuong|co so|cong ty|tnhh|det nhuom|may|dong goi|&/g, ' ')
      .split(/\s+/)
      .filter((tok) => tok.length >= 3);
    if (nameTokens.length >= 2) {
      const phrase = nameTokens.join(' ');
      if (foldedQuery.includes(phrase)) return fac;
    }
  }
  return null;
}

function isCompanyDataQuestion(query, summary) {
  if (!summary?.hasData) return false;
  const folded = foldVietnamese(query);
  if (!folded) return false;

  if (findMatchingFacility(query, summary)) {
    return true;
  }

  const companyDataPatterns = [
    /\btong phat thai\b/,
    /\bphat thai.*(cua|thang|quy|nam|nha may|co so|cong ty|doanh nghiep)\b/,
    /\b(nha may|co so|xuong|cong ty|doanh nghiep).*(phat thai|bao nhieu|lon nhat|cao nhat|scope)\b/,
    /\bnguon.*(lon nhat|cao nhat|chinh)\b/,
    /\bdiem nong\b/,
    /\bkiem ke.*(cua|thang|hien tai|cong ty)\b/,
    /\bbao nhieu\s*(sku|san pham|tco2|kgco2|co2)\b/,
    /\bsan pham.*(phat thai cao nhat|lon nhat)\b/,
    /\b(our|my)\s+(company|facility|facilities|emissions|products|inventory|scope)\b/
  ];

  return companyDataPatterns.some((pattern) => pattern.test(folded));
}

function buildDeterministicCompanyAnswer(query, summary) {
  const matchedFacility = findMatchingFacility(query, summary);
  const inv = summary.inventory;
  const periodLabel = inv ? `${String(inv.periodStart).slice(0, 10)} đến ${String(inv.periodEnd).slice(0, 10)}` : 'kỳ gần nhất';

  if (matchedFacility) {
    const top = matchedFacility.topSource;
    const topShare = top && matchedFacility.totalKg > 0
      ? ((top.co2eKg / matchedFacility.totalKg) * 100).toFixed(1)
      : '0.0';
    const lines = [
      `Dựa trên dữ liệu kiểm kê thực tế của **${summary.companyName}** (${inv ? `${inv.reference} v${inv.revision}, kỳ ${periodLabel}` : periodLabel}):`,
      `- **Cơ sở:** ${matchedFacility.facilityName} (\`${matchedFacility.facilityReference}\`)`,
      `- **Tổng phát thải ghi nhận của cơ sở:** **${formatViNumber(matchedFacility.totalTonnes)} tCO₂e** (${formatViNumber(matchedFacility.totalKg, 1)} kgCO₂e, chiếm ${matchedFacility.shareOfCompanyPct}% tổng các nguồn kiểm kê)`,
      `  - Scope 1: ${formatViNumber(matchedFacility.scope1Tonnes)} tCO₂e | Scope 2: ${formatViNumber(matchedFacility.scope2Tonnes)} tCO₂e | Scope 3: ${formatViNumber(matchedFacility.scope3Tonnes)} tCO₂e`
    ];
    if (top) {
      lines.push(
        `- **Nguồn phát thải lớn nhất:** **${top.categoryLabelVi}** (${top.scope.toUpperCase()}) với **${formatViNumber(top.co2eTonnes)} tCO₂e** (${top.activityValue != null ? `${Number(top.activityValue).toLocaleString('vi-VN')} ${top.activityUnit}, ` : ''}chiếm ${topShare}% phát thải tại cơ sở này).`
      );
    }
    if (matchedFacility.sources.length > 1) {
      lines.push('- **Chi tiết từng nguồn tại cơ sở:**');
      for (const src of matchedFacility.sources) {
        const qtyText = src.activityValue != null ? ` (${Number(src.activityValue).toLocaleString('vi-VN')} ${src.activityUnit})` : '';
        lines.push(`  - ${src.categoryLabelVi} [${src.scope.toUpperCase()}]${qtyText}: ${formatViNumber(src.co2eTonnes)} tCO₂e`);
      }
    }
    return lines.join('\n');
  }

  const lines = [
    `Tổng hợp dữ liệu carbon thực tế của **${summary.companyName}**${inv ? ` (${inv.reference} v${inv.revision}, kỳ ${periodLabel})` : ''}:`
  ];
  if (inv) {
    lines.push(
      `- **Kiểm kê Scope 1 + Scope 2:** **${formatViNumber(inv.grossScope1And2Tonnes)} tCO₂e** (Scope 1: ${formatViNumber(inv.scope1Tonnes)} tCO₂e, Scope 2: ${formatViNumber(inv.scope2Tonnes)} tCO₂e).`,
      `- **Tổng tất cả nguồn hoạt động đã ghi nhận (gồm Scope 3):** **${formatViNumber(inv.combinedAllSourcesTonnes)} tCO₂e** (Scope 3: ${formatViNumber(inv.scope3Tonnes)} tCO₂e).`
    );
  }
  if (summary.facilitySummaries.length > 0) {
    lines.push('- **Phân bổ theo cơ sở:**');
    for (const fac of summary.facilitySummaries) {
      const topLabel = fac.topSource ? ` — nguồn lớn nhất: ${fac.topSource.categoryLabelVi} (${formatViNumber(fac.topSource.co2eTonnes)} tCO₂e)` : '';
      lines.push(`  - ${fac.facilityName} (\`${fac.facilityReference}\`): **${formatViNumber(fac.totalTonnes)} tCO₂e** (${fac.shareOfCompanyPct}%)${topLabel}`);
    }
  }
  if (summary.productStats?.totalProducts > 0) {
    lines.push(
      `- **Danh mục sản phẩm:** ${summary.productStats.totalProducts} SKU (${summary.productStats.exportProducts} xuất khẩu, ${summary.productStats.domesticProducts} nội địa).`
    );
  }
  return lines.join('\n');
}

async function generateGroundedCompanyChatAnswer(query, summary) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || process.env.NODE_ENV === 'test') {
    return buildDeterministicCompanyAnswer(query, summary);
  }

  const primary = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
  const fallbacks = process.env.GEMINI_FALLBACK_MODELS
    ? process.env.GEMINI_FALLBACK_MODELS.split(',').map((m) => m.trim()).filter(Boolean)
    : DEFAULT_GEMINI_FALLBACK_MODELS;
  const models = [...new Set([primary, ...fallbacks])];

  const prompt = [
    'Bạn là Weavey, trợ lý AI kiểm kê carbon của nền tảng WeaveCarbon.',
    'Trả lời câu hỏi người dùng bằng tiếng Việt ngắn gọn, rõ ràng, CHỈ sử dụng đúng số liệu thực tế trong JSON dữ liệu doanh nghiệp dưới đây.',
    'TUYỆT ĐỐI KHÔNG tự bịa số liệu hoặc cơ sở không có trong JSON. Luôn nêu rõ tên cơ sở, kỳ báo cáo, đơn vị tCO₂e và nguồn phát thải lớn nhất nếu liên quan.',
    '',
    'Dữ liệu thực tế của doanh nghiệp hiện tại (JSON):',
    JSON.stringify(summary),
    '',
    `Câu hỏi của người dùng: ${query}`
  ].join('\n');

  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await axios.post(
        url,
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.15 }
        },
        { timeout: 15000 }
      );
      const text = response.data?.candidates?.[0]?.content?.parts
        ?.map((part) => part?.text || '')
        .join('')
        .trim();
      if (text) return text;
    } catch (error) {
      logger.warn({ model, err: error.message }, '[chat] Grounded Gemini company answer failed, trying next model/fallback');
    }
  }

  return buildDeterministicCompanyAnswer(query, summary);
}

module.exports = {
  summarizeCompanyChatData,
  findMatchingFacility,
  isCompanyDataQuestion,
  buildDeterministicCompanyAnswer,
  generateGroundedCompanyChatAnswer
};
