// Run against an isolated, migrated PostgreSQL test database. Creates synthetic tenant data.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
if (process.env.NODE_ENV !== 'test' || process.env.WC_DISPOSABLE_DB !== 'yes' ||
    !['localhost','127.0.0.1'].includes(process.env.DB_HOST) || !process.env.DB_NAME ||
    !process.env.DB_PORT || !process.env.DB_USER) throw Error('Requires a disposable local test database');
process.env.JWT_SECRET = randomUUID();
process.env.JWT_REFRESH_SECRET = randomUUID();
process.env.AI_REPORTS_PROVIDER = 'sample';
const pool = require('../src/config/database');
const auth = require('../src/services/authService');
const { getWaveCServices } = require('../src/modules/reports/ai/service');
const { createAiReportsRouter } = require('../src/modules/reports/ai/routes');
const { DOMAIN_SCHEMAS } = require('../src/modules/reports/ai/smartImportService');
const { MitigationOperationsService } = require('../src/services/mitigationOperationsService');

const one = async (sql, ...params) => (await pool.query(sql, params)).rows[0];

async function run() {
  const company = (await one("INSERT INTO companies(name,business_type) VALUES ('Workspace Test','factory') RETURNING id")).id;
  const user = (await one("INSERT INTO users(email,password_hash) VALUES ($1,'unused') RETURNING id",randomUUID()+'@example.invalid')).id;
  await one("INSERT INTO company_members(company_id,user_id,role,status) VALUES ($1,$2,'admin','active')",company,user);
  const facility = await one(`INSERT INTO industrial_facility_revisions
    (company_id,facility_reference,revision,name,country_code,lifecycle_status)
    VALUES ($1,'FAC',1,'Xưởng nhuộm số 1','VN','active') RETURNING id`,company);
  await one("INSERT INTO user_roles(user_id,role) VALUES ($1,'b2b')",user);
  const token = auth.generateAccessToken(user,'test@example.invalid',['b2b'],company);
  const w = getWaveCServices();
  const app = express();
  app.use(express.json());
  app.use('/api/ai-reports',createAiReportsRouter());
  const server = await new Promise((resolve) => { const s=app.listen(0,'127.0.0.1',()=>resolve(s)); });
  async function post(path,body,expected=200) {
    const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/ai-reports/workspace/'+path,
      { method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body) });
    const data = await response.text();
    assert.equal(response.status,expected,data);
    return JSON.parse(data).data;
  }
  try {
    await one("UPDATE company_members SET role='member' WHERE company_id=$1 AND user_id=$2",company,user);
    await post('intake/extract',{},403);
    await one("UPDATE company_members SET role='admin' WHERE company_id=$1 AND user_id=$2",company,user);
    await one('UPDATE users SET is_demo_user=true WHERE id=$1',user);
    await post('smart-import/validate',{},403);
    await one('UPDATE users SET is_demo_user=false WHERE id=$1',user);
    console.log('PASS authenticated API, member and demo restrictions');
    const draft = await post('intake/extract',{documentType:'electricity_invoice',rawText:'EVN 01/11/2026 12.500 kWh'},201);
    const confirm = 'intake/'+draft.id+'/confirm-promote';
    await post(confirm,{},400);
    assert.equal(await w.intake.confirmPromote(randomUUID(),user,draft.id,{reviewedByName:'Tester'}),null);
    const receipt=await post(confirm,{reviewedByName:'Tester',fields:{quantity:12600}});
    await post(confirm,{reviewedByName:'Tester'},409);
    const bill=await one('SELECT * FROM electricity_invoices WHERE id=$1 AND company_id=$2',receipt.promotedRecordId,company);
    assert.equal(Number(bill.kwh),12600);
    assert.equal(bill.billing_period,'2026-11');
    assert.equal(Number(bill.scope2_co2e_kg),12600*0.6592);
    const fuel=await post('intake/extract',{documentType:'fuel_invoice',rawText:'DO 01/11/2026 130 L'},201);
    const fr=await post('intake/'+fuel.id+'/confirm-promote',{reviewedByName:'Tester'});
    assert.equal(Number((await one('SELECT quantity_liters FROM fuel_invoices WHERE id=$1',fr.promotedRecordId)).quantity_liters),130);
    console.log('PASS OCR electricity, fuel, duplicate, tenant and named review');
    const tables={electricity_invoices:'electricity_invoices',fuel_invoices:'fuel_invoices',
      shipments:'shipments',suppliers:'suppliers',corporate_ghg_activity:'industrial_activity_records'};
    for (const [domain,schema] of Object.entries(DOMAIN_SCHEMAS)) {
      const row=Object.fromEntries(schema.columns.map((c,i)=>[c.key,schema.sampleRow[i]]));
      const job=await post('smart-import/validate',{domain,rows:[row]},201);
      assert.equal(job.validRows,1,JSON.stringify(job.rowErrors));
      const commit=()=>post('smart-import/jobs/'+job.id+'/commit',{idempotencyKey:job.id});
      const responses=await Promise.all([commit(),commit()]);
      assert.equal(responses.filter(r=>r.idempotentReplay).length,1);
      const id=responses[0].job.writtenIds[0];
      assert.equal(responses[1].job.writtenIds[0],id);
      const saved=await one('SELECT * FROM '+tables[domain]+' WHERE company_id=$1 AND id=$2',company,id);
      assert.ok(saved);
      if(domain==='fuel_invoices') {
        assert.equal(saved.source_unit,'kg');
        assert.equal(Number(saved.source_quantity),1200);
        assert.equal(Number(saved.scope1_co2e_kg),3526.8);
        const { CorporateGhgInventoryService }=require('../src/services/corporateGhgInventoryService');
        const activity=await new CorporateGhgInventoryService(pool)._loadInvoiceActivity(company,{
          reportingPeriodStart:'2026-11-01',reportingPeriodEnd:'2026-11-30',facilities:[],fuelFactorMetadata:[],scope2Accounting:{}
        });
        const lpg=activity.find(line=>line.sourceReference===id);
        assert.equal(lpg.activityUnit,'kg');
        assert.equal(lpg.activityValue,1200);
        assert.equal(lpg.emissionFactor,2.939);
      }
      if(domain==='shipments') {
        assert.equal(saved.departure_date,'2026-11-15');
        assert.equal((await one('SELECT transport_mode FROM shipment_legs WHERE shipment_id=$1',id)).transport_mode,'sea');
      }
      if(domain==='corporate_ghg_activity') {
        assert.equal(saved.period_start.toISOString(),'2026-10-31T17:00:00.000Z');
        await one(`INSERT INTO industrial_activity_reviews(company_id,activity_id,reviewer_id,reviewer_name_snapshot,
          reviewer_role,decision,notes,source_sha256) VALUES ($1,$2,$3,'Tester','industrial_activity_reviewer',
          'approved','test fixture',$4)`,company,id,user,saved.source_sha256);
        await pool.query("SET TIME ZONE 'UTC'");
        const loaded=await require('../src/modules/reports/ai/dbSources').loadSource(pool,'BC-01',company,{period:'2026-11'});
        assert.ok(loaded.ok,loaded.message);
        assert.equal(loaded.source.fuel.find(item=>item.id===id).billing_period,'2026-11');
        assert.ok(loaded.source.fuel.some(item=>item.unit==='kg' && item.quantity_liters===1200));
        const bad=await post('smart-import/validate',{domain,rows:[row,{...row,facility_name:'Missing'}]},201);
        await post('smart-import/jobs/'+bad.id+'/commit',{},422);
        assert.equal((await one('SELECT count(*)::int n FROM industrial_activity_records WHERE company_id=$1',company)).n,1);
        assert.equal((await one('SELECT status FROM smart_import_jobs WHERE id=$1',bad.id)).status,'validated');
      }
      console.log('PASS concurrent import + read-back',domain);
    }
    const packing=await post('intake/extract',{documentType:'packing_list',rawText:'Net weight: 2 tons'},201);
    const doc=await post('intake/'+packing.id+'/confirm-promote',{reviewedByName:'Tester',fields:{shipmentReference:'SHP-2026-088'}});
    assert.equal((await one('SELECT payload FROM export_documents WHERE id=$1',doc.promotedRecordId)).payload.netWeightKg,2000);
    const ev=await one(`INSERT INTO evidence_documents
      (company_id,evidence_type,document_name,status,checksum_sha256,file_size_bytes,valid_to)
      VALUES ($1,'other','test','locked',repeat('a',64),100,current_date+7) RETURNING id`,company);
    const initiative=await one(`INSERT INTO mitigation_initiative_revisions
      (company_id,facility_revision_id,initiative_reference,revision,title,lifecycle_status,owner_name,baseline_year,
       target_reduction_tco2e,planned_start,planned_end,methodology,assumptions,evidence_snapshot,initiative_sha256)
      VALUES ($1,$2,'TEST',1,'test','proposed','test',2026,10,'2027-01-01','2027-12-31','{}','{}','[]',repeat('b',64)) RETURNING id`,company,facility.id);
    const sim=await post('simulations/what-if',{save:true,levers:{solarElectricitySharePct:30}});
    const path='simulations/'+sim.saved.id+'/save-as-scenario';
    await post(path,{initiativeId:randomUUID()},422);
    await post(path,{initiativeId:initiative.id},422);
    await one("INSERT INTO mitigation_initiative_evidence(company_id,initiative_id,evidence_document_id,evidence_role) VALUES ($1,$2,$3,'baseline')",company,initiative.id,ev.id);
    const scenarios=await Promise.all([1,2].map(()=>post(path,{initiativeId:initiative.id})));
    const actual=await new MitigationOperationsService(pool).listScenarios(company);
    assert.equal(actual.length,1);
    for(const s of scenarios) assert.equal(s.simulation.savedScenarioId,actual[0].id);
    assert.equal(actual[0].expectedReductionTco2e,sim.projected.reductionTco2e);
    assert.equal((await one('SELECT evidence_document_id FROM mitigation_scenario_evidence WHERE scenario_id=$1',actual[0].id)).evidence_document_id,ev.id);
    console.log('PASS packing list, rollback, controlled evidence and real mitigation scenario');
    const csv=await post('smart-import/validate',{domain:'suppliers',csvText:'supplier_name,supplier_email,country\n"Foo, Bar",test@example.invalid,VN'},201);
    assert.equal(csv.previewRows[0].data.supplier_name,'Foo, Bar');
    await one("INSERT INTO supplier_requests(company_id,supplier_name,supplier_email,deadline,status) VALUES ($1,'Test','test@example.invalid',current_date-1,'sent')",company);
    const point=await one(`INSERT INTO industrial_measurement_point_revisions(company_id,facility_revision_id,measurement_point_reference,
      revision,measurement_type,canonical_unit,source_type) VALUES ($1,$2,'MP',1,'energy','kWh','weavenode') RETURNING id`,company,facility.id);
    await one(`INSERT INTO weavenode_devices(company_id,measurement_point_revision_id,device_reference,public_key_pem,public_key_sha256,created_at)
      VALUES ($1,$2,'Offline','test',repeat('c',64),now()-interval '2 days')`,company,point.id);
    const { createAlertService,createPgAlertRepository }=require('../src/modules/reports/ai/alertsService');
    const alerts=createAlertService({repository:createPgAlertRepository(pool),db:pool});
    const scanned=await alerts.scan(company);
    assert.equal(scanned.created,3,JSON.stringify(scanned));
    assert.equal((await alerts.scan(company)).created,0);
    console.log('PASS quoted CSV, alerts for evidence, suppliers and WeaveNode + deduplication');
    const { createScheduledReports, runMaintenance }=require('../src/modules/reports/ai/scheduler');
    const sent=[];
    const schedules=createScheduledReports(pool,async (...args)=>sent.push(args));
    const {schedule}=await schedules.create(company,user,{code:'BC-01',useSample:true,dayOfMonth:5,
      recipients:['test@example.invalid'],nextRunAt:'2026-01-05T01:00:00Z'});
    await one("UPDATE ai_report_schedules SET next_run_at=now()-interval '1 minute' WHERE id=$1",schedule.id);
    const runs=await Promise.all([runMaintenance(pool,{alerts,schedules},false),schedules.runDue(company)]);
    assert.deepEqual(runs[0].failures,[]);
    assert.equal(sent.length,1);
    const generated=await one('SELECT last_report_id FROM ai_report_schedules WHERE id=$1',schedule.id);
    const id=generated.last_report_id;
    assert.ok(id);
    assert.equal((await one("SELECT count(*)::int n FROM operational_jobs WHERE company_id=$1 AND kind='ai_report'",company)).n,1);
    const {createAiReportService}=require('../src/modules/reports/ai/service');
    const {createPgRepository}=require('../src/modules/reports/ai/repository');
    const reports=createAiReportService({repository:createPgRepository(pool),db:pool,providerFor:()=>'sample'});
    const { createJobRepository } = require('../src/operations/jobRepository');
    const { createReportJobQueue } = require('../src/modules/reports');
    const repository = createJobRepository({database:pool});
    const worker = createReportJobQueue({repository,loadAiReportService:()=>reports});
    const pending = await repository.claimNext('workspace-integration');
    assert.equal(pending.company_id,company);
    assert.equal(pending.payload.reportId,id);
    await worker._execute(pending);
    assert.equal((await one('SELECT status FROM operational_jobs WHERE id=$1',pending.id)).status,'completed');
    const output=await one('SELECT status,error_message,pdf,xlsx FROM ai_reports WHERE id=$1 AND company_id=$2',id,company);
    assert.equal(output.status,'completed',output.error_message);
    assert.equal(output.pdf.subarray(0,4).toString(),'%PDF');
    assert.equal(output.xlsx.subarray(0,2).toString(),'PK');
    console.log('PASS scheduling race, real queue, PDF and XLSX with offline provider');
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>pool.end());
