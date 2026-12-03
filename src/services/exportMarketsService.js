const pool = require('../config/database');
const { getSchemaCapabilities } = require('../config/schemaCapabilities');
const analyticsService = require('./analyticsService');
const domesticComplianceService = require('./domesticComplianceService');
const TtlCache = require('../utils/ttlCache');
const logger = require('../utils/logger');
const {
    SUPPORTED_TARGET_MARKETS_SET,
    normalizeTargetMarkets
} = require('../constants/targetMarkets');
const { EMISSION_FACTORS_CACHE_TTL_MS, READ_CACHE_TTL_MS } = require('../config/runtime');
const {
    normalizeDocumentCode,
    parseJsonObject,
    toNonNegativeNumberOrNull,
    buildProductScopeNotes,
    groupBy
} = require('./exportMarketsService/normalizers');
const {
    DEFAULT_MARKET_CODES,
    resolveMarketName,
    getRequiredDocumentsForMarket
} = require('./exportMarketsService/marketRequirements');
const {
    ensureMarketsAndRequiredDocuments,
    ensureExportMarkets,
    ensureRequiredDocuments,
    ensureMaterialCertificationDocuments
} = require('./exportMarketsService/seeding');
const exportMarketsDocumentMethods = require('./exportMarketsService/documentMethods');

const pushTransactionalAnalyticsEvent = async (client, eventIds, payload, scope) => {
    try {
        const event = await analyticsService.enqueueEvent(client, payload);
        if (event?.id) {
            eventIds.push(event.id);
        }
    } catch (error) {
        logger.error({ err: error }, `[exportMarketsService] Failed to queue ${scope}`);
    }
};

const DOCUMENT_UPLOAD_DONE_STATUSES = new Set(['approved']);

class ExportMarketsService {
    constructor() {
        this.marketListCache = new TtlCache({
            ttlMs: READ_CACHE_TTL_MS,
            owner: 'export-markets',
            version: 'v1'
        });
        this.emissionFactorsCache = new TtlCache({
            ttlMs: EMISSION_FACTORS_CACHE_TTL_MS,
            owner: 'emission-factors',
            version: 'v1'
        });
    }

    invalidateListCache(companyId) {
        this.marketListCache.delete(companyId);
    }

