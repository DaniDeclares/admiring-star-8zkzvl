CREATE OR REPLACE FUNCTION public.dd_refresh_pricing_coverage()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_updated integer;
BEGIN
  -- This function refreshes existing research assignments only.
  -- It intentionally does not create queue rows or promote commercial state.
  UPDATE public.dd_service_pricing_research_queue AS q
  SET
    division = m.division,
    channel_scope = scoped.scope,
    coverage_status = CASE
      WHEN scoped.scope IS NULL OR cardinality(scoped.scope) = 0
        THEN 'MISSING_CHANNEL_SCOPE'
      ELSE 'SCOPED'
    END,
    updated_at = now()
  FROM public.dd_master_service_universe AS m
  CROSS JOIN LATERAL (
    SELECT array_remove(ARRAY[
      CASE WHEN coalesce(m.ch01_rule, '') <> '' THEN 'CH01' END,
      CASE WHEN coalesce(m.ch02_rule, '') <> '' THEN 'CH02' END,
      CASE WHEN coalesce(m.ch03_rule, '') <> '' THEN 'CH03' END,
      CASE WHEN coalesce(m.ch04_rule, '') <> '' THEN 'CH04' END,
      CASE WHEN coalesce(m.ch05_rule, '') <> '' THEN 'CH05' END
    ], NULL)::text[] AS scope
  ) AS scoped
  WHERE m.canonical_sku = q.canonical_sku;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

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
