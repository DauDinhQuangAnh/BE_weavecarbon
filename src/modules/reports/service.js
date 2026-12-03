const pool = require('../shared/database');
const path = require('path');
const fs = require('fs');
const { UPLOADS_ROOT } = require('../shared/runtime');
const analyticsService = require('../shared/analytics');
const reportJobQueue = require('./jobQueue');
const pdfReportService = require('./pdfService');
const { createAppError } = require('../shared/errors');
const { requireAuthoritativeProductCarbon } = require('../carbon');
const { buildOfficialReportPayload } = require('./officialCarbonPayload');
const {
    normalizeUuid,
    pushTransactionalAnalyticsEvent,
    safeTrackAnalyticsEvent
} = require('./helpers');
const auditBundleServiceMethods = require('./auditBundleServiceMethods');
const datasetExportServiceMethods = require('./datasetExportServiceMethods');

const PDF_REPORT_TYPES = new Set(['product_carbon', 'batch_export', 'facility_emission', 'compliance']);

function attachPrototypeMethods(targetPrototype, ...methodPrototypes) {
    for (const proto of methodPrototypes) {
        const descriptors = Object.getOwnPropertyDescriptors(proto);
        delete descriptors.constructor;
        Object.defineProperties(targetPrototype, descriptors);
    }
}

class ReportsService {
    constructor({
        database = pool,
        analytics = analyticsService,
        jobQueue = reportJobQueue,
        pdfService = pdfReportService,
        uploadsRoot = UPLOADS_ROOT,
        loadProductCarbon = requireAuthoritativeProductCarbon
    } = {}) {
        this.database = database;
        this.analytics = analytics;
        this.jobQueue = jobQueue;
        this.pdfService = pdfService;
        this.uploadsRoot = uploadsRoot;
        this.loadProductCarbon = loadProductCarbon;
    }

    async getActiveV2Template() {
        const result = await this.database.query(
            `
                SELECT id, template_key, version, title, config
                FROM report_templates
                WHERE template_key = 'WEAVE_CARBON_TEMPLATE_v2.0'
                ORDER BY updated_at DESC
                LIMIT 1
            `
        );
        return result.rows[0] || null;
    }

    async createV2Snapshot(companyId, userId, snapshotData = {}) {
        const template = await this.getActiveV2Template();
        const requestedProductId = normalizeUuid(snapshotData.product_id || snapshotData.productId);
        if (!requestedProductId) {
            throw createAppError('productId is required for an official report snapshot.', {
                statusCode: 400,
                code: 'PRODUCT_ID_REQUIRED'
            });
        }
        const authorityRecord = await this.loadProductCarbon(
            this.database,
            requestedProductId,
            companyId
        );
        const payload = buildOfficialReportPayload(snapshotData.payload || {}, authorityRecord);
        const productId = authorityRecord.product.id;
        const sku = authorityRecord.product.sku;
        const chartData = {
            pieData: payload.pieData,
            esgRows: payload.esgRows,
            cbamRows: payload.cbamRows
        };
        const formulas = Object.fromEntries(
            payload.breakdownRows.map((row, index) => [`row_${index + 1}`, row.formula])
        );

        const result = await this.database.query(
            `
                INSERT INTO report_snapshots (
                    company_id,
                    product_id,
                    report_template_id,
                    sku,
                    snapshot_type,
                    payload,
                    style_config,
                    chart_data,
                    formulas,
                    created_by
                ) VALUES ($1,$2,$3,$4,'weave_carbon_v2',$5,$6,$7,$8,$9)
                RETURNING id, sku, snapshot_type, created_at
            `,
            [
                companyId,
                productId,
                template?.id || null,
                sku,
                JSON.stringify(payload),
                JSON.stringify(snapshotData.style_config || snapshotData.styleConfig || {}),
                JSON.stringify(chartData),
                JSON.stringify(formulas),
                userId
            ]
        );
        return {
            ...result.rows[0],
            payload,
            carbonAuthority: authorityRecord.carbonAuthority
        };
    }

