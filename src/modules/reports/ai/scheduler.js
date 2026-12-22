const { createScheduleService, createPgScheduleRepository } = require('./schedulesService');
const { createPgRepository } = require('./repository');
const { createJobRepository } = require('../../shared/jobRepository');
const { JOB_MAX_ATTEMPTS } = require('../../shared/runtime');
const { notifyScheduledReport } = require('../../shared/reportNotification');
const logger = require('../../shared/logger');

function createScheduledReports(db, notify = notifyScheduledReport) {
  const repository = createPgScheduleRepository(db);
  return {
    ...createScheduleService({ repository }),
    async runDue(companyId, userId) {
      const client = await db.connect();
      let result;
      const recipients = new Map();
      try {
        await client.query('BEGIN');
        // The same transaction creates the report, queues the work and advances its schedule.
        const tx = createPgScheduleRepository(client);
        tx.listDue = async (tenant, now) => {
          await client.query(`UPDATE ai_report_schedules s SET enabled=false, last_error='Người tạo lịch không còn quyền quản trị.'
            WHERE company_id=$1 AND enabled AND next_run_at <= $2 AND NOT EXISTS (
              SELECT 1 FROM company_members m JOIN users u ON u.id=m.user_id
              WHERE m.company_id=s.company_id AND m.user_id=s.created_by AND m.role='admin'
                AND m.status='active' AND NOT u.is_demo_user)`, [tenant, now]);
          const { rows } = await client.query(`SELECT * FROM ai_report_schedules WHERE company_id=$1
            AND enabled AND next_run_at <= $2 ORDER BY next_run_at, id FOR UPDATE SKIP LOCKED`, [tenant, now]);
          for (const row of rows) recipients.set(row.id, row.recipients);
          return rows;
        };
        const jobs = createJobRepository({ database: client });
        const queue = { enqueueWithReceipt: (task) => jobs.enqueue({ ...task, payload: task, maxAttempts: JOB_MAX_ATTEMPTS }) };
        const reportService = require('./service').createAiReportService({
          repository: createPgRepository(client), db: client, queue
        });
        result = await createScheduleService({ repository: tx, reportService }).runDue(companyId, userId);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      for (const item of result.triggered) {
        const addresses = recipients.get(item.scheduleId);
        if (!addresses?.length) continue;
        try {
          await notify(addresses, item.code, item.period);
        } catch (err) {
          logger.warn({ schedule: item.scheduleId, code: err.code }, 'Scheduled report notification failed');
          await repository.update(item.scheduleId, companyId, { last_error: 'Đã tạo báo cáo nhưng không gửi được email.' });
        }
      }
      return result;
    }
  };
}

async function runMaintenance(db, services, scanAlerts = true) {
  const { rows } = await db.query(`SELECT id, EXISTS (SELECT 1 FROM ai_report_schedules s
      WHERE s.company_id=c.id AND s.enabled AND s.next_run_at<=now()) AS due
    FROM companies c WHERE $1 OR EXISTS (SELECT 1 FROM ai_report_schedules s
      WHERE s.company_id=c.id AND s.enabled AND s.next_run_at<=now())`, [scanAlerts]);
  const failures = [];
  for (const { id, due } of rows) {
    for (const task of [due && 'schedules', scanAlerts && 'alerts'].filter(Boolean)) {
      try {
        if (task === 'schedules') await services.schedules.runDue(id);
        else await services.alerts.scan(id);
      } catch (err) {
        failures.push({ companyId: id, task });
        logger.error({ err, companyId: id, task }, 'Report maintenance failed');
      }
    }
  }
  return { companies: rows.length, failures };
}

function startMaintenance() {
  const db = require('../../shared/database');
  const services = require('./service').getWaveBServices();
  let running = false;
  let nextScan = 0;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const scan = Date.now() >= nextScan;
      const result = await runMaintenance(db, services, scan);
      if (scan && !result.failures.length) nextScan = Date.now() + 3600000;
    } catch (err) {
      logger.error({ err }, 'Report maintenance unavailable');
    } finally {
      running = false;
    }
  }
  const timer = setInterval(tick, 60000);
  timer.unref();
  const stop = () => clearInterval(timer);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  void tick();
}

module.exports = { createScheduledReports, runMaintenance, startMaintenance };
