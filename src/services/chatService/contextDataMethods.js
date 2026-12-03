const pool = require('../../config/database');
const { createAppError } = require('../../utils/appError');
const logger = require('../../utils/logger');
const { buildProductHotspotSuggestions } = require('./productHotspotSuggestions');
const { buildCompanyDataRecommendations } = require('./companyDataRecommendations');
const { summarizeCompanyChatData } = require('./companyChatContext');
const { compactWhitespace } = require('./helpers');

const COMPANY_RAG_TIMEOUT_MS = 25000;

class ChatContextDataMethods {
  async assertCompanyAccess(companyId, requestedCompanyId, bodyCompanyId) {
    if (bodyCompanyId && bodyCompanyId !== requestedCompanyId) {
      throw createAppError('company_id in path and body must match.', {
        statusCode: 400,
        code: 'VALIDATION_ERROR'
      });
    }

    if (requestedCompanyId !== companyId) {
      throw createAppError('Company is outside the current user context', {
        statusCode: 403,
        code: 'FORBIDDEN'
      });
    }
  }

  async assertProductAccess(companyId, requestedProductId, bodyProductId) {
    if (bodyProductId && bodyProductId !== requestedProductId) {
      throw createAppError('product_id in path and body must match.', {
        statusCode: 400,
        code: 'VALIDATION_ERROR'
      });
    }

    const result = await pool.query(
      `
        SELECT id
        FROM public.products
        WHERE id = $1 AND company_id = $2
        LIMIT 1
      `,
      [requestedProductId, companyId]
    );

    if (result.rows.length === 0) {
      throw createAppError('Product not found', {
        statusCode: 404,
        code: 'PRODUCT_NOT_FOUND'
      });
    }
  }

  async loadCompanyRecommendationData(companyId) {
    const safeQuery = async (sql) => {
      try {
        return (await pool.query(sql, [companyId])).rows;
      } catch (error) {
        logger.warn({ err: error, companyId }, '[chat] company recommendation data query failed');
        return [];
      }
    };
    const [products, evidence, inventories] = await Promise.all([
      safeQuery(`SELECT sku, name, materials_co2e, production_co2e, transport_co2e, packaging_co2e,
                        data_confidence_score
                 FROM public.products WHERE company_id = $1 AND status <> 'archived'`),
      safeQuery(`SELECT COUNT(*)::int AS total,
                        COUNT(*) FILTER (WHERE status NOT IN ('locked', 'third_party_verified'))::int AS unlocked
                 FROM public.evidence_documents WHERE company_id = $1`),
      safeQuery('SELECT COUNT(*)::int AS total FROM public.corporate_ghg_inventory_revisions WHERE company_id = $1')
    ]);
    return {
      products,
      totalEvidence: evidence[0]?.total || 0,
      unlockedEvidence: evidence[0]?.unlocked || 0,
      inventoryCount: inventories[0]?.total || 0
    };
  }

  async loadCompanyChatContext(companyId) {
    const safeQuery = async (sql) => {
      try {
        return (await pool.query(sql, [companyId])).rows;
      } catch (error) {
        logger.warn({ err: error, companyId }, '[chat] company live chat context query failed');
        return [];
      }
    };

    const [companies, facilities, inventories, productSummary] = await Promise.all([
      safeQuery('SELECT name FROM public.companies WHERE id = $1 LIMIT 1'),
      safeQuery(`SELECT DISTINCT ON (facility_reference) facility_reference, name
                 FROM public.industrial_facility_revisions
                 WHERE company_id = $1
                 ORDER BY facility_reference, revision DESC`),
      safeQuery(`SELECT inventory_reference, revision, reporting_period_start, reporting_period_end,
                        result_snapshot, activity_snapshot, created_at
                 FROM (
                   SELECT DISTINCT ON (inventory_reference)
                          inventory_reference, revision, reporting_period_start, reporting_period_end,
                          result_snapshot, activity_snapshot, created_at
                   FROM public.corporate_ghg_inventory_revisions
                   WHERE company_id = $1
                   ORDER BY inventory_reference, revision DESC, created_at DESC
                 ) latest_per_period
                 ORDER BY reporting_period_end DESC NULLS LAST, created_at DESC
                 LIMIT 6`),
      safeQuery(`SELECT COUNT(*)::int AS total_products,
                        COUNT(*) FILTER (WHERE status = 'active')::int AS active_products,
                        COUNT(*) FILTER (WHERE status = 'draft')::int AS draft_products
                 FROM public.products
                 WHERE company_id = $1 AND status <> 'archived'`)
    ]);

    return summarizeCompanyChatData({
      companyName: companies[0]?.name || null,
      facilities,
      latestInventory: inventories[0] || null,
      inventories,
      productStats: {
        totalProducts: productSummary[0]?.total_products || 0,
        exportProducts: productSummary[0]?.active_products || 0,
        domesticProducts: productSummary[0]?.draft_products || 0
      }
    });
  }

