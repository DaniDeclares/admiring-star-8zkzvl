-- Durable owner-attention handoff for non-green SHADOW completion and ENFORCE holds.
-- Extends the existing run-control/owner-attention authority; no parallel queue or scheduler.

create or replace function public.dd_record_agent_resource_reconciliation_attention(
  p_run_id uuid,
  p_resource_status text,
  p_reason text default 'AGENT_RESOURCE_USAGE_RECONCILIATION_REQUIRED',
  p_details jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.dd_agent_run_control%rowtype;
  v_reservation_keys jsonb;
begin
  select * into v_run from public.dd_agent_run_control where id=p_run_id;
  if not found then return false; end if;

  select coalesce(jsonb_agg(e.key),'[]'::jsonb)
    into v_reservation_keys
  from jsonb_each(coalesce(v_run.resource_usage_receipts,'{}'::jsonb)) e
  where coalesce(e.value->>'reservationState','') not in ('SETTLED','RELEASED');

  insert into public.dd_owner_attention_queue(
    domain,source_table,source_record_id,reason,priority,status,recommended_action,metadata
  )
  select
    'AUTOMATION','dd_agent_run_control',p_run_id::text||':run-completion',
    coalesce(nullif(p_reason,''),'AGENT_RESOURCE_USAGE_RECONCILIATION_REQUIRED'),
    'P1','OPEN',
    'Review the non-green agent resource state and reconcile outstanding provider attempts and measurements. Do not mark the run green or retry a possibly billable inference without evidence.',
    jsonb_build_object(
      'run_id',p_run_id,'runtime_policy_key',v_run.runtime_policy_key,
      'run_status',v_run.status,'resource_status',p_resource_status,
      'reserved_model_calls',v_run.reserved_model_calls,
      'reserved_input_tokens',v_run.reserved_input_tokens,
      'reserved_output_tokens',v_run.reserved_output_tokens,
      'reserved_cost_usd',v_run.reserved_cost_usd,
      'unsettled_reservation_keys',v_reservation_keys
    ) || coalesce(p_details,'{}'::jsonb)
  where not exists(
    select 1 from public.dd_owner_attention_queue a
    where a.domain='AUTOMATION' and a.source_table='dd_agent_run_control'
      and a.source_record_id=p_run_id::text||':run-completion' and a.status='OPEN'
  );
  return true;
end
$function$;


create or replace function public.dd_complete_governed_agent_run(
  p_run_id uuid,
  p_authoritative_record_id text,
  p_evaluated_state jsonb,
  p_decision text,
  p_decision_reason_code text,
  p_tool_result_refs jsonb default '[]'::jsonb,
  p_turns_used integer default 0,
  p_tool_calls_used integer default null,
  p_retries_used integer default null,
  p_handoff_target_stage text default null,
  p_handoff_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.dd_agent_run_control%rowtype;
  v_auth public.dd_execution_authority_map%rowtype;
  v_policy public.dd_agent_runtime_policy%rowtype;
  v_handoff_id uuid;
  v_snapshot_id uuid;
  v_record_uuid uuid;
  v_mode text;
  v_elapsed_seconds integer;
  v_max_model_calls integer;
  v_total_tokens bigint;
  v_total_cost numeric;
  v_resource_exceeded text[] := '{}';
  v_resource_status text;
  v_resource_reason text;
  v_state jsonb;
begin
  select * into v_run from public.dd_agent_run_control where id=p_run_id for update;
  if not found then raise exception 'RUN_NOT_FOUND'; end if;
  if v_run.status not in ('RUNNING','PAUSED') then raise exception 'RUN_NOT_COMPLETABLE'; end if;

  select * into v_auth from public.dd_execution_authority_map
  where stage_key=v_run.stage_key and is_active=true;
  if not found then raise exception 'STAGE_NOT_AUTHORIZED'; end if;

  select * into v_policy from public.dd_agent_runtime_policy where policy_key=v_run.runtime_policy_key;
  if not found then
    update public.dd_agent_run_control set status='PAUSED',resource_usage_status='UNKNOWN',
      breaker_reason='RUNTIME_POLICY_UNAVAILABLE',last_activity_at=clock_timestamp() where id=p_run_id;
    return jsonb_build_object('status','PAUSED','authorized',false,'reason','RUNTIME_POLICY_UNAVAILABLE','retryAllowed',false);
  end if;
  v_mode := coalesce(v_policy.resource_governance_mode,'SHADOW');
  v_elapsed_seconds := greatest(0,floor(extract(epoch from clock_timestamp()-v_run.started_at))::integer);
  v_max_model_calls := coalesce(v_policy.max_model_calls,v_policy.max_agent_turns);
  v_total_tokens := v_run.input_tokens + v_run.output_tokens + v_run.reserved_input_tokens + v_run.reserved_output_tokens;
  v_total_cost := v_run.actual_cost_usd + v_run.reserved_cost_usd;

  if coalesce(p_turns_used,0) > v_policy.max_agent_turns
     or (p_tool_calls_used is not null and p_tool_calls_used > v_policy.max_tool_calls)
     or (p_retries_used is not null and p_retries_used > v_policy.max_retries) then
    update public.dd_agent_run_control
    set status='CIRCUIT_BROKEN',breaker_reason='RUNTIME_BUDGET_EXCEEDED',
        turns_used=coalesce(p_turns_used,0),tool_calls_used=coalesce(p_tool_calls_used,0),retries_used=coalesce(p_retries_used,0),
        completed_at=clock_timestamp(),last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('status','CIRCUIT_BROKEN','authorized',false,'reason','RUNTIME_BUDGET_EXCEEDED','retryAllowed',false);
  end if;

  if v_mode='ENFORCE' and (
       (v_policy.max_tool_calls is not null and p_tool_calls_used is null)
       or (v_policy.max_retries is not null and p_retries_used is null)
     ) then
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,'UNKNOWN','AGENT_RESOURCE_TOOL_RETRY_MEASUREMENT_MISSING',
      jsonb_build_object('missing_tool_calls',p_tool_calls_used is null,'missing_retries',p_retries_used is null)
    );
    update public.dd_agent_run_control
    set status='PAUSED',resource_usage_status='UNKNOWN',
        breaker_reason='RESOURCE_TOOL_RETRY_MEASUREMENT_MISSING',
        turns_used=coalesce(p_turns_used,turns_used),
        tool_calls_used=coalesce(p_tool_calls_used,tool_calls_used),
        retries_used=coalesce(p_retries_used,retries_used),
        last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('status','PAUSED','authorized',false,
      'reason','RESOURCE_TOOL_RETRY_MEASUREMENT_MISSING','resourceStatus','UNKNOWN','retryAllowed',false);
  end if;

  if v_elapsed_seconds > v_policy.max_elapsed_seconds then v_resource_exceeded := array_append(v_resource_exceeded,'elapsed_seconds'); end if;
  if v_run.model_calls_used + v_run.reserved_model_calls > v_max_model_calls then v_resource_exceeded := array_append(v_resource_exceeded,'model_calls'); end if;
  if v_policy.token_budget is not null and v_total_tokens > v_policy.token_budget then v_resource_exceeded := array_append(v_resource_exceeded,'tokens'); end if;
  if v_policy.cost_budget_usd is not null and v_total_cost > v_policy.cost_budget_usd then v_resource_exceeded := array_append(v_resource_exceeded,'cost_usd'); end if;

  v_resource_status := v_run.resource_usage_status;
  if cardinality(v_resource_exceeded)>0 or v_run.resource_usage_status='EXCEEDED' then
    v_resource_status := 'EXCEEDED';
    v_resource_reason := 'RESOURCE_BUDGET_EXCEEDED';
  elsif v_run.model_calls_used=0 and v_run.reserved_model_calls=0
     and v_run.reserved_input_tokens=0 and v_run.reserved_output_tokens=0 and v_run.reserved_cost_usd=0
     and v_run.model_free_authorized=true
     and nullif(btrim(v_run.model_free_authorization_ref),'') is not null
     and jsonb_typeof(v_run.model_free_proof)='object'
     and v_run.model_free_proof <> '{}'::jsonb then
    v_resource_status := 'WITHIN_LIMITS';
  elsif v_run.reserved_model_calls>0 or v_run.reserved_input_tokens>0 or v_run.reserved_output_tokens>0 or v_run.reserved_cost_usd>0 then
    v_resource_status := 'PARTIAL';
    v_resource_reason := 'RESOURCE_RESERVATION_UNSETTLED';
  elsif v_run.resource_usage_status not in ('WITHIN_LIMITS') then
    v_resource_status := coalesce(v_run.resource_usage_status,'UNKNOWN');
    v_resource_reason := 'RESOURCE_USAGE_UNVERIFIED';
  else
    v_resource_status := 'WITHIN_LIMITS';
  end if;

  if v_mode='ENFORCE' and (cardinality(v_resource_exceeded)>0 or v_run.resource_usage_status='EXCEEDED') then
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,'EXCEEDED','AGENT_RESOURCE_BUDGET_EXCEEDED',
      jsonb_build_object('exceeded',to_jsonb(v_resource_exceeded))
    );
    update public.dd_agent_run_control
    set status='CIRCUIT_BROKEN',resource_usage_status='EXCEEDED',
        breaker_reason=v_resource_reason,turns_used=coalesce(p_turns_used,0),
        tool_calls_used=coalesce(p_tool_calls_used,0),retries_used=coalesce(p_retries_used,0),
        completed_at=clock_timestamp(),last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('status','CIRCUIT_BROKEN','authorized',false,'reason',v_resource_reason,'resourceStatus','EXCEEDED','exceeded',to_jsonb(v_resource_exceeded),'retryAllowed',false);
  end if;

  if v_mode='ENFORCE' and (
       v_run.reserved_model_calls>0
       or v_run.reserved_input_tokens>0
       or v_run.reserved_output_tokens>0
       or v_run.reserved_cost_usd>0
       or v_resource_status in ('UNKNOWN','RESERVED','PARTIAL','INVALID')
     ) then
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,v_resource_status,'AGENT_RESOURCE_USAGE_RECONCILIATION_REQUIRED',
      jsonb_build_object(
        'reserved_model_calls',v_run.reserved_model_calls,
        'reserved_input_tokens',v_run.reserved_input_tokens,
        'reserved_output_tokens',v_run.reserved_output_tokens,
        'reserved_cost_usd',v_run.reserved_cost_usd
      )
    );
    update public.dd_agent_run_control
    set status='PAUSED',resource_usage_status=v_resource_status,
        breaker_reason=coalesce(v_resource_reason,'RESOURCE_USAGE_UNVERIFIED'),
        turns_used=coalesce(p_turns_used,0),tool_calls_used=coalesce(p_tool_calls_used,0),retries_used=coalesce(p_retries_used,0),
        last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('status','PAUSED','authorized',false,'reason',coalesce(v_resource_reason,'RESOURCE_USAGE_UNVERIFIED'),'resourceStatus',v_resource_status,'retryAllowed',false);
  end if;

  if v_mode='SHADOW' and v_resource_status <> 'WITHIN_LIMITS' then
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,v_resource_status,'AGENT_RESOURCE_RUN_COMPLETED_NON_GREEN',
      jsonb_build_object(
        'reserved_model_calls',v_run.reserved_model_calls,
        'reserved_input_tokens',v_run.reserved_input_tokens,
        'reserved_output_tokens',v_run.reserved_output_tokens,
        'reserved_cost_usd',v_run.reserved_cost_usd
      )
    );
  end if;

  if p_handoff_target_stage is not null then
    begin v_record_uuid := p_authoritative_record_id::uuid;
    exception when invalid_text_representation then
      raise exception 'HANDOFF_REQUIRES_UUID_AUTHORITATIVE_RECORD';
    end;

    insert into public.dd_execution_handoff_ledger(
      source_stage,target_stage,authoritative_record_id,authoritative_table,
      handoff_reason,actor_key,status,metadata
    ) values (
      v_run.stage_key,p_handoff_target_stage,v_record_uuid,v_auth.authoritative_table,
      coalesce(p_handoff_reason,'GOVERNED_AGENT_HANDOFF'),v_run.agent_key,'RECORDED',
      jsonb_build_object('correlation_id',v_run.correlation_id,'runtime_run_id',v_run.id)
    ) returning id into v_handoff_id;
  end if;

  v_state := coalesce(p_evaluated_state,'{}'::jsonb) || jsonb_build_object(
    'resourceGovernance',jsonb_build_object(
      'mode',v_mode,'status',v_resource_status,'inputTokens',v_run.input_tokens,
      'outputTokens',v_run.output_tokens,'actualCostUsd',v_run.actual_cost_usd,
      'reservedInputTokens',v_run.reserved_input_tokens,'reservedOutputTokens',v_run.reserved_output_tokens,
      'reservedCostUsd',v_run.reserved_cost_usd,'modelCalls',v_run.model_calls_used,
      'reservedModelCalls',v_run.reserved_model_calls,'elapsedSeconds',v_elapsed_seconds,
      'exceeded',to_jsonb(v_resource_exceeded)
    )
  );

  insert into public.dd_agent_decision_snapshots(
    correlation_id,agent_key,stage_key,authoritative_table,authoritative_record_id,
    handoff_ledger_id,trace_id,policy_key,evaluated_state,evaluated_state_hash,
    tool_result_refs,decision,decision_reason_code
  ) values (
    v_run.correlation_id,v_run.agent_key,v_run.stage_key,v_auth.authoritative_table,
    p_authoritative_record_id,v_handoff_id,v_run.trace_id,v_policy.policy_key,
    v_state,md5(v_state::text),
    coalesce(p_tool_result_refs,'[]'::jsonb),p_decision,p_decision_reason_code
  ) returning id into v_snapshot_id;

  update public.dd_agent_run_control
  set status='COMPLETED',turns_used=coalesce(p_turns_used,0),tool_calls_used=coalesce(p_tool_calls_used,0),
      retries_used=coalesce(p_retries_used,0),resource_usage_status=v_resource_status,
      completed_at=clock_timestamp(),last_activity_at=clock_timestamp()
  where id=p_run_id;

  return jsonb_build_object(
    'status','COMPLETED','authorized',true,
    'run_id',p_run_id,'decision_snapshot_id',v_snapshot_id,'handoff_ledger_id',v_handoff_id,
    'runtime_policy_key',v_policy.policy_key,'resourceMode',v_mode,'resourceStatus',v_resource_status,
    'resourceExceeded',to_jsonb(v_resource_exceeded)
  );
end
$function$;
revoke all on function public.dd_record_agent_resource_reconciliation_attention(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.dd_record_agent_resource_reconciliation_attention(uuid,text,text,jsonb) to service_role;
