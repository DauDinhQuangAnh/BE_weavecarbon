const authRoutes = require('../routes/auth');
const dashboardRoutes = require('../routes/dashboard');
const accountRoutes = require('../routes/account');
const subscriptionRoutes = require('../routes/subscription');
const companyMembersRoutes = require('../routes/companyMembers');
const reportsRoutes = require('../routes/reports');
const productsRoutes = require('../routes/products');
const batchesRoutes = require('../routes/batches');
const logisticsRoutes = require('../routes/logistics');
const exportMarketsRoutes = require('../routes/exportMarkets');
const exportV2Routes = require('../routes/exportV2');
const evidenceRoutes = require('../routes/evidence');
const chatRoutes = require('../routes/chat');
const aiConfigRoutes = require('../routes/aiConfig');
const contactRoutes = require('../routes/contact');
const b2cRoutes = require('../routes/b2c');
const b2cAdminRoutes = require('../routes/b2cAdmin');
const passportRoutes = require('../routes/passport');
const suppliersRoutes = require('../routes/suppliers');
const dataGapsRoutes = require('../routes/dataGaps');
const auditTrailRoutes = require('../routes/auditTrail');
const electricityInvoicesRoutes = require('../routes/electricityInvoices');
const fuelInvoicesRoutes = require('../routes/fuelInvoices');
const carbonCalculationsRoutes = require('../routes/carbonCalculations');
const carbonFactorsRoutes = require('../routes/carbonFactors');
const operationsRoutes = require('../routes/operations');
const corporateGhgInventoriesRoutes = require('../routes/corporateGhgInventories');
const euTextileEprRoutes = require('../routes/euTextileEpr');
const industrialCoreRoutes = require('../routes/industrialCore');
const dataQualityGovernanceRoutes = require('../routes/dataQualityGovernance');
const vnMrvRoutes = require('../routes/vnMrv');
const aiReportsRoutes = require('../routes/aiReports');
const mitigationOperationsRoutes = require('../routes/mitigationOperations');
const industryPackRoutes = require('../routes/industryPacks');
const weavenodeRoutes = require('../routes/weavenode');
const climateRiskRoutes = require('../routes/climateRisk');
const dynamicAllocationRoutes = require('../routes/dynamicAllocation');
const supplierNetworkRoutes = require('../routes/supplierNetwork');
const enterpriseSecurityRoutes = require('../routes/enterpriseSecurity');

const apiRoutes = [
  { basePath: '/api/auth', tag: 'Auth', router: authRoutes },
  { basePath: '/api/dashboard', tag: 'Dashboard', router: dashboardRoutes },
  { basePath: '/api/account', tag: 'Account', router: accountRoutes },
  { basePath: '/api/subscription', tag: 'Subscription', router: subscriptionRoutes },
  { basePath: '/api/company/members', tag: 'Company members', router: companyMembersRoutes },
  { basePath: '/api/reports', tag: 'Reports', router: reportsRoutes },
  { basePath: '/api/ai-reports', tag: 'AI reports', router: aiReportsRoutes },
  { basePath: '/api/products', tag: 'Products', router: productsRoutes },
  { basePath: '/api/product-batches', tag: 'Product batches', router: batchesRoutes },
  { basePath: '/api/logistics', tag: 'Logistics', router: logisticsRoutes },
  { basePath: '/api/export', tag: 'Export', router: exportV2Routes },
  { basePath: '/api/export/markets', tag: 'Export markets', router: exportMarketsRoutes },
  { basePath: '/api/evidence', tag: 'Evidence', router: evidenceRoutes },
  { basePath: '/api/chat', tag: 'Chat', router: chatRoutes },
  { basePath: '/api/ai-config', tag: 'AI configuration', router: aiConfigRoutes },
  { basePath: '/api/contact', tag: 'Contact', router: contactRoutes },
  { basePath: '/api/b2c', tag: 'B2C', router: b2cRoutes },
  { basePath: '/api/b2c-admin', tag: 'B2C administration', router: b2cAdminRoutes },
  { basePath: '/api/passport', tag: 'Passport', router: passportRoutes },
  { basePath: '/api/suppliers', tag: 'Suppliers', router: suppliersRoutes },
  { basePath: '/api/data-gaps', tag: 'Data gaps', router: dataGapsRoutes },
  { basePath: '/api/audit-trail', tag: 'Audit trail', router: auditTrailRoutes },
  { basePath: '/api/electricity-invoices', tag: 'Electricity invoices', router: electricityInvoicesRoutes },
  { basePath: '/api/fuel-invoices', tag: 'Fuel invoices', router: fuelInvoicesRoutes },
  { basePath: '/api/carbon-calculations', tag: 'Carbon calculations', router: carbonCalculationsRoutes },
  { basePath: '/api/carbon-factors', tag: 'Carbon factors', router: carbonFactorsRoutes },
  { basePath: '/api/corporate-ghg-inventories', tag: 'Corporate GHG inventories', router: corporateGhgInventoriesRoutes },
  { basePath: '/api/eu-textile-epr', tag: 'EU textile EPR', router: euTextileEprRoutes },
  { basePath: '/api/industrial-core', tag: 'Industrial carbon core', router: industrialCoreRoutes },
  { basePath: '/api/data-governance', tag: 'Data quality and factor governance', router: dataQualityGovernanceRoutes },
  { basePath: '/api/vn-mrv', tag: 'Vietnam GHG and MRV preparation', router: vnMrvRoutes },
  { basePath: '/api/mitigation-operations', tag: 'Mitigation and allowance operations', router: mitigationOperationsRoutes },
  { basePath: '/api/industry-packs', tag: 'Governed multi-sector industry-pack pilots', router: industryPackRoutes },
  { basePath: '/api/weavenode', tag: 'WeaveNode signed ingestion pilot', router: weavenodeRoutes },
  { basePath: '/api/climate-risk', tag: 'Climate risk screening pilot', router: climateRiskRoutes },
  { basePath: '/api/dynamic-allocation', tag: 'Dynamic industrial allocation', router: dynamicAllocationRoutes },
  { basePath: '/api/supplier-network', tag: 'Supplier network and carbon-climate criticality', router: supplierNetworkRoutes },
  { basePath: '/api/enterprise-security', tag: 'Enterprise security and production acceptance', router: enterpriseSecurityRoutes },
  { basePath: '/api/operations', tag: 'Operations', router: operationsRoutes }
];

module.exports = apiRoutes;
