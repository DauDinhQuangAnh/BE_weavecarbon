/**
 * Guided Goal Workflows & Global Command Palette Search (Wave B — Tasks 15-18).
 */
const { publicDefinitions } = require('./definitions');

const GUIDED_GOALS = {
  mau06: {
    id: 'mau06',
    title: 'Kiểm kê KNK Việt Nam (Mẫu 06)',
    description: 'Hoàn thiện dữ liệu hoạt động, hệ số phát thải và báo cáo rà soát Mẫu 06.',
    recommendedRoutes: ['/overview', '/facilities', '/activity-data', '/emissions', '/vietnam-carbon', '/evidence', '/report-builder'],
    steps: [
      { id: 'facilities', label: 'Thiết lập cơ sở & ranh giới kiểm kê', href: '/facilities' },
      { id: 'invoices', label: 'Nhập hóa đơn điện & nhiên liệu (hoặc OCR / Excel)', href: '/activity-data' },
      { id: 'ghg', label: 'Tổng hợp Kiểm kê KNK Scope 1 & 2', href: '/emissions' },
      { id: 'mrv', label: 'Rà soát Mẫu 06 & hồ sơ VN MRV', href: '/vietnam-carbon' },
      { id: 'bc02', label: 'Xuất Báo cáo AI BC-02 kiểm tra độ sẵn sàng', href: '/report-builder' }
    ]
  },
  pcf_buyer: {
    id: 'pcf_buyer',
    title: 'Tính PCF & Gửi Buyer Quốc Tế',
    description: 'Tính dấu chân carbon sản phẩm, thu thập số liệu nhà cung cấp và chia sẻ bản EN.',
    recommendedRoutes: ['/overview', '/products', '/suppliers', '/logistics', '/evidence', '/report-builder'],
    steps: [
      { id: 'products', label: 'Khai báo sản phẩm & định mức BOM', href: '/products' },
      { id: 'suppliers', label: 'Gửi Magic-Link lấy dữ liệu carbon nhà cung cấp', href: '/suppliers' },
      { id: 'evidence', label: 'Đóng gói bằng chứng sản phẩm (BC-10)', href: '/evidence' },
      { id: 'bc04_en', label: 'Xuất Báo cáo AI BC-04 bản tiếng Anh & tạo link chia sẻ', href: '/report-builder' }
    ]
  },
  export_dossier: {
    id: 'export_dossier',
    title: 'Hồ sơ Xuất khẩu & Tuân thủ Thị trường',
    description: 'Quản lý lô hàng logistics, sàng lọc tuân thủ thị trường và xuất báo cáo carbon xuất khẩu.',
    recommendedRoutes: ['/overview', '/products', '/logistics', '/export', '/verification', '/report-builder'],
    steps: [
      { id: 'shipment', label: 'Tạo lô hàng & chặng vận chuyển', href: '/logistics' },
      { id: 'docs', label: 'Chuẩn bị hồ sơ tuân thủ & carbon xuất khẩu', href: '/export' },
      { id: 'compliance', label: 'Rà soát chứng từ & xác minh nội bộ', href: '/verification' },
      { id: 'report', label: 'Xuất Báo cáo AI BC-05 / BC-13 / BC-14', href: '/report-builder' }
    ]
  },
  weavenode_mrv: {
    id: 'weavenode_mrv',
    title: 'Đo lường trực tiếp WeaveNode (Thí điểm)',
    description: 'Kết nối đồng hồ đo năng lượng và đối soát tự động với hóa đơn (bật cờ thí điểm WeaveNode).',
    recommendedRoutes: ['/overview', '/connected-data', '/activity-data', '/evidence', '/report-builder'],
    steps: [
      { id: 'device', label: 'Đăng ký thiết bị & điểm đo WeaveNode', href: '/connected-data' },
      { id: 'reconcile', label: 'Đối soát đồng hồ với hóa đơn điện', href: '/activity-data' },
      { id: 'gaps', label: 'Rà soát cảnh báo thiếu dữ liệu đo', href: '/inbox' },
      { id: 'bc15', label: 'Xuất Báo cáo AI BC-15 vận hành WeaveNode', href: '/report-builder' }
    ]
  }
};