  async generateCompanyRecommendations(userId, companyId, requestedCompanyId, payload = {}) {
    await this.assertCompanyAccess(companyId, requestedCompanyId, payload.company_id);

    // Khuyến nghị từ dữ liệu thật của công ty luôn có và đứng trước; gợi ý RAG (chung, có thể
    // chậm) chỉ bổ sung phía sau và bị bỏ qua nếu lỗi/quá thời gian.
    const dataRecommendations = buildCompanyDataRecommendations(
      await this.loadCompanyRecommendationData(requestedCompanyId)
    );

    let ragResponse = null;
    let configSource = 'rule_based';
    try {
      const runtime = await this.resolveRuntimeConfigForCompany(userId, companyId);
      configSource = runtime.config_source;
      let timer;
      ragResponse = await Promise.race([
        this.callRagRecommendation(
          runtime.config,
          `/recommendations/company/${encodeURIComponent(requestedCompanyId)}`,
          {
            company_id: requestedCompanyId,
            language: compactWhitespace(payload.language) || 'vi'
          }
        ),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(createAppError('RAG backend request timed out', { statusCode: 504, code: 'CHAT_SEND_FAILED' })),
            COMPANY_RAG_TIMEOUT_MS
          );
          if (typeof timer.unref === 'function') timer.unref();
        })
      ]).finally(() => clearTimeout(timer));
    } catch (error) {
      if (dataRecommendations.length === 0) throw error;
      logger.warn({ err: error, companyId }, '[chat] RAG company recommendations unavailable; returning data-based ones');
    }

    const ragRecommendations = Array.isArray(ragResponse?.recommendations)
      ? ragResponse.recommendations.map((item) => ({ ...item, source: item?.source || 'rag' }))
      : [];

    return {
      ...(ragResponse || {}),
      company_id: requestedCompanyId,
      recommendations: [...dataRecommendations, ...ragRecommendations],
      source: ragRecommendations.length ? 'company_data+rag' : 'company_data',
      config_source: configSource
    };
  }

  // LOI-036: đề xuất dựa trên điểm nóng phát thải thật của sản phẩm (quy tắc, không gọi RAG
  // vì RAG trả về cùng một bộ đề xuất mẫu cho mọi sản phẩm).
  async generateProductSuggestions(userId, companyId, requestedProductId, payload = {}) {
    await this.assertProductAccess(companyId, requestedProductId, payload.product_id);

    const { rows } = await pool.query(
      `SELECT p.id, p.materials_co2e, p.production_co2e, p.transport_co2e, p.packaging_co2e, p.total_co2e,
              s.payload AS snapshot_payload
       FROM public.products p
       LEFT JOIN latest_product_assessment_snapshots s
         ON s.product_id = p.id AND s.company_id = p.company_id
       WHERE p.id = $1 AND p.company_id = $2
       LIMIT 1`,
      [requestedProductId, companyId]
    );
    const row = rows[0] || {};
    const snapshot = row.snapshot_payload && typeof row.snapshot_payload === 'object' ? row.snapshot_payload : {};
    const storedPerProduct = snapshot.carbonResults?.perProduct || {};
    const suggestions = buildProductHotspotSuggestions({
      perProduct: {
        materials: row.materials_co2e ?? storedPerProduct.materials,
        production: row.production_co2e ?? storedPerProduct.production,
        energy: storedPerProduct.energy,
        transport: row.transport_co2e ?? storedPerProduct.transport,
        packaging: row.packaging_co2e ?? storedPerProduct.packaging,
        total: row.total_co2e ?? storedPerProduct.total
      },
      materials: snapshot.materials,
      energySources: snapshot.energySources,
      transportLegs: snapshot.transportLegs
    });

    return {
      product_id: requestedProductId,
      suggestions,
      source: 'rule_based_hotspot',
      config_source: 'rule_based'
    };
  }
}

module.exports = ChatContextDataMethods.prototype;