    /**
     * List all market compliance data for a company
     * Returns market cards with documents, product_scope, carbon_data, recommendations
     */
    async listMarkets(companyId) {
        const cached = this.marketListCache.get(companyId);
        if (typeof cached !== 'undefined') {
            return cached;
        }

        const client = await pool.connect();
        try {
            const markets = await this._listCompanyMarkets(client, companyId);
            if (markets.length === 0) {
                return [];
            }

            // LOI-039 / LOI-043: tạo sẵn (idempotent) mục giấy tờ chứng nhận vật liệu cho mọi thị trường
            // và giấy tờ bắt buộc của thị trường nội địa, để người dùng có chỗ tải lên.
            await this._ensureUploadableDocumentSlots(client, companyId, markets);

            const marketIds = markets.map((market) => market.id).filter(Boolean);
            const marketCodes = markets.map(m => String(m.market_code || '').trim().toUpperCase());
            const docsQuery = `
                SELECT 
                    cd.id, cd.market_code, cd.document_code, cd.document_name,
                    cd.status, cd.storage_provider, cd.storage_key,
                    cd.original_filename, cd.mime_type, cd.file_size_bytes,
                    cd.checksum_sha256, cd.uploaded_by, cd.uploaded_at,
                    cd.valid_from, cd.valid_to, cd.created_at, cd.updated_at,
                    COALESCE(linked.linked_product_ids, ARRAY[]::uuid[]) AS linked_product_ids
                FROM compliance_documents cd
                LEFT JOIN (
                    SELECT
                        pcd.compliance_document_id,
                        ARRAY_AGG(DISTINCT pcd.product_id) AS linked_product_ids
                    FROM product_compliance_documents pcd
                    WHERE pcd.company_id = $1
                    GROUP BY pcd.compliance_document_id
                ) linked ON linked.compliance_document_id = cd.id
                WHERE cd.company_id = $1
                  AND UPPER(cd.market_code) = ANY($2)
                ORDER BY cd.created_at DESC
            `;
            const scopeQuery = `
                SELECT 
                    mps.id, mps.market_id, mps.product_id, mps.hs_code, mps.notes,
                    p.name as product_name, p.sku, p.total_co2e,
                    ps.id AS calculation_id,
                    ps.version AS calculation_version,
                    ps.calculated_at,
                    ps.engine_version,
                    ps.methodology_version,
                    ps.factor_registry_version,
                    ps.gwp_basis,
                    ps.canonical_input_hash,
                    ps.is_legacy
                FROM market_product_scope mps
                JOIN products p ON p.id = mps.product_id
                INNER JOIN latest_product_assessment_snapshots ps
                  ON ps.product_id = p.id AND ps.company_id = p.company_id
                WHERE mps.market_id = ANY($1)
                ORDER BY p.name ASC
            `;
            const carbonQuery = `
                SELECT 
                    mcd.id, mcd.market_id, mcd.scope, mcd.value, mcd.unit,
                    mcd.methodology, mcd.data_source, mcd.reporting_period
                FROM market_carbon_data mcd
                WHERE mcd.market_id = ANY($1)
                ORDER BY mcd.scope ASC
            `;
            const recsQuery = `
                SELECT 
                    mr.id, mr.market_id, mr.type, mr.missing_item,
                    mr.regulatory_reason, mr.impact_if_missing,
                    mr.priority, mr.status, mr.action_taken,
                    mr.document_id, mr.created_at
                FROM market_recommendations mr
                WHERE mr.market_id = ANY($1)
                ORDER BY mr.priority ASC, mr.created_at DESC
            `;

            const [
                docsResult,
                scopeResult,
                carbonResult,
                recsResult,
                emissionFactors
            ] = await Promise.all([
                pool.query(docsQuery, [companyId, marketCodes]),
                marketIds.length > 0
                    ? pool.query(scopeQuery, [marketIds])
                    : Promise.resolve({ rows: [] }),
                marketIds.length > 0
                    ? pool.query(carbonQuery, [marketIds])
                    : Promise.resolve({ rows: [] }),
                marketIds.length > 0
                    ? pool.query(recsQuery, [marketIds])
                    : Promise.resolve({ rows: [] }),
                this._getEmissionFactors()
            ]);

            // Group sub-data by market_id (or market_code for docs)
            const docsMap = {};
            const marketByCode = new Map(
                markets.map(m => [String(m.market_code || '').trim().toUpperCase(), m])
            );
            // Nhóm theo mã thị trường: thị trường chưa có dòng export_markets có id = null,
            // nhóm theo id sẽ trộn giấy tờ của nhiều thị trường với nhau.
            for (const d of docsResult.rows) {
                const docMarketCode = String(d.market_code || '').trim().toUpperCase();
                if (marketByCode.has(docMarketCode)) {
                    if (!docsMap[docMarketCode]) docsMap[docMarketCode] = [];
                    docsMap[docMarketCode].push(d);
                }
            }
            const scopeMap = groupBy(scopeResult.rows, 'market_id');
            const carbonMap = groupBy(carbonResult.rows, 'market_id');
            const recsMap = groupBy(recsResult.rows, 'market_id');

            const payload = markets.map(market => {
                const marketCode = String(market.market_code || '').trim().toUpperCase();
                const marketDocs = docsMap[marketCode] || [];

                const requiredTemplates = getRequiredDocumentsForMarket(marketCode);
                const requiredCodeSet = new Set(requiredTemplates.map(d => normalizeDocumentCode(d.code)));

                const requiredDocsByCode = new Map();
                for (const doc of marketDocs) {
                    const normalizedDocumentCode = normalizeDocumentCode(doc.document_code);
                    if (normalizedDocumentCode && !requiredDocsByCode.has(normalizedDocumentCode)) {
                        requiredDocsByCode.set(normalizedDocumentCode, doc);
                    }
                }

                const requiredDocuments = requiredTemplates.map(template => {
                    const normalizedTemplateCode = normalizeDocumentCode(template.code);
                    const existing = requiredDocsByCode.get(normalizedTemplateCode) || null;
                    const status = existing?.status || 'missing';

                    return {
                        id: existing?.id || null,
                        name: existing?.document_name || template.name,
                        document_code: template.code,
                        document_name: existing?.document_name || template.name,
                        required: true,
                        status,
                        valid_to: existing?.valid_to || null,
                        uploaded_by: existing?.uploaded_by || null,
                        uploaded_at: existing?.uploaded_at || null,
                        linked_products: Array.isArray(existing?.linked_product_ids)
                            ? existing.linked_product_ids
                            : [],
                        download_url: existing?.storage_key
                            ? `/api/export/markets/${market.market_code}/documents/${existing.id}/download`
                            : null
                    };
                });

                const requiredDocumentsUploadedCount = requiredDocuments.filter(d =>
                    DOCUMENT_UPLOAD_DONE_STATUSES.has(String(d.status || '').toLowerCase())
                ).length;

                const documentsUploadedCount = marketDocs.filter(d =>
                    DOCUMENT_UPLOAD_DONE_STATUSES.has(String(d.status || '').toLowerCase())
                ).length;

                const persistedRecommendations = (recsMap[market.id] || []).map(r => ({
                    recommendation_id: r.id,
                    type: r.type || 'document',
                    missing_item: r.missing_item,
                    regulatory_reason: r.regulatory_reason,
                    impact_if_missing: r.impact_if_missing || 'Thiếu thông tin ảnh hưởng nếu còn thiếu.',
                    priority: r.priority,
                    status: r.status,
                    document_id: r.document_id || null
                }));

                const persistedRecommendationKeySet = new Set(
                    persistedRecommendations
                        .filter(rec => String(rec.type || '').toLowerCase() === 'document')
                        .map(rec => normalizeDocumentCode(rec.missing_item || rec.document_id || ''))
                        .filter(Boolean)
                );

                const templateByCode = new Map(
                    requiredTemplates.map(template => [
                        normalizeDocumentCode(template.code),
                        template
                    ])
                );

                const autoGeneratedRecommendations = requiredDocuments
                    .filter(doc => !DOCUMENT_UPLOAD_DONE_STATUSES.has(String(doc.status || '').toLowerCase()))
                    .map((doc) => {
                        const normalizedDocCode = normalizeDocumentCode(doc.document_code || doc.document_name || '');
                        if (!normalizedDocCode || persistedRecommendationKeySet.has(normalizedDocCode)) {
                            return null;
                        }

                        const template = templateByCode.get(normalizedDocCode);
                        const regulationReference = template?.regulation_reference || 'Market compliance requirement';

                        return {
                            recommendation_id: `auto-doc-${market.id || marketCode}-${normalizedDocCode}`,
                            type: 'document',
                            missing_item: doc.document_name || template?.name || normalizedDocCode,
                            regulatory_reason: `Thiếu tài liệu bắt buộc theo yêu cầu: ${regulationReference}.`,
                            impact_if_missing: 'Chưa đủ điều kiện xuất khẩu cho thị trường này.',
                            priority: 'mandatory',
                            status: 'active',
                            document_id: doc.id || doc.document_code || null,
                            auto_generated: true
                        };
                    })
                    .filter(Boolean);

                return {
                    id: market.id,
                    market_code: market.market_code,
                    market_name: market.market_name,
                    status: market.status,
                    score: parseFloat(market.score) || 0,
                    verification_status: market.verification_status,
                    verification_date: market.verification_date,
                    verification_body: market.verification_body,
                    verification_notes: market.verification_notes,
                    required_documents: requiredDocuments,
                    required_documents_count: requiredDocuments.length,
                    required_documents_uploaded_count: requiredDocumentsUploadedCount,
                    required_documents_missing_count: requiredDocuments.length - requiredDocumentsUploadedCount,
                    documents_total_count: marketDocs.length,
                    documents_uploaded_count: documentsUploadedCount,
                    documents_missing_count: marketDocs.filter(d => String(d.status || '').toLowerCase() === 'missing').length,
                    document_requirements: requiredTemplates.map((doc, index) => ({
                        id: `${marketCode}:${index + 1}`,
                        market_code: marketCode,
                        document_code: doc.code,
                        document_name: doc.name,
                        document_type: doc.document_type || null,
                        required: true,
                        regulation_reference: doc.regulation_reference || null
                    })),
                    documents: marketDocs.map(d => ({
                        id: d.id,
                        name: d.document_name,
                        document_code: d.document_code,
                        document_name: d.document_name,
                        required: requiredCodeSet.has(normalizeDocumentCode(d.document_code)),
                        status: d.status,
                        valid_to: d.valid_to || null,
                        uploaded_by: d.uploaded_by || null,
                        uploaded_at: d.uploaded_at || null,
                        storage_provider: d.storage_provider,
                        storage_key: d.storage_key,
                        original_filename: d.original_filename,
                        mime_type: d.mime_type,
                        file_size_bytes: d.file_size_bytes,
                        checksum_sha256: d.checksum_sha256,
                        valid_from: d.valid_from,
                        updated_at: d.updated_at,
                        linked_products: Array.isArray(d.linked_product_ids) ? d.linked_product_ids : [],
                        download_url: d.storage_key
                            ? `/api/export/markets/${market.market_code}/documents/${d.id}/download`
                            : null
                    })),
                    product_scope: (scopeMap[market.id] || []).map(s => {
                        const scopeNotes = parseJsonObject(s.notes) || {};
                        return {
                            id: s.id,
                            product_id: s.product_id,
                            product_name: s.product_name,
                            sku: s.sku,
                            total_co2e: s.total_co2e,
                            carbon_authority: {
                                authoritative: true,
                                source: 'product_assessment_snapshot',
                                calculationId: s.calculation_id,
                                calculationVersion: s.calculation_version,
                                calculatedAt: s.calculated_at,
                                engineVersion: s.engine_version,
                                methodologyVersion: s.methodology_version,
                                factorRegistryVersion: s.factor_registry_version,
                                gwpBasis: s.gwp_basis,
                                canonicalInputHash: s.canonical_input_hash,
                                legacy: Boolean(s.is_legacy)
                            },
                            hs_code: s.hs_code,
                            production_site: scopeNotes.production_site || '',
                            export_volume: toNonNegativeNumberOrNull(scopeNotes.export_volume) || 0,
                            unit: scopeNotes.unit || 'pcs',
                            notes: scopeNotes.note || s.notes
                        };
                    }),
                    carbon_data: (carbonMap[market.id] || []).map(c => ({
                        id: c.id,
                        scope: c.scope,
                        value: parseFloat(c.value) || 0,
                        unit: c.unit,
                        methodology: c.methodology,
                        data_source: c.data_source,
                        reporting_period: c.reporting_period
                    })),
                    recommendations: [
                        ...persistedRecommendations,
                        ...autoGeneratedRecommendations
                    ],
                    emission_factors: emissionFactors.map(ef => ({
                        id: ef.id,
                        category: ef.category,
                        subcategory: ef.subcategory,
                        factor_value: parseFloat(ef.factor_value),
                        unit: ef.unit,
                        source: ef.source,
                        version: ef.version
                    })),
                    created_at: market.created_at,
                    updated_at: market.updated_at
                };
            });
            this.marketListCache.set(companyId, payload);
            return payload;
        } finally {
            client.release();
        }
    }

