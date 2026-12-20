-- Durable owner-attention handoff, SQL lower-bound enforcement, and immutable run policy snapshots.
-- Extends the existing run-control/owner-attention authority; no parallel queue or scheduler.

alter table public.dd_agent_run_control
  add column if not exists runtime_policy_snapshot jsonb not null default '{}'::jsonb;

update public.dd_agent_run_control r
set runtime_policy_snapshot = to_jsonb(p) || jsonb_build_object(
  'policyKey',p.policy_key,
  'mode',coalesce(p.resource_governance_mode,'SHADOW'),
  'tokenBudget',p.token_budget,
  'costBudgetUsd',p.cost_budget_usd,
  'maxElapsedSeconds',p.max_elapsed_seconds,
  'maxModelCalls',coalesce(p.max_model_calls,p.max_agent_turns),
  'snapshotCapturedAt',clock_timestamp(),'snapshotSource','legacy_backfill'
)
from public.dd_agent_runtime_policy p
where p.policy_key=r.runtime_policy_key
  and coalesce(r.runtime_policy_snapshot,'{}'::jsonb)='{}'::jsonb;

create or replace function public.dd_capture_agent_runtime_policy_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_snapshot jsonb;
begin
  if new.runtime_policy_key is null then
    new.runtime_policy_snapshot := '{}'::jsonb;
    return new;
  end if;
  select to_jsonb(p) || jsonb_build_object(
    'policyKey',p.policy_key,
    'mode',coalesce(p.resource_governance_mode,'SHADOW'),
    'tokenBudget',p.token_budget,
    'costBudgetUsd',p.cost_budget_usd,
    'maxElapsedSeconds',p.max_elapsed_seconds,
    'maxModelCalls',coalesce(p.max_model_calls,p.max_agent_turns)
  ) into v_snapshot
  from public.dd_agent_runtime_policy p
  where p.policy_key=new.runtime_policy_key and p.is_active=true;
  if not found then
    raise exception 'RUNTIME_POLICY_NOT_ACTIVE: cannot create a run without an active policy';
  end if;
  new.runtime_policy_snapshot := v_snapshot || jsonb_build_object(
    'snapshotCapturedAt',clock_timestamp(),'snapshotSource','run_insert'
  );
  return new;
end
$function$;

drop trigger if exists dd_agent_run_capture_policy_snapshot on public.dd_agent_run_control;
create trigger dd_agent_run_capture_policy_snapshot
before insert on public.dd_agent_run_control
for each row execute function public.dd_capture_agent_runtime_policy_snapshot();

create or replace function public.dd_prevent_agent_run_policy_repin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_snapshot jsonb;
begin
  if old.runtime_policy_key is null
     and old.runtime_policy_snapshot='{}'::jsonb
     and new.runtime_policy_key is not null then
    select to_jsonb(p) || jsonb_build_object(
      'policyKey',p.policy_key,
      'mode',coalesce(p.resource_governance_mode,'SHADOW'),
      'tokenBudget',p.token_budget,
      'costBudgetUsd',p.cost_budget_usd,
      'maxElapsedSeconds',p.max_elapsed_seconds,
      'maxModelCalls',coalesce(p.max_model_calls,p.max_agent_turns)
    ) into v_snapshot
    from public.dd_agent_runtime_policy p
    where p.policy_key=new.runtime_policy_key and p.is_active=true;
    if not found then raise exception 'RUNTIME_POLICY_NOT_ACTIVE'; end if;
    new.runtime_policy_snapshot := v_snapshot || jsonb_build_object(
      'snapshotCapturedAt',clock_timestamp(),'snapshotSource','legacy_pin'
    );
    return new;
  end if;
  if new.runtime_policy_key is distinct from old.runtime_policy_key
     or new.runtime_policy_snapshot is distinct from old.runtime_policy_snapshot then
    raise exception 'AGENT_RUN_POLICY_PINNED: runtime policy key and snapshot are immutable after run creation';
  end if;
  return new;
end
$function$;

drop trigger if exists dd_agent_run_policy_pinned on public.dd_agent_run_control;
create trigger dd_agent_run_policy_pinned
before update on public.dd_agent_run_control
for each row execute function public.dd_prevent_agent_run_policy_repin();

revoke all on function public.dd_capture_agent_runtime_policy_snapshot() from public, anon, authenticated;
revoke all on function public.dd_prevent_agent_run_policy_repin() from public, anon, authenticated;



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

