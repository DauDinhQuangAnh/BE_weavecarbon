const crypto = require('crypto');
const { createCarbonService, createCarbonRepository } = require('../../carbon');
const { resolveIndustrialActivityMapping } = require('../../shared/corporateGhgActivity');
const { logAuditTrail } = require('../../shared/auditing');

function invalid(message) {
  throw Object.assign(new Error(message), { workspaceError: true });
}

// Lock the source row before reading its status. All destination writes, receipts and
// the audit event use the same connection, including retries from a second API replica.
async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query(!result || result.error ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.workspaceError) return { error: 'WORKSPACE_INVALID', status: 422, message: error.message };
    if (error.code === '23505') return { error: 'WORKSPACE_DUPLICATE', status: 409, message: 'Dữ liệu hoặc mã giao dịch đã tồn tại.' };
    throw error;
  } finally {
    client.release();
  }
}

function audit(client, companyId, userId, field, id, reason) {
  return logAuditTrail({ client, companyId, userId, dataGroup: 'workspace', changedField: field,
    newValue: id, reason, strict: true });
}

const fuelTypes = new Map([
  ['do', ['diesel', 'l']], ['diesel', ['diesel', 'l']], ['petrol', ['petrol', 'l']],
  ['fo', ['other', 'l']], ['lpg', ['lpg', 'kg', 'l']], ['coal', ['coal', 'kg']],
  ['biomass', ['biomass', 'kg']], ['cng', ['cng', 'm3']], ['natural_gas', ['cng', 'm3']]
]);

function fuelSpec(fuel, unit) {
  const [type, ...units] = fuelTypes.get(String(fuel).trim().toLowerCase()) || [];
  const key = String(unit).trim().toLowerCase().replace('³', '3');
  return units.includes(key) ? { type, unit: key === 'l' ? 'L' : key } : null;
}

