-- DANI Catalog Identity & Pricing Remediation — READ-ONLY PREFLIGHT
-- Safe to run as SELECT-only inspection in the intended environment.
-- This script does not insert, update, delete, alter, grant, or invoke workers.
-- Confirm the Supabase project ref in the dashboard/API before running.

-- 1. Identity and runtime coverage. Expect 467 active master rows, 467 exact
-- runtime SKU matches, and 177 active master IDs missing from the ledger.
WITH active_master AS (
  SELECT id, canonical_sku
  FROM public.dd_master_service_universe
  WHERE lifecycle_status = 'CANONICAL_ACTIVE'
),
runtime_match AS (
  SELECT m.id AS master_record_id, count(s.id) AS runtime_match_count
  FROM active_master m
  LEFT JOIN public.services s ON s.sku = m.canonical_sku
  GROUP BY m.id
)
SELECT
  (SELECT count(*) FROM active_master) AS active_master_count,
  (SELECT count(*) FROM public.dd_master_service_reconciliation_ledger) AS ledger_row_count,
  (SELECT count(*) FROM active_master m
    LEFT JOIN public.dd_master_service_reconciliation_ledger l
      ON l.master_record_id = m.id
    WHERE l.id IS NULL) AS missing_active_ledger_rows,
  (SELECT count(*) FROM runtime_match WHERE runtime_match_count = 1) AS exact_runtime_match_count,
  (SELECT count(*) FROM runtime_match WHERE runtime_match_count = 0) AS missing_runtime_match_count,
  (SELECT count(*) FROM runtime_match WHERE runtime_match_count > 1) AS non_unique_runtime_match_count;

-- 2. Row-level exceptions. Review every returned row; do not auto-correct
-- classifications from lifecycle alone.
SELECT
  m.id AS master_record_id,
  m.canonical_sku AS master_sku,
  m.lifecycle_status,
  l.canonical_sku AS ledger_sku,
  l.entity_classification,
  l.reconciliation_status,
  l.runtime_service_id AS ledger_runtime_service_id,
  runtime.ids AS exact_runtime_service_ids,
  CASE
    WHEN l.id IS NULL THEN 'MISSING_LEDGER_ROW'
    WHEN m.lifecycle_status = 'SUPERSEDED'
      AND l.entity_classification IN ('CANONICAL_IDENTITY', 'CANONICAL_SERVICE_PENDING')
      THEN 'SUPERSEDED_MARKED_CANONICAL_REVIEW'
    WHEN m.lifecycle_status = 'CANONICAL_ACTIVE'
      AND l.canonical_sku IS NULL THEN 'STALE_NULL_SKU'
    WHEN m.lifecycle_status = 'CANONICAL_ACTIVE'
      AND l.canonical_sku IS DISTINCT FROM m.canonical_sku THEN 'LEDGER_SKU_CONFLICT'
    WHEN m.lifecycle_status = 'CANONICAL_ACTIVE'
      AND l.entity_classification IN ('DUPLICATE_IDENTITY_VARIANT', 'DUPLICATE_IDENTITY_PENDING')
      THEN 'ACTIVE_DUPLICATE_CLASSIFICATION_REVIEW'
    WHEN m.lifecycle_status = 'CANONICAL_ACTIVE'
      AND l.runtime_service_id IS NOT NULL
      AND l.runtime_service_id IS DISTINCT FROM runtime.ids[1]
      THEN 'LEDGER_RUNTIME_LINK_CONFLICT'
    ELSE 'NO_EXCEPTION_IN_CHECKED_FIELDS'
  END AS inspection_result
FROM public.dd_master_service_universe m
LEFT JOIN public.dd_master_service_reconciliation_ledger l
  ON l.master_record_id = m.id
LEFT JOIN LATERAL (
  SELECT array_agg(s.id ORDER BY s.id) AS ids, count(*) AS match_count
  FROM public.services s
  WHERE s.sku = m.canonical_sku
) runtime ON true
WHERE
  l.id IS NULL
  OR (m.lifecycle_status = 'SUPERSEDED'
      AND l.entity_classification IN ('CANONICAL_IDENTITY', 'CANONICAL_SERVICE_PENDING'))
  OR (m.lifecycle_status = 'CANONICAL_ACTIVE'
      AND (l.canonical_sku IS NULL
        OR l.canonical_sku IS DISTINCT FROM m.canonical_sku
        OR l.entity_classification IN ('DUPLICATE_IDENTITY_VARIANT', 'DUPLICATE_IDENTITY_PENDING')
        OR (l.runtime_service_id IS NOT NULL AND l.runtime_service_id IS DISTINCT FROM runtime.ids[1])))
