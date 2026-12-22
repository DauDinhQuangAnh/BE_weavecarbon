-- Read-only reconciliation after migration 062. Run as an authorized operator.
-- A missing or unverifiable receipt requires review. It is never an instruction to re-import.
BEGIN READ ONLY;
SELECT d.company_id, 'ocr' AS workflow, d.id AS source_id, d.promoted_at AS recorded_at,
       'missing_destination' AS finding
FROM ocr_intake_drafts d
WHERE d.status='promoted' AND NOT (
    EXISTS (SELECT 1 FROM electricity_invoices e WHERE d.promoted_target_table='electricity_invoices'
      AND e.company_id=d.company_id AND e.id=d.promoted_record_id)
 OR EXISTS (SELECT 1 FROM fuel_invoices f WHERE d.promoted_target_table='fuel_invoices'
      AND f.company_id=d.company_id AND f.id=d.promoted_record_id)
 OR EXISTS (SELECT 1 FROM export_documents x WHERE d.promoted_target_table='export_documents'
      AND x.company_id=d.company_id AND x.id=d.promoted_record_id AND x.document_type='packing_list')
)
UNION ALL
SELECT j.company_id, 'import', j.id, j.committed_at,
       CASE WHEN j.written_ids IS NULL THEN 'legacy_unverified' ELSE 'receipt_mismatch' END
FROM smart_import_jobs j
WHERE j.status='committed' AND (j.written_ids IS NULL OR cardinality(j.written_ids)<>j.committed_count
  OR EXISTS (SELECT 1 FROM unnest(j.written_ids) AS receipt(id) WHERE NOT CASE j.domain
    WHEN 'electricity_invoices' THEN EXISTS (SELECT 1 FROM electricity_invoices WHERE company_id=j.company_id AND id=receipt.id)
    WHEN 'fuel_invoices' THEN EXISTS (SELECT 1 FROM fuel_invoices WHERE company_id=j.company_id AND id=receipt.id)
    WHEN 'suppliers' THEN EXISTS (SELECT 1 FROM suppliers WHERE company_id=j.company_id AND id=receipt.id)
    WHEN 'shipments' THEN EXISTS (SELECT 1 FROM shipments WHERE company_id=j.company_id AND id=receipt.id)
    WHEN 'corporate_ghg_activity' THEN EXISTS (SELECT 1 FROM industrial_activity_records WHERE company_id=j.company_id AND id=receipt.id)
    ELSE false END))
UNION ALL
SELECT w.company_id, 'simulation', w.id, w.created_at, 'missing_scenario'
FROM what_if_simulations w
WHERE w.saved_scenario_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM mitigation_scenario_revisions s WHERE s.company_id=w.company_id AND s.id=w.saved_scenario_id
)
ORDER BY company_id, recorded_at;
COMMIT;