async function writeInvoice(client, companyId, userId, domain, row) {
  const carbon = createCarbonService({ repository: createCarbonRepository({ database: client }) });
  const base = { billing_period: row.billing_month, facility_name: row.facility_name };
  if (domain === 'electricity_invoices') {
    const invoice = await carbon.createElectricityInvoice({ companyId, userId, payload: { ...base, kwh: row.kwh } });
    await client.query('UPDATE electricity_invoices SET invoice_number=$3, provider=$4 WHERE id=$1 AND company_id=$2',
      [invoice.id, companyId, row.invoice_number, row.provider]);
    return invoice.id;
  }
  const spec = fuelSpec(row.fuel_type, row.unit);
  if (!spec) invalid('Loại nhiên liệu và đơn vị không tương thích.');
  const { type, unit } = spec;
  let id;
  if (unit === 'L') {
    const invoice = await carbon.createFuelInvoice({ companyId, userId,
      payload: { ...base, fuel_type: type, quantity_liters: row.quantity } });
    id = invoice.id;
  } else {
    // Never interpret kilograms or cubic metres as litres.
    const mapping = resolveIndustrialActivityMapping({
      activity_type: type === 'cng' ? 'natural_gas' : type, canonical_unit: unit
    });
    const factor = type === 'biomass' ? 0 : mapping?.emissionFactor;
    if (!Number.isFinite(factor)) invalid('Chưa có hệ số phù hợp với đơn vị này.');
    const inserted = await client.query(`INSERT INTO fuel_invoices
      (company_id,created_by,billing_period,fuel_type,source_quantity,source_unit,source_factor,scope1_co2e_kg)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [companyId, userId, row.billing_month, type, row.quantity, unit, factor, row.quantity * factor]);
    id = inserted.rows[0].id;
  }
  await client.query(`UPDATE fuel_invoices SET facility_name=$3,invoice_number=$4,source_fuel=$5
    WHERE id=$1 AND company_id=$2`, [id, companyId, row.facility_name, row.invoice_number, row.fuel_type]);
  return id;
}

async function promote(client, { companyId, userId, draft, fields, targetTable }) {
  let id;
  if (targetTable === 'export_documents') {
    const ref = String(fields.shipmentReference || '').trim();
    if (!ref || !(Number(fields.netWeightKg) > 0)) invalid('Cần mã lô hàng và trọng lượng dương (kg).');
    const found = await client.query(`SELECT id FROM shipments WHERE company_id=$1 AND
      (reference_number=$2 OR id::text=$2) FOR UPDATE`, [companyId, ref]);
    if (found.rows.length !== 1) invalid('Không xác định được lô hàng duy nhất trong doanh nghiệp.');
    const payload = JSON.stringify({ ...fields, intakeDraftId: draft.id, sourceSha256: draft.file_sha256 });
    const doc = await client.query(`INSERT INTO export_documents
      (company_id,shipment_id,document_type,version,status,payload,payload_sha256,created_by)
      SELECT $1,$2,'packing_list',COALESCE(MAX(version),0)+1,'draft',$3::jsonb,$4,$5
      FROM export_documents WHERE company_id=$1 AND shipment_id=$2 AND document_type='packing_list' RETURNING id`,
    [companyId, found.rows[0].id, payload, crypto.createHash('sha256').update(payload).digest('hex'), userId]);
    id = doc.rows[0].id;
  } else {
    id = await writeInvoice(client, companyId, userId, targetTable, {
      facility_name: fields.facilityName, billing_month: fields.billingMonth, kwh: fields.quantity,
      invoice_number: fields.invoiceNumber, provider: fields.providerName, unit: fields.unit,
      fuel_type: fields.fuelType, quantity: fields.quantity
    });
  }
  await audit(client, companyId, userId, targetTable, id, 'OCR ' + draft.id);
  return id;
}

async function importRow(client, companyId, userId, domain, row, reference) {
  if (domain === 'electricity_invoices' || domain === 'fuel_invoices') {
    return writeInvoice(client, companyId, userId, domain, row);
  }
  if (domain === 'suppliers') {
    const result = await client.query(`INSERT INTO suppliers(company_id,name,contact_email,country,material_supplied)
      VALUES ($1,$2,$3,$4,$5) RETURNING id`, [companyId, row.supplier_name, row.supplier_email, row.country || '', row.material_supplied]);
    return result.rows[0].id;
  }
  if (domain === 'shipments') {
    if (!row.origin_country || !row.destination_country || !row.departure_day) invalid('Cần ngày xuất hàng, nước đi và nước đến. Hãy kiểm tra lại tệp.');
    const shipment = await client.query(`INSERT INTO shipments(company_id,reference_number,departure_date,
      origin_country,destination_country,total_distance_km,total_weight_kg,simulation_enabled)
      VALUES ($1,$2,$3,$4,$5,$6,$7,false) RETURNING id`,
    [companyId,row.shipment_code,row.departure_day,row.origin_country,row.destination_country,row.distance_km,row.weight_kg]);
    const id = shipment.rows[0].id;
    await client.query(`INSERT INTO shipment_legs(shipment_id,leg_order,transport_mode,origin_location,destination_location,distance_km)
      VALUES ($1,1,$2,$3,$4,$5)`, [id,row.transport_mode,row.origin_country,row.destination_country,row.distance_km]);
    return id;
  }
  if (domain !== 'corporate_ghg_activity' || !row.activity_day) invalid('Cần kiểm tra lại ngày hoạt động.');
  const facilities = await client.query(`SELECT id,timezone FROM (
      SELECT DISTINCT ON (facility_reference) id,name,lifecycle_status,timezone FROM industrial_facility_revisions
      WHERE company_id=$1 ORDER BY facility_reference,revision DESC
    ) latest WHERE lower(name)=lower($2) AND lifecycle_status='active'`, [companyId,row.facility_name]);
  if (facilities.rows.length !== 1) invalid('Cần đúng một cơ sở đang hoạt động có tên ' + row.facility_name);
  const payload = JSON.stringify({ ...row, scope: 'scope' + row.scope, importReference: reference });
  const saved = await client.query(`INSERT INTO industrial_activity_records(company_id,facility_revision_id,
    activity_reference,activity_type,period_start,period_end,quantity,canonical_unit,source_kind,
    data_quality_level,raw_payload,source_sha256,created_by)
    VALUES ($1,$2,$3,$4,($5::date::timestamp AT TIME ZONE $11),
    (($5::date+1)::timestamp AT TIME ZONE $11)-interval '1 millisecond',$6,$7,'manual','L2',$8::jsonb,$9,$10) RETURNING id`,
  [companyId,facilities.rows[0].id,reference,row.source_name,row.activity_day,row.quantity,row.unit,
    payload,crypto.createHash('sha256').update(payload).digest('hex'),userId,facilities.rows[0].timezone]);
  return saved.rows[0].id;
}

async function commitRows(client, { companyId, userId, domain, rows, jobId }) {
  const ids = [];
  for (const { rowNumber, data } of rows) {
    ids.push(await importRow(client, companyId, userId, domain, data, 'IMPORT-' + jobId + '-' + rowNumber));
  }
  await audit(client, companyId, userId, domain, jobId, 'Smart Import: ' + ids.length);
  return ids;
}

module.exports = { transaction, promote, commitRows, fuelSpec, audit, invalid };
