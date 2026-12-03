const pool = require('../../config/database');
const { randomUUID } = require('crypto');
const logger = require('../../utils/logger');
const analyticsService = require('../analyticsService');
const domesticComplianceService = require('../domesticComplianceService');
const reportJobQueue = require('../reportJobQueue');
const {
    normalizeDocumentCode,
    resolveComplianceDocumentGroup,
    toDocumentStatus,
    readImportValue,
    normalizeImportStorageKey,
    normalizeImportDocumentCode
} = require('./normalizers');
const {
    getRequiredDocumentsForMarket,
    resolveDocumentTypeForMarket
} = require('./marketRequirements');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

class ExportMarketsDocumentMethods {
    async uploadDocument(companyId, marketCode, documentId, userId, fileData, options = {}) {
        const client = await pool.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }
            const normalizedMarketCode = String(marketCode || '').trim().toUpperCase();

            // Sanitize filename (prevent path traversal)
            const safeFilename = (fileData.original_filename || 'document')
                .replace(/[^a-zA-Z0-9._-]/g, '_')
                .replace(/\.\./g, '_');

            // Generate tenant-aware storage key
            const timestamp = Date.now();
            const explicitStorageKey = String(
                fileData.storage_key ||
                fileData.document_path ||
                fileData.file_path ||
                ''
            )
                .trim()
                .replace(/\\/g, '/')
                .replace(/\.\./g, '_')
                .replace(/^\/+/, '');
            const storageKey = explicitStorageKey ||
                `compliance/${companyId}/${normalizedMarketCode}/${String(documentId || 'document').replace(/[^a-zA-Z0-9._:-]/g, '_')}/${timestamp}_${safeFilename}`;
            const normalizedDocumentStatus = toDocumentStatus(fileData.status);
            const documentTarget = this._resolveDocumentTarget(
                normalizedMarketCode,
                documentId,
                fileData
            );

            // Check if document exists
            let docCheck;
            if (documentTarget.id) {
                docCheck = await client.query(
                    'SELECT id, document_code, document_name FROM compliance_documents WHERE id = $1 AND company_id = $2 AND UPPER(market_code) = $3',
                    [documentTarget.id, companyId, normalizedMarketCode]
                );
            } else {
                docCheck = await client.query(
                    `
                    SELECT id, document_code, document_name
                    FROM compliance_documents
                    WHERE company_id = $1
                      AND UPPER(market_code) = $2
                      AND LOWER(COALESCE(document_code, '')) = $3
                    LIMIT 1
                    `,
                    [companyId, normalizedMarketCode, documentTarget.document_code]
                );
            }

            let result;
            if (docCheck.rows.length > 0) {
                // Update existing document
                const updateQuery = `
                    UPDATE compliance_documents
                    SET status = $1,
                        storage_provider = $2,
                        storage_bucket = $3,
                        storage_key = $4,
                        original_filename = $5,
                        mime_type = $6,
                        file_size_bytes = $7,
                        checksum_sha256 = $8,
                        uploaded_by = $9,
                        uploaded_at = NOW(),
                        updated_at = NOW()
                    WHERE id = $10 AND company_id = $11 AND UPPER(market_code) = $12
                    RETURNING id, document_code, document_name, status, storage_provider, storage_key,
                              original_filename, mime_type, file_size_bytes, checksum_sha256, uploaded_at
                `;
                result = await client.query(updateQuery, [
                    normalizedDocumentStatus,
                    fileData.storage_provider || 'local',
                    fileData.storage_bucket || null,
                    storageKey,
                    safeFilename,
                    fileData.mime_type || 'application/octet-stream',
                    fileData.file_size_bytes || 0,
                    fileData.checksum_sha256 || null,
                    userId,
                    docCheck.rows[0].id,
                    companyId,
                    normalizedMarketCode
                ]);
            } else {
                // Create new document record
                const insertQuery = `
                    INSERT INTO compliance_documents (
                        id, company_id, market_code, document_code, document_name,
                        status, storage_provider, storage_bucket, storage_key,
                        original_filename, mime_type, file_size_bytes, checksum_sha256,
                        uploaded_by, uploaded_at
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW())
                    RETURNING id, document_code, document_name, status, storage_provider, storage_key,
                              original_filename, mime_type, file_size_bytes, checksum_sha256, uploaded_at
                `;
                result = await client.query(insertQuery, [
                    documentTarget.id || randomUUID(),
                    companyId,
                    normalizedMarketCode,
                    documentTarget.document_code || null,
                    documentTarget.document_name || 'Untitled Document',
                    normalizedDocumentStatus,
                    fileData.storage_provider || 'local',
                    fileData.storage_bucket || null,
                    storageKey,
                    safeFilename,
                    fileData.mime_type || 'application/octet-stream',
                    fileData.file_size_bytes || 0,
                    fileData.checksum_sha256 || null,
                    userId
                ]);
            }

