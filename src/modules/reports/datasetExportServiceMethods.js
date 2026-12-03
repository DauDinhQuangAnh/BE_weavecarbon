const { once } = require('events');
const path = require('path');
const fs = require('fs');
const {
    pushTransactionalAnalyticsEvent,
    safeTrackAnalyticsEvent
} = require('./helpers');

class DatasetExportServiceMethods {
    async createDatasetExport(companyId, userId, exportData) {
        const { dataset_type, file_format = 'csv', title } = exportData;

        const client = await this.database.connect();
        const analyticsEventIds = [];
        try {
            await client.query('BEGIN');

            // Get count of records for this dataset
            const recordCount = await this._getDatasetCount(client, companyId, dataset_type);

            const autoTitle = title || `${dataset_type} export - ${new Date().toISOString().split('T')[0]}`;

            const insertQuery = `
                INSERT INTO reports (
                    company_id,
                    report_type,
                    title,
                    dataset_type,
                    file_format,
                    status,
                    records,
                    created_by,
                    metadata
                ) VALUES ($1, 'dataset_export', $2, $3, $4, 'processing', $5, $6, $7)
                RETURNING id, status, records, created_at
            `;

            const metadata = {
                dataset_type,
                export_started_at: new Date().toISOString()
            };

            const insertResult = await client.query(insertQuery, [
                companyId,
                autoTitle,
                dataset_type,
                file_format,
                recordCount,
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
                entity_id: report.report_id || report.id,
                payload: {
                    report_type: 'dataset_export',
                    dataset_type,
                    format: file_format
                }
            }, 'wc_report_requested');

            await this.jobQueue.enqueue({
                type: 'dataset_export',
                reportId: report.id,
                companyId,
                datasetType: dataset_type,
                fileFormat: file_format
            });

            this.analytics.queuePendingDispatch(analyticsEventIds);
            return {
                report_id: report.id,
                status: report.status,
                records: report.records,
                download_url: null // will be available once completed
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Get export source counts for a specific dataset type
     */
    async getExportSourceCount(companyId, datasetType) {
        const client = await this.database.connect();
        try {
            const count = await this._getDatasetCount(client, companyId, datasetType);
            return {
                dataset_type: datasetType,
                count,
                last_updated: new Date().toISOString()
            };
        } finally {
            client.release();
        }
    }

    /**
     * Get all export source counts in one call (consolidated)
     */
    async getAllExportSourceCounts(companyId) {
        const client = await this.database.connect();
        try {
            const result = await client.query(
                `
                    SELECT
                        (SELECT COUNT(*)::int FROM products WHERE company_id = $1 AND status <> 'archived') AS products,
                        (SELECT COUNT(*)::int FROM carbon_calculations WHERE company_id = $1) AS activity,
                        (SELECT COUNT(*)::int FROM audit_trail WHERE company_id = $1) AS audit,
                        (SELECT COUNT(*)::int FROM company_members WHERE company_id = $1) AS users,
                        (SELECT COUNT(*)::int FROM reports WHERE company_id = $1) AS history,
                        (SELECT COUNT(*)::int FROM carbon_targets WHERE company_id = $1) AS analytics,
                        1::int AS company
                `,
                [companyId]
            );

            return {
                products: Number(result.rows[0]?.products || 0),
                activity: Number(result.rows[0]?.activity || 0),
                audit: Number(result.rows[0]?.audit || 0),
                users: Number(result.rows[0]?.users || 0),
                history: Number(result.rows[0]?.history || 0),
                analytics: Number(result.rows[0]?.analytics || 0),
                company: Number(result.rows[0]?.company || 0)
            };
        } finally {
            client.release();
        }
    }

    async _getDatasetCount(client, companyId, datasetType) {
        const countQueries = {
            'product': `SELECT COUNT(*) as count FROM products WHERE company_id = $1 AND status <> 'archived'`,
            'activity': `SELECT COUNT(*) as count FROM carbon_calculations WHERE company_id = $1`,
            'audit': `SELECT COUNT(*) as count FROM audit_trail WHERE company_id = $1`,
            'users': `SELECT COUNT(*) as count FROM company_members WHERE company_id = $1`,
            'history': `SELECT COUNT(*) as count FROM reports WHERE company_id = $1`,
            'analytics': `SELECT COUNT(*) as count FROM carbon_targets WHERE company_id = $1`,
            'company': `SELECT 1 as count`
        };

        const countQuery = countQueries[datasetType];
        if (!countQuery) {
            return 0;
        }

        const params = datasetType === 'company' ? [] : [companyId];
        const result = await client.query(countQuery, params);
        return parseInt(result.rows[0].count) || 0;
    }

    // =============================================
    // REAL DATA QUERIES (per dataset type)
    // =============================================

    /**
     * Get the SELECT query + columns for each dataset type.
     * Returns { query, params, columns }
     */
    _getDatasetQuery(companyId, datasetType) {
        const queries = {
            'product': {
                query: `
                    SELECT p.sku, p.name, p.category, p.status, p.weight_kg,
                           p.total_co2e, p.materials_co2e, p.production_co2e,
                           p.transport_co2e, p.packaging_co2e,
                           p.data_confidence_score,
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
                    WHERE p.company_id = $1
                      AND p.status <> 'archived'
                    ORDER BY p.created_at DESC
                `,
                params: [companyId],
                columns: ['sku', 'name', 'category', 'status', 'weight_kg',
                          'total_co2e', 'materials_co2e', 'production_co2e',
                          'transport_co2e', 'packaging_co2e',
                          'data_confidence_score', 'calculation_id',
                          'calculation_version', 'calculated_at', 'engine_version',
                          'methodology_version', 'factor_registry_version', 'gwp_basis',
                          'canonical_input_hash', 'is_legacy', 'created_at']
            },
            'activity': {
                query: `
                    SELECT cc.id AS calculation_id,
                           cc.calculation_type, cc.period_start, cc.period_end,
                           cc.materials_co2e, cc.production_co2e, cc.transport_co2e,
                           cc.packaging_co2e, cc.total_co2e, cc.methodology,
                           cc.emission_factor_version, cc.engine_version,
                           cc.methodology_version, cc.factor_registry_version,
                           cc.gwp_basis, cc.calculated_at, cc.canonical_input_hash,
                           cc.is_legacy, cc.notes, cc.created_at,
                           p.name AS product_name, p.sku AS product_sku
                    FROM carbon_calculations cc
                    LEFT JOIN products p ON p.id = cc.product_id
                    WHERE cc.company_id = $1
                    ORDER BY cc.created_at DESC
                `,
                params: [companyId],
                columns: ['calculation_id', 'calculation_type', 'period_start', 'period_end',
                          'materials_co2e', 'production_co2e', 'transport_co2e',
                          'packaging_co2e', 'total_co2e', 'methodology',
                          'emission_factor_version', 'engine_version',
                          'methodology_version', 'factor_registry_version', 'gwp_basis',
                          'calculated_at', 'canonical_input_hash', 'is_legacy',
                          'notes', 'created_at',
                          'product_name', 'product_sku']
            },
            'audit': {
                // Nhật ký kiểm toán thật (audit_trail) của chính công ty, không phải phép tính carbon.
                query: `
                    SELECT at.created_at, at.data_group, at.changed_field,
                           at.old_value, at.new_value, at.reason, at.notes,
                           u.email AS changed_by_email,
                           at.evidence_document_id
                    FROM audit_trail at
                    LEFT JOIN users u ON u.id = at.changed_by
                    WHERE at.company_id = $1
                    ORDER BY at.created_at DESC
                    LIMIT 5000
                `,
                params: [companyId],
                columns: ['created_at', 'data_group', 'changed_field', 'old_value',
                          'new_value', 'reason', 'notes', 'changed_by_email',
                          'evidence_document_id']
            },
            'users': {
                query: `
                    SELECT u.email, u.full_name, cm.role, cm.status,
                           cm.last_login, cm.created_at
                    FROM company_members cm
                    JOIN users u ON u.id = cm.user_id
                    WHERE cm.company_id = $1
                    ORDER BY cm.created_at DESC
                `,
                params: [companyId],
                columns: ['email', 'full_name', 'role', 'status', 'last_login', 'created_at']
            },
            'history': {
                query: `
                    SELECT r.title, r.report_type, r.dataset_type, r.status,
                           r.file_format, r.records, r.file_size_bytes,
                           r.generated_at, r.created_at
                    FROM reports r
                    WHERE r.company_id = $1
                    ORDER BY r.created_at DESC
                `,
                params: [companyId],
                columns: ['title', 'report_type', 'dataset_type', 'status',
                          'file_format', 'records', 'file_size_bytes',
                          'generated_at', 'created_at']
            },
            'analytics': {
                query: `
                    SELECT ct.year, ct.month, ct.target_co2e, ct.actual_co2e,
                           ct.reduction_percentage, ct.created_at
                    FROM carbon_targets ct
                    WHERE ct.company_id = $1
                    ORDER BY ct.year DESC, ct.month DESC
                `,
                params: [companyId],
                columns: ['year', 'month', 'target_co2e', 'actual_co2e',
                          'reduction_percentage', 'created_at']
            },
            'company': {
                query: `
                    SELECT c.name, c.industry, c.country, c.created_at
                    FROM companies c
                    JOIN company_members cm ON cm.company_id = c.id
                    WHERE cm.company_id = (
                        SELECT company_id FROM company_members WHERE company_id = $1 LIMIT 1
                    )
                    LIMIT 1
                `,
                params: [companyId],
                columns: ['name', 'industry', 'country', 'created_at']
            }
        };

        return queries[datasetType] || null;
    }

    /**
     * Get raw dataset rows as JSON (for FE XLSX generation)
     */
    async getExportData(companyId, datasetType) {
        const datasetDef = this._getDatasetQuery(companyId, datasetType);
        if (!datasetDef) {
            return { columns: [], rows: [], total: 0 };
        }

        const client = await this.database.connect();
        try {
            const result = await client.query(datasetDef.query, datasetDef.params);
            return {
                dataset_type: datasetType,
                columns: datasetDef.columns,
                rows: result.rows,
                total: result.rows.length
            };
        } finally {
            client.release();
        }
    }

    // =============================================
    // CSV HELPERS
    // =============================================

    /**
     * Escape a value for CSV: wrap in quotes if it contains comma, newline, or quote
     */
    _csvEscape(val) {
        if (val === null || val === undefined) return '';
        let str = String(val);
        // Neutralise CSV/formula injection: Excel/Sheets execute cells starting with
        // = + - @ (or tab/CR). Prefix with an apostrophe unless the value is a plain
        // number (so legitimate negatives like -5.2 are preserved).
        if (/^[=+\-@\t\r]/.test(str) && !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(str.trim())) {
            str = "'" + str;
        }
        if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
            return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
    }

    /**
     * Convert rows + columns to CSV string
     */
    _rowsToCsv(columns, rows) {
        const header = columns.map(c => this._csvEscape(c)).join(',');
        const lines = rows.map(row =>
            columns.map(col => this._csvEscape(row[col])).join(',')
        );
        return header + '\n' + lines.join('\n');
    }

    async _writeCsvFile(filePath, columns, rows) {
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });

        const stream = fs.createWriteStream(filePath, { encoding: 'utf8' });
        let fileSize = 0;
        const completionPromise = new Promise((resolve, reject) => {
            stream.once('finish', () => resolve(fileSize));
            stream.once('error', reject);
        });

        const writeLine = async (line) => {
            fileSize += Buffer.byteLength(line, 'utf8');
            if (!stream.write(line)) {
                await once(stream, 'drain');
            }
        };

        try {
            await writeLine(`${columns.map((column) => this._csvEscape(column)).join(',')}\n`);
            for (const row of rows) {
                await writeLine(`${columns.map((column) => this._csvEscape(row[column])).join(',')}\n`);
            }
            stream.end();
            return await completionPromise;
        } catch (error) {
            stream.destroy(error);
            throw error;
        }
    }

    // =============================================
    // REAL FILE GENERATION
    // =============================================

    /**
     * Generate a real CSV file from SQL data and save to local storage.
     * Updates the report record with actual file info.
     */
    async _generateRealExport(reportId, companyId, datasetType, fileFormat) {
        const client = await this.database.connect();
        try {
            // 1. Query real data
            const datasetDef = this._getDatasetQuery(companyId, datasetType);
            if (!datasetDef) {
                throw new Error(`Unknown dataset type: ${datasetType}`);
            }

            const result = await client.query(datasetDef.query, datasetDef.params);
            const rows = result.rows;
            const recordCount = rows.length;

            // 2. Write CSV content to local storage without building one giant string in memory
            const ext = 'csv'; // Phase 1: always CSV for reliability
            const storageKey = `reports/${companyId}/exports/${datasetType}_${reportId}.${ext}`;
            const filePath = path.resolve(this.uploadsRoot, storageKey);
            const fileSize = await this._writeCsvFile(filePath, datasetDef.columns, rows);
            const originalFilename = `${datasetType}_export_${new Date().toISOString().split('T')[0]}.${ext}`;

            // 4. Update report record with real file info
            await client.query(`
                UPDATE reports
                SET status = 'completed',
                    storage_provider = 'local',
                    storage_key = $1,
                    original_filename = $2,
                    download_url = $3,
                    file_size_bytes = $4,
                    records = $5,
                    file_format = 'csv',
                    generated_at = NOW(),
                    updated_at = NOW()
                WHERE id = $6 AND company_id = $7
            `, [storageKey, originalFilename, `/api/reports/${reportId}/download`, fileSize, recordCount, reportId, companyId]);

            await safeTrackAnalyticsEvent({
                event_name: 'wc_report_generated',
                company_id: companyId,
                entity_type: 'report',
                entity_id: reportId,
                payload: {
                    report_type: 'dataset_export',
                    dataset_type: datasetType,
                    format: fileFormat || 'csv'
                }
            }, 'wc_report_generated');

        } catch (error) {
            // Mark as failed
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
                    report_type: 'dataset_export',
                    dataset_type: datasetType,
                    format: fileFormat || 'csv',
                    error_code: String(error.code || error.message || 'report_generation_failed')
                }
            }, 'wc_report_generation_failed');
            throw error;
        } finally {
            client.release();
        }
    }
}

module.exports = DatasetExportServiceMethods.prototype;