    /**
     * Perform action on a recommendation
     */
    async performRecommendationAction(companyId, marketCode, recommendationId, action) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Verify market belongs to company
            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            // Verify recommendation belongs to market
            const recQuery = `
                SELECT id, status FROM market_recommendations
                WHERE id = $1 AND market_id = $2
            `;
            const recResult = await client.query(recQuery, [recommendationId, market.id]);
            if (recResult.rows.length === 0) {
                return { success: false, error: 'RECOMMENDATION_NOT_FOUND' };
            }

            // Map action to new status (active|completed|ignored)
            const actionStatusMap = {
                'start': 'active',
                'complete': 'completed',
                'mark_completed': 'completed',
                'dismiss': 'ignored',
                'reset': 'active'
            };

            const newStatus = actionStatusMap[action];
            if (!newStatus) {
                return { success: false, error: 'INVALID_ACTION', message: `Invalid action: ${action}` };
            }

            const updateQuery = `
                UPDATE market_recommendations
                SET status = $1, action_taken = $2, updated_at = NOW()
                WHERE id = $3
                RETURNING id, status, action_taken, updated_at
            `;
            const updateResult = await client.query(updateQuery, [newStatus, action, recommendationId]);

            // Recalculate market score
            await this._recalculateMarketScore(client, market.id, companyId, marketCode);

