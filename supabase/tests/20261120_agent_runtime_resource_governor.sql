-- Disposable local/CI regression coverage for the existing agent run-control resource governor.
-- This test creates isolated fixtures only; it must never be run against Tester or Production.

do $test$
declare
  v_agent_enforce text := 'test_resource_agent_' || replace(gen_random_uuid()::text,'-','');
  v_stage_enforce text := 'test_resource_stage_' || replace(gen_random_uuid()::text,'-','');
  v_policy_enforce text := 'test_resource_policy_' || replace(gen_random_uuid()::text,'-','');
  v_agent_shadow text := 'test_resource_shadow_agent_' || replace(gen_random_uuid()::text,'-','');
  v_stage_shadow text := 'test_resource_shadow_stage_' || replace(gen_random_uuid()::text,'-','');
  v_policy_shadow text := 'test_resource_shadow_policy_' || replace(gen_random_uuid()::text,'-','');
  v_run_ok uuid;
  v_run_exact uuid;
  v_run_over uuid;
  v_run_unknown uuid;
  v_run_shadow uuid;
  v_run_shadow_unsettled uuid;
  v_run_shadow_unknown uuid;
  v_run_recon uuid;
  v_run_elapsed uuid;
  v_run_model_limit uuid;
  v_run_actual_over uuid;
  v_run_actual_unknown uuid;
  v_run_lower_bound uuid;
  v_run_equal_bound uuid;
  v_run_snapshot uuid;
  v_policy_snapshot text;
  v_snapshot_max_model_calls integer;
  v_run_turn_limit uuid;
  v_run_missing_counts uuid;
  v_run_post_break uuid;
  v_dispatch jsonb;
  v_receipt_state text;
  v_result jsonb;
  v_status text;
  v_reserved bigint;
  v_actual bigint;