create or replace function public.dd_reserve_governed_agent_model_call(
  p_run_id uuid,
  p_reservation_key text,
  p_estimated_input_tokens bigint,
  p_estimated_output_tokens bigint,
  p_estimated_cost_usd numeric,
  p_model_provider text default null,
  p_model_name text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.dd_agent_run_control%rowtype;
  v_policy public.dd_agent_runtime_policy%rowtype;
  v_policy_active boolean;
  v_receipt jsonb;
  v_mode text;
  v_max_model_calls integer;
  v_elapsed_seconds integer;
  v_missing text[] := '{}';
  v_invalid text[] := '{}';
  v_exceeded text[] := '{}';
  v_resource_status text;
  v_reason text;
begin
  if coalesce(btrim(p_reservation_key),'')='' or length(p_reservation_key)>180 then
    return jsonb_build_object('authorized',false,'status','INVALID','reason','RESERVATION_KEY_REQUIRED','retryAllowed',false);
  end if;
  if p_estimated_cost_usd is not null and
     (scale(trim_scale(p_estimated_cost_usd))>6 or p_estimated_cost_usd>999999.999999) then
    return jsonb_build_object('authorized',false,'status','INVALID','reason','COST_PRECISION_UNSUPPORTED','retryAllowed',false);
  end if;

  select * into v_run
  from public.dd_agent_run_control
  where id=p_run_id
  for update;
  if not found then
    return jsonb_build_object('authorized',false,'status','UNKNOWN','reason','RUN_NOT_FOUND','retryAllowed',false);
  end if;
  if v_run.status <> 'RUNNING' then
    return jsonb_build_object('authorized',false,'status',v_run.resource_usage_status,'reason','RUN_NOT_RUNNING','runStatus',v_run.status,'retryAllowed',false);
  end if;

  select is_active into v_policy_active
  from public.dd_agent_runtime_policy
  where policy_key=v_run.runtime_policy_key;
  if not found or v_policy_active is not true then
    update public.dd_agent_run_control
    set status='PAUSED',resource_usage_status='UNKNOWN',breaker_reason='RUNTIME_POLICY_UNAVAILABLE',last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('authorized',false,'status','UNKNOWN','reason','RUNTIME_POLICY_UNAVAILABLE','retryAllowed',false);
  end if;
  if coalesce(v_run.runtime_policy_snapshot,'{}'::jsonb)='{}'::jsonb then
    update public.dd_agent_run_control
    set status='PAUSED',resource_usage_status='UNKNOWN',breaker_reason='RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE',last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('authorized',false,'status','UNKNOWN','reason','RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE','retryAllowed',false);
  end if;
  v_policy := jsonb_populate_record(null::public.dd_agent_runtime_policy,v_run.runtime_policy_snapshot);

  v_mode := coalesce(v_policy.resource_governance_mode,'SHADOW');
  if coalesce(v_run.resource_usage_receipts,'{}'::jsonb) ? p_reservation_key then
    v_receipt := v_run.resource_usage_receipts -> p_reservation_key;
    if nullif(v_receipt->>'estimatedInputTokens','')::bigint is distinct from p_estimated_input_tokens
       or nullif(v_receipt->>'estimatedOutputTokens','')::bigint is distinct from p_estimated_output_tokens
       or nullif(v_receipt->>'estimatedCostUsd','')::numeric is distinct from p_estimated_cost_usd
       or v_receipt->>'modelProvider' is distinct from p_model_provider
       or v_receipt->>'modelName' is distinct from p_model_name then
      return jsonb_build_object(
        'authorized',false,
        'alreadyExists',true,
        'status','INVALID',
        'reason','RESERVATION_KEY_PAYLOAD_MISMATCH',
        'receipt',v_receipt,
        'retryAllowed',false
      );
    end if;
    return jsonb_build_object(
      'authorized',(v_receipt->>'status')='RESERVED',
      'alreadyExists',true,
      'status',coalesce(v_receipt->>'status','UNKNOWN'),
      'receipt',v_receipt,
      'retryAllowed',false
    );
  end if;

  if p_estimated_input_tokens is not null and p_estimated_input_tokens < 0 then v_invalid := array_append(v_invalid,'input_tokens'); end if;
  if p_estimated_output_tokens is not null and p_estimated_output_tokens < 0 then v_invalid := array_append(v_invalid,'output_tokens'); end if;
  if p_estimated_cost_usd is not null and p_estimated_cost_usd < 0 then v_invalid := array_append(v_invalid,'cost_usd'); end if;
  if p_estimated_input_tokens is null then v_missing := array_append(v_missing,'input_tokens'); end if;
  if p_estimated_output_tokens is null then v_missing := array_append(v_missing,'output_tokens'); end if;
  if v_policy.cost_budget_usd is not null and p_estimated_cost_usd is null then
    v_missing := array_append(v_missing,'cost_usd');
  end if;

  v_elapsed_seconds := greatest(0,floor(extract(epoch from clock_timestamp()-v_run.started_at))::integer);
  v_max_model_calls := coalesce(v_policy.max_model_calls,v_policy.max_agent_turns);
  if v_elapsed_seconds > v_policy.max_elapsed_seconds then v_exceeded := array_append(v_exceeded,'elapsed_seconds'); end if;
  if v_run.model_calls_used + v_run.reserved_model_calls + 1 > v_max_model_calls then v_exceeded := array_append(v_exceeded,'model_calls'); end if;
  if v_policy.token_budget is not null
     and p_estimated_input_tokens is not null and p_estimated_output_tokens is not null
     and v_run.input_tokens + v_run.output_tokens + v_run.reserved_input_tokens + v_run.reserved_output_tokens
       + p_estimated_input_tokens + p_estimated_output_tokens > v_policy.token_budget then
    v_exceeded := array_append(v_exceeded,'tokens');
  end if;
  if v_policy.cost_budget_usd is not null and p_estimated_cost_usd is not null
     and v_run.actual_cost_usd + v_run.reserved_cost_usd + p_estimated_cost_usd > v_policy.cost_budget_usd then
    v_exceeded := array_append(v_exceeded,'cost_usd');
  end if;

  if cardinality(v_invalid)>0 then
    v_resource_status := 'INVALID';
    v_reason := 'RESOURCE_ESTIMATE_INVALID';
  elsif cardinality(v_exceeded)>0 then
    v_resource_status := 'EXCEEDED';
    v_reason := 'RESOURCE_BUDGET_EXCEEDED';
  elsif cardinality(v_missing)>0 then
    v_resource_status := 'UNKNOWN';
    v_reason := 'RESOURCE_ESTIMATE_UNKNOWN';
  else
    v_resource_status := 'RESERVED';
    v_reason := null;
  end if;

  if cardinality(v_invalid)>0 or (v_mode='ENFORCE' and (cardinality(v_exceeded)>0 or cardinality(v_missing)>0)) then
    update public.dd_agent_run_control
    set status=case when cardinality(v_exceeded)>0 then 'CIRCUIT_BROKEN' else 'PAUSED' end,
        resource_usage_status=v_resource_status,
        breaker_reason=v_reason,
        last_activity_at=clock_timestamp(),
        completed_at=case when cardinality(v_exceeded)>0 then clock_timestamp() else completed_at end
    where id=p_run_id;
    return jsonb_build_object(
      'authorized',false,'status',v_resource_status,'reason',v_reason,
      'missing',to_jsonb(v_missing),'invalid',to_jsonb(v_invalid),'exceeded',to_jsonb(v_exceeded),
      'mode',v_mode,'retryAllowed',false
    );
  end if;

  v_receipt := jsonb_build_object(
    'status',v_resource_status,
    'estimatedInputTokens',p_estimated_input_tokens,
    'estimatedOutputTokens',p_estimated_output_tokens,
    'estimatedCostUsd',p_estimated_cost_usd,
    'modelProvider',p_model_provider,
    'modelName',p_model_name,
    'policySnapshot',v_run.runtime_policy_snapshot,
    'reservationState','RESERVED',
    'dispatchStatus','UNCLAIMED',
    'createdAt',clock_timestamp()
  );

  update public.dd_agent_run_control
  set reserved_model_calls=reserved_model_calls+1,
      reserved_input_tokens=reserved_input_tokens+coalesce(p_estimated_input_tokens,0),
      reserved_output_tokens=reserved_output_tokens+coalesce(p_estimated_output_tokens,0),
      reserved_cost_usd=reserved_cost_usd+coalesce(p_estimated_cost_usd,0),
      resource_usage_status=v_resource_status,
      resource_usage_receipts=jsonb_set(coalesce(resource_usage_receipts,'{}'::jsonb),array[p_reservation_key],v_receipt,true),
      last_activity_at=clock_timestamp()
  where id=p_run_id;

  return jsonb_build_object(
    'authorized',true,'status',v_resource_status,'mode',v_mode,
    'missing',to_jsonb(v_missing),'exceeded',to_jsonb(v_exceeded),
    'reservationKey',p_reservation_key,'retryAllowed',false
  );
end
$function$;


create or replace function public.dd_claim_governed_agent_model_dispatch(
  p_run_id uuid,
  p_reservation_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.dd_agent_run_control%rowtype;
  v_policy public.dd_agent_runtime_policy%rowtype;
  v_policy_active boolean;
  v_mode text;
  v_receipt jsonb;
  v_claim_ref text;
begin
  if coalesce(btrim(p_reservation_key),'')='' or length(p_reservation_key)>180 then
    return jsonb_build_object('claimed',false,'status','INVALID','reason','RESERVATION_KEY_REQUIRED','retryAllowed',false);
  end if;
  select * into v_run from public.dd_agent_run_control where id=p_run_id for update;
  if not found then
    return jsonb_build_object('claimed',false,'status','UNKNOWN','reason','RUN_NOT_FOUND','retryAllowed',false);
  end if;
  if v_run.status <> 'RUNNING' then
    return jsonb_build_object('claimed',false,'status',v_run.status,'reason','RUN_NOT_RUNNING','retryAllowed',false);
  end if;
  select is_active into v_policy_active
  from public.dd_agent_runtime_policy
  where policy_key=v_run.runtime_policy_key;
  if not found or v_policy_active is not true then
    update public.dd_agent_run_control
    set status='PAUSED',resource_usage_status='UNKNOWN',
        breaker_reason='RUNTIME_POLICY_UNAVAILABLE',last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('claimed',false,'status','UNKNOWN','reason','RUNTIME_POLICY_UNAVAILABLE','retryAllowed',false);
  end if;
  if jsonb_typeof(v_run.runtime_policy_snapshot) <> 'object'
     or v_run.runtime_policy_snapshot->>'policyKey' is distinct from v_run.runtime_policy_key then
    update public.dd_agent_run_control
    set status='PAUSED',resource_usage_status='UNKNOWN',
        breaker_reason='RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE',last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('claimed',false,'status','UNKNOWN','reason','RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE','retryAllowed',false);
  end if;
  v_policy := jsonb_populate_record(null::public.dd_agent_runtime_policy,v_run.runtime_policy_snapshot);
  v_mode := coalesce(v_policy.resource_governance_mode,'SHADOW');
  v_receipt := coalesce(v_run.resource_usage_receipts,'{}'::jsonb) -> p_reservation_key;
  if v_receipt is null then
    return jsonb_build_object('claimed',false,'status','UNKNOWN','reason','RESERVATION_NOT_FOUND','retryAllowed',false);
  end if;
  if v_receipt->>'dispatchStatus'='CLAIMED' or nullif(v_receipt->>'dispatchClaimRef','') is not null then
    return jsonb_build_object(
      'claimed',false,'skipped',true,'status','SKIPPED',
      'reason','RESOURCE_DISPATCH_ALREADY_CLAIMED',
      'claimRef',v_receipt->>'dispatchClaimRef','retryAllowed',false
    );
  end if;
  if coalesce(v_receipt->>'reservationState','') <> 'RESERVED'
     or coalesce(v_receipt->>'dispatchStatus','') <> 'UNCLAIMED'
     or (v_mode='ENFORCE' and v_receipt->>'status' <> 'RESERVED') then
    return jsonb_build_object('claimed',false,'status','UNKNOWN','reason','RESERVATION_NOT_DISPATCHABLE','retryAllowed',false);
  end if;
  v_claim_ref := gen_random_uuid()::text;
  v_receipt := v_receipt || jsonb_build_object(
    'dispatchStatus','CLAIMED','dispatchClaimRef',v_claim_ref,'dispatchClaimedAt',clock_timestamp(),
    'reservationState','RECONCILIATION_REQUIRED','inferenceStatus','IN_FLIGHT'
  );
  update public.dd_agent_run_control
  set resource_usage_receipts=jsonb_set(coalesce(resource_usage_receipts,'{}'::jsonb),array[p_reservation_key],v_receipt,true),
      last_activity_at=clock_timestamp()
  where id=p_run_id;
  return jsonb_build_object('claimed',true,'status','CLAIMED','claimRef',v_claim_ref,'retryAllowed',false);
end
$function$;

create or replace function public.dd_record_governed_agent_model_usage(
  p_run_id uuid,
  p_reservation_key text,
  p_actual_input_tokens bigint,
  p_actual_output_tokens bigint,
  p_actual_cost_usd numeric,
  p_usage_source text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.dd_agent_run_control%rowtype;
  v_receipt jsonb;
  v_policy_snapshot jsonb;
  v_policy_token_budget integer;
  v_policy_cost_budget numeric;
  v_policy_max_elapsed_seconds integer;
  v_policy_max_model_calls integer;
  v_mode text;
  v_estimated_input bigint;
  v_estimated_output bigint;
  v_estimated_cost numeric;
  v_total_tokens bigint;
  v_total_cost numeric;
  v_elapsed_seconds integer;
  v_missing text[] := '{}';
  v_invalid text[] := '{}';
  v_lower_bound_tokens numeric;
  v_exceeded text[] := '{}';
  v_resource_status text;
  v_reason text;
begin
  if coalesce(btrim(p_reservation_key),'')='' or length(p_reservation_key)>180 then
    return jsonb_build_object('accepted',false,'status','INVALID','reason','RESERVATION_KEY_REQUIRED','retryAllowed',false);
  end if;
  select * into v_run
  from public.dd_agent_run_control
  where id=p_run_id
  for update;
  if not found then
    return jsonb_build_object('accepted',false,'status','UNKNOWN','reason','RUN_NOT_FOUND','retryAllowed',false);
  end if;

  v_receipt := coalesce(v_run.resource_usage_receipts,'{}'::jsonb) -> p_reservation_key;
  if v_receipt is null then
    return jsonb_build_object('accepted',false,'status','UNKNOWN','reason','RESERVATION_NOT_FOUND','retryAllowed',false);
  end if;
  if v_receipt->>'status'='RECORDED' then
    return jsonb_build_object(
      'persisted',true,
      'accepted',coalesce((v_receipt->>'accepted')::boolean,false),
      'complete',coalesce((v_receipt->>'complete')::boolean,false),
      'alreadyRecorded',true,
      'status',v_receipt->>'status',
      'reservationState',v_receipt->>'reservationState',
      'retryAllowed',false
    );
  end if;

  -- Settlement uses the immutable policy/ceiling snapshot captured by reservation.
  v_policy_snapshot := v_receipt->'policySnapshot';
  if jsonb_typeof(v_policy_snapshot) <> 'object'
     or v_policy_snapshot->>'policyKey' is distinct from v_run.runtime_policy_key then
    v_receipt := v_receipt || jsonb_build_object(
      'status','UNKNOWN','actualInputTokens',p_actual_input_tokens,
      'actualOutputTokens',p_actual_output_tokens,'actualCostUsd',p_actual_cost_usd,
      'usageSource',p_usage_source,'accepted',false,'complete',false,
      'reservationState','RECONCILIATION_REQUIRED',
      'inferenceStatus',case when p_usage_source='INFERENCE_OUTCOME_UNKNOWN' then 'UNKNOWN' else 'COMPLETED' end,
      'reason','PINNED_POLICY_SNAPSHOT_UNAVAILABLE','recordedAt',clock_timestamp()
    );
    update public.dd_agent_run_control
    set resource_usage_receipts=jsonb_set(coalesce(resource_usage_receipts,'{}'::jsonb),array[p_reservation_key],v_receipt,true),
        status=case when v_run.status in ('COMPLETED','CIRCUIT_BROKEN') then status else 'PAUSED' end,
        resource_usage_status=case when v_run.status in ('COMPLETED','CIRCUIT_BROKEN') then resource_usage_status else 'UNKNOWN' end,
        breaker_reason=case when v_run.status in ('COMPLETED','CIRCUIT_BROKEN') then breaker_reason else 'PINNED_POLICY_SNAPSHOT_UNAVAILABLE' end,
        last_activity_at=clock_timestamp()
    where id=p_run_id;
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,'UNKNOWN','AGENT_RESOURCE_POLICY_SNAPSHOT_MISSING',
      jsonb_build_object('reservation_key',p_reservation_key,'usage_source',p_usage_source)
    );
    return jsonb_build_object(
      'persisted',true,'accepted',false,'complete',false,
      'reservationState','RECONCILIATION_REQUIRED','status','UNKNOWN',
      'reason','PINNED_POLICY_SNAPSHOT_UNAVAILABLE','retryAllowed',false
    );
  end if;
  v_mode := coalesce(v_policy_snapshot->>'mode','SHADOW');
  v_policy_token_budget := nullif(v_policy_snapshot->>'tokenBudget','')::integer;
  v_policy_cost_budget := nullif(v_policy_snapshot->>'costBudgetUsd','')::numeric;
  v_policy_max_elapsed_seconds := nullif(v_policy_snapshot->>'maxElapsedSeconds','')::integer;
  v_policy_max_model_calls := nullif(v_policy_snapshot->>'maxModelCalls','')::integer;
  if v_run.reserved_model_calls<=0 then
    update public.dd_agent_run_control
    set status=case when v_mode='ENFORCE' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then 'PAUSED' else status end,
        resource_usage_status=case when v_run.status in ('COMPLETED','CIRCUIT_BROKEN') then resource_usage_status else 'INVALID' end,
        breaker_reason=case when v_mode='ENFORCE' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then 'RESOURCE_RESERVATION_COUNTER_MISMATCH' else breaker_reason end,
        last_activity_at=clock_timestamp()
    where id=p_run_id;
    return jsonb_build_object('accepted',false,'status','INVALID','reason','RESOURCE_RESERVATION_COUNTER_MISMATCH','retryAllowed',false);
  end if;
  if v_run.status not in ('RUNNING','PAUSED','COMPLETED','CIRCUIT_BROKEN') then
    return jsonb_build_object('accepted',false,'status',v_run.resource_usage_status,'reason','RUN_NOT_RECORDABLE','runStatus',v_run.status,'retryAllowed',false);
  end if;
  if p_actual_cost_usd is not null and
     (scale(trim_scale(p_actual_cost_usd))>6 or p_actual_cost_usd>999999.999999) then
    return jsonb_build_object('persisted',false,'accepted',false,'complete',false,'status','INVALID','reason','COST_PRECISION_UNSUPPORTED','retryAllowed',false);
  end if;

  if p_actual_input_tokens is null then v_missing := array_append(v_missing,'input_tokens'); end if;
  if p_actual_output_tokens is null then v_missing := array_append(v_missing,'output_tokens'); end if;
  if p_actual_cost_usd is null and v_policy_cost_budget is not null then v_missing := array_append(v_missing,'cost_usd'); end if;
  if p_actual_input_tokens is not null and p_actual_input_tokens < 0 then v_invalid := array_append(v_invalid,'input_tokens'); end if;
  if p_actual_output_tokens is not null and p_actual_output_tokens < 0 then v_invalid := array_append(v_invalid,'output_tokens'); end if;
  if p_actual_cost_usd is not null and p_actual_cost_usd < 0 then v_invalid := array_append(v_invalid,'cost_usd'); end if;

  -- Valid known token components form a lower bound even when another component is absent.
  v_lower_bound_tokens := coalesce(p_actual_input_tokens,0)::numeric + coalesce(p_actual_output_tokens,0)::numeric;
  if cardinality(v_invalid)=0 and v_policy_token_budget is not null
     and v_lower_bound_tokens > v_policy_token_budget then
    v_exceeded := array_append(v_exceeded,'tokens');
  end if;

  if cardinality(v_invalid)>0 or cardinality(v_missing)>0 then
    v_resource_status := case
      when cardinality(v_exceeded)>0 then 'EXCEEDED'
      when cardinality(v_invalid)>0 then 'INVALID'
      when p_actual_input_tokens is not null or p_actual_output_tokens is not null or p_actual_cost_usd is not null then 'PARTIAL'
      else 'UNKNOWN'
    end;
    v_reason := case
      when cardinality(v_exceeded)>0 then 'RESOURCE_BUDGET_EXCEEDED'
      when cardinality(v_invalid)>0 then 'RESOURCE_USAGE_INVALID'
      when v_resource_status='PARTIAL' then 'RESOURCE_USAGE_PARTIAL'
      else 'RESOURCE_USAGE_UNKNOWN'
    end;
    v_receipt := v_receipt || jsonb_build_object(
      'status',v_resource_status,
      'actualInputTokens',p_actual_input_tokens,
      'actualOutputTokens',p_actual_output_tokens,
      'actualCostUsd',p_actual_cost_usd,
      'usageSource',p_usage_source,
      'accepted',v_mode='SHADOW',
      'complete',false,
      'exceeded',to_jsonb(v_exceeded),
      'reservationState','RECONCILIATION_REQUIRED',
      'inferenceStatus',case when p_usage_source='INFERENCE_OUTCOME_UNKNOWN' then 'UNKNOWN' else 'COMPLETED' end,
      'recordedAt',clock_timestamp()
    );
    update public.dd_agent_run_control
    set resource_usage_status=case when v_run.status in ('COMPLETED','CIRCUIT_BROKEN') then resource_usage_status else v_resource_status end,
        resource_usage_receipts=jsonb_set(coalesce(resource_usage_receipts,'{}'::jsonb),array[p_reservation_key],v_receipt,true),
        status=case
          when v_mode='ENFORCE' and v_resource_status='EXCEEDED' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then 'CIRCUIT_BROKEN'
          when v_mode='ENFORCE' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then 'PAUSED'
          else status
        end,
        breaker_reason=case
          when v_mode='ENFORCE' and v_resource_status='EXCEEDED' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then v_reason
          when v_mode='ENFORCE' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then v_reason
          else breaker_reason
        end,
        completed_at=case
          when v_mode='ENFORCE' and v_resource_status='EXCEEDED' and v_run.status not in ('COMPLETED','CIRCUIT_BROKEN') then clock_timestamp()
          else completed_at
        end,
        last_activity_at=clock_timestamp()
    where id=p_run_id;

    -- Reuse the existing owner-attention authority as the reconciliation handoff.
    -- The run/reservation pair is the idempotency key; no parallel queue is created.
    insert into public.dd_owner_attention_queue(
      domain,source_table,source_record_id,reason,priority,status,recommended_action,metadata
    )
    select
      'AUTOMATION','dd_agent_run_control',p_run_id::text||':'||p_reservation_key,
      'AGENT_RESOURCE_USAGE_RECONCILIATION_REQUIRED','P1','OPEN',
      'Reconcile this provider attempt against the pinned runtime policy and durable reservation. Do not retry inference or release the reservation until incurred usage is confirmed.',
      jsonb_build_object(
        'run_id',p_run_id,'reservation_key',p_reservation_key,
        'runtime_policy_key',v_run.runtime_policy_key,'run_status',v_run.status,
        'resource_status',v_resource_status,'missing',to_jsonb(v_missing),
        'invalid',to_jsonb(v_invalid),'dispatch_claim_ref',v_receipt->>'dispatchClaimRef'
      )
    where not exists(
      select 1 from public.dd_owner_attention_queue a
      where a.domain='AUTOMATION' and a.source_table='dd_agent_run_control'
        and a.source_record_id=p_run_id::text||':'||p_reservation_key and a.status='OPEN'
    );

    return jsonb_build_object(
      'persisted',true,'accepted',v_mode='SHADOW','complete',false,'reservationState','RECONCILIATION_REQUIRED','status',v_resource_status,'reason',v_reason,
      'exceeded',to_jsonb(v_exceeded),
      'missing',to_jsonb(v_missing),'invalid',to_jsonb(v_invalid),'mode',v_mode,'retryAllowed',false
    );
  end if;

  v_estimated_input := coalesce((v_receipt->>'estimatedInputTokens')::bigint,0);
  v_estimated_output := coalesce((v_receipt->>'estimatedOutputTokens')::bigint,0);
  v_estimated_cost := coalesce((v_receipt->>'estimatedCostUsd')::numeric,0);

  v_total_tokens := v_run.input_tokens + v_run.output_tokens
    + v_run.reserved_input_tokens + v_run.reserved_output_tokens
    - v_estimated_input - v_estimated_output
    + p_actual_input_tokens + p_actual_output_tokens;
  v_total_cost := v_run.actual_cost_usd + coalesce(p_actual_cost_usd,0)
    + v_run.reserved_cost_usd - v_estimated_cost;
  v_elapsed_seconds := greatest(0,floor(extract(epoch from clock_timestamp()-v_run.started_at))::integer);

  if v_policy_max_elapsed_seconds is not null and v_elapsed_seconds > v_policy_max_elapsed_seconds then v_exceeded := array_append(v_exceeded,'elapsed_seconds'); end if;
  if v_run.model_calls_used + 1 + greatest(v_run.reserved_model_calls-1,0) > coalesce(v_policy_max_model_calls,0) then v_exceeded := array_append(v_exceeded,'model_calls'); end if;
  if v_policy_token_budget is not null and v_total_tokens > v_policy_token_budget then v_exceeded := array_append(v_exceeded,'tokens'); end if;
  if v_policy_cost_budget is not null and v_total_cost > v_policy_cost_budget then v_exceeded := array_append(v_exceeded,'cost_usd'); end if;

  if cardinality(v_exceeded)>0 then
    v_resource_status := 'EXCEEDED';
    v_reason := 'RESOURCE_BUDGET_EXCEEDED';
  elsif v_run.reserved_model_calls > 1
     or v_run.reserved_input_tokens > v_estimated_input
     or v_run.reserved_output_tokens > v_estimated_output
     or v_run.reserved_cost_usd > v_estimated_cost then
    v_resource_status := 'PARTIAL';
    v_reason := null;
  else
    v_resource_status := 'WITHIN_LIMITS';
    v_reason := null;
  end if;

  v_receipt := v_receipt || jsonb_build_object(
    'status','RECORDED',
    'actualInputTokens',p_actual_input_tokens,
    'actualOutputTokens',p_actual_output_tokens,
    'actualCostUsd',p_actual_cost_usd,
    'usageSource',p_usage_source,
    'accepted',not (v_mode='ENFORCE' and cardinality(v_exceeded)>0),
    'complete',true,
    'reservationState','SETTLED',
    'inferenceStatus','COMPLETED',
    'recordedAt',clock_timestamp()
  );

  update public.dd_agent_run_control
  set reserved_model_calls=greatest(0,reserved_model_calls-1),
      reserved_input_tokens=greatest(0,reserved_input_tokens-v_estimated_input),
      reserved_output_tokens=greatest(0,reserved_output_tokens-v_estimated_output),
      reserved_cost_usd=greatest(0,reserved_cost_usd-v_estimated_cost),
      input_tokens=input_tokens+coalesce(p_actual_input_tokens,0),
      output_tokens=output_tokens+coalesce(p_actual_output_tokens,0),
      actual_cost_usd=actual_cost_usd+coalesce(p_actual_cost_usd,0),
      model_calls_used=model_calls_used+1,
      resource_usage_status=case when v_run.status in ('COMPLETED','CIRCUIT_BROKEN') then resource_usage_status else v_resource_status end,
      resource_usage_receipts=jsonb_set(coalesce(resource_usage_receipts,'{}'::jsonb),array[p_reservation_key],v_receipt,true),
      status=case when v_mode='ENFORCE' and cardinality(v_exceeded)>0 and v_run.status in ('RUNNING','PAUSED') then 'CIRCUIT_BROKEN' else status end,
      breaker_reason=case when v_mode='ENFORCE' and cardinality(v_exceeded)>0 and v_run.status in ('RUNNING','PAUSED') then v_reason else breaker_reason end,
      completed_at=case when v_mode='ENFORCE' and cardinality(v_exceeded)>0 and v_run.status in ('RUNNING','PAUSED') then clock_timestamp() else completed_at end,
      last_activity_at=clock_timestamp()
  where id=p_run_id;

  return jsonb_build_object(
    'persisted',true,'accepted',not (v_mode='ENFORCE' and cardinality(v_exceeded)>0),
    'complete',true,'reservationState','SETTLED',
    'status',v_resource_status,'mode',v_mode,
    'exceeded',to_jsonb(v_exceeded),'retryAllowed',false
  );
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

  if coalesce(v_run.runtime_policy_snapshot,'{}'::jsonb)='{}'::jsonb then
    update public.dd_agent_run_control set status='PAUSED',resource_usage_status='UNKNOWN',
      breaker_reason='RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE',last_activity_at=clock_timestamp() where id=p_run_id;
    return jsonb_build_object('status','PAUSED','authorized',false,'reason','RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE','retryAllowed',false);
  end if;
  v_policy := jsonb_populate_record(null::public.dd_agent_runtime_policy,v_run.runtime_policy_snapshot);
  v_mode := coalesce(v_policy.resource_governance_mode,'SHADOW');
  v_elapsed_seconds := greatest(0,floor(extract(epoch from clock_timestamp()-v_run.started_at))::integer);
  v_max_model_calls := coalesce(v_policy.max_model_calls,v_policy.max_agent_turns);
  v_total_tokens := v_run.input_tokens + v_run.output_tokens + v_run.reserved_input_tokens + v_run.reserved_output_tokens;
  v_total_cost := v_run.actual_cost_usd + v_run.reserved_cost_usd;

  if coalesce(p_turns_used,0) > v_policy.max_agent_turns
     or (p_tool_calls_used is not null and p_tool_calls_used > v_policy.max_tool_calls)
     or (p_retries_used is not null and p_retries_used > v_policy.max_retries) then
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,'EXCEEDED','AGENT_RESOURCE_RUNTIME_BUDGET_EXCEEDED',
      jsonb_build_object('turns_used',p_turns_used,'tool_calls_used',p_tool_calls_used,'retries_used',p_retries_used)
    );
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

  if v_resource_status <> 'WITHIN_LIMITS' then
    perform public.dd_record_agent_resource_reconciliation_attention(
      p_run_id,
      v_resource_status,
      case
        when v_resource_status='EXCEEDED' then 'AGENT_RESOURCE_BUDGET_EXCEEDED'
        when v_mode='ENFORCE' then 'AGENT_RESOURCE_RUN_HELD'
        else 'AGENT_RESOURCE_RUN_COMPLETED_NON_GREEN'
      end,
      jsonb_build_object('mode',v_mode,'reason',v_resource_reason,'decision',p_decision,'exceeded',to_jsonb(v_resource_exceeded))
    );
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

create or replace function public.dd_enqueue_governed_agent_external_action(
  p_run_id uuid,
  p_decision_snapshot_id uuid,
  p_action_key text,
  p_action_type text,
  p_destination_system text,
  p_authoritative_record_id text,
  p_payload jsonb,
  p_idempotency_key text,
  p_max_attempts integer default 3
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.dd_agent_run_control%rowtype;
  v_snapshot public.dd_agent_decision_snapshots%rowtype;
  v_auth public.dd_execution_authority_map%rowtype;
  v_policy public.dd_agent_runtime_policy%rowtype;
  v_id uuid;
begin
  select * into v_run from public.dd_agent_run_control where id=p_run_id;
  if not found then raise exception 'RUN_NOT_FOUND'; end if;
  if v_run.status <> 'COMPLETED' then raise exception 'RUN_NOT_COMPLETED'; end if;

  select * into v_snapshot from public.dd_agent_decision_snapshots
  where id=p_decision_snapshot_id
    and correlation_id=v_run.correlation_id
    and agent_key=v_run.agent_key
    and stage_key=v_run.stage_key;
  if not found then raise exception 'DECISION_SNAPSHOT_NOT_BOUND_TO_RUN'; end if;

  select * into v_auth from public.dd_execution_authority_map
  where stage_key=v_run.stage_key and is_active=true;
  if not found then raise exception 'STAGE_NOT_AUTHORIZED'; end if;

  if coalesce(v_run.runtime_policy_snapshot,'{}'::jsonb)='{}'::jsonb then
    raise exception 'RUNTIME_POLICY_SNAPSHOT_UNAVAILABLE';
  end if;
  v_policy := jsonb_populate_record(null::public.dd_agent_runtime_policy,v_run.runtime_policy_snapshot);
  if coalesce(v_policy.resource_governance_mode,'SHADOW')='ENFORCE'
     and (v_run.resource_usage_status <> 'WITHIN_LIMITS'
       or v_run.reserved_model_calls>0
       or v_run.reserved_input_tokens>0
       or v_run.reserved_output_tokens>0
       or v_run.reserved_cost_usd>0) then
    raise exception 'RESOURCE_GOVERNANCE_NOT_GREEN';
  end if;

  if not (coalesce(v_auth.execute_authority,'[]'::jsonb) ? v_run.agent_key) then
    raise exception 'AGENT_NOT_EXECUTION_AUTHORITY';
  end if;

  if coalesce(p_idempotency_key,'')='' then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;

  insert into public.dd_external_action_outbox(
    correlation_id,runtime_run_id,decision_snapshot_id,action_key,action_type,
    destination_system,authoritative_table,authoritative_record_id,payload,payload_hash,
    idempotency_key,max_attempts
  ) values (
    v_run.correlation_id,v_run.id,v_snapshot.id,p_action_key,p_action_type,
    p_destination_system,v_auth.authoritative_table,p_authoritative_record_id,
    coalesce(p_payload,'{}'::jsonb),md5(coalesce(p_payload,'{}'::jsonb)::text),
    p_idempotency_key,p_max_attempts
  )
  on conflict(idempotency_key) do update
    set updated_at=public.dd_external_action_outbox.updated_at
  returning id into v_id;

  return v_id;
end
$function$;

revoke all on function public.dd_record_agent_resource_reconciliation_attention(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.dd_record_agent_resource_reconciliation_attention(uuid,text,text,jsonb) to service_role;

revoke all on function public.dd_reserve_governed_agent_model_call(uuid,text,bigint,bigint,numeric,text,text) from public, anon, authenticated;
revoke all on function public.dd_record_governed_agent_model_usage(uuid,text,bigint,bigint,numeric,text) from public, anon, authenticated;
revoke all on function public.dd_complete_governed_agent_run(uuid,text,jsonb,text,text,jsonb,integer,integer,integer,text,text) from public, anon, authenticated;
revoke all on function public.dd_enqueue_governed_agent_external_action(uuid,uuid,text,text,text,text,jsonb,text,integer) from public, anon, authenticated;

grant execute on function public.dd_reserve_governed_agent_model_call(uuid,text,bigint,bigint,numeric,text,text) to service_role;
grant execute on function public.dd_record_governed_agent_model_usage(uuid,text,bigint,bigint,numeric,text) to service_role;
grant execute on function public.dd_complete_governed_agent_run(uuid,text,jsonb,text,text,jsonb,integer,integer,integer,text,text) to service_role;
grant execute on function public.dd_enqueue_governed_agent_external_action(uuid,uuid,text,text,text,text,jsonb,text,integer) to service_role;