    /**
     * List reports for a company with filters and pagination
     */
    async listReports(companyId, filters = {}) {
        const {
            search,
            type,
            status,
            date_from,
            date_to,
            page = 1,
            page_size = 20,
            sort_by = 'created_at',
            sort_order = 'desc'
        } = filters;

        const client = await this.database.connect();
        try {
            // Build WHERE conditions
            const conditions = ['r.company_id = $1'];
            const params = [companyId];
            let paramIndex = 2;

            if (search) {
                conditions.push(`(r.title ILIKE $${paramIndex} OR r.description ILIKE $${paramIndex})`);
                params.push(`%${search}%`);
                paramIndex++;
            }

            if (type) {
                conditions.push(`r.report_type = $${paramIndex}`);
                params.push(type);
                paramIndex++;
            }

            if (status) {
                conditions.push(`r.status = $${paramIndex}`);
                params.push(status);
                paramIndex++;
            }

            if (date_from) {
                conditions.push(`r.created_at >= $${paramIndex}`);
                params.push(date_from);
                paramIndex++;
            }

            if (date_to) {
                conditions.push(`r.created_at <= $${paramIndex}`);
                params.push(date_to);
                paramIndex++;
            }

            const whereClause = conditions.join(' AND ');

            // Count total records
            const countQuery = `
                SELECT COUNT(*) as total
                FROM reports r
                WHERE ${whereClause}
            `;
            const countResult = await client.query(countQuery, [...params]);
            const total = parseInt(countResult.rows[0].total);

            // Calculate pagination
            const offset = (page - 1) * page_size;
            const totalPages = Math.ceil(total / page_size);

            // Validate sort field
            const allowedSortFields = {
                'created_at': 'r.created_at',
                'updated_at': 'r.updated_at',
                'title': 'r.title',
                'status': 'r.status',
                'generated_at': 'r.generated_at'
            };
            const sortField = allowedSortFields[sort_by] || 'r.created_at';
            const orderDirection = sort_order === 'asc' ? 'ASC' : 'DESC';

            // Fetch reports
            const reportsQuery = `
                SELECT
                    r.id,
                    r.report_type,
                    r.title,
                    r.description,
                    r.status,
                    r.file_format,
                    r.records,
                    r.file_size_bytes,
                    r.dataset_type,
                    r.storage_provider,
                    r.storage_bucket,
                    r.storage_key,
                    r.original_filename,
                    r.download_url,
                    r.error_message,
                    r.target_market,
                    r.period_start,
                    r.period_end,
                    r.generated_at,
                    r.metadata,
                    r.created_at,
                    r.updated_at
                FROM reports r
                WHERE ${whereClause}
                ORDER BY ${sortField} ${orderDirection}
                LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
            `;
            params.push(page_size, offset);

            const reportsResult = await client.query(reportsQuery, params);

            // Format items
            const items = reportsResult.rows.map(row => this._formatReportItem(row));

            return {
                items,
                pagination: {
                    page,
                    page_size,
                    total,
                    total_pages: totalPages
                }
            };
        } finally {
            client.release();
        }
    }

    /**
     * Get a single report by ID
     */
    async getReportById(reportId, companyId) {
        const client = await this.database.connect();
        try {
            const query = `
                SELECT
                    r.id,
                    r.report_type,
                    r.title,
                    r.description,
                    r.status,
                    r.file_format,
                    r.records,
                    r.file_size_bytes,
                    r.dataset_type,
                    r.storage_provider,
                    r.storage_bucket,
                    r.storage_key,
                    r.original_filename,
                    r.download_url,
                    r.error_message,
                    r.target_market,
                    r.period_start,
                    r.period_end,
                    r.generated_at,
                    r.metadata,
                    r.created_at,
                    r.updated_at,
                    r.created_by
                FROM reports r
                WHERE r.id = $1 AND r.company_id = $2
            `;
            const result = await client.query(query, [reportId, companyId]);

            if (result.rows.length === 0) {
                return null;
            }

            const row = result.rows[0];
            return {
                ...this._formatReportItem(row),
                created_by: row.created_by
            };
        } finally {
            client.release();
        }
    }

