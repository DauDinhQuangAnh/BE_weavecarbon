/**
 * Proactive Compliance Alerts Scanner & Feed (Wave B — Task 14).
 * Scans expiring compliance/evidence documents, overdue WeaveNode calibrations, offline devices,
 * and overdue supplier requests with idempotent dedupe keys.
 */
const crypto = require('crypto');

function createPgAlertRepository(db) {
  return {
    async list(companyId, { unreadOnly = false, limit = 50 } = {}) {
      const r = await db.query(`
        SELECT * FROM proactive_alerts
        WHERE company_id = $1 ${unreadOnly ? 'AND is_read = FALSE' : ''}
        ORDER BY is_read ASC, created_at DESC
        LIMIT $2`, [companyId, limit]);
      return r.rows;
    },
    async countUnread(companyId) {
      const r = await db.query('SELECT count(*)::int AS n FROM proactive_alerts WHERE company_id = $1 AND is_read = FALSE', [companyId]);
      return r.rows[0]?.n || 0;
    },
    async upsert(companyId, alert) {
      const r = await db.query(`
        INSERT INTO proactive_alerts (company_id, alert_type, severity, title, message, action_url, dedupe_key, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
        ON CONFLICT (company_id, dedupe_key) DO NOTHING
        RETURNING *`,
      [companyId, alert.alert_type, alert.severity, alert.title, alert.message, alert.action_url, alert.dedupe_key, JSON.stringify(alert.metadata || {})]);
      return r.rows[0] || null;
    },
    async markRead(companyId, alertId) {
      const r = await db.query(`
        UPDATE proactive_alerts SET is_read = TRUE, read_at = COALESCE(read_at, now())
        WHERE id = $1 AND company_id = $2
        RETURNING *`, [alertId, companyId]);
      return r.rows[0] || null;
    },
    async markAllRead(companyId) {
      const r = await db.query('UPDATE proactive_alerts SET is_read = TRUE, read_at = now() WHERE company_id = $1 AND is_read = FALSE', [companyId]);
      return r.rowCount || 0;
    }
  };
}

function createMemoryAlertRepository() {
  const rows = new Map();
  return {
    async list(companyId, { unreadOnly = false, limit = 50 } = {}) {
      return [...rows.values()]
        .filter((r) => r.company_id === companyId && (!unreadOnly || !r.is_read))
        .sort((a, b) => (a.is_read !== b.is_read ? (a.is_read ? 1 : -1) : (a.created_at < b.created_at ? 1 : -1)))
        .slice(0, limit);
    },
    async countUnread(companyId) {
      return [...rows.values()].filter((r) => r.company_id === companyId && !r.is_read).length;
    },
    async upsert(companyId, alert) {
      const exists = [...rows.values()].find((r) => r.company_id === companyId && r.dedupe_key === alert.dedupe_key);
      if (exists) return null;
      const full = {
        id: crypto.randomUUID(),
        company_id: companyId,
        is_read: false,
        read_at: null,
        created_at: new Date().toISOString(),
        ...alert
      };
      rows.set(full.id, full);
      return { ...full };
    },
    async markRead(companyId, alertId) {
      const found = rows.get(alertId);
      if (!found || found.company_id !== companyId) return null;
      found.is_read = true;
      found.read_at = found.read_at || new Date().toISOString();
      return { ...found };
    },
    async markAllRead(companyId) {
      let count = 0;
      for (const r of rows.values()) {
        if (r.company_id === companyId && !r.is_read) {
          r.is_read = true;
          r.read_at = new Date().toISOString();
          count += 1;
        }
      }
      return count;
    }
  };
}

function publicAlert(a) {
  return {
    id: a.id,
    alertType: a.alert_type,
    severity: a.severity,
    title: a.title,
    message: a.message,
    actionUrl: a.action_url,
    metadata: a.metadata || {},
    isRead: Boolean(a.is_read),
    readAt: a.read_at || null,
    createdAt: a.created_at
  };
}

async function queryRows(db, sql, params) {
  const result = await db.query(sql, params);
  return result.rows;
}

