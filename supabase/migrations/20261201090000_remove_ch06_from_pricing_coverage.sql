CREATE OR REPLACE FUNCTION public.dd_refresh_pricing_coverage()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_updated integer := 0;
  v_scope_cleaned integer := 0;
  v_master_refreshed integer := 0;
BEGIN
  -- First remove retired/unknown channel codes from every existing queue row.
  -- This is necessary because the snapshot step must not re-emit stale CH06
  -- values when a queue row no longer has a matching active master record.
  UPDATE public.dd_service_pricing_research_queue AS q
  SET
    channel_scope = scoped.scope,
    coverage_status = CASE
      WHEN cardinality(scoped.scope) = 0 THEN 'MISSING_CHANNEL_SCOPE'
      ELSE 'SCOPED'
    END,
    updated_at = now()
  FROM LATERAL (
    SELECT coalesce(
      array_agg(DISTINCT c.channel_code ORDER BY c.channel_code)
        FILTER (WHERE c.channel_code IN ('CH01', 'CH02', 'CH03', 'CH04', 'CH05')),
      '{}'::text[]
    ) AS scope
    FROM unnest(coalesce(q.channel_scope, '{}'::text[])) AS c(channel_code)
  ) AS scoped
  WHERE q.channel_scope IS DISTINCT FROM scoped.scope;

  GET DIAGNOSTICS v_scope_cleaned = ROW_COUNT;

  -- Only refresh metadata from an unambiguous active canonical master row.
  -- Superseded and duplicate-identity rows must not win an UPDATE ... FROM join.
  WITH unique_active_master AS (
    SELECT
      canonical_sku,
      max(division) AS division,
      max(ch01_rule) AS ch01_rule,
      max(ch02_rule) AS ch02_rule,
      max(ch03_rule) AS ch03_rule,
      max(ch04_rule) AS ch04_rule,
      max(ch05_rule) AS ch05_rule
    FROM public.dd_master_service_universe
    WHERE lifecycle_status = 'CANONICAL_ACTIVE'
      AND canonical_sku IS NOT NULL
    GROUP BY canonical_sku
    HAVING count(*) = 1
  )
  UPDATE public.dd_service_pricing_research_queue AS q
  SET
    division = m.division,
    channel_scope = scoped.scope,
    coverage_status = CASE
      WHEN cardinality(scoped.scope) = 0 THEN 'MISSING_CHANNEL_SCOPE'
      ELSE 'SCOPED'
    END,
    updated_at = now()
  FROM unique_active_master AS m
  CROSS JOIN LATERAL (
    SELECT array_remove(ARRAY[
      CASE WHEN coalesce(m.ch01_rule, '') <> '' THEN 'CH01' END,
      CASE WHEN coalesce(m.ch02_rule, '') <> '' THEN 'CH02' END,
      CASE WHEN coalesce(m.ch03_rule, '') <> '' THEN 'CH03' END,
      CASE WHEN coalesce(m.ch04_rule, '') <> '' THEN 'CH04' END,
      CASE WHEN coalesce(m.ch05_rule, '') <> '' THEN 'CH05' END
    ], NULL)::text[] AS scope
  ) AS scoped
  WHERE m.canonical_sku = q.canonical_sku
    AND (
      q.division IS DISTINCT FROM m.division
      OR q.channel_scope IS DISTINCT FROM scoped.scope
      OR q.coverage_status IS DISTINCT FROM CASE
        WHEN cardinality(scoped.scope) = 0 THEN 'MISSING_CHANNEL_SCOPE'
        ELSE 'SCOPED'
      END
    );

  GET DIAGNOSTICS v_master_refreshed = ROW_COUNT;
  v_updated := v_scope_cleaned + v_master_refreshed;

  INSERT INTO public.dd_pricing_coverage_snapshots (
    snapshot_date,
    division,
    channel_code,
    service_count,
    evidence_ready_count,
    economics_ready_count,
    review_ready_count
  )
  SELECT
    current_date,
    q.division,
    channels.channel_code,
    count(*),
    count(*) FILTER (WHERE q.evidence_count >= q.evidence_target),
    count(*) FILTER (WHERE q.economics_ready),
    count(*) FILTER (WHERE q.research_status = 'REVIEW_READY')
  FROM public.dd_service_pricing_research_queue AS q
  CROSS JOIN LATERAL unnest(q.channel_scope) AS channels(channel_code)
  WHERE q.division IS NOT NULL
    AND channels.channel_code IN ('CH01', 'CH02', 'CH03', 'CH04', 'CH05')
  GROUP BY q.division, channels.channel_code
  ON CONFLICT (snapshot_date, division, channel_code)
  DO UPDATE SET
    service_count = EXCLUDED.service_count,
    evidence_ready_count = EXCLUDED.evidence_ready_count,
    economics_ready_count = EXCLUDED.economics_ready_count,
    review_ready_count = EXCLUDED.review_ready_count,
    created_at = now();

  RETURN v_updated;
END;
$function$;

-- CREATE OR REPLACE preserves the existing function ACL. No grants, policies,
-- queue rows, ledger rows, schedules, or release states are changed here.