            const resolvedDocumentMetadata =
                result.rows[0] || docCheck.rows[0] || {
                    document_code: documentTarget.document_code || null,
                    document_name: documentTarget.document_name || null,
                    id: documentTarget.id || documentId
                };
            resolvedDocumentMetadata.document_type =
                resolveDocumentTypeForMarket(
                    normalizedMarketCode,
                    resolvedDocumentMetadata.document_code || fileData.document_code
                ) ||
                fileData.document_type ||
                null;

            const productIds = Array.isArray(options.product_ids)
                ? options.product_ids
                : [];
            if (productIds.length > 0) {
                await domesticComplianceService.linkDocumentToProducts(client, {
                    companyId,
                    marketCode: normalizedMarketCode,
                    complianceDocumentId: result.rows[0].id,
                    productIds,
                    userId,
                    source: options.source || 'manual'
                });
            } else {
                const domesticMarketCode = await domesticComplianceService.resolveCompanyDomesticMarketCode(client, companyId);
                if (normalizedMarketCode === domesticMarketCode && result.rows[0]?.storage_key) {
                    const companyProductsResult = await client.query(
                        'SELECT id FROM products WHERE company_id = $1',
                        [companyId]
                    );
                    const allProductIds = companyProductsResult.rows.map((row) => row.id);
                    if (allProductIds.length > 0) {
                        await domesticComplianceService.linkDocumentToProducts(client, {
                            companyId,
                            marketCode: normalizedMarketCode,
                            complianceDocumentId: result.rows[0].id,
                            productIds: allProductIds,
                            userId,
                            source: 'manual'
                        });
                    }
                }
            }

