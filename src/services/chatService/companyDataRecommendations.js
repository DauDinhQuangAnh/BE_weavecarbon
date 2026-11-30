'use strict';

/**
 * Khuyến nghị cấp doanh nghiệp dựa trên dữ liệu THẬT của công ty (sản phẩm, chứng từ,
 * kiểm kê GHG). Dùng làm phần đầu của danh sách khuyến nghị trên trang Tổng quan, vì
 * dịch vụ RAG trả về bộ khuyến nghị chung (có cả thép, xi măng, nhôm) và có lúc quá chậm.
 * Đây là quy tắc tính toán, không phải mô hình AI.
 */

const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatKg = (value) => (Math.round(value * 1000) / 1000).toLocaleString('vi-VN');
const percent = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

const STAGE_ADVICE = {
  materials: {
    title: 'Giảm phát thải từ nguyên vật liệu — điểm nóng lớn nhất',
    action: 'Ưu tiên lấy dữ liệu sơ cấp từ nhà cung cấp vải/sợi và thử thay một phần sợi nguyên sinh bằng sợi tái chế có chứng nhận.',
    category: 'Phạm vi 3'
  },
  production: {
    title: 'Giảm phát thải tại xưởng sản xuất — điểm nóng lớn nhất',
    action: 'Đo điện/nhiên liệu theo công đoạn (sub-meter), tối ưu nhuộm–sấy, cân nhắc điện mặt trời áp mái cho phần điện lưới.',
    category: 'Phạm vi 1–2'
  },
  transport: {
    title: 'Giảm phát thải vận chuyển — điểm nóng lớn nhất',
    action: 'Chuyển chặng đường bộ dài sang đường thủy/đường sắt khi có thể và gom hàng để tăng hệ số chất tải.',
    category: 'Phạm vi 3'
  },
  packaging: {
    title: 'Giảm phát thải từ bao bì — điểm nóng lớn nhất',
    action: 'Giảm khối lượng bao bì, dùng carton tái chế và bỏ lớp nhựa không cần thiết.',
    category: 'Phạm vi 3'
  }
};

const STAGE_LABELS = {
  materials: 'Vật liệu',
  production: 'Sản xuất',
  transport: 'Vận chuyển',
  packaging: 'Bao bì'
};

function buildCompanyDataRecommendations(input = {}) {
  const products = Array.isArray(input.products) ? input.products : [];
  const recommendations = [];

  const stageTotals = { materials: 0, production: 0, transport: 0, packaging: 0 };
  products.forEach((product) => {
    stageTotals.materials += toNumber(product.materials_co2e);
    stageTotals.production += toNumber(product.production_co2e);
    stageTotals.transport += toNumber(product.transport_co2e);
    stageTotals.packaging += toNumber(product.packaging_co2e);
  });
  const stageSum = Object.values(stageTotals).reduce((sum, value) => sum + value, 0);

  if (stageSum > 0) {
    const [topStage, topValue] = Object.entries(stageTotals).sort((a, b) => b[1] - a[1])[0];
    const topProduct = [...products].sort((a, b) => toNumber(b[`${topStage}_co2e`]) - toNumber(a[`${topStage}_co2e`]))[0];
    const advice = STAGE_ADVICE[topStage];
    const breakdown = Object.entries(stageTotals)
      .filter(([, value]) => value > 0)
      .map(([stage, value]) => `${STAGE_LABELS[stage]} ${percent(value, stageSum)}%`)
      .join(', ');
    recommendations.push({
      id: `data-hotspot-${topStage}`,
      title: advice.title,
      description: `${STAGE_LABELS[topStage]} chiếm ${percent(topValue, stageSum)}% tổng phát thải/đơn vị của ${products.length} SKU (${breakdown}). Cao nhất: ${topProduct.sku || topProduct.name} với ${formatKg(toNumber(topProduct[`${topStage}_co2e`]))} kg CO₂e/sp. ${advice.action}`,
      impact: percent(topValue, stageSum) >= 50 ? 'Cao' : 'Trung bình',
      reduction: 'Tùy mức thay đổi; tính lại PCF sau khi có dữ liệu mới',
      difficulty: 'Trung bình',
      category: advice.category,
      source: 'company_data'
    });
  }

  const scored = products.filter((product) => product.data_confidence_score !== null && product.data_confidence_score !== undefined);
  if (scored.length > 0) {
    const avg = scored.reduce((sum, product) => sum + toNumber(product.data_confidence_score), 0) / scored.length;
    if (avg < 80) {
      const weakest = [...scored]
        .sort((a, b) => toNumber(a.data_confidence_score) - toNumber(b.data_confidence_score))
        .slice(0, 3)
        .map((product) => `${product.sku || product.name} (${Math.round(toNumber(product.data_confidence_score))}/100)`)
        .join(', ');
      recommendations.push({
        id: 'data-primary-data',
        title: 'Thay dữ liệu ước tính (proxy) bằng dữ liệu sơ cấp',
        description: `Độ tin cậy dữ liệu trung bình ${Math.round(avg)}/100. Thấp nhất: ${weakest}. Bổ sung hóa đơn điện/nhiên liệu theo công đoạn và hệ số vật liệu từ nhà cung cấp để nâng mức dữ liệu trước khi dùng cho buyer hoặc kiểm toán.`,
        impact: 'Cao',
        reduction: 'Không trực tiếp giảm phát thải; tăng độ tin cậy số liệu',
        difficulty: 'Trung bình',
        category: 'Chất lượng dữ liệu',
        source: 'company_data'
      });
    }
  }

  const unlockedEvidence = toNumber(input.unlockedEvidence);
  if (unlockedEvidence > 0) {
    recommendations.push({
      id: 'data-lock-evidence',
      title: `Duyệt và khóa ${unlockedEvidence} chứng từ chưa khóa`,
      description: `Có ${unlockedEvidence}/${toNumber(input.totalEvidence)} chứng từ chưa khóa SHA-256. Chứng từ chưa khóa không được tính vào Audit Pack và hộ chiếu số.`,
      impact: 'Trung bình',
      reduction: 'Không trực tiếp giảm phát thải; cần cho kiểm toán',
      difficulty: 'Thấp',
      category: 'Bằng chứng',
      source: 'company_data'
    });
  }

  if (toNumber(input.inventoryCount) === 0) {
    recommendations.push({
      id: 'data-ghg-inventory',
      title: 'Lập bản kiểm kê GHG doanh nghiệp đầu tiên',
      description: 'Chưa có bản kiểm kê Scope 1/2/3 nào. Lập kiểm kê từ dữ liệu hoạt động ở Báo cáo → GHG để có số liệu cho Tổng quan, Phát thải và MRV.',
      impact: 'Cao',
      reduction: 'Không trực tiếp giảm phát thải; là nền để đặt mục tiêu',
      difficulty: 'Trung bình',
      category: 'Kiểm kê',
      source: 'company_data'
    });
  }

  return recommendations;
}

module.exports = { buildCompanyDataRecommendations };
