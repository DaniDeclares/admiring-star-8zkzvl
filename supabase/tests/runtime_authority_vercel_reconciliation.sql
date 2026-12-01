-- Vercel runtime authority reconciliation tests.
-- Run ONLY against a disposable isolated database after the migration has been applied.
-- The complete test transaction is rolled back. Do not run against populated Tester or Production.
begin;

do $$
declare
  v_def text;
  v_idx boolean;
  v_rls boolean;
  v_shared_provider text;
  v_result jsonb;
  v_replay jsonb;
  v_key text := 'TEST_ONLY:VERCEL_AUTHORITY:' || txid_current()::text;
  v_evidence jsonb := jsonb_build_object(
    'project_id','prj_sjL4eMox6OLrt6daRuJxUJeKA1Ba',
    'project_slug','admiring-star-8zkzvl-dhnz',
    'deployment_id','dpl_5iQvakhAQJ6okeZem1tffBwfSv8d',
    'deployment_state','READY',
    'target','PRODUCTION',
    'repository','DaniDeclares/admiring-star-8zkzvl',
    'commit_sha','9214aec34a6b84ec80d8de255d0e9a156d54071f',
    'branch','main',
    'domains',jsonb_build_array('danideclares.com','www.danideclares.com'),
    'verified_at',now()
  );
  v_tester_evidence jsonb := jsonb_build_object(
    'project_id','prj_sjL4eMox6OLrt6daRuJxUJeKA1Ba',
    'deployment_id','dpl_TESTER_PREVIEW_FIXTURE',
    'target','PREVIEW',
    'environment','TESTER',
    'database_project_ref','okvepooyxurujcwgfoju',
    'verified_at',now()
  );