            await client.query('COMMIT');
            this.invalidateListCache(companyId);

            return {
                success: true,
                data: updateResult.rows[0]
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Add product to market scope
     */
    async addProductToScope(companyId, marketCode, productData) {
        const client = await pool.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            // Verify product belongs to company
            const productCheck = await client.query(
                'SELECT id FROM products WHERE id = $1 AND company_id = $2',
                [productData.product_id, companyId]
            );
            if (productCheck.rows.length === 0) {
                return { success: false, error: 'PRODUCT_NOT_FOUND' };
            }

            const scopeNotes = buildProductScopeNotes(productData);
            const insertQuery = `
                INSERT INTO market_product_scope (market_id, product_id, hs_code, notes)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (market_id, product_id) DO UPDATE
                SET hs_code = EXCLUDED.hs_code, notes = EXCLUDED.notes, updated_at = NOW()
                RETURNING id, product_id, hs_code, notes
            `;
            const insertResult = await client.query(insertQuery, [
                market.id,
                productData.product_id,
                productData.hs_code || null,
                scopeNotes
            ]);

            await this._recalculateMarketScore(client, market.id, companyId, marketCode);
            await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                event_name: 'wc_market_scope_product_added',
                user_id: productData.user_id || null,
                company_id: companyId,
                entity_type: 'market_product_scope',
                entity_id: insertResult.rows[0].id,
                payload: {
                    market_code: String(marketCode || '').trim().toUpperCase()
                }
            }, 'wc_market_scope_product_added');
            await client.query('COMMIT');
            analyticsService.queuePendingDispatch(analyticsEventIds);
            this.invalidateListCache(companyId);