const STATIC_ROUTES = [
  { label: 'Tổng quan (Overview)', href: '/overview', category: 'page', keywords: 'dashboard home kpi' },
  { label: 'Báo cáo AI (BC-01..BC-15)', href: '/report-builder', category: 'page', keywords: 'ai report pdf xlsx cbam' },
  { label: 'Cơ sở & Quy trình sản xuất', href: '/facilities', category: 'page', keywords: 'facility process boundary allocation' },
  { label: 'Sản phẩm & PCF', href: '/products', category: 'page', keywords: 'product carbon footprint bom sku passport' },
  { label: 'Dữ liệu hoạt động, OCR & Nhập Excel', href: '/activity-data', category: 'page', keywords: 'invoice hoa don dien nhien lieu ocr excel import dql' },
  { label: 'Kho chứng từ (Evidence)', href: '/evidence', category: 'page', keywords: 'evidence bundle verifier buyer sha256' },
  { label: 'Nhà cung cấp & Magic-Link', href: '/suppliers', category: 'page', keywords: 'supplier portal scope 3 materiality' },
  { label: 'Logistics & Lô hàng vận chuyển', href: '/logistics', category: 'page', keywords: 'shipment transport logistics map defra' },
  { label: 'Phát thải & Điểm nóng (Scope 1-2-3)', href: '/emissions', category: 'page', keywords: 'scope 1 2 3 ghg inventory hotspot pareto' },
  { label: 'Giảm phát thải & What-If', href: '/mitigation-operations', category: 'page', keywords: 'mitigation initiative scenario what-if simulator' },
  { label: 'Carbon Việt Nam & Mẫu 06 (VN MRV)', href: '/vietnam-carbon', category: 'page', keywords: 'mau 06 mrv nd 06 vietnam carbon' },
  { label: 'Xuất khẩu & Tuân thủ thị trường', href: '/export', category: 'page', keywords: 'export customs packing list eu reach gpsr cbam' },
  { label: 'Kiểm toán, Xác minh & Nhật ký', href: '/verification', category: 'page', keywords: 'audit log trail verification lineage pack' },
  { label: 'Hộp thư cảnh báo (Inbox)', href: '/inbox', category: 'page', keywords: 'alerts notification inbox' },
  { label: 'Gói dịch vụ & Thanh toán', href: '/billing', category: 'page', keywords: 'billing plan pricing vnpay' },
  { label: 'Cài đặt, Chế độ vận hành & Pilot Flags', href: '/settings', category: 'page', keywords: 'company settings mode pilot security mfa' }
];

function createPgGuidedRepository(db) {
  return {
    async get(companyId) {
      const r = await db.query('SELECT * FROM company_guided_goals WHERE company_id = $1', [companyId]);
      return r.rows[0] || null;
    },
    async upsert(companyId, userId, state) {
      try {
        const r = await db.query(`
          INSERT INTO company_guided_goals (company_id, active_goal, focused_mode, completed_steps, workspace_profile, updated_by, updated_at)
          VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, now())
          ON CONFLICT (company_id) DO UPDATE SET
            active_goal = EXCLUDED.active_goal,
            focused_mode = EXCLUDED.focused_mode,
            completed_steps = EXCLUDED.completed_steps,
            workspace_profile = EXCLUDED.workspace_profile,
            updated_by = EXCLUDED.updated_by,
            updated_at = now()
          RETURNING *`,
        [
          companyId,
          state.active_goal,
          Boolean(state.focused_mode),
          JSON.stringify(state.completed_steps || []),
          JSON.stringify(state.workspace_profile || {}),
          userId || null
        ]);
        return r.rows[0];
      } catch (err) {
        // Backward-compatible fallback if migration 063 has not been applied yet.
        if (err && err.code === '42703') {
          const r = await db.query(`
            INSERT INTO company_guided_goals (company_id, active_goal, focused_mode, completed_steps, updated_by, updated_at)
            VALUES ($1, $2, $3, $4::jsonb, $5, now())
            ON CONFLICT (company_id) DO UPDATE SET
              active_goal = EXCLUDED.active_goal,
              focused_mode = EXCLUDED.focused_mode,
              completed_steps = EXCLUDED.completed_steps,
              updated_by = EXCLUDED.updated_by,
              updated_at = now()
            RETURNING *`,
          [companyId, state.active_goal, Boolean(state.focused_mode), JSON.stringify(state.completed_steps || []), userId || null]);
          return r.rows[0];
        }
        throw err;
      }
    }
  };
}