begin
  select deployment_provider into v_shared_provider
  from public.dd_runtime_authority_registry
  where authority_key='DANI_CANONICAL_APPLICATION_REPO'
    and environment='SHARED' and system_name='GitHub'
    and status='ACTIVE' and is_canonical=true;
  if not found then raise exception 'canonical shared GitHub row is missing'; end if;

  select pg_get_constraintdef(oid) into v_def
  from pg_constraint
  where conrelid='public.dd_runtime_authority_registry'::regclass
    and conname='dd_runtime_authority_registry_status_check';
  if v_def is null or position('RETIRED' in v_def)=0 then
    raise exception 'status constraint does not include RETIRED';
  end if;

  select exists(select 1 from pg_indexes
    where schemaname='public'
      and indexname='uq_dd_runtime_authority_one_canonical_active_per_environment')
    into v_idx;
  if not v_idx then raise exception 'partial unique canonical index missing'; end if;

  select relrowsecurity into v_rls
  from pg_class where oid='public.dd_runtime_authority_reconciliation_receipts'::regclass;
  if not v_rls then raise exception 'receipt RLS is not enabled'; end if;

  if not exists(select 1 from pg_trigger
      where tgrelid='public.dd_runtime_authority_reconciliation_receipts'::regclass
        and tgname='dd_runtime_authority_receipts_append_only' and not tgisinternal) then
    raise exception 'append-only receipt trigger is missing';
  end if;

  if not exists(select 1 from pg_proc
      where oid='public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)'::regprocedure
        and prosecdef=true
        and coalesce(array_to_string(proconfig,','),'') like '%search_path=pg_catalog, public%') then
    raise exception 'reconciliation function is not SECURITY DEFINER with pinned search_path';
  end if;

  if has_table_privilege('anon','public.dd_runtime_authority_reconciliation_receipts','SELECT')
     or has_table_privilege('authenticated','public.dd_runtime_authority_reconciliation_receipts','SELECT')
     or has_table_privilege('service_role','public.dd_runtime_authority_reconciliation_receipts','INSERT')
     or has_table_privilege('service_role','public.dd_runtime_authority_reconciliation_receipts','UPDATE')
     or has_table_privilege('service_role','public.dd_runtime_authority_reconciliation_receipts','DELETE') then
    raise exception 'receipt table grants violate the read-only service_role/browser-deny contract';
  end if;

  if has_function_privilege('anon',
       'public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)','EXECUTE')
     or has_function_privilege('authenticated',
       'public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)','EXECUTE')
     or not has_function_privilege('service_role',
       'public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)','EXECUTE')
     or not has_function_privilege('postgres',
       'public.dd_reconcile_runtime_authority_v1(text,jsonb,text,jsonb,text)','EXECUTE') then
    raise exception 'reconciliation function EXECUTE grants are incorrect';
  end if;

  -- Preflight block is recorded, repeat is idempotent, and changed payload under same key is rejected.
  v_result := public.dd_reconcile_runtime_authority_v1(
    v_key, '{}'::jsonb, 'UNDECIDED', '{}'::jsonb, null
  );
  if v_result->>'status' <> 'PREFLIGHT_BLOCKED' then
    raise exception 'expected PREFLIGHT_BLOCKED for incomplete evidence/disposition';
  end if;

  v_replay := public.dd_reconcile_runtime_authority_v1(
    v_key, '{}'::jsonb, 'UNDECIDED', '{}'::jsonb, null
  );
  if coalesce((v_replay->>'idempotent_replay')::boolean,false) is not true then
    raise exception 'same operation key/fingerprint did not replay idempotently';
  end if;

  begin
    perform public.dd_reconcile_runtime_authority_v1(
      v_key, v_evidence, 'RETIRE', '{}'::jsonb, 'test-approval'
    );
    raise exception 'mismatched operation fingerprint was not rejected';
  exception when raise_exception then
    if sqlerrm not like 'Operation key % was already used with a different request fingerprint' then
      raise;
    end if;
  end;

  -- The partial unique index must reject a second canonical ACTIVE Production authority.
  begin
    insert into public.dd_runtime_authority_registry(
      authority_key,system_name,environment,repository,deployment_provider,role,status,is_canonical
    ) values (
      '__TEST_DUPLICATE_PRODUCTION_CANONICAL__','Test fixture','PRODUCTION',
      'DaniDeclares/admiring-star-8zkzvl','Vercel','TEST_FIXTURE','ACTIVE',true
    );
    raise exception 'duplicate canonical Production authority unexpectedly inserted';
  exception when unique_violation then
    null;
  end;

  -- Tester decision gate: only RETIRE or KEEP_VERIFIED are accepted; KEEP requires Preview + DB proof.
  v_result := public.dd_reconcile_runtime_authority_v1(
    'TEST_ONLY:TESTER_BAD_DISPOSITION:' || txid_current(),
    v_evidence, 'KEEP', '{}'::jsonb, 'test-approval'
  );
  if v_result->>'status' <> 'PREFLIGHT_BLOCKED'
     or not (v_result->'blockers' ? 'TESTER_DISPOSITION_MUST_BE_RETIRE_OR_KEEP_VERIFIED') then
    raise exception 'unsupported Tester disposition was not blocked';
  end if;

  v_result := public.dd_reconcile_runtime_authority_v1(
    'TEST_ONLY:TESTER_UNPROVEN:' || txid_current(),
    v_evidence, 'KEEP_VERIFIED', '{}'::jsonb, 'test-approval'
  );
  if v_result->>'status' <> 'PREFLIGHT_BLOCKED'
     or not (v_result->'blockers' ? 'TESTER_PREVIEW_AND_DATABASE_BINDING_NOT_PROVEN') then
    raise exception 'unproven Tester Preview/database binding was not blocked';
  end if;

  v_result := public.dd_reconcile_runtime_authority_v1(
    'TEST_ONLY:TESTER_SAME_DEPLOYMENT:' || txid_current(),
    v_evidence, 'KEEP_VERIFIED',
    jsonb_set(v_tester_evidence, '{deployment_id}', to_jsonb(v_evidence->>'deployment_id')),
    'test-approval'
  );
  if v_result->>'status' <> 'PREFLIGHT_BLOCKED'
     or not (v_result->'blockers' ? 'TESTER_PREVIEW_AND_DATABASE_BINDING_NOT_PROVEN') then
    raise exception 'same Production deployment was incorrectly accepted as Tester Preview';
  end if;

  select pg_get_functiondef('public.dd_run_brain_learning_governance_v1()'::regprocedure)
    into v_def;
  if position('Vercel' in v_def)=0 or position('Netlify' in v_def)>0 then
    raise exception 'governance function does not exclusively assert Vercel for Production';
  end if;

  if not exists(select 1 from public.dd_runtime_authority_reconciliation_receipts
    where operation_key=v_key and outcome='PREFLIGHT_BLOCKED') then
    raise exception 'preflight receipt was not persisted';
  end if;

  -- Force a real post-mutation failure without a production fault-injection switch.
  -- NOT VALID still enforces the check for updated rows. The function must roll back
  -- its registry subtransaction and persist a FAILED receipt outside that subtransaction.
  alter table public.dd_runtime_authority_registry
    add constraint __test_force_reconciliation_failure
    check (authority_key <> 'DANI_NETLIFY_PRODUCTION' or status <> 'RETIRED') not valid;

  v_result := public.dd_reconcile_runtime_authority_v1(
    'TEST_ONLY:FORCED_FAILURE:' || txid_current(),
    v_evidence, 'RETIRE', '{}'::jsonb, 'isolated-test-approval'
  );
  if v_result->>'status' <> 'FAILED' then
    raise exception 'forced post-mutation error did not return FAILED';
  end if;
  if (select status from public.dd_runtime_authority_registry
      where authority_key='DANI_NETLIFY_PRODUCTION') <> 'ACTIVE'
     or exists(select 1 from public.dd_runtime_authority_registry
       where authority_key='DANI_VERCEL_PRODUCTION' and status='ACTIVE' and is_canonical) then
    raise exception 'registry mutations were not rolled back after forced failure';
  end if;
  if not exists(select 1 from public.dd_runtime_authority_reconciliation_receipts
      where operation_key='TEST_ONLY:FORCED_FAILURE:' || txid_current()
        and outcome='FAILED') then
    raise exception 'FAILED receipt was not persisted after rollback';
  end if;
  alter table public.dd_runtime_authority_registry
    drop constraint __test_force_reconciliation_failure;

  -- Successful KEEP_VERIFIED path: Tester stays ACTIVE but remains noncanonical.
  v_result := public.dd_reconcile_runtime_authority_v1(
    v_keep_key, v_evidence, 'KEEP_VERIFIED', v_tester_evidence, 'isolated-test-approval'
  );
  if v_result->>'status' <> 'APPLIED' then
    raise exception 'valid KEEP_VERIFIED reconciliation did not apply: %', v_result;
  end if;
  if not exists(select 1 from public.dd_runtime_authority_registry
      where authority_key='DANI_VERCEL_TESTER_PREVIEW'
        and environment='TESTER' and status='ACTIVE' and is_canonical=false
        and evidence_ref='dpl_TESTER_PREVIEW_FIXTURE') then
    raise exception 'verified Tester Preview was not retained as noncanonical ACTIVE';
  end if;
  v_replay := public.dd_reconcile_runtime_authority_v1(
    v_keep_key, v_evidence, 'KEEP_VERIFIED', v_tester_evidence, 'isolated-test-approval'
  );
  if coalesce((v_replay->>'idempotent_replay')::boolean,false) is not true then
    raise exception 'successful operation replay was not idempotent';
  end if;

  -- Reset only disposable fixture rows inside this transaction to exercise RETIRE as
  -- an independent branch; the enclosing ROLLBACK removes every fixture change.
  update public.dd_runtime_authority_registry
     set status='RETIRED', is_canonical=false
   where authority_key='DANI_VERCEL_PRODUCTION';
  update public.dd_runtime_authority_registry
     set status='ACTIVE', is_canonical=true
   where authority_key='DANI_NETLIFY_PRODUCTION';
  update public.dd_runtime_authority_registry
     set status='ACTIVE', is_canonical=false
   where authority_key='DANI_VERCEL_TESTER_PREVIEW';

  v_result := public.dd_reconcile_runtime_authority_v1(
    v_retire_key, v_evidence, 'RETIRE', '{}'::jsonb, 'isolated-test-approval'
  );
  if v_result->>'status' <> 'APPLIED' then
    raise exception 'valid RETIRE reconciliation did not apply: %', v_result;
  end if;
  if not exists(select 1 from public.dd_runtime_authority_registry
      where authority_key='DANI_VERCEL_TESTER_PREVIEW'
        and environment='TESTER' and status='RETIRED' and is_canonical=false) then
    raise exception 'unverified Tester Preview was not retired';
  end if;
  if not exists(select 1 from public.dd_runtime_authority_registry
      where authority_key='DANI_VERCEL_PRODUCTION'
        and environment='PRODUCTION' and deployment_provider='Vercel'
        and status='ACTIVE' and is_canonical=true) then
    raise exception 'Vercel Production authority was not established';
  end if;
  if (select deployment_provider from public.dd_runtime_authority_registry
      where authority_key='DANI_CANONICAL_APPLICATION_REPO') is distinct from v_shared_provider then
    raise exception 'shared GitHub deployment_provider was changed';
  end if;
  if not exists(select 1 from public.dd_runtime_authority_registry
      where authority_key='DANI_NETLIFY_PRODUCTION'
        and environment='PRODUCTION' and deployment_provider='Netlify'
        and status='RETIRED' and is_canonical=false) then
    raise exception 'Netlify history was not retained as RETIRED';
  end if;
  if (select count(*) from public.dd_runtime_authority_registry
      where environment='PRODUCTION' and status='ACTIVE' and is_canonical) <> 1 then
    raise exception 'expected exactly one canonical ACTIVE Production authority';
  end if;
end
$$;

rollback;