            return { success: true, data: insertResult.rows[0] };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Update product in market scope
     */
    async updateProductInScope(companyId, marketCode, productId, updateData) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            const existingScope = await client.query(
                `
                SELECT notes
                FROM market_product_scope
                WHERE market_id = $1 AND product_id = $2
                `,
                [market.id, productId]
            );

            if (existingScope.rows.length === 0) {
                return { success: false, error: 'PRODUCT_SCOPE_NOT_FOUND' };
            }

            const scopeNotes = buildProductScopeNotes(updateData, existingScope.rows[0].notes);
            const updateQuery = `
                UPDATE market_product_scope
                SET hs_code = COALESCE($1, hs_code),
                    notes = COALESCE($2, notes),
                    updated_at = NOW()
                WHERE market_id = $3 AND product_id = $4
                RETURNING id, product_id, hs_code, notes
            `;
            const updateResult = await client.query(updateQuery, [
                updateData.hs_code,
                scopeNotes,
                market.id,
                productId
            ]);

            await this._recalculateMarketScore(client, market.id, companyId, marketCode);
            await client.query('COMMIT');
            this.invalidateListCache(companyId);

            return { success: true, data: updateResult.rows[0] };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Remove product from market scope
     */
    async removeProductFromScope(companyId, marketCode, productId, userId = null) {
        const client = await pool.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            const deleteQuery = `
                DELETE FROM market_product_scope
                WHERE market_id = $1 AND product_id = $2
                RETURNING id
            `;
            const deleteResult = await client.query(deleteQuery, [market.id, productId]);

            if (deleteResult.rows.length === 0) {
                return { success: false, error: 'PRODUCT_SCOPE_NOT_FOUND' };
            }

            await this._recalculateMarketScore(client, market.id, companyId, marketCode);
            await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                event_name: 'wc_market_scope_product_removed',
                user_id: userId,
                company_id: companyId,
                entity_type: 'market_product_scope',
                entity_id: productId,
                payload: {
                    market_code: String(marketCode || '').trim().toUpperCase()
                }
            }, 'wc_market_scope_product_removed');
            await client.query('COMMIT');
            analyticsService.queuePendingDispatch(analyticsEventIds);
            this.invalidateListCache(companyId);

            return { success: true };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Update carbon data for a specific scope in a market
     */
    async updateCarbonData(companyId, marketCode, scope, carbonData) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            const upsertQuery = `
                INSERT INTO market_carbon_data (market_id, scope, value, unit, methodology, data_source, reporting_period)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                ON CONFLICT (market_id, scope) DO UPDATE
                SET value = EXCLUDED.value,
                    unit = EXCLUDED.unit,
                    methodology = EXCLUDED.methodology,
                    data_source = EXCLUDED.data_source,
                    reporting_period = EXCLUDED.reporting_period,
                    updated_at = NOW()
                RETURNING id, scope, value, unit, methodology, data_source, reporting_period
            `;
            const result = await client.query(upsertQuery, [
                market.id,
                scope,
                carbonData.value,
                carbonData.unit || 'tCO2e',
                carbonData.methodology || null,
                carbonData.data_source || null,
                carbonData.reporting_period || null
            ]);

            await this._recalculateMarketScore(client, market.id, companyId, marketCode);
            await client.query('COMMIT');
            this.invalidateListCache(companyId);

            return { success: true, data: result.rows[0] };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async _hasProductComplianceDocumentsTable(client) {
        void client;
        return getSchemaCapabilities().hasProductComplianceDocuments;
    }

    async _getEmissionFactors() {
        const cached = this.emissionFactorsCache.get('global');
        if (typeof cached !== 'undefined') {
            return cached;
        }

        const result = await pool.query(
            `
                SELECT id, category, subcategory, factor_value, unit, source, version
                FROM emission_factors
                ORDER BY category, subcategory
                LIMIT 50
            `
        );
        this.emissionFactorsCache.set('global', result.rows);
        return result.rows;
    }

    async _listCompanyMarkets(client, companyId) {
        const targetMarketsResult = await client.query(
            'SELECT target_markets FROM companies WHERE id = $1 LIMIT 1',
            [companyId]
        );

        const companyTargetMarkets = Array.isArray(targetMarketsResult.rows[0]?.target_markets)
            ? targetMarketsResult.rows[0].target_markets
            : [];

        const selectedCodes = normalizeTargetMarkets(
            companyTargetMarkets.length > 0 ? companyTargetMarkets : DEFAULT_MARKET_CODES
        );
        // LOI-043: luôn có thị trường nội địa để tải giấy tờ nội địa bắt buộc khi xuất bản lô hàng.
        const domesticMarketCode = await domesticComplianceService.resolveCompanyDomesticMarketCode(client, companyId);
        if (domesticMarketCode && !selectedCodes.includes(domesticMarketCode)) {
            selectedCodes.push(domesticMarketCode);
        }

        const existingMarketsResult = await client.query(
            `
                SELECT
                    em.id,
                    em.market_code,
                    em.market_name,
                    em.status,
                    em.score,
                    em.verification_status,
                    em.verification_date,
                    em.verification_body,
                    em.verification_notes,
                    em.created_at,
                    em.updated_at
                FROM export_markets em
                WHERE em.company_id = $1
                ORDER BY em.market_name ASC
            `,
            [companyId]
        );

        const existingMarketsByCode = new Map(
            existingMarketsResult.rows.map((row) => [
                String(row.market_code || '').trim().toUpperCase(),
                row
            ])
        );

        const mergedCodes = Array.from(new Set([
            ...selectedCodes,
            ...existingMarketsByCode.keys()
        ]));

        return mergedCodes.map((marketCode) => {
            const existing = existingMarketsByCode.get(marketCode);
            if (existing) {
                return existing;
            }

            return {
                id: null,
                market_code: marketCode,
                market_name: resolveMarketName(marketCode),
                status: 'draft',
                score: 0,
                verification_status: null,
                verification_date: null,
                verification_body: null,
                verification_notes: null,
                created_at: null,
                updated_at: null
            };
        }).sort((left, right) => String(left.market_name || '').localeCompare(String(right.market_name || '')));
    }

    async _ensureUploadableDocumentSlots(client, companyId, markets) {
        try {
            await this._ensureMaterialCertificationDocuments(client, companyId, markets);
            const domesticMarketCode = await domesticComplianceService.resolveCompanyDomesticMarketCode(client, companyId);
            const hasDomesticMarket = markets.some(
                (market) => String(market.market_code || '').trim().toUpperCase() === domesticMarketCode
            );
            if (hasDomesticMarket) {
                const requiredDocuments = await domesticComplianceService.listRequiredDocuments(client, domesticMarketCode);
                if (requiredDocuments.length > 0) {
                    await domesticComplianceService.ensureRequiredDocumentPlaceholders(
                        client,
                        companyId,
                        domesticMarketCode,
                        requiredDocuments
                    );
                }
            }
        } catch (error) {
            logger.warn({ err: error?.message, companyId }, '[exportMarkets] could not seed document slots');
        }
    }

    async _ensureMarketsAndRequiredDocuments(client, companyId) {
        return ensureMarketsAndRequiredDocuments(client, companyId);
    }

    async _ensureExportMarkets(client, companyId) {
        return ensureExportMarkets(client, companyId);
    }

    async _ensureRequiredDocuments(client, companyId, markets) {
        return ensureRequiredDocuments(client, companyId, markets);
    }

    async _ensureMaterialCertificationDocuments(client, companyId, markets) {
        return ensureMaterialCertificationDocuments(client, companyId, markets);
    }

    async _getMarketByCode(client, companyId, marketCode) {
        const normalizedMarketCode = String(marketCode || '').trim().toUpperCase();
        const query = `
            SELECT id, market_code, market_name, status, score
            FROM export_markets
            WHERE company_id = $1 AND UPPER(market_code) = $2
        `;
        const result = await client.query(query, [companyId, normalizedMarketCode]);
        if (result.rows[0]) {
            return result.rows[0];
        }

        if (!SUPPORTED_TARGET_MARKETS_SET.has(normalizedMarketCode)) {
            return null;
        }

        const insertResult = await client.query(
            `
                INSERT INTO export_markets (
                    company_id,
                    market_code,
                    market_name,
                    status,
                    score,
                    created_at,
                    updated_at
                )
                VALUES ($1, $2, $3, 'draft', 0, NOW(), NOW())
                ON CONFLICT (company_id, market_code) DO UPDATE
                SET market_name = EXCLUDED.market_name
                RETURNING id, market_code, market_name, status, score
            `,
            [companyId, normalizedMarketCode, resolveMarketName(normalizedMarketCode)]
        );

        return insertResult.rows[0] || null;
    }

    async _recalculateMarketScore(client, marketId, companyId, marketCode) {
        // Readiness score must match required document completion for each market.
        let score = 0;
        let status = 'draft';

        if (companyId && marketCode) {
            const requiredDocumentCodes = Array.from(
                new Set(
                    getRequiredDocumentsForMarket(marketCode)
                        .map(doc => normalizeDocumentCode(doc.code))
                        .filter(Boolean)
                )
            );

            if (requiredDocumentCodes.length > 0) {
                const docsProgressQuery = `
                    WITH required_codes AS (
                        SELECT UNNEST($3::text[]) AS code
                    ),
                    docs_by_code AS (
                        SELECT
                            LOWER(COALESCE(document_code, '')) AS code,
                            BOOL_OR(
                              LOWER(COALESCE(status, 'missing')) = 'approved'
                              AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
                            ) AS is_done
                        FROM compliance_documents
                        WHERE company_id = $1
                          AND UPPER(market_code) = UPPER($2)
                        GROUP BY LOWER(COALESCE(document_code, ''))
                    )
                    SELECT
                        COUNT(*)::int AS total,
                        COUNT(*) FILTER (WHERE COALESCE(docs_by_code.is_done, FALSE))::int AS done
                    FROM required_codes
                    LEFT JOIN docs_by_code
                      ON docs_by_code.code = required_codes.code
                `;
                const docsProgressResult = await client.query(docsProgressQuery, [
                    companyId,
                    marketCode,
                    requiredDocumentCodes
                ]);

                const totalRequired = Number(docsProgressResult.rows[0]?.total || 0);
                const doneRequired = Number(docsProgressResult.rows[0]?.done || 0);

                score = totalRequired > 0 ? (doneRequired / totalRequired) * 100 : 0;
            }

            score = Math.max(0, Math.min(100, Math.round(score * 100) / 100));

            if (score >= 100) status = 'ready';
            else if (score > 0) status = 'incomplete';
            else status = 'draft';
        }

        await client.query(
            'UPDATE export_markets SET score = $1, status = $2, updated_at = NOW() WHERE id = $3',
            [score, status, marketId]
        );
    }

}

const docDescriptors = Object.getOwnPropertyDescriptors(exportMarketsDocumentMethods);
delete docDescriptors.constructor;
Object.defineProperties(ExportMarketsService.prototype, docDescriptors);

module.exports = new ExportMarketsService();