    /**
     * Create a new report (manual creation)
     * Returns with status = 'processing'
     */
    async createReport(companyId, userId, reportData) {
        const {
            report_type,
            title,
            description,
            period_start,
            period_end,
            target_market,
            file_format = 'xlsx',
            filters = {}
        } = reportData;

        const client = await this.database.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const metadata = {
                filters,
                record_count: 0,
                total_co2e: 0,
                file_size_bytes: 0
            };

            const insertQuery = `
                INSERT INTO reports (
                    company_id,
                    report_type,
                    title,
                    description,
                    period_start,
                    period_end,
                    target_market,
                    file_format,
                    status,
                    created_by,
                    metadata
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'processing', $9, $10)
                RETURNING id, status, created_at
            `;

            const insertResult = await client.query(insertQuery, [
                companyId,
                report_type,
                title,
                description || null,
                period_start || null,
                period_end || null,
                target_market || null,
                file_format,
                userId,
                JSON.stringify(metadata)
            ]);

            await client.query('COMMIT');

            const report = insertResult.rows[0];

            await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                event_name: 'wc_report_requested',
                user_id: userId,
                company_id: companyId,
                entity_type: 'report',
                entity_id: report.id,
                payload: {
                    report_type,
                    format: file_format
                }
            }, 'wc_report_requested');

            await this.jobQueue.enqueue({
                type: 'manual_report',
                reportId: report.id,
                companyId
            });

            this.analytics.queuePendingDispatch(analyticsEventIds);
            return {
                id: report.id,
                status: report.status,
                message: 'Report generation started'
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Update report status (processing | completed | failed)
     */
    async updateReportStatus(reportId, companyId, userId, newStatus) {
        const client = await this.database.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            const selectQuery = `
                SELECT id, status, report_type, dataset_type, file_format FROM reports
                WHERE id = $1 AND company_id = $2
            `;
            const selectResult = await client.query(selectQuery, [reportId, companyId]);

            if (selectResult.rows.length === 0) {
                return { success: false, error: 'REPORT_NOT_FOUND' };
            }

            const currentStatus = selectResult.rows[0].status;

            // Validate status transition
            const validTransitions = {
                'processing': ['completed', 'failed'],
                'failed': ['processing'],       // allow retry
                'completed': []                 // terminal state
            };

            if (!validTransitions[currentStatus] || !validTransitions[currentStatus].includes(newStatus)) {
                return {
                    success: false,
                    error: 'INVALID_STATUS_TRANSITION',
                    message: `Cannot transition from ${currentStatus} to ${newStatus}`
                };
            }

            let updateQuery;
            let updateParams;

            if (newStatus === 'completed') {
                updateQuery = `
                    UPDATE reports
                    SET status = $1, generated_at = NOW(), updated_at = NOW()
                    WHERE id = $2
                    RETURNING id, status, generated_at, updated_at
                `;
                updateParams = [newStatus, reportId];
            } else {
                updateQuery = `
                    UPDATE reports
                    SET status = $1, updated_at = NOW()
                    WHERE id = $2
                    RETURNING id, status, updated_at
                `;
                updateParams = [newStatus, reportId];
            }

            const updateResult = await client.query(updateQuery, updateParams);

            const reportRow = updateResult.rows[0];
            if (newStatus === 'completed') {
                await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                    event_name: 'wc_report_generated',
                    user_id: userId,
                    company_id: companyId,
                    entity_type: 'report',
                    entity_id: reportId,
                    payload: {
                        report_type: selectResult.rows[0].report_type,
                        dataset_type: selectResult.rows[0].dataset_type || undefined,
                        format: selectResult.rows[0].file_format || 'csv'
                    }
                }, 'wc_report_generated');
            }

            if (newStatus === 'failed') {
                await pushTransactionalAnalyticsEvent(client, analyticsEventIds, {
                    event_name: 'wc_report_generation_failed',
                    user_id: userId,
                    company_id: companyId,
                    entity_type: 'report',
                    entity_id: reportId,
                    payload: {
                        report_type: selectResult.rows[0].report_type,
                        dataset_type: selectResult.rows[0].dataset_type || undefined,
                        format: selectResult.rows[0].file_format || 'csv',
                        error_code: 'status_marked_failed'
                    }
                }, 'wc_report_generation_failed');
            }

            await client.query('COMMIT');
            this.analytics.queuePendingDispatch(analyticsEventIds);

            return {
                success: true,
                data: reportRow
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Check if report file is ready for download
     */
    async checkReportFileStatus(reportId, companyId) {
        const client = await this.database.connect();
        try {
            const query = `
                SELECT id, status, storage_key, file_format, storage_provider, storage_bucket, original_filename FROM reports
                WHERE id = $1 AND company_id = $2
            `;
            const result = await client.query(query, [reportId, companyId]);

            if (result.rows.length === 0) {
                return { exists: false };
            }

            const report = result.rows[0];
            const isReady = report.status === 'completed' && report.storage_key;

            return {
                exists: true,
                isReady,
                status: report.status,
                storage_provider: report.storage_provider,
                storage_bucket: report.storage_bucket,
                storage_key: report.storage_key,
                original_filename: report.original_filename,
                file_format: report.file_format
            };
        } finally {
            client.release();
        }
    }

    /**
     * Quick status check for a single report (lightweight poll)
     */
    async getReportStatus(reportId, companyId) {
        const client = await this.database.connect();
        try {
            const query = `
                SELECT id, status, file_format, file_size_bytes, download_url, storage_key,
                       error_message, generated_at, updated_at
                FROM reports
                WHERE id = $1 AND company_id = $2
            `;
            const result = await client.query(query, [reportId, companyId]);
            if (result.rows.length === 0) return null;

            const row = result.rows[0];
            const hasFile = row.status === 'completed' && row.storage_key;
            return {
                id: row.id,
                status: row.status,
                file_format: row.file_format,
                file_size_bytes: row.file_size_bytes || 0,
                download_url: hasFile
                    ? (row.download_url || `/api/reports/${row.id}/download`)
                    : null,
                error_message: row.error_message,
                generated_at: row.generated_at,
                updated_at: row.updated_at
            };
        } finally {
            client.release();
        }
    }

    /**
     * Delete a report record and its file from storage
     */
    async deleteReport(reportId, companyId) {
        const client = await this.database.connect();
        try {
            await client.query('BEGIN');

            // Fetch report to get file info before deleting
            const selectQuery = `
                SELECT id, storage_provider, storage_key
                FROM reports
                WHERE id = $1 AND company_id = $2
            `;
            const selectResult = await client.query(selectQuery, [reportId, companyId]);
            if (selectResult.rows.length === 0) {
                await client.query('ROLLBACK');
                return { success: false, error: 'REPORT_NOT_FOUND' };
            }

            const report = selectResult.rows[0];

            // Delete from DB
            await client.query('DELETE FROM reports WHERE id = $1 AND company_id = $2', [reportId, companyId]);

            await client.query('COMMIT');

            // Best-effort file cleanup (don't fail if file removal errors)
            if (report.storage_key && (report.storage_provider === 'local' || !report.storage_provider)) {
                try {
                    const filePath = path.resolve(this.uploadsRoot, report.storage_key);
                    if (fs.existsSync(filePath)) {
                        fs.unlinkSync(filePath);
                    }
                } catch (_) { /* ignore file cleanup errors */ }
            }

            return { success: true };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    // =============================================
    // PRIVATE HELPERS
    // =============================================

    _formatReportItem(row) {
        const hasFile = row.status === 'completed' && row.storage_key;
        return {
            id: row.id,
            report_type: row.report_type,
            title: row.title,
            description: row.description,
            status: row.status,
            file_format: row.file_format,
            records: row.records || 0,
            file_size_bytes: row.file_size_bytes || 0,
            dataset_type: row.dataset_type,
            storage_provider: row.storage_provider,
            storage_key: row.storage_key,
            original_filename: row.original_filename,
            download_url: hasFile
                ? (row.download_url || `/api/reports/${row.id}/download`)
                : null,
            error_message: row.error_message,
            target_market: row.target_market,
            period_start: row.period_start,
            period_end: row.period_end,
            generated_at: row.generated_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
            metadata: row.metadata || {}
        };
    }

    /**
     * PDF types (product_carbon, batch_export, facility_emission, compliance) use pdfkit.
     * Legacy types (carbon_audit, sustainability, export_declaration) produce CSV.
     */
    async _generateRealReport(reportId, companyId) {
        const client = await this.database.connect();
        try {
            // Get report metadata
            const reportRes = await client.query(
                'SELECT report_type, period_start, period_end, target_market, file_format FROM reports WHERE id = $1 AND company_id = $2',
                [reportId, companyId]
            );
            if (reportRes.rows.length === 0) throw new Error('Report not found');

            const report = reportRes.rows[0];
            const isPdf = PDF_REPORT_TYPES.has(report.report_type) || report.file_format === 'pdf';

            let storageKey, filePath, fileSize, recordCount, originalFilename, ext;

            if (isPdf) {
                // ── PDF path ───────────────────────────────────────────────
                ext = 'pdf';
                storageKey = `reports/${companyId}/${new Date().getFullYear()}/${reportId}.${ext}`;
                filePath = path.resolve(this.uploadsRoot, storageKey);

                const { buffer, recordCount: rc } = await this.pdfService.generatePdf(report.report_type, companyId);
                recordCount = rc;

                await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
                await fs.promises.writeFile(filePath, buffer);
                fileSize = buffer.length;

                originalFilename = `${report.report_type}_${new Date().toISOString().split('T')[0]}.pdf`;
            } else {
                // ── CSV path ───────────────────────────────────────────────
                let columns, rows;

                if (report.report_type === 'carbon_audit' || report.report_type === 'sustainability') {
                    const dataRes = await client.query(`
                        SELECT p.sku, p.name, p.category, p.status, p.weight_kg,
                               p.total_co2e, p.materials_co2e, p.production_co2e,
                               p.transport_co2e, p.packaging_co2e,
                               ps.id AS calculation_id,
                               ps.version AS calculation_version,
                               ps.calculated_at,
                               ps.engine_version,
                               ps.methodology_version,
                               ps.factor_registry_version,
                               ps.gwp_basis,
                               ps.canonical_input_hash,
                               ps.is_legacy,
                               p.created_at
                        FROM products p
                        INNER JOIN latest_product_assessment_snapshots ps
                          ON ps.product_id = p.id AND ps.company_id = p.company_id
                        WHERE p.company_id = $1 AND p.status <> 'archived'
                        ORDER BY p.total_co2e DESC NULLS LAST
                    `, [companyId]);
                    columns = ['sku', 'name', 'category', 'status', 'weight_kg',
                               'total_co2e', 'materials_co2e', 'production_co2e',
                               'transport_co2e', 'packaging_co2e', 'calculation_id',
                               'calculation_version', 'calculated_at', 'engine_version',
                               'methodology_version', 'factor_registry_version', 'gwp_basis',
                               'canonical_input_hash', 'is_legacy', 'created_at'];
                    rows = dataRes.rows;
                } else if (report.report_type === 'export_declaration') {
                    const dataRes = await client.query(`
                        SELECT em.market_code, em.market_name, em.status, em.score,
                               em.verification_status, em.verification_date, em.created_at
                        FROM export_markets em
                        WHERE em.company_id = $1
                        ORDER BY em.market_code
                    `, [companyId]);
                    columns = ['market_code', 'market_name', 'status', 'score',
                               'verification_status', 'verification_date', 'created_at'];
                    rows = dataRes.rows;
                } else {
                    const dataRes = await client.query(`
                        SELECT p.sku, p.name, p.category, p.total_co2e,
                               ps.id AS calculation_id,
                               ps.version AS calculation_version,
                               ps.calculated_at,
                               ps.engine_version,
                               ps.methodology_version,
                               ps.factor_registry_version,
                               ps.gwp_basis,
                               ps.canonical_input_hash,
                               ps.is_legacy,
                               p.created_at
                        FROM products p
                        INNER JOIN latest_product_assessment_snapshots ps
                          ON ps.product_id = p.id AND ps.company_id = p.company_id
                        WHERE p.company_id = $1 AND p.status <> 'archived'
                        ORDER BY p.created_at DESC
                    `, [companyId]);
                    columns = ['sku', 'name', 'category', 'total_co2e',
                               'calculation_id', 'calculation_version', 'calculated_at',
                               'engine_version', 'methodology_version',
                               'factor_registry_version', 'gwp_basis',
                               'canonical_input_hash', 'is_legacy', 'created_at'];
                    rows = dataRes.rows;
                }

                ext = 'csv';
                storageKey = `reports/${companyId}/${new Date().getFullYear()}/${reportId}.${ext}`;
                filePath = path.resolve(this.uploadsRoot, storageKey);
                fileSize = await this._writeCsvFile(filePath, columns, rows);
                recordCount = rows.length;
                originalFilename = `report_${reportId}_${new Date().toISOString().split('T')[0]}.${ext}`;
            }

            await client.query(`
                UPDATE reports
                SET status = 'completed',
                    storage_provider = 'local',
                    storage_key = $1,
                    original_filename = $2,
                    download_url = $3,
                    file_size_bytes = $4,
                    records = $5,
                    file_format = $8,
                    generated_at = NOW(),
                    updated_at = NOW()
                WHERE id = $6 AND company_id = $7
            `, [storageKey, originalFilename, `/api/reports/${reportId}/download`, fileSize, recordCount, reportId, companyId, ext]);

            await safeTrackAnalyticsEvent({
                event_name: 'wc_report_generated',
                company_id: companyId,
                entity_type: 'report',
                entity_id: reportId,
                payload: {
                    report_type: report.report_type,
                    format: report.file_format || 'csv'
                }
            }, 'wc_report_generated');

        } catch (error) {
            await client.query(`
                UPDATE reports
                SET status = 'failed', error_message = $1, updated_at = NOW()
                WHERE id = $2
            `, [error.message, reportId]).catch(() => {});
            await safeTrackAnalyticsEvent({
                event_name: 'wc_report_generation_failed',
                company_id: companyId,
                entity_type: 'report',
                entity_id: reportId,
                payload: {
                    report_type: 'manual_report',
                    format: 'csv',
                    error_code: String(error.code || error.message || 'report_generation_failed')
                }
            }, 'wc_report_generation_failed');
            throw error;
        } finally {
            client.release();
        }
    }
}

attachPrototypeMethods(
    ReportsService.prototype,
    auditBundleServiceMethods,
    datasetExportServiceMethods
);

const reportsService = new ReportsService();

module.exports = reportsService;
module.exports.ReportsService = ReportsService;
module.exports.createReportsService = (dependencies) => new ReportsService(dependencies);
