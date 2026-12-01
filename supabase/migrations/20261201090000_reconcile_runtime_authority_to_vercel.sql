-- Vercel-only runtime authority reconciliation.
-- Forward-only migration. Never replay or edit 20261001170000_dani_brain_learning_closure_and_authority_v1.sql.
-- This migration defines a guarded operation; it does NOT invoke it or mutate registry rows.
begin;

do $$
declare
  v_constraint record;
  v_actual text;
  v_expected constant text := 'CHECK((status=ANY(ARRAY[''ACTIVE''::text,''SUPERSEDED''::text,''BLOCKED''::text])))';
begin
  select c.oid, c.conname, pg_get_constraintdef(c.oid) as definition
    into v_constraint
  from pg_constraint c
  where c.conrelid = 'public.dd_runtime_authority_registry'::regclass
    and c.conname = 'dd_runtime_authority_registry_status_check'
    and c.contype = 'c';

  if not found then
    raise exception 'Expected status constraint dd_runtime_authority_registry_status_check was not found';
  end if;

  if (select count(*) from pg_constraint c
      where c.conrelid = 'public.dd_runtime_authority_registry'::regclass
        and c.conname = 'dd_runtime_authority_registry_status_check'
        and c.contype = 'c') <> 1 then
    raise exception 'Unexpected duplicate status constraints; refusing reconciliation';
  end if;

  v_actual := regexp_replace(v_constraint.definition, '\s+', '', 'g');
  if v_actual <> v_expected then
    raise exception 'Unexpected runtime authority status constraint drift. Expected %, observed %',
      v_expected, v_actual;
  end if;

  alter table public.dd_runtime_authority_registry
    drop constraint dd_runtime_authority_registry_status_check;
  alter table public.dd_runtime_authority_registry
    add constraint dd_runtime_authority_registry_status_check
    check (status in ('ACTIVE','SUPERSEDED','BLOCKED','RETIRED'));
end
$$;

-- At most one canonical ACTIVE authority for each environment (SHARED is its own environment).
-- An existing same-named but differently-defined index is drift, not success.
do $idx$
declare
  v_index record;
  v_predicate text;
begin
  select i.indexrelid, i.indisunique, i.indisvalid,
         pg_get_indexdef(i.indexrelid, 1, true) as first_key,
         pg_get_expr(i.indpred, i.indrelid) as predicate
    into v_index
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'uq_dd_runtime_authority_one_canonical_active_per_environment';

  if found then
    v_predicate := regexp_replace(v_index.predicate, '\s+', '', 'g');
    if not v_index.indisunique or not v_index.indisvalid
       or v_index.first_key <> 'environment'
       or v_predicate <> '((is_canonical=true)AND(status=''ACTIVE''::text))' then
      raise exception 'Same-named canonical authority index exists with unexpected definition';
    end if;
  else
    create unique index uq_dd_runtime_authority_one_canonical_active_per_environment
      on public.dd_runtime_authority_registry(environment)
      where is_canonical = true and status = 'ACTIVE';
  end if;
end
$idx$;

create table public.dd_runtime_authority_reconciliation_receipts (
  operation_key text primary key,
  request_fingerprint text not null,
  operation_version text not null,
  repository text not null,
  environment text not null,
  before_state jsonb not null,
  evidence jsonb not null,
  after_state jsonb not null,
  outcome text not null check (outcome in ('APPLIED','PREFLIGHT_BLOCKED','FAILED')),
  actor text not null,
  approval_ref text,
  error_detail text,
  created_at timestamptz not null default now(),
  completed_at timestamptz not null default now()
);

alter table public.dd_runtime_authority_reconciliation_receipts enable row level security;
revoke all on table public.dd_runtime_authority_reconciliation_receipts from public, anon, authenticated, service_role;
grant select on table public.dd_runtime_authority_reconciliation_receipts to service_role;

create or replace function public.dd_reject_runtime_authority_receipt_mutation_v1()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  raise exception 'Runtime authority reconciliation receipts are append-only';
end
$function$;

revoke all on function public.dd_reject_runtime_authority_receipt_mutation_v1() from public, anon, authenticated;
drop trigger if exists dd_runtime_authority_receipts_append_only on public.dd_runtime_authority_reconciliation_receipts;
create trigger dd_runtime_authority_receipts_append_only
before update or delete on public.dd_runtime_authority_reconciliation_receipts
for each row execute function public.dd_reject_runtime_authority_receipt_mutation_v1();