ORDER BY m.division, m.canonical_sku NULLS LAST, m.id;

-- 3. Channel availability integrity and distribution. Only ACTIVE/ELIGIBLE
-- are candidate research statuses; this does not grant release authority.
SELECT
  a.channel_code,
  a.eligibility_status,
  count(*) AS row_count,
  count(*) FILTER (WHERE s.id IS NULL) AS orphan_runtime_links
FROM public.dd_service_channel_availability a
LEFT JOIN public.services s ON s.id = a.service_id
GROUP BY a.channel_code, a.eligibility_status
ORDER BY a.channel_code, a.eligibility_status;

-- 4. Queue cardinality and uniqueness preflight. The database unique key is
-- (service_id, geography_scope); channels are aggregated into channel_scope.
SELECT
  count(*) AS queue_rows,
  count(DISTINCT service_id) AS distinct_services,
  count(*) FILTER (WHERE cardinality(channel_scope) = 0) AS empty_channel_scope_rows
FROM public.dd_service_pricing_research_queue;

SELECT service_id, geography_scope, count(*) AS duplicate_count
FROM public.dd_service_pricing_research_queue
GROUP BY service_id, geography_scope
HAVING count(*) > 1;

-- 5. Read-only proposed queue admission preview for METRO_ATLANTA.
-- Candidates require one active master SKU, one exact runtime service, no
-- unresolved ledger identity mismatch, and at least one ACTIVE/ELIGIBLE
-- CH01-CH05 availability row. Existing queue keys are reported as already
-- present. No price or economics value is selected or written.
WITH active_sku_counts AS (
  SELECT canonical_sku, count(*) AS active_count
  FROM public.dd_master_service_universe
  WHERE lifecycle_status = 'CANONICAL_ACTIVE'
    AND canonical_sku IS NOT NULL
  GROUP BY canonical_sku
),
eligible_channel_scope AS (
  SELECT
    service_id,
    array_agg(DISTINCT channel_code ORDER BY channel_code) AS channel_scope
  FROM public.dd_service_channel_availability
  WHERE channel_code IN ('CH01', 'CH02', 'CH03', 'CH04', 'CH05')
    AND eligibility_status IN ('ACTIVE', 'ELIGIBLE')
  GROUP BY service_id
),
exact_runtime AS (
  SELECT s.sku, s.id AS service_id, s.service_family
  FROM public.services s
  WHERE 1 = (
    SELECT count(*)
    FROM public.services s2
    WHERE s2.sku = s.sku
  )
)
SELECT
  m.id AS master_record_id,
  m.canonical_sku,
  r.service_id,
  coalesce(m.service_family, r.service_family, 'UNCLASSIFIED') AS service_family,
  m.division,
  'METRO_ATLANTA'::text AS geography_scope,
  c.channel_scope,
  CASE WHEN q.id IS NULL THEN 'WOULD_INSERT_RESEARCH_CANDIDATE' ELSE 'ALREADY_QUEUED' END AS preview_result
FROM public.dd_master_service_universe m
JOIN active_sku_counts sc
  ON sc.canonical_sku = m.canonical_sku AND sc.active_count = 1
JOIN exact_runtime r
  ON r.sku = m.canonical_sku
JOIN eligible_channel_scope c
  ON c.service_id = r.service_id
LEFT JOIN public.dd_master_service_reconciliation_ledger l
  ON l.master_record_id = m.id
LEFT JOIN public.dd_service_pricing_research_queue q
  ON q.service_id = r.service_id
 AND q.geography_scope = 'METRO_ATLANTA'
WHERE m.lifecycle_status = 'CANONICAL_ACTIVE'
  AND (l.id IS NULL OR (
    l.canonical_sku = m.canonical_sku
    AND l.entity_classification NOT IN ('DUPLICATE_IDENTITY_VARIANT', 'DUPLICATE_IDENTITY_PENDING')
    AND (l.runtime_service_id IS NULL OR l.runtime_service_id = r.service_id)
  ))
ORDER BY m.division, m.canonical_sku;

-- 6. Baseline evidence is descriptive only. Do not equate theoretical
-- baselines with audited economics.
SELECT evidence_status, count(*) AS baseline_count
FROM public.dd_service_economic_baselines
GROUP BY evidence_status
ORDER BY evidence_status;

-- End of SELECT-only preflight. Do not append write statements to this file.