function createMemoryGuidedRepository() {
  const map = new Map();
  return {
    async get(companyId) {
      return map.get(companyId) ? { ...map.get(companyId) } : null;
    },
    async upsert(companyId, userId, state) {
      const saved = { company_id: companyId, updated_by: userId || null, updated_at: new Date().toISOString(), ...state };
      map.set(companyId, saved);
      return { ...saved };
    }
  };
}

async function safeRows(db, sql, params) {
  if (!db) return [];
  try {
    return (await db.query(sql, params)).rows || [];
  } catch {
    return [];
  }
}

function createWorkspaceService({ guidedRepository, db = null, reportRepository = null }) {
  return {
    async getGuided(companyId) {
      const saved = await guidedRepository.get(companyId);
      const activeGoal = saved?.active_goal && GUIDED_GOALS[saved.active_goal] ? saved.active_goal : 'mau06';
      const focusedMode = Boolean(saved?.focused_mode);
      const manualSteps = Array.isArray(saved?.completed_steps) ? saved.completed_steps : [];
      const goal = GUIDED_GOALS[activeGoal];
      const completedSet = new Set(manualSteps);

      // Compute lightweight live signals when DB is present
      if (db) {
        const [prodCount, reportCount] = await Promise.all([
          safeRows(db, 'SELECT count(*)::int AS n FROM products WHERE company_id = $1', [companyId]),
          safeRows(db, "SELECT count(*)::int AS n FROM ai_reports WHERE company_id = $1 AND status = 'completed'", [companyId])
        ]);
        if ((prodCount[0]?.n || 0) > 0) completedSet.add('products');
        if ((reportCount[0]?.n || 0) > 0) {
          completedSet.add('bc02');
          completedSet.add('report');
        }
      }

      const steps = goal.steps.map((s) => ({ ...s, completed: completedSet.has(s.id) }));
      const completedCount = steps.filter((s) => s.completed).length;
      const rawProfile = saved?.workspace_profile && typeof saved.workspace_profile === 'object' && Object.keys(saved.workspace_profile).length > 0
        ? saved.workspace_profile
        : null;
      return {
        activeGoal,
        focusedMode,
        progressPct: steps.length ? Math.round((completedCount / steps.length) * 100) : 0,
        recommendedRoutes: goal.recommendedRoutes,
        steps,
        availableGoals: Object.values(GUIDED_GOALS).map(({ id, title, description, recommendedRoutes }) => ({
          id, title, description, recommendedRoutes
        })),
        workspaceProfile: rawProfile
      };
    },

    async updateGuided(companyId, userId, input = {}) {
      const current = await guidedRepository.get(companyId);
      const activeGoal = input.activeGoal && GUIDED_GOALS[input.activeGoal]
        ? input.activeGoal
        : (current?.active_goal || 'mau06');
      const focusedMode = input.focusedMode !== undefined ? Boolean(input.focusedMode) : Boolean(current?.focused_mode);
      const completedSteps = Array.isArray(input.completedSteps)
        ? [...new Set(input.completedSteps.map(String))].slice(0, 30)
        : (Array.isArray(current?.completed_steps) ? current.completed_steps : []);
      const workspaceProfile = input.workspaceProfile && typeof input.workspaceProfile === 'object'
        ? input.workspaceProfile
        : (current?.workspace_profile && typeof current.workspace_profile === 'object' ? current.workspace_profile : {});
      await guidedRepository.upsert(companyId, userId, {
        active_goal: activeGoal,
        focused_mode: focusedMode,
        completed_steps: completedSteps,
        workspace_profile: workspaceProfile
      });
      return this.getGuided(companyId);
    },

    async search(companyId, rawQuery) {
      const q = String(rawQuery || '').trim().toLowerCase();
      const results = [];

      // 1. Pages
      for (const r of STATIC_ROUTES) {
        if (!q || r.label.toLowerCase().includes(q) || r.keywords.includes(q) || r.href.includes(q)) {
          results.push({ id: `page:${r.href}`, type: 'page', title: r.label, subtitle: r.href, href: r.href });
        }
      }

      // 2. 15 AI Report Definitions
      for (const def of publicDefinitions('vi')) {
        if (!q || def.code.toLowerCase().includes(q) || def.title.toLowerCase().includes(q) || def.purpose.toLowerCase().includes(q)) {
          results.push({
            id: `def:${def.code}`,
            type: 'ai_report_definition',
            title: `${def.code} — ${def.title}`,
            subtitle: def.purpose,
            href: `/report-builder?code=${def.code}`
          });
        }
      }

      // 3. Tenant AI Reports
      if (reportRepository) {
        const reports = await reportRepository.list(companyId, 20);
        for (const r of reports) {
          const hay = `${r.definition_code} ${r.title || ''} ${r.period_label || ''}`.toLowerCase();
          if (!q || hay.includes(q)) {
            results.push({
              id: `report:${r.id}`,
              type: 'ai_report',
              title: `${r.definition_code} · ${r.period_label || r.title}`,
              subtitle: `Trạng thái: ${r.status}`,
              href: '/report-builder'
            });
          }
        }
      }

      // 4. Live tenant entities when DB available & query >= 2 chars
      if (db && q.length >= 2) {
        const like = `%${q}%`;
        const [products, suppliers, shipments] = await Promise.all([
          safeRows(db, 'SELECT id, product_code, product_name FROM products WHERE company_id = $1 AND (lower(product_code) LIKE $2 OR lower(product_name) LIKE $2) LIMIT 5', [companyId, like]),
          safeRows(db, 'SELECT id, name FROM suppliers WHERE company_id = $1 AND lower(name) LIKE $2 LIMIT 5', [companyId, like]),
          safeRows(db, 'SELECT id, shipment_code FROM shipments WHERE company_id = $1 AND lower(shipment_code) LIKE $2 LIMIT 5', [companyId, like])
        ]);
        for (const p of products) {
          results.push({ id: `prod:${p.id}`, type: 'product', title: `${p.product_code} — ${p.product_name}`, subtitle: 'Sản phẩm PCF', href: '/products' });
        }
        for (const s of suppliers) {
          results.push({ id: `sup:${s.id}`, type: 'supplier', title: s.name, subtitle: 'Nhà cung cấp', href: '/suppliers' });
        }
        for (const sh of shipments) {
          results.push({ id: `ship:${sh.id}`, type: 'shipment', title: sh.shipment_code, subtitle: 'Lô hàng vận chuyển', href: '/logistics' });
        }
      }

      return { query: rawQuery || '', items: results.slice(0, 25) };
    }
  };
}

module.exports = {
  createWorkspaceService,
  createPgGuidedRepository,
  createMemoryGuidedRepository,
  GUIDED_GOALS,
  STATIC_ROUTES
};