create or replace function public.dd_reconcile_runtime_authority_v1(
  p_operation_key text,
  p_vercel_evidence jsonb,
  p_tester_disposition text,
  p_tester_evidence jsonb,
  p_approval_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_fingerprint text;
  v_existing public.dd_runtime_authority_reconciliation_receipts%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_evidence jsonb;
  v_blockers jsonb := '[]'::jsonb;
  v_error text;
  v_shared_count integer;
  v_netlify_count integer;
  v_tester_count integer;
  v_vercel_count integer;
  v_cron_ok boolean;
  v_tester_project text;
  v_tester_deployment text;
  v_result jsonb;
begin
  if nullif(btrim(p_operation_key), '') is null then
    raise exception 'p_operation_key is required';
  end if;

  -- Serialize all reconciliation attempts, then lock this operation key for replay safety.
  perform pg_advisory_xact_lock(hashtextextended('dd_runtime_authority_reconciliation', 0));
  perform pg_advisory_xact_lock(hashtextextended(p_operation_key, 0));
  v_evidence := jsonb_build_object(
    'vercel', coalesce(p_vercel_evidence, '{}'::jsonb),
    'tester_disposition', p_tester_disposition,
    'tester', coalesce(p_tester_evidence, '{}'::jsonb)
  );
  v_fingerprint := md5(v_evidence::text || '|' || coalesce(p_approval_ref, ''));

  select * into v_existing
  from public.dd_runtime_authority_reconciliation_receipts
  where operation_key = p_operation_key;

  if found then
    if v_existing.request_fingerprint <> v_fingerprint then
      raise exception 'Operation key % was already used with a different request fingerprint', p_operation_key;
    end if;
    return jsonb_build_object(
      'status', v_existing.outcome,
      'idempotent_replay', true,
      'operation_key', v_existing.operation_key,
      'receipt', to_jsonb(v_existing)
    );
  end if;

  select jsonb_build_object(
    'registry', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.authority_key)
      from public.dd_runtime_authority_registry r
    ), '[]'::jsonb),
    'governance_function_md5', md5(pg_get_functiondef(
      'public.dd_run_brain_learning_governance_v1()'::regprocedure
    )),
    'governance_cron_job', (
      select to_jsonb(j)
      from cron.job j
      where j.jobname = 'dani-brain-learning-governance'
      order by j.jobid
      limit 1
    ),
    'latest_governance_run', (
      select to_jsonb(g)
      from public.dd_brain_learning_governance_runs g
      order by g.created_at desc, g.id desc
      limit 1
    )
  ) into v_before;

  select count(*) into v_shared_count
  from public.dd_runtime_authority_registry
  where authority_key = 'DANI_CANONICAL_APPLICATION_REPO'
    and environment = 'SHARED' and system_name = 'GitHub'
    and repository = 'DaniDeclares/admiring-star-8zkzvl'
    and is_canonical = true and status = 'ACTIVE';

  select count(*) into v_netlify_count
  from public.dd_runtime_authority_registry
  where authority_key = 'DANI_NETLIFY_PRODUCTION';

  select count(*) into v_tester_count
  from public.dd_runtime_authority_registry
  where authority_key = 'DANI_VERCEL_TESTER_PREVIEW';

  select count(*) into v_vercel_count
  from public.dd_runtime_authority_registry
  where authority_key = 'DANI_VERCEL_PRODUCTION';

  select exists(select 1 from cron.job
    where jobid = 74 and jobname = 'dani-brain-learning-governance'
      and schedule = '*/30 * * * *') into v_cron_ok;

  if not v_cron_ok then
    v_blockers := v_blockers || jsonb_build_array('EXPECTED_GOVERNANCE_CRON_JOB_74_NOT_FOUND_OR_DRIFTED');
  end if;
  if nullif(btrim(p_approval_ref), '') is null then
    v_blockers := v_blockers || jsonb_build_array('EXPLICIT_APPROVAL_REFERENCE_REQUIRED');
  end if;
  if v_shared_count <> 1 then
    v_blockers := v_blockers || jsonb_build_array('SHARED_GITHUB_CANONICAL_ROW_NOT_EXACTLY_ONE');
  end if;
  if v_netlify_count <> 1 or not exists (
      select 1 from public.dd_runtime_authority_registry
      where authority_key = 'DANI_NETLIFY_PRODUCTION'
        and environment = 'PRODUCTION' and deployment_provider = 'Netlify'
        and repository = 'DaniDeclares/admiring-star-8zkzvl'
        and is_canonical = true and status = 'ACTIVE'
    ) then
    v_blockers := v_blockers || jsonb_build_array('NETLIFY_HISTORICAL_ROW_NOT_IN_EXPECTED_ACTIVE_PRODUCTION_STATE');
  end if;
  if v_tester_count <> 1 or not exists (
      select 1 from public.dd_runtime_authority_registry
      where authority_key = 'DANI_VERCEL_TESTER_PREVIEW'
        and environment = 'TESTER' and deployment_provider = 'Vercel'
        and is_canonical = false and status = 'ACTIVE'
    ) then
    v_blockers := v_blockers || jsonb_build_array('TESTER_PREVIEW_ROW_NOT_IN_EXPECTED_NONCANONICAL_ACTIVE_STATE');
  end if;
  if v_vercel_count > 1 then
    v_blockers := v_blockers || jsonb_build_array('DUPLICATE_VERCEL_PRODUCTION_ROWS');
  end if;

  if coalesce(p_vercel_evidence->>'project_id','') <> 'prj_sjL4eMox6OLrt6daRuJxUJeKA1Ba'
     or coalesce(p_vercel_evidence->>'project_slug','') <> 'admiring-star-8zkzvl-dhnz'
     or nullif(p_vercel_evidence->>'deployment_id','') is null
     or coalesce(p_vercel_evidence->>'deployment_state','') <> 'READY'
     or coalesce(p_vercel_evidence->>'target','') <> 'PRODUCTION'
     or coalesce(p_vercel_evidence->>'repository','') <> 'DaniDeclares/admiring-star-8zkzvl'
     or coalesce(p_vercel_evidence->>'commit_sha','') !~ '^[0-9a-f]{40}$'
     or coalesce(p_vercel_evidence->>'branch','') <> 'main'
     or not (coalesce(p_vercel_evidence->'domains','[]'::jsonb) ? 'danideclares.com')
     or not (coalesce(p_vercel_evidence->'domains','[]'::jsonb) ? 'www.danideclares.com')
     or nullif(p_vercel_evidence->>'verified_at','') is null then
    v_blockers := v_blockers || jsonb_build_array('VERCEL_PRODUCTION_EVIDENCE_INCOMPLETE_OR_MISMATCHED');
  else
    begin
      if (p_vercel_evidence->>'verified_at')::timestamptz < now() - interval '24 hours'
         or (p_vercel_evidence->>'verified_at')::timestamptz > now() + interval '5 minutes' then
        v_blockers := v_blockers || jsonb_build_array('VERCEL_PRODUCTION_EVIDENCE_TIMESTAMP_NOT_FRESH');
      end if;
    exception when others then
      v_blockers := v_blockers || jsonb_build_array('VERCEL_PRODUCTION_EVIDENCE_TIMESTAMP_INVALID');
    end;
  end if;

  if p_tester_disposition is null or p_tester_disposition not in ('RETIRE','KEEP_VERIFIED') then
    v_blockers := v_blockers || jsonb_build_array('TESTER_DISPOSITION_MUST_BE_RETIRE_OR_KEEP_VERIFIED');
  elsif p_tester_disposition = 'KEEP_VERIFIED' then
    v_tester_project := p_tester_evidence->>'project_id';
    v_tester_deployment := p_tester_evidence->>'deployment_id';
    if coalesce(v_tester_project,'') <> 'prj_sjL4eMox6OLrt6daRuJxUJeKA1Ba'
       or nullif(v_tester_deployment,'') is null
       or v_tester_deployment = p_vercel_evidence->>'deployment_id'
       or coalesce(p_tester_evidence->>'target','') <> 'PREVIEW'
       or coalesce(p_tester_evidence->>'environment','') <> 'TESTER'
       or coalesce(p_tester_evidence->>'database_project_ref','') <> 'okvepooyxurujcwgfoju'
       or p_tester_evidence->>'verified_at' is null then
      v_blockers := v_blockers || jsonb_build_array('TESTER_PREVIEW_AND_DATABASE_BINDING_NOT_PROVEN');
    else
      begin
        if (p_tester_evidence->>'verified_at')::timestamptz < now() - interval '24 hours'
           or (p_tester_evidence->>'verified_at')::timestamptz > now() + interval '5 minutes' then
          v_blockers := v_blockers || jsonb_build_array('TESTER_EVIDENCE_TIMESTAMP_NOT_FRESH');
        end if;
      exception when others then
        v_blockers := v_blockers || jsonb_build_array('TESTER_EVIDENCE_TIMESTAMP_INVALID');
      end;
    end if;
  end if;

  if jsonb_array_length(v_blockers) > 0 then
    insert into public.dd_runtime_authority_reconciliation_receipts(
      operation_key, request_fingerprint, operation_version, repository, environment,
      before_state, evidence, after_state, outcome, actor, approval_ref, error_detail
    ) values (
      p_operation_key, v_fingerprint, 'vercel-authority-v1',
      'DaniDeclares/admiring-star-8zkzvl', 'PRODUCTION',
      v_before, v_evidence, v_before, 'PREFLIGHT_BLOCKED',
      session_user, p_approval_ref, v_blockers::text
    );
    return jsonb_build_object('status','PREFLIGHT_BLOCKED','operation_key',p_operation_key,'blockers',v_blockers);
  end if;

  begin
    -- Preserve the SHARED GitHub row exactly as it is; it is source authority, not hosting.
    update public.dd_runtime_authority_registry
       set status = 'RETIRED',
           is_canonical = false,
           metadata = metadata || jsonb_build_object(
             'retired_reason','Netlify hosting retired; Vercel is the sole Production host',
             'retired_at', now(),
             'prior_evidence_ref', evidence_ref,
             'prior_metadata', metadata
           ),
           notes = concat_ws(E'\n', notes, 'Retired by guarded Vercel-only authority reconciliation; original row retained.')
     where authority_key = 'DANI_NETLIFY_PRODUCTION';

    insert into public.dd_runtime_authority_registry(
      authority_key, system_name, environment, repository, branch, deployment_provider,
      role, status, is_canonical, evidence_ref, notes, metadata, updated_at
    ) values (
      'DANI_VERCEL_PRODUCTION', 'Vercel', 'PRODUCTION',
      'DaniDeclares/admiring-star-8zkzvl',
      p_vercel_evidence->>'branch', 'Vercel',
      'PRODUCTION_HOST', 'ACTIVE', true,
      p_vercel_evidence->>'deployment_id',
      'Canonical Production hosting authority; evidence captured by guarded reconciliation.',
      jsonb_build_object('deployment_evidence',p_vercel_evidence,'verified_at',p_vercel_evidence->>'verified_at'),
      now()
    )
    on conflict (authority_key) do update set
      system_name = excluded.system_name,
      environment = excluded.environment,
      repository = excluded.repository,
      branch = excluded.branch,
      deployment_provider = excluded.deployment_provider,
      role = excluded.role,
      status = excluded.status,
      is_canonical = excluded.is_canonical,
      evidence_ref = excluded.evidence_ref,
      notes = concat_ws(E'\n', public.dd_runtime_authority_registry.notes, excluded.notes),
      metadata = public.dd_runtime_authority_registry.metadata || jsonb_build_object(
        'prior_evidence_ref', public.dd_runtime_authority_registry.evidence_ref,
        'prior_metadata', public.dd_runtime_authority_registry.metadata
      ) || excluded.metadata,
      updated_at = now();

    if p_tester_disposition = 'RETIRE' then
      update public.dd_runtime_authority_registry
         set status = 'RETIRED',
             is_canonical = false,
             metadata = metadata || jsonb_build_object(
               'retired_reason','Tester Preview authority not independently verified',
               'retired_at',now(),
               'tester_disposition_evidence',coalesce(p_tester_evidence,'{}'::jsonb)
             ),
             notes = concat_ws(E'\n',notes,'Retired pending independent proof of distinct Preview deployment and Tester database binding.')
       where authority_key = 'DANI_VERCEL_TESTER_PREVIEW';
    else
      update public.dd_runtime_authority_registry
         set system_name = 'Vercel Preview',
             environment = 'TESTER',
             repository = 'DaniDeclares/admiring-star-8zkzvl',
             deployment_provider = 'Vercel',
             role = 'TESTER_PREVIEW',
             status = 'ACTIVE',
             is_canonical = false,
             evidence_ref = p_tester_evidence->>'deployment_id',
             metadata = metadata || jsonb_build_object(
               'prior_evidence_ref', evidence_ref,
               'prior_metadata_snapshot', metadata,
               'verified_tester_preview_evidence', p_tester_evidence
             ),
             notes = concat_ws(E'\n',notes,'Retained as noncanonical Tester Preview only after distinct deployment and Tester DB binding proof.'),
             updated_at = now()
       where authority_key = 'DANI_VERCEL_TESTER_PREVIEW';
    end if;

    if (select count(*) from public.dd_runtime_authority_registry
        where environment = 'PRODUCTION' and is_canonical = true and status = 'ACTIVE') <> 1 then
      raise exception 'Post-mutation invariant failed: Production must have exactly one canonical ACTIVE authority';
    end if;
    if (select count(*) from public.dd_runtime_authority_registry
        where environment = 'SHARED' and authority_key = 'DANI_CANONICAL_APPLICATION_REPO'
          and is_canonical = true and status = 'ACTIVE') <> 1 then
      raise exception 'Post-mutation invariant failed: canonical SHARED GitHub source authority was not preserved';
    end if;
  exception when others then
    get stacked diagnostics v_error = message_text;
    select jsonb_build_object(
      'registry', coalesce((select jsonb_agg(to_jsonb(r) order by r.authority_key)
                            from public.dd_runtime_authority_registry r),'[]'::jsonb),
      'governance_function_md5', md5(pg_get_functiondef(
        'public.dd_run_brain_learning_governance_v1()'::regprocedure)),
      'governance_cron_job', (select to_jsonb(j) from cron.job j
                              where j.jobname='dani-brain-learning-governance'
                              order by j.jobid limit 1),
      'latest_governance_run', (select to_jsonb(g)
                                from public.dd_brain_learning_governance_runs g
                                order by g.created_at desc, g.id desc limit 1)
    ) into v_after;

    insert into public.dd_runtime_authority_reconciliation_receipts(
      operation_key, request_fingerprint, operation_version, repository, environment,
      before_state, evidence, after_state, outcome, actor, approval_ref, error_detail
    ) values (
      p_operation_key, v_fingerprint, 'vercel-authority-v1',
      'DaniDeclares/admiring-star-8zkzvl', 'PRODUCTION',
      v_before, v_evidence, v_after, 'FAILED',
      session_user, p_approval_ref, v_error
    );
    return jsonb_build_object('status','FAILED','operation_key',p_operation_key,'error',v_error);
  end;

  select jsonb_build_object(
    'registry', coalesce((select jsonb_agg(to_jsonb(r) order by r.authority_key)
                          from public.dd_runtime_authority_registry r),'[]'::jsonb),
    'governance_function_md5', md5(pg_get_functiondef(
      'public.dd_run_brain_learning_governance_v1()'::regprocedure)),
    'governance_cron_job', (select to_jsonb(j) from cron.job j
                            where j.jobname='dani-brain-learning-governance'
                            order by j.jobid limit 1),
    'latest_governance_run', (select to_jsonb(g)
                              from public.dd_brain_learning_governance_runs g
                              order by g.created_at desc, g.id desc limit 1)
  ) into v_after;

  insert into public.dd_runtime_authority_reconciliation_receipts(
    operation_key, request_fingerprint, operation_version, repository, environment,
    before_state, evidence, after_state, outcome, actor, approval_ref
  ) values (
    p_operation_key, v_fingerprint, 'vercel-authority-v1',
    'DaniDeclares/admiring-star-8zkzvl', 'PRODUCTION',
    v_before, v_evidence, v_after, 'APPLIED',
    session_user, p_approval_ref
  );

  return jsonb_build_object('status','APPLIED','operation_key',p_operation_key,'receipt',p_operation_key);
end
$function$;

revoke all on function public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)
  to service_role, postgres;

-- Change only the Production provider assertion. Preserve signature, JSON shape, grants,
-- scheduler identity, schedule, and the independent Tester semantics.
create or replace function public.dd_run_brain_learning_governance_v1()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare c jsonb; a jsonb; v_status text;
begin
 c:=public.dd_learning_closure_audit_v1();
 a:=public.dd_assert_runtime_authority_v1(
   'PRODUCTION',
   'DaniDeclares/admiring-star-8zkzvl',
   'Vercel'
 );
 v_status:=case when a->>'status'='PASS' and coalesce((c->>'repeated_lessons')::int,0)=0 then 'PASS'
                 when a->>'status'='PASS' then 'ATTENTION' else 'FAIL' end;
 insert into public.dd_brain_learning_governance_runs(run_key,closure,runtime_authority,status)
 values('LEARNING_GOVERNANCE:'||to_char(now(),'YYYYMMDDHH24MISSMS'),c,a,v_status);
 return jsonb_build_object('status',v_status,'closure',c,'runtime_authority',a);
end
$function$;

commit;