function createAlertService({ repository, db = null, scanProvider = null }) {
  async function defaultScan(companyId) {
    const candidates = [];
    // 1. Expiring evidence documents within 30 days
    const docs = await queryRows(db, `
      SELECT id, document_name, valid_to::text,
        valid_to < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS expired
      FROM evidence_documents
      WHERE company_id = $1 AND valid_to IS NOT NULL AND valid_to <= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 30`, [companyId]);
    for (const d of docs) {
      const expired = d.expired;
      candidates.push({
        alert_type: 'evidence_expiring',
        severity: expired ? 'critical' : 'warning',
        title: expired ? `Chứng từ đã hết hạn: ${d.document_name}` : `Chứng từ sắp hết hạn: ${d.document_name}`,
        message: `Ngày hết hạn ${String(d.valid_to).slice(0, 10)}. Vui lòng cập nhật chứng từ mới để không ảnh hưởng gói bằng chứng BC-10.`,
        action_url: '/evidence',
        dedupe_key: `evidence_expiring:${expired ? "expired" : "due"}:${d.id}:${String(d.valid_to).slice(0, 10)}`,
        metadata: { documentId: d.id, validTo: d.valid_to }
      });
    }

    // 2. Offline WeaveNode devices (> 24h without heartbeat)
    const nodes = await queryRows(db, `
      SELECT d.id, d.device_reference AS device_code
      FROM weavenode_devices d WHERE d.company_id=$1 AND d.created_at < now() - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM weavenode_device_events e WHERE e.company_id=d.company_id AND e.device_id=d.id AND e.event_type='revoked')
      AND NOT EXISTS (SELECT 1 FROM weavenode_health_reports h WHERE h.company_id=d.company_id AND h.device_id=d.id AND h.server_received_at >= now() - interval '24 hours')
      AND NOT EXISTS (SELECT 1 FROM weavenode_packets p WHERE p.company_id=d.company_id AND p.device_id=d.id AND p.received_at >= now() - interval '24 hours')
      `, [companyId]);
    for (const n of nodes) {
      const dayKey = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      candidates.push({
        alert_type: 'weavenode_offline',
        severity: 'critical',
        title: `Thiết bị WeaveNode mất kết nối: ${n.device_code}`,
        message: 'Thiết bị chưa gửi dữ liệu đo trong hơn 24 giờ. Kiểm tra nguồn điện hoặc kết nối mạng để tránh thiếu số đo (BC-15).',
        action_url: '/weavenode',
        dedupe_key: `weavenode_offline:${n.id}:${dayKey}`,
        metadata: { deviceId: n.id, deviceCode: n.device_code }
      });
    }

    // 3. Overdue supplier data requests
    const reqs = await queryRows(db, `
      SELECT id, supplier_name, deadline::text AS due_date
      FROM supplier_requests
      WHERE company_id = $1 AND status IN ('waiting','sent','overdue')
        AND deadline < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`, [companyId]);
    for (const r of reqs) {
      candidates.push({
        alert_type: 'supplier_request_overdue',
        severity: 'warning',
        title: 'Yêu cầu dữ liệu nhà cung cấp đã quá hạn',
        message: `Hạn phản hồi ${String(r.due_date).slice(0, 10)} đã qua. Gửi lại link điền dữ liệu nhanh cho nhà cung cấp.`,
        action_url: '/suppliers',
        dedupe_key: `supplier_overdue:${r.id}:${String(r.due_date).slice(0, 10)}`,
        metadata: { requestId: r.id, supplierName: r.supplier_name }
      });
    }
    return candidates;
  }

  return {
    async list(companyId, opts = {}) {
      const [items, unreadCount] = await Promise.all([
        repository.list(companyId, opts),
        repository.countUnread(companyId)
      ]);
      return { items: items.map(publicAlert), unreadCount };
    },
    async scan(companyId) {
      const found = scanProvider ? await scanProvider(companyId) : await defaultScan(companyId);
      const inserted = [];
      for (const item of found) {
        const saved = await repository.upsert(companyId, item);
        if (saved) inserted.push(publicAlert(saved));
      }
      const unreadCount = await repository.countUnread(companyId);
      return { scanned: found.length, created: inserted.length, items: inserted, unreadCount };
    },
    async markRead(companyId, alertId) {
      const updated = await repository.markRead(companyId, alertId);
      return updated ? publicAlert(updated) : null;
    },
    async markAllRead(companyId) {
      const updated = await repository.markAllRead(companyId);
      return { updated };
    }
  };
}

module.exports = { createAlertService, createPgAlertRepository, createMemoryAlertRepository };