            await this._recalculateMarketScore(client, market.id, companyId, normalizedMarketCode);
            await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                event_name: 'wc_document_uploaded',
                user_id: userId,
                company_id: companyId,
                entity_type: 'compliance_document',
                entity_id: documentId,
                payload: {
                    market_code: normalizedMarketCode,
                    document_group: resolveComplianceDocumentGroup(resolvedDocumentMetadata),
                    mode: docCheck.rows.length > 0 ? 'edit' : 'create'
                }
            }, 'wc_document_uploaded');
            await client.query('COMMIT');
            analyticsService.queuePendingDispatch(analyticsEventIds);
            this.invalidateListCache(companyId);

            return { success: true, data: result.rows[0] };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Import compliance document mappings for products.
     * Row format (flexible keys):
     * - product_id | productId | product_code | productCode | sku
     * - document_id | documentId | document_code | documentCode
     * - document_name | documentName
     * - storage_key | file_path | document_path | path | document_url
     * - status (missing|uploaded|approved|expired)
     */
    async importDocumentMappings(companyId, marketCode, userId, rows = []) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }
            const normalizedMarketCode = String(marketCode || '').trim().toUpperCase();

            const normalizedRows = Array.isArray(rows) ? rows : [];
            let imported = 0;
            let failed = 0;
            const errors = [];

            for (let index = 0; index < normalizedRows.length; index += 1) {
                const rowNumber = index + 1;
                const row = normalizedRows[index];

                try {
                    if (!row || typeof row !== 'object' || Array.isArray(row)) {
                        throw {
                            code: 'INVALID_IMPORT_ROW',
                            message: 'Row must be an object.'
                        };
                    }

                    const productId = await this._resolveProductIdFromImportRow(client, companyId, row);
                    if (!productId) {
                        throw {
                            code: 'PRODUCT_NOT_FOUND',
                            message: 'Unable to resolve product from row.'
                        };
                    }

                    const document = await this._resolveOrCreateImportDocument(
                        client,
                        companyId,
                        normalizedMarketCode,
                        userId,
                        row
                    );

                    if (!document?.id) {
                        throw {
                            code: 'DOCUMENT_NOT_FOUND',
                            message: 'Unable to resolve compliance document from row.'
                        };
                    }

                    await domesticComplianceService.linkDocumentToProducts(client, {
                        companyId,
                        marketCode: normalizedMarketCode,
                        complianceDocumentId: document.id,
                        productIds: [productId],
                        userId,
                        source: 'import'
                    });

                    imported += 1;
                } catch (rowError) {
                    failed += 1;
                    errors.push({
                        row: rowNumber,
                        code: String(rowError?.code || 'IMPORT_ERROR'),
                        message: String(rowError?.message || 'Failed to import row.')
                    });
                }
            }

            await this._recalculateMarketScore(client, market.id, companyId, normalizedMarketCode);
            await client.query('COMMIT');
            this.invalidateListCache(companyId);

            return {
                success: true,
                data: {
                    imported,
                    failed,
                    errors
                }
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Download document from a market
     */
    async getDocumentDownload(companyId, marketCode, documentId) {
        const client = await pool.connect();
        try {
            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            const query = `
                SELECT id, document_name, storage_provider, storage_bucket, storage_key,
                       original_filename, mime_type, file_size_bytes
                FROM compliance_documents
                WHERE id = $1 AND company_id = $2 AND market_code = $3
            `;
            const result = await client.query(query, [documentId, companyId, marketCode]);

            if (result.rows.length === 0) {
                return { success: false, error: 'DOCUMENT_NOT_FOUND' };
            }

            const doc = result.rows[0];
            if (!doc.storage_key) {
                return { success: false, error: 'DOCUMENT_FILE_NOT_FOUND' };
            }

            return {
                success: true,
                data: {
                    document_name: doc.document_name,
                    original_filename: doc.original_filename,
                    storage_provider: doc.storage_provider,
                    storage_bucket: doc.storage_bucket,
                    storage_key: doc.storage_key,
                    mime_type: doc.mime_type,
                    file_size_bytes: doc.file_size_bytes
                }
            };
        } finally {
            client.release();
        }
    }

    /**
     * Approve uploaded document for a market
     */
    async approveDocument(companyId, marketCode, documentId, userId) {
        const client = await pool.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }
            const normalizedMarketCode = String(marketCode || '').trim().toUpperCase();

            const documentResult = await client.query(
                `
                SELECT id, status, storage_key
                FROM compliance_documents
                WHERE id = $1
                  AND company_id = $2
                  AND UPPER(market_code) = $3
                LIMIT 1
                `,
                [documentId, companyId, normalizedMarketCode]
            );

            if (documentResult.rows.length === 0) {
                return { success: false, error: 'DOCUMENT_NOT_FOUND' };
            }

            const documentRow = documentResult.rows[0];
            const currentStatus = toDocumentStatus(documentRow.status);
            const hasStorageFile = Boolean(String(documentRow.storage_key || '').trim());

            if (!hasStorageFile || currentStatus === 'missing') {
                return {
                    success: false,
                    error: 'DOCUMENT_NOT_UPLOADED',
                    message: 'Document must be uploaded before approval.'
                };
            }

            const updateResult = await client.query(
                `
                UPDATE compliance_documents
                SET status = 'approved',
                    uploaded_by = COALESCE($4, uploaded_by),
                    uploaded_at = COALESCE(uploaded_at, NOW()),
                    updated_at = NOW()
                WHERE id = $1
                  AND company_id = $2
                  AND UPPER(market_code) = $3
                RETURNING id, document_code, document_name, status, storage_provider, storage_key,
                          original_filename, mime_type, file_size_bytes, checksum_sha256, uploaded_at
                `,
                [documentId, companyId, normalizedMarketCode, userId || null]
            );

            await this._recalculateMarketScore(client, market.id, companyId, normalizedMarketCode);
            await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                event_name: 'wc_document_approved',
                user_id: userId,
                company_id: companyId,
                entity_type: 'compliance_document',
                entity_id: documentId,
                payload: {
                    market_code: normalizedMarketCode,
                    document_group: resolveComplianceDocumentGroup(updateResult.rows[0] || documentRow)
                }
            }, 'wc_document_approved');
            await client.query('COMMIT');
            analyticsService.queuePendingDispatch(analyticsEventIds);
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
     * Remove document from a market
     */
    async removeDocument(companyId, marketCode, documentId) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            // Per requirements: mark as missing and clear storage fields (or hard delete per policy)
            const updateQuery = `
                UPDATE compliance_documents
                SET status = 'missing',
                    storage_provider = NULL,
                    storage_bucket = NULL,
                    storage_key = NULL,
                    original_filename = NULL,
                    mime_type = NULL,
                    file_size_bytes = 0,
                    checksum_sha256 = NULL,
                    uploaded_by = NULL,
                    uploaded_at = NULL,
                    updated_at = NOW()
                WHERE id = $1 AND company_id = $2 AND market_code = $3
                RETURNING id
            `;
            const updateResult = await client.query(updateQuery, [documentId, companyId, marketCode]);

            if (updateResult.rows.length === 0) {
                // If no row found in compliance_documents, it may not exist
                return { success: false, error: 'DOCUMENT_NOT_FOUND' };
            }

            // TODO: Actually remove file from storage provider here

            await this._recalculateMarketScore(client, market.id, companyId, marketCode);
            await client.query('COMMIT');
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
     * Generate compliance report for a market
     */
    async generateComplianceReport(companyId, userId, marketCode, fileFormat) {
        const client = await pool.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const market = await this._getMarketByCode(client, companyId, marketCode);
            if (!market) {
                return { success: false, error: 'MARKET_NOT_FOUND' };
            }

            await this._recalculateMarketScore(client, market.id, companyId, marketCode);
            const marketAfterRecalculate = await this._getMarketByCode(client, companyId, marketCode);
            const effectiveMarket = marketAfterRecalculate || market;

            const calculationResult = await client.query(
                `
                    SELECT p.sku,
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
                    INNER JOIN products p ON p.id = mps.product_id
                    INNER JOIN latest_product_assessment_snapshots ps
                      ON ps.product_id = p.id AND ps.company_id = p.company_id
                    WHERE mps.market_id = $1 AND p.company_id = $2
                    ORDER BY p.sku
                `,
                [effectiveMarket.id, companyId]
            );

            // Validate market status (must be ready or verified)
            if (!['ready', 'verified'].includes(effectiveMarket.status)) {
                return {
                    success: false,
                    error: 'MARKET_NOT_READY',
                    message: `Market status must be 'ready' or 'verified'. Current: ${effectiveMarket.status}`
                };
            }

            // Create a report record with storage fields
            const insertQuery = `
                INSERT INTO reports (
                    company_id, report_type, title, target_market,
                    file_format, status, created_by, metadata
                ) VALUES ($1, 'compliance', $2, $3, $4, 'processing', $5, $6)
                RETURNING id, status, created_at
            `;

            const title = `Compliance Report - ${effectiveMarket.market_name} - ${new Date().toISOString().split('T')[0]}`;
            const metadata = {
                market_code: marketCode,
                market_name: effectiveMarket.market_name,
                market_score: effectiveMarket.score,
                generated_for: 'export_compliance',
                calculation_manifest: calculationResult.rows.map((row) => ({
                    sku: row.sku,
                    authoritative: true,
                    source: 'product_assessment_snapshot',
                    calculationId: row.calculation_id,
                    calculationVersion: row.calculation_version,
                    calculatedAt: row.calculated_at,
                    engineVersion: row.engine_version,
                    methodologyVersion: row.methodology_version,
                    factorRegistryVersion: row.factor_registry_version,
                    gwpBasis: row.gwp_basis,
                    canonicalInputHash: row.canonical_input_hash,
                    legacy: Boolean(row.is_legacy)
                }))
            };

            const insertResult = await client.query(insertQuery, [
                companyId,
                title,
                marketCode,
                fileFormat,
                userId,
                JSON.stringify(metadata)
            ]);

            await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                event_name: 'wc_export_report_requested',
                user_id: userId,
                company_id: companyId,
                entity_type: 'report',
                entity_id: insertResult.rows[0].id,
                payload: {
                    market_code: String(marketCode || '').trim().toUpperCase(),
                    format: fileFormat || 'pdf'
                }
            }, 'wc_export_report_requested');

            await client.query('COMMIT');
            analyticsService.queuePendingDispatch(analyticsEventIds);
            this.invalidateListCache(companyId);

            const report = insertResult.rows[0];

            await reportJobQueue.enqueue({
                type: 'market_compliance_report',
                reportId: report.id,
                companyId
            });

            return {
                success: true,
                data: {
                    report_id: report.id,
                    status: report.status,
                    download_url: null
                }
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async _resolveProductIdFromImportRow(client, companyId, row) {
        const explicitProductId = readImportValue(row, ['product_id', 'productId']);
        if (explicitProductId) {
            const byIdResult = await client.query(
                `
                SELECT id
                FROM products
                WHERE id = $1 AND company_id = $2
                LIMIT 1
                `,
                [explicitProductId, companyId]
            );
            if (byIdResult.rows.length > 0) {
                return byIdResult.rows[0].id;
            }
        }

        const productCode = readImportValue(row, ['product_code', 'productCode', 'sku']);
        if (!productCode) {
            return null;
        }

        const byCodeResult = await client.query(
            `
            SELECT id
            FROM products
            WHERE company_id = $1
              AND sku = $2
            LIMIT 1
            `,
            [companyId, productCode]
        );

        return byCodeResult.rows[0]?.id || null;
    }

    async _resolveOrCreateImportDocument(client, companyId, marketCode, userId, row) {
        const normalizedMarketCode = String(marketCode || '').trim().toUpperCase();
        const explicitDocumentId = readImportValue(row, ['document_id', 'documentId']);
        const rawDocumentCode = readImportValue(row, ['document_code', 'documentCode']);
        const normalizedDocumentCode = normalizeImportDocumentCode(rawDocumentCode);
        const documentName =
            readImportValue(row, ['document_name', 'documentName']) ||
            (normalizedDocumentCode || 'Imported Document');
        const rawStoragePath = readImportValue(
            row,
            ['storage_key', 'document_path', 'file_path', 'path', 'document_url']
        );
        const normalizedStoragePath = normalizeImportStorageKey(rawStoragePath);
        const explicitStatus = readImportValue(row, ['status']);
        const normalizedStatus = explicitStatus
            ? toDocumentStatus(explicitStatus)
            : (normalizedStoragePath ? 'uploaded' : 'missing');

        let documentRow = null;

        if (explicitDocumentId) {
            const byIdResult = await client.query(
                `
                SELECT id, document_code, document_name, status, storage_provider, storage_bucket, storage_key,
                       original_filename, mime_type, file_size_bytes, checksum_sha256
                FROM compliance_documents
                WHERE id = $1
                  AND company_id = $2
                  AND UPPER(market_code) = $3
                LIMIT 1
                `,
                [explicitDocumentId, companyId, normalizedMarketCode]
            );
            documentRow = byIdResult.rows[0] || null;
        }

        if (!documentRow && normalizedDocumentCode) {
            const byCodeResult = await client.query(
                `
                SELECT id, document_code, document_name, status, storage_provider, storage_bucket, storage_key,
                       original_filename, mime_type, file_size_bytes, checksum_sha256
                FROM compliance_documents
                WHERE company_id = $1
                  AND UPPER(market_code) = $2
                  AND LOWER(COALESCE(document_code, '')) = $3
                LIMIT 1
                `,
                [companyId, normalizedMarketCode, normalizedDocumentCode]
            );
            documentRow = byCodeResult.rows[0] || null;
        }

        const safeFilename = readImportValue(row, ['original_filename', 'originalFilename']) ||
            (normalizedStoragePath ? normalizedStoragePath.split('/').pop() : '') ||
            `${normalizedDocumentCode || 'document'}.pdf`;
        const mimeType = readImportValue(row, ['mime_type', 'mimeType']) || 'application/octet-stream';
        const fileSizeBytesRaw = readImportValue(row, ['file_size_bytes', 'fileSizeBytes']);
        const fileSizeBytes = Number.isFinite(Number(fileSizeBytesRaw))
            ? Math.max(0, Math.trunc(Number(fileSizeBytesRaw)))
            : 0;
        const checksumSha256 = readImportValue(row, ['checksum_sha256', 'checksumSha256']) || null;

        if (!documentRow) {
            const generatedCode = normalizedDocumentCode ||
                normalizeImportDocumentCode(documentName) ||
                `imported_doc_${Date.now()}`;
            const insertResult = await client.query(
                `
                INSERT INTO compliance_documents (
                    id, company_id, market_code, document_code, document_name,
                    status, storage_provider, storage_bucket, storage_key,
                    original_filename, mime_type, file_size_bytes, checksum_sha256,
                    uploaded_by, uploaded_at, created_at, updated_at
                )
                VALUES (
                    $1, $2, $3, $4, $5,
                    $6, $7, $8, $9,
                    $10, $11, $12, $13,
                    $14, CASE WHEN $6 IN ('uploaded', 'approved') THEN NOW() ELSE NULL END, NOW(), NOW()
                )
                RETURNING id, document_code, document_name, status, storage_provider, storage_bucket, storage_key
                `,
                [
                    randomUUID(),
                    companyId,
                    normalizedMarketCode,
                    generatedCode,
                    documentName,
                    normalizedStatus,
                    normalizedStoragePath ? 'local' : null,
                    null,
                    normalizedStoragePath || null,
                    safeFilename,
                    mimeType,
                    fileSizeBytes,
                    checksumSha256,
                    userId || null
                ]
            );
            return insertResult.rows[0];
        }

        const mergedDocumentCode = normalizedDocumentCode ||
            normalizeImportDocumentCode(documentRow.document_code);
        const mergedDocumentName = documentName || documentRow.document_name || mergedDocumentCode;
        const mergedStatus = normalizedStoragePath ? normalizedStatus : toDocumentStatus(documentRow.status);
        const mergedStorageProvider = normalizedStoragePath
            ? 'local'
            : (documentRow.storage_provider || null);
        const mergedStorageKey = normalizedStoragePath || documentRow.storage_key || null;

        const updateResult = await client.query(
            `
            UPDATE compliance_documents
            SET document_code = $1,
                document_name = $2,
                status = $3,
                storage_provider = $4,
                storage_key = $5,
                original_filename = $6,
                mime_type = $7,
                file_size_bytes = $8,
                checksum_sha256 = $9,
                uploaded_by = CASE WHEN $3 IN ('uploaded', 'approved') THEN $10 ELSE uploaded_by END,
                uploaded_at = CASE WHEN $3 IN ('uploaded', 'approved') THEN NOW() ELSE uploaded_at END,
                updated_at = NOW()
            WHERE id = $11
            RETURNING id, document_code, document_name, status, storage_provider, storage_bucket, storage_key
            `,
            [
                mergedDocumentCode || null,
                mergedDocumentName || 'Imported Document',
                mergedStatus,
                mergedStorageProvider,
                mergedStorageKey,
                safeFilename,
                mimeType,
                fileSizeBytes,
                checksumSha256,
                userId || null,
                documentRow.id
            ]
        );

        return updateResult.rows[0] || documentRow;
    }

    _resolveDocumentTarget(marketCode, documentId, fileData = {}) {
        const rawDocumentId = String(documentId || '').trim();
        const normalizedMarketCode = String(marketCode || '').trim().toUpperCase();
        const explicitDocumentCode = normalizeDocumentCode(fileData.document_code);
        const templates = getRequiredDocumentsForMarket(normalizedMarketCode);

        if (UUID_REGEX.test(rawDocumentId)) {
            const template = templates.find(doc => normalizeDocumentCode(doc.code) === explicitDocumentCode);
            return {
                id: rawDocumentId,
                document_code: explicitDocumentCode || template?.code || null,
                document_name: fileData.document_name || template?.name || null
            };
        }

        const syntheticMatch = rawDocumentId.match(/^([a-z]{2,12}):(\d+)$/i);
        if (syntheticMatch) {
            const targetIndex = Number.parseInt(syntheticMatch[2], 10) - 1;
            const template = templates[targetIndex] || null;
            if (template) {
                return {
                    id: null,
                    document_code: template.code,
                    document_name: fileData.document_name || template.name
                };
            }
        }

        // LOI-038: id tạm của FE ("fallback-eu-4") không phải mã tài liệu; ưu tiên tên/mã loại
        // tài liệu gửi kèm và khớp theo danh mục yêu cầu của thị trường.
        const isTemporaryId = /^fallback-/i.test(rawDocumentId);
        const requestedName = String(fileData.document_name || '').trim();
        const templateByName = requestedName
            ? templates.find(doc => String(doc.name || '').trim().toLowerCase() === requestedName.toLowerCase())
            : null;
        const normalizedDocumentCode =
            explicitDocumentCode ||
            (templateByName ? normalizeDocumentCode(templateByName.code) : null) ||
            (isTemporaryId ? null : normalizeDocumentCode(rawDocumentId)) ||
            normalizeDocumentCode(requestedName) ||
            `document_${Date.now()}`;
        const template = templateByName ||
            templates.find(doc => normalizeDocumentCode(doc.code) === normalizedDocumentCode);

        return {
            id: null,
            document_code: normalizedDocumentCode,
            document_name: requestedName || template?.name || normalizedDocumentCode
        };
    }


}

module.exports = ExportMarketsDocumentMethods.prototype;