begin
  insert into public.dd_revenue_agent_registry(agent_key,agent_name,responsibility,allowed_actions,prohibited_actions,is_active)
  values(v_agent_enforce,'Resource Governor Test Agent','Disposable local SQL regression fixture','[]'::jsonb,'[]'::jsonb,true);
  insert into public.dd_execution_authority_map(
    stage_key,authoritative_table,authoritative_record_type,prepare_authority,
    approve_authority,execute_authority,prohibited_parallel_sources,owner_override,is_active
  ) values(
    v_stage_enforce,'dd_agent_run_control','RESOURCE_GOVERNOR_TEST',
    jsonb_build_array(v_agent_enforce),jsonb_build_array(v_agent_enforce),
    jsonb_build_array(v_agent_enforce),'[]'::jsonb,false,true
  );
  insert into public.dd_agent_runtime_policy(
    policy_key,agent_key,stage_key,risk_tier,max_agent_turns,max_tool_calls,max_retries,
    max_elapsed_seconds,token_budget,cost_budget_usd,fallback_mode,require_human_approval,
    breaker_destination,is_active,resource_governance_mode,max_model_calls
  ) values(
    v_policy_enforce,v_agent_enforce,v_stage_enforce,'LOW',4,8,1,
    60,1000,0.05,'PAUSE_AND_ESCALATE',false,
    'dd_owner_attention_queue',true,'ENFORCE',1
  );

  insert into public.dd_revenue_agent_registry(agent_key,agent_name,responsibility,allowed_actions,prohibited_actions,is_active)
  values(v_agent_shadow,'Resource Governor Shadow Test Agent','Disposable local SQL regression fixture','[]'::jsonb,'[]'::jsonb,true);
  insert into public.dd_execution_authority_map(
    stage_key,authoritative_table,authoritative_record_type,prepare_authority,
    approve_authority,execute_authority,prohibited_parallel_sources,owner_override,is_active
  ) values(
    v_stage_shadow,'dd_agent_run_control','RESOURCE_GOVERNOR_SHADOW_TEST',
    jsonb_build_array(v_agent_shadow),jsonb_build_array(v_agent_shadow),
    jsonb_build_array(v_agent_shadow),'[]'::jsonb,false,true
  );
  insert into public.dd_agent_runtime_policy(
    policy_key,agent_key,stage_key,risk_tier,max_agent_turns,max_tool_calls,max_retries,
    max_elapsed_seconds,token_budget,cost_budget_usd,fallback_mode,require_human_approval,
    breaker_destination,is_active,resource_governance_mode,max_model_calls
  ) values(
    v_policy_shadow,v_agent_shadow,v_stage_shadow,'LOW',4,8,1,
    60,1000,0.05,'PAUSE_AND_ESCALATE',false,
    'dd_owner_attention_queue',true,'SHADOW',1
  );

  -- Complete, idempotent usage reconciliation stays within the existing policy.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_ok;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_ok,'call-ok-1',400,100,0.02,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'expected in-budget reservation: %',v_result; end if;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_ok,'call-ok-1',400,100,0.02,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'alreadyExists')::boolean is not true then raise exception 'reservation must be idempotent: %',v_result; end if;
  select reserved_input_tokens into v_reserved from public.dd_agent_run_control where id=v_run_ok;
  if v_reserved IS DISTINCT FROM 400 then raise exception 'duplicate reservation changed reserved token count: %',v_reserved; end if;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_ok,'call-ok-1');
  if (v_dispatch->>'claimed')::boolean is not true then raise exception 'first dispatch claim must be granted: %',v_dispatch; end if;
  select resource_usage_receipts->'call-ok-1'->>'reservationState'
    into v_receipt_state from public.dd_agent_run_control where id=v_run_ok;
  if v_receipt_state IS DISTINCT FROM 'RECONCILIATION_REQUIRED' then
    raise exception 'dispatch claim must lock reservation exposure for reconciliation: %',v_receipt_state;
  end if;
  v_result := public.dd_claim_governed_agent_model_dispatch(v_run_ok,'call-ok-1');
  if (v_result->>'claimed')::boolean is not false or (v_result->>'skipped')::boolean is not true then
    raise exception 'dispatch claim replay must be skipped: %',v_result;
  end if;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_ok,'call-ok-1',401,100,0.02,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not false or v_result->>'reason' IS DISTINCT FROM 'RESERVATION_KEY_PAYLOAD_MISMATCH' then
    raise exception 'reservation key reuse with a different payload must fail closed: %',v_result;
  end if;
  select reserved_input_tokens into v_reserved from public.dd_agent_run_control where id=v_run_ok;
  if v_reserved IS DISTINCT FROM 400 then raise exception 'mismatched reservation changed the original reservation: %',v_reserved; end if;

  v_result := public.dd_record_governed_agent_model_usage(v_run_ok,'call-ok-1',350,90,0.015,'test-provider-usage');
  if v_result->>'status' IS DISTINCT FROM 'WITHIN_LIMITS' then raise exception 'expected measured usage within limits: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_ok,'call-ok-1',350,90,0.015,'test-provider-usage');
  if (v_result->>'alreadyRecorded')::boolean is not true then raise exception 'usage recording must be idempotent: %',v_result; end if;
  select input_tokens+output_tokens into v_actual from public.dd_agent_run_control where id=v_run_ok;
  if v_actual IS DISTINCT FROM 440 then raise exception 'duplicate usage changed actual token count: %',v_actual; end if;


  -- Exact token and cost limits are inclusive and must be accepted.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_exact;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_exact,'call-exact-1',900,100,0.05,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true or v_result->>'status' IS DISTINCT FROM 'RESERVED' then
    raise exception 'exact token and cost budgets must be reservable: %',v_result;
  end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_exact,'call-exact-1',900,100,0.05,'test-provider-usage');
  if (v_result->>'accepted')::boolean is not true or v_result->>'status' IS DISTINCT FROM 'WITHIN_LIMITS' then
    raise exception 'actual usage exactly at token and cost limits must pass: %',v_result;
  end if;

  -- A pre-inference token overrun trips the breaker and blocks the external-action path.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_over;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_over,'call-over-1',900,200,0.02,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not false or v_result->>'status' IS DISTINCT FROM 'EXCEEDED' then
    raise exception 'enforced token overrun must be denied: %',v_result;
  end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_over;
  if v_status IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'overrun breaker state did not persist: %',v_status; end if;
  begin
    perform public.dd_enqueue_governed_agent_external_action(
      v_run_over,gen_random_uuid(),'resource-test-action','TEST','TEST_SYSTEM','TEST_RECORD',
      '{}'::jsonb,'resource-test-idempotency',1
    );
    raise exception 'expected external action to be blocked for circuit-broken run';
  exception when others then
    if sqlerrm not like 'RUN_NOT_COMPLETED%' then raise; end if;
  end;

  -- Missing estimates fail closed in ENFORCE mode; they are not treated as zero.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_unknown;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_unknown,'call-unknown-1',null,null,null,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not false or v_result->>'status' IS DISTINCT FROM 'UNKNOWN' then
    raise exception 'missing estimates must be unknown and denied in ENFORCE mode: %',v_result;
  end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_unknown;
  if v_status IS DISTINCT FROM 'PAUSED' then raise exception 'unknown estimate did not pause run: %',v_status; end if;

  v_result := public.dd_reserve_governed_agent_model_call(v_run_exact,'call-cost-precision',10,10,0.0000001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not false or v_result->>'reason' IS DISTINCT FROM 'COST_PRECISION_UNSUPPORTED' then
    raise exception 'unsupported cost precision must be rejected before reservation: %',v_result;
  end if;

  -- A known token lower bound can prove an overrun even when the other component is missing.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_lower_bound;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_lower_bound,'call-lower-bound-over',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_lower_bound,'call-lower-bound-over');
  if (v_dispatch->>'claimed')::boolean is not true then raise exception 'lower-bound dispatch claim failed: %',v_dispatch; end if;
  -- Changing the live row after reservation must not change the pinned 1,000-token ceiling.
  update public.dd_agent_runtime_policy set token_budget=5000 where policy_key=v_policy_enforce;
  v_result := public.dd_record_governed_agent_model_usage(v_run_lower_bound,'call-lower-bound-over',1001,null,0.001,'test-provider-usage');
  update public.dd_agent_runtime_policy set token_budget=1000 where policy_key=v_policy_enforce;
  if v_result->>'status' IS DISTINCT FROM 'EXCEEDED'
     or (v_result->>'complete')::boolean is not false
     or not (v_result->'exceeded' ? 'tokens') then
    raise exception 'known token lower bound must prove overrun despite missing output tokens: %',v_result;
  end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_lower_bound;
  if v_status IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'proven lower-bound overrun must break ENFORCE run: %',v_status; end if;

  -- Equality at the ceiling with a missing component is incomplete, not exceeded.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_equal_bound;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_equal_bound,'call-lower-bound-equal',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_equal_bound,'call-lower-bound-equal');
  if (v_dispatch->>'claimed')::boolean is not true then raise exception 'equal-bound dispatch claim failed: %',v_dispatch; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_equal_bound,'call-lower-bound-equal',1000,null,0.001,'test-provider-usage');
  if v_result->>'status' IS DISTINCT FROM 'PARTIAL'
     or (v_result->>'complete')::boolean is not false
     or cardinality(array(select jsonb_array_elements_text(coalesce(v_result->'exceeded','[]'::jsonb))))>0 then
    raise exception 'equality with missing output must remain PARTIAL rather than exceeded: %',v_result;
  end if;

  -- SHADOW usage status and reservation lifecycle are independent: UNKNOWN may still be RESERVED.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_shadow,v_stage_shadow,v_policy_shadow,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_shadow_unknown;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_shadow_unknown,'shadow-unknown-reserved',null,null,null,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true or v_result->>'status' IS DISTINCT FROM 'UNKNOWN' then
    raise exception 'SHADOW unknown usage estimate should remain a RESERVED dispatch candidate: %',v_result;
  end if;
  -- Changing the live policy mode must not repin a run created under SHADOW.
  update public.dd_agent_runtime_policy
  set resource_governance_mode='ENFORCE'
  where policy_key=v_policy_shadow;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_shadow_unknown,'shadow-unknown-reserved');
  if (v_dispatch->>'claimed')::boolean is not true then
    raise exception 'SHADOW run must dispatch under its pinned policy mode after a live policy edit: %',v_dispatch;
  end if;
  update public.dd_agent_runtime_policy
  set resource_governance_mode='SHADOW'
  where policy_key=v_policy_shadow;

  -- RECONCILIATION_REQUIRED is not dispatchable even if a receipt claims UNCLAIMED.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_shadow,v_stage_shadow,v_policy_shadow,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_recon;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_recon,'shadow-reconciliation-required',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'reconciliation guard fixture reservation failed: %',v_result; end if;
  update public.dd_agent_run_control
  set resource_usage_receipts=jsonb_set(
    resource_usage_receipts,
    array['shadow-reconciliation-required','reservationState'],
    '"RECONCILIATION_REQUIRED"'::jsonb,
    true
  )
  where id=v_run_recon;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_recon,'shadow-reconciliation-required');
  if (v_dispatch->>'claimed')::boolean is true
     or v_dispatch->>'reason' IS DISTINCT FROM 'RESERVATION_NOT_DISPATCHABLE' then
    raise exception 'RECONCILIATION_REQUIRED reservation must not dispatch: %',v_dispatch;
  end if;

  -- The model-call ceiling is independently enforced.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_model_limit;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_model_limit,'call-limit-1',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'first model call should be authorized: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_model_limit,'call-limit-1',100,100,0.001,'test-provider-usage');
  if v_result->>'status' IS DISTINCT FROM 'WITHIN_LIMITS' then raise exception 'first model call should reconcile: %',v_result; end if;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_model_limit,'call-limit-2',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not false or v_result->>'status' IS DISTINCT FROM 'EXCEEDED' then
    raise exception 'model-call ceiling must deny second call: %',v_result;
  end if;

  -- Actual usage that exceeds the reservation is reconciled, then circuit-broken.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_actual_over;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_actual_over,'call-actual-over-1',400,100,0.02,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'actual-overrun test reservation should start within estimate: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_actual_over,'call-actual-over-1',800,300,0.06,'test-provider-usage');
  if (v_result->>'accepted')::boolean is not false or v_result->>'status' IS DISTINCT FROM 'EXCEEDED' then
    raise exception 'actual usage overrun must be rejected in ENFORCE mode: %',v_result;
  end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_actual_over;
  if v_status IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'actual usage overrun breaker state did not persist: %',v_status; end if;

  -- Missing actual usage remains unknown and pauses enforcement; it is never recorded as zero.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_actual_unknown;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_actual_unknown,'call-actual-unknown-1',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'missing-usage test reservation should be authorized: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_actual_unknown,'call-actual-unknown-1',null,null,null,'missing-provider-usage');
  if (v_result->>'accepted')::boolean is not false or (v_result->>'persisted')::boolean is not true or v_result->>'status' IS DISTINCT FROM 'UNKNOWN' then
    raise exception 'missing actual usage must be durably persisted but not accepted in ENFORCE mode: %',v_result;
  end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_actual_unknown;
  if v_status IS DISTINCT FROM 'PAUSED' then raise exception 'missing actual usage did not pause run: %',v_status; end if;
  if not exists(
    select 1 from public.dd_owner_attention_queue
    where domain='AUTOMATION' and source_table='dd_agent_run_control'
      and source_record_id=v_run_actual_unknown::text||':call-actual-unknown-1' and status='OPEN'
  ) then raise exception 'unknown provider usage must create an owner reconciliation handoff'; end if;

  -- A persisted UNKNOWN receipt is not permission to complete an ENFORCE run.
  -- The outstanding reservation remains visible even though no settled call is counted.
  v_result := public.dd_complete_governed_agent_run(
    v_run_actual_unknown,'RESOURCE_GOVERNOR_UNKNOWN_RECEIPT','{}'::jsonb,'RESOURCE_TEST','UNKNOWN_USAGE_TEST',
    '[]'::jsonb,1,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'PAUSED' or (v_result->>'authorized')::boolean is not false then
    raise exception 'completion must remain paused while an unknown reservation is outstanding: %',v_result;
  end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_actual_unknown;
  if v_status IS DISTINCT FROM 'PAUSED' then raise exception 'unknown-usage completion did not preserve paused state: %',v_status; end if;

  -- The completion breaker must persist its state rather than update and then raise (which rolls back).
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_turn_limit;
  v_result := public.dd_complete_governed_agent_run(
    v_run_turn_limit,'RESOURCE_GOVERNOR_TURN_LIMIT_RECORD','{}'::jsonb,'RESOURCE_TEST','RUNTIME_BUDGET_TEST',
    '[]'::jsonb,99,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'completion must return a durable breaker result: %',v_result; end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_turn_limit;
  if v_status IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'completion breaker update did not persist: %',v_status; end if;

  -- Zero counters do not authorize a model-free completion without explicit proof.
  v_result := public.dd_complete_governed_agent_run(
    v_run_unknown,'RESOURCE_GOVERNOR_MISSING_ESTIMATE','{}'::jsonb,'RESOURCE_TEST','MISSING_ESTIMATE_ZERO_COUNTERS',
    '[]'::jsonb,0,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'PAUSED' or (v_result->>'authorized')::boolean is not false then
    raise exception 'zero counters without model-free proof must remain held: %',v_result;
  end if;

  -- An explicit owner authorization plus non-empty proof permits a genuinely model-free run.
  update public.dd_agent_run_control
  set model_free_authorized=true,
      model_free_authorization_ref='OWNER_APPROVED_MODEL_FREE_FIXTURE',
      model_free_proof=jsonb_build_object('authorized_by','test-owner','reason','deterministic-no-model','evidence_ref','fixture:model-free')
  where id=v_run_unknown;
  v_result := public.dd_complete_governed_agent_run(
    v_run_unknown,'RESOURCE_GOVERNOR_MODEL_FREE_PROOF','{}'::jsonb,'RESOURCE_TEST','MODEL_FREE_AUTHORIZED',
    '[]'::jsonb,0,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'COMPLETED'
     or v_result->>'resourceStatus' IS DISTINCT FROM 'WITHIN_LIMITS' then
    raise exception 'affirmatively authorized model-free run should complete green: %',v_result;
  end if;

  -- ENFORCE requires explicit tool-call and retry measurements when limits are configured.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,resource_usage_status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING','WITHIN_LIMITS',clock_timestamp(),clock_timestamp())
  returning id into v_run_missing_counts;
  v_result := public.dd_complete_governed_agent_run(
    v_run_missing_counts,'RESOURCE_GOVERNOR_MISSING_COUNTS','{}'::jsonb,'RESOURCE_TEST','MISSING_TOOL_RETRY_COUNTS',
    '[]'::jsonb,1,null,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'PAUSED' or v_result->>'reason' IS DISTINCT FROM 'RESOURCE_TOOL_RETRY_MEASUREMENT_MISSING' then
    raise exception 'missing configured tool/retry measurement must hold completion: %',v_result;
  end if;

  -- Two outstanding reservations prove that a confirmed settlement can be recorded after a breaker and policy retirement.
  update public.dd_agent_runtime_policy set max_model_calls=2 where policy_key=v_policy_enforce;
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_post_break;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_post_break,'post-break-1',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'first post-break reservation failed: %',v_result; end if;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_post_break,'post-break-2',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'second post-break reservation failed: %',v_result; end if;
  v_result := public.dd_claim_governed_agent_model_dispatch(v_run_post_break,'post-break-1');
  if (v_result->>'claimed')::boolean is not true then raise exception 'first post-break dispatch claim failed: %',v_result; end if;
  v_result := public.dd_claim_governed_agent_model_dispatch(v_run_post_break,'post-break-2');
  if (v_result->>'claimed')::boolean is not true then raise exception 'second post-break dispatch claim failed: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_post_break,'post-break-1',900,200,0.01,'test-provider-usage');
  if (v_result->>'accepted')::boolean is not false then raise exception 'first post-break settlement should trip breaker: %',v_result; end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_post_break;
  if v_status IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'first settlement did not break circuit: %',v_status; end if;
  update public.dd_agent_runtime_policy set is_active=false where policy_key=v_policy_enforce;
  v_result := public.dd_record_governed_agent_model_usage(v_run_post_break,'post-break-2',100,100,0.001,'test-provider-usage');
  if (v_result->>'persisted')::boolean is not true then raise exception 'confirmed incurred usage must settle after breaker and policy retirement: %',v_result; end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_post_break;
  if v_status IS DISTINCT FROM 'CIRCUIT_BROKEN' then raise exception 'late settlement must preserve terminal breaker state: %',v_status; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_post_break,'post-break-1',900,200,0.01,'test-provider-usage');
  if (v_result->>'accepted')::boolean is not false then raise exception 'settlement replay must preserve rejected acceptance: %',v_result; end if;
  update public.dd_agent_runtime_policy set is_active=true,max_model_calls=1 where policy_key=v_policy_enforce;

  -- Shadow mode records overruns without silently labelling them green or enforcing them.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_shadow,v_stage_shadow,v_policy_shadow,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_shadow;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_shadow,'call-shadow-1',900,200,0.10,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true or v_result->>'status' IS DISTINCT FROM 'EXCEEDED' then
    raise exception 'shadow overrun must be recorded without blocking inference: %',v_result;
  end if;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_shadow,'call-shadow-1');
  if (v_dispatch->>'claimed')::boolean is not true then
    raise exception 'shadow non-green reservation must still receive a single-use dispatch claim: %',v_dispatch;
  end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_shadow,'call-shadow-1',900,200,0.10,'test-provider-usage');
  if v_result->>'status' IS DISTINCT FROM 'EXCEEDED' or (v_result->>'accepted')::boolean is not true then
    raise exception 'shadow overrun must remain visible: %',v_result;
  end if;
  v_result := public.dd_complete_governed_agent_run(
    v_run_shadow,'RESOURCE_GOVERNOR_TEST_RECORD','{}'::jsonb,'RESOURCE_TEST','RESOURCE_TEST_VERIFIED',
    '[]'::jsonb,1,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'COMPLETED' or v_result->>'resourceStatus' IS DISTINCT FROM 'EXCEEDED' then
    raise exception 'shadow completion must preserve the overrun status: %',v_result;
  end if;

  -- SHADOW may complete with unsettled usage only as non-green and with an owner-attention handoff.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_shadow,v_stage_shadow,v_policy_shadow,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_shadow_unsettled;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_shadow_unsettled,'shadow-unsettled-1',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'SHADOW unsettled reservation failed: %',v_result; end if;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_shadow_unsettled,'shadow-unsettled-1');
  if (v_dispatch->>'claimed')::boolean is not true then raise exception 'SHADOW unsettled dispatch claim failed: %',v_dispatch; end if;
  v_result := public.dd_complete_governed_agent_run(
    v_run_shadow_unsettled,'RESOURCE_GOVERNOR_SHADOW_UNSETTLED','{}'::jsonb,'RESOURCE_TEST','SHADOW_UNSETTLED',
    '[]'::jsonb,1,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'COMPLETED' or v_result->>'resourceStatus' IS DISTINCT FROM 'PARTIAL' then
    raise exception 'SHADOW may complete only with non-green PARTIAL status: %',v_result;
  end if;
  if not exists(
    select 1 from public.dd_owner_attention_queue
    where domain='AUTOMATION' and source_table='dd_agent_run_control'
      and source_record_id=v_run_shadow_unsettled::text||':run-completion'
      and reason='AGENT_RESOURCE_RUN_COMPLETED_NON_GREEN' and status='OPEN'
  ) then raise exception 'non-green SHADOW completion requires owner-attention handoff'; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_shadow_unsettled,'shadow-unsettled-1',100,100,0.001,'test-provider-usage');
  if (v_result->>'persisted')::boolean is not true then raise exception 'late settlement after SHADOW completion must persist: %',v_result; end if;
  select status into v_status from public.dd_agent_run_control where id=v_run_shadow_unsettled;
  if v_status IS DISTINCT FROM 'COMPLETED' then raise exception 'late settlement must not reopen a completed SHADOW run: %',v_status; end if;

  -- A run's policy snapshot survives policy edits/retirement; new reservations still require the active row.
  v_policy_snapshot := 'resource-governor-snapshot-'||replace(gen_random_uuid()::text,'-','');
  insert into public.dd_agent_runtime_policy(
    policy_key,agent_key,stage_key,risk_tier,max_agent_turns,max_tool_calls,max_retries,max_elapsed_seconds,
    token_budget,cost_budget_usd,fallback_mode,require_human_approval,breaker_destination,is_active,
    resource_governance_mode,max_model_calls
  ) values(
    v_policy_snapshot,v_agent_enforce,v_stage_enforce,'LOW',10,10,2,300,
    5000,1.000000,'DETERMINISTIC_ONLY',false,'dd_owner_attention_queue',true,
    'ENFORCE',2
  );
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_snapshot,'RUNNING',clock_timestamp(),clock_timestamp())
  returning id into v_run_snapshot;
  select (runtime_policy_snapshot->>'max_model_calls')::integer
    into v_snapshot_max_model_calls from public.dd_agent_run_control where id=v_run_snapshot;
  if v_snapshot_max_model_calls is distinct from 2 then
    raise exception 'run must capture the initial policy ceiling snapshot: %',v_snapshot_max_model_calls;
  end if;
  update public.dd_agent_runtime_policy set max_model_calls=1,token_budget=1000 where policy_key=v_policy_snapshot;

  v_result := public.dd_reserve_governed_agent_model_call(v_run_snapshot,'snapshot-call-1',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'snapshot first reservation failed: %',v_result; end if;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_snapshot,'snapshot-call-2',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not true then raise exception 'snapshot ceiling must remain two after policy row edit: %',v_result; end if;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_snapshot,'snapshot-call-1');
  if (v_dispatch->>'claimed')::boolean is not true then raise exception 'snapshot first dispatch claim failed: %',v_dispatch; end if;
  v_dispatch := public.dd_claim_governed_agent_model_dispatch(v_run_snapshot,'snapshot-call-2');
  if (v_dispatch->>'claimed')::boolean is not true then raise exception 'snapshot second dispatch claim failed: %',v_dispatch; end if;
  update public.dd_agent_runtime_policy set is_active=false,max_model_calls=0,token_budget=1 where policy_key=v_policy_snapshot;

  begin
    update public.dd_agent_run_control set runtime_policy_key=v_policy_enforce where id=v_run_snapshot;
    raise exception 'run policy repin unexpectedly succeeded';
  exception when others then
    if sqlerrm not like 'AGENT_RUN_POLICY_PINNED:%' then raise; end if;
  end;
  begin
    update public.dd_agent_run_control set runtime_policy_snapshot='{}'::jsonb where id=v_run_snapshot;
    raise exception 'run policy snapshot mutation unexpectedly succeeded';
  exception when others then
    if sqlerrm not like 'AGENT_RUN_POLICY_PINNED:%' then raise; end if;
  end;

  v_result := public.dd_reserve_governed_agent_model_call(v_run_snapshot,'snapshot-call-new',100,100,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is true then raise exception 'retired policy must not authorize new reservations: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_snapshot,'snapshot-call-1',100,100,0.001,'test-provider-usage');
  if (v_result->>'accepted')::boolean is not true then raise exception 'settlement must use original policy snapshot after edit/retirement: %',v_result; end if;
  v_result := public.dd_record_governed_agent_model_usage(v_run_snapshot,'snapshot-call-2',100,100,0.001,'test-provider-usage');
  if (v_result->>'accepted')::boolean is not true then raise exception 'late settlement must use original policy snapshot: %',v_result; end if;
  v_result := public.dd_complete_governed_agent_run(
    v_run_snapshot,'RESOURCE_GOVERNOR_POLICY_SNAPSHOT','{}'::jsonb,'RESOURCE_TEST','POLICY_SNAPSHOT',
    '[]'::jsonb,1,0,0,null,null
  );
  if v_result->>'status' IS DISTINCT FROM 'COMPLETED' then
    raise exception 'completion must use original policy snapshot after retirement: %',v_result;
  end if;

  -- Wall-time is evaluated from the existing run timestamps and policy ceiling.
  insert into public.dd_agent_run_control(correlation_id,agent_key,stage_key,runtime_policy_key,status,started_at,last_activity_at)
  values(gen_random_uuid(),v_agent_enforce,v_stage_enforce,v_policy_enforce,'RUNNING',clock_timestamp()-interval '2 minutes',clock_timestamp()-interval '2 minutes')
  returning id into v_run_elapsed;
  v_result := public.dd_reserve_governed_agent_model_call(v_run_elapsed,'call-elapsed-1',10,10,0.001,'TEST_PROVIDER','TEST_MODEL');
  if (v_result->>'authorized')::boolean is not false or v_result->>'status' IS DISTINCT FROM 'EXCEEDED' then
    raise exception 'elapsed-time ceiling must deny a late call: %',v_result;
  end if;
end
$test$;
