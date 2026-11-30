-- Migration 055: re-weight legacy shipment leg CO2e.
-- Before the shipmentSync fix (28/11/2026) leg CO2e was stored as distance_km × emission_factor_used,
-- i.e. as if every shipment weighed exactly 1 tonne. Emission factors are kg CO2e per tonne-km, so the
-- correct value is distance_km × factor × total_weight_kg / 1000. Only legs that still match the old
-- unweighted formula (within 1 %) on shipments with a known weight are corrected; shipment totals and
-- product allocations of those shipments are recomputed from the corrected legs.

CREATE TEMP TABLE _legacy_shipment_legs ON COMMIT DROP AS
SELECT l.id AS leg_id, l.shipment_id,
       ROUND((l.distance_km * l.emission_factor_used * s.total_weight_kg / 1000.0)::numeric, 4) AS new_co2e
FROM public.shipment_legs l
JOIN public.shipments s ON s.id = l.shipment_id
WHERE s.total_weight_kg > 0
  AND s.total_weight_kg <> 1000
  AND l.distance_km > 0
  AND l.emission_factor_used > 0
  AND l.co2e IS NOT NULL
  AND ABS(l.co2e - l.distance_km * l.emission_factor_used) <= GREATEST(0.0001, 0.01 * l.distance_km * l.emission_factor_used);

UPDATE public.shipment_legs l
SET co2e = t.new_co2e
FROM _legacy_shipment_legs t
WHERE l.id = t.leg_id;

CREATE TEMP TABLE _legacy_shipments ON COMMIT DROP AS
SELECT DISTINCT shipment_id FROM _legacy_shipment_legs;

UPDATE public.shipments s
SET total_co2e = legs.total,
    updated_at = now()
FROM (
  SELECT l.shipment_id, ROUND(SUM(COALESCE(l.co2e, 0))::numeric, 4) AS total
  FROM public.shipment_legs l
  JOIN _legacy_shipments ls ON ls.shipment_id = l.shipment_id
  GROUP BY l.shipment_id
) legs
WHERE s.id = legs.shipment_id;

UPDATE public.shipment_products sp
SET allocated_co2e = ROUND((s.total_co2e * CASE
      WHEN totals.weight_sum > 0 THEN COALESCE(sp.weight_kg, 0) / totals.weight_sum
      ELSE 1.0 / totals.product_count
    END)::numeric, 4)
FROM public.shipments s
JOIN _legacy_shipments ls ON ls.shipment_id = s.id
JOIN (
  SELECT shipment_id, SUM(COALESCE(weight_kg, 0)) AS weight_sum, COUNT(*) AS product_count
  FROM public.shipment_products
  GROUP BY shipment_id
) totals ON totals.shipment_id = s.id
WHERE sp.shipment_id = s.id;
