-- Canonical governed assignment overlay.
-- Additive only: existing source queues keep their own workflow status semantics.
-- VERIFIED_COMPLETE is evaluator-controlled and is not inferred from source-table COMPLETED.

create table if not exists public.dd_governed_assignments (
  id uuid primary key default gen_random_uuid(),
  assignment_key text not null unique,
  source_table text not null,
  source_record_id text,
  work_key text,
  parent_assignment_id uuid references public.dd_governed_assignments(id),
  intent text not null,
  success_criteria jsonb not null default '[]'::jsonb,
  canonical_state text not null default 'QUEUED'
    check (canonical_state in ('QUEUED','WORKER_CLAIMED','RUNNING','EVIDENCE_COLLECTED','EVALUATING','VERIFIED_COMPLETE','RETRY','BLOCKED','FAILED','ESCALATED','CANCELLED')),
  requested_by jsonb not null default '{}'::jsonb,
  authority jsonb not null default '{}'::jsonb,
  execution jsonb not null default '{}'::jsonb,
  retry_policy jsonb not null default '{"max_attempts":2,"automatic_retry":false,"idempotency_required":true}'::jsonb,
  business_outcome jsonb not null default '{}'::jsonb,
  current_attempt integer not null default 0 check (current_attempt >= 0),
  state_reason text,
  evaluator_version text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists dd_governed_assignments_source_uq
  on public.dd_governed_assignments(source_table, source_record_id)
  where source_record_id is not null;

create table if not exists public.dd_governed_assignment_attempts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.dd_governed_assignments(id) on delete cascade,
  attempt_no integer not null check (attempt_no > 0),
  worker_id text not null,
  execution_node text not null,
  execution_mode text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  target jsonb not null default '{}'::jsonb,
  actions_attempted jsonb not null default '[]'::jsonb,
  external_systems_touched jsonb not null default '[]'::jsonb,
  artifacts jsonb not null default '[]'::jsonb,
  external_receipts jsonb not null default '[]'::jsonb,
  side_effects jsonb not null default '{}'::jsonb,
  errors jsonb not null default '[]'::jsonb,
  worker_result text check (worker_result in ('SUCCESS','PARTIAL','FAILED')),
  evidence_hash text,
  created_at timestamptz not null default now(),
  unique(assignment_id, attempt_no)
);

create table if not exists public.dd_governed_assignment_evaluations (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.dd_governed_assignments(id) on delete cascade,
  attempt_id uuid not null references public.dd_governed_assignment_attempts(id) on delete cascade,
  checks jsonb not null default '{}'::jsonb,
  decision text not null check (decision in ('VERIFIED_COMPLETE','RETRY','BLOCKED','FAILED','ESCALATED','CANCELLED')),
  failure_code text,
  failure_reason text,
  required_next_action text,
  evaluator_version text not null,
  evaluated_at timestamptz not null default now(),
  unique(assignment_id, attempt_id)
);

alter table public.dd_governed_assignments enable row level security;
alter table public.dd_governed_assignment_attempts enable row level security;
alter table public.dd_governed_assignment_evaluations enable row level security;

revoke all on public.dd_governed_assignments from anon, authenticated;
revoke all on public.dd_governed_assignment_attempts from anon, authenticated;
revoke all on public.dd_governed_assignment_evaluations from anon, authenticated;
grant select, insert, update on public.dd_governed_assignments to service_role;
grant select, insert on public.dd_governed_assignment_attempts to service_role;
grant select, insert on public.dd_governed_assignment_evaluations to service_role;

create schema if not exists private;

create or replace function private.dd_transition_governed_assignment(
  p_assignment_id uuid, p_from_state text, p_to_state text, p_actor text, p_reason text default null
) returns public.dd_governed_assignments
language plpgsql security definer set search_path = ''
as $$
declare v_row public.dd_governed_assignments%rowtype; v_allowed boolean := false;
begin
  if current_user not in ('postgres','service_role') then raise exception 'GOVERNED_ASSIGNMENT_SERVICE_ROLE_REQUIRED'; end if;
  select * into v_row from public.dd_governed_assignments where id=p_assignment_id for update;
  if not found then raise exception 'GOVERNED_ASSIGNMENT_NOT_FOUND'; end if;
  if v_row.canonical_state <> p_from_state then raise exception 'GOVERNED_ASSIGNMENT_STATE_MISMATCH'; end if;

  v_allowed := case
    when p_from_state='QUEUED' and p_to_state in ('WORKER_CLAIMED','BLOCKED','ESCALATED','CANCELLED') then true
    when p_from_state='WORKER_CLAIMED' and p_to_state in ('RUNNING','BLOCKED','ESCALATED','CANCELLED') then true
    when p_from_state='RUNNING' and p_to_state in ('EVIDENCE_COLLECTED','BLOCKED','FAILED','ESCALATED','CANCELLED') then true
    when p_from_state='EVIDENCE_COLLECTED' and p_to_state in ('EVALUATING','BLOCKED','ESCALATED') then true
    when p_from_state='EVALUATING' and p_to_state in ('VERIFIED_COMPLETE','RETRY','BLOCKED','FAILED','ESCALATED','CANCELLED') then true
    when p_from_state='RETRY' and p_to_state in ('WORKER_CLAIMED','BLOCKED','ESCALATED','CANCELLED') then true
    else false end;
  if not v_allowed then raise exception 'ILLEGAL_GOVERNED_ASSIGNMENT_TRANSITION % -> %',p_from_state,p_to_state; end if;
  if p_to_state='VERIFIED_COMPLETE' and p_actor<>'EVALUATOR' then raise exception 'EVALUATOR_ONLY_VERIFIED_COMPLETE'; end if;

  update public.dd_governed_assignments
  set canonical_state=p_to_state,state_reason=p_reason,
      verified_at=case when p_to_state='VERIFIED_COMPLETE' then statement_timestamp() else verified_at end,
      updated_at=statement_timestamp()
  where id=p_assignment_id returning * into v_row;
  return v_row;
end $$;

create or replace function private.dd_submit_governed_assignment_evidence(
  p_assignment_id uuid, p_worker_id text, p_execution_node text, p_execution_mode text, p_evidence jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_assignment public.dd_governed_assignments%rowtype; v_attempt_id uuid; v_attempt_no integer;
begin
  if current_user not in ('postgres','service_role') then raise exception 'GOVERNED_ASSIGNMENT_SERVICE_ROLE_REQUIRED'; end if;
  select * into v_assignment from public.dd_governed_assignments where id=p_assignment_id for update;
  if not found then raise exception 'GOVERNED_ASSIGNMENT_NOT_FOUND'; end if;
  if v_assignment.canonical_state<>'RUNNING' then raise exception 'ASSIGNMENT_NOT_RUNNING'; end if;
  if coalesce(v_assignment.execution->>'worker_id','')<>p_worker_id then raise exception 'WORKER_NOT_AUTHORIZED'; end if;
  if coalesce(v_assignment.execution->>'execution_node','')<>p_execution_node then raise exception 'EXECUTION_NODE_MISMATCH'; end if;
  if coalesce(v_assignment.execution->>'execution_mode','')<>p_execution_mode then raise exception 'EXECUTION_MODE_MISMATCH'; end if;
  v_attempt_no:=v_assignment.current_attempt+1;

  insert into public.dd_governed_assignment_attempts(
    assignment_id,attempt_no,worker_id,execution_node,execution_mode,started_at,finished_at,target,
    actions_attempted,external_systems_touched,artifacts,external_receipts,side_effects,errors,worker_result,evidence_hash
  ) values (
    p_assignment_id,v_attempt_no,p_worker_id,p_execution_node,p_execution_mode,
    coalesce((p_evidence->>'started_at')::timestamptz,statement_timestamp()),
    coalesce((p_evidence->>'finished_at')::timestamptz,statement_timestamp()),
    coalesce(p_evidence->'target','{}'::jsonb),coalesce(p_evidence->'actions_attempted','[]'::jsonb),
    coalesce(p_evidence->'external_systems_touched','[]'::jsonb),coalesce(p_evidence->'artifacts','[]'::jsonb),
    coalesce(p_evidence->'external_receipts','[]'::jsonb),coalesce(p_evidence->'side_effects','{}'::jsonb),
    coalesce(p_evidence->'errors','[]'::jsonb),nullif(p_evidence->>'worker_result',''),p_evidence->>'evidence_hash'
  ) returning id into v_attempt_id;

  update public.dd_governed_assignments set current_attempt=v_attempt_no,canonical_state='EVIDENCE_COLLECTED',updated_at=statement_timestamp()
  where id=p_assignment_id;
  return v_attempt_id;
end $$;

create or replace function private.dd_evaluate_governed_assignment(
  p_assignment_id uuid, p_attempt_id uuid, p_checks jsonb, p_decision text,
  p_failure_code text, p_failure_reason text, p_required_next_action text, p_evaluator_version text
) returns public.dd_governed_assignments
language plpgsql security definer set search_path = ''
as $$
declare
  v_assignment public.dd_governed_assignments%rowtype;
  v_attempt public.dd_governed_assignment_attempts%rowtype;
  v_all_pass boolean;
begin
  if current_user not in ('postgres','service_role') then raise exception 'GOVERNED_ASSIGNMENT_SERVICE_ROLE_REQUIRED'; end if;
  select * into v_assignment from public.dd_governed_assignments where id=p_assignment_id for update;
  if not found then raise exception 'GOVERNED_ASSIGNMENT_NOT_FOUND'; end if;
  select * into v_attempt from public.dd_governed_assignment_attempts where id=p_attempt_id and assignment_id=p_assignment_id;
  if not found then raise exception 'GOVERNED_ASSIGNMENT_ATTEMPT_NOT_FOUND'; end if;
  if v_assignment.canonical_state not in ('EVIDENCE_COLLECTED','EVALUATING') then raise exception 'ASSIGNMENT_NOT_READY_FOR_EVALUATION'; end if;

  update public.dd_governed_assignments set canonical_state='EVALUATING',updated_at=statement_timestamp() where id=p_assignment_id;
  v_all_pass :=
    coalesce(p_checks->>'integrity','')='PASS' and
    coalesce(p_checks->>'execution_context','')='PASS' and
    coalesce(p_checks->>'deterministic','')='PASS' and
    coalesce(p_checks->>'owning_system_receipts','')='PASS' and
    coalesce(p_checks->>'scope_policy','')='PASS' and
    coalesce(p_checks->>'semantic_acceptance','')='PASS';
  if p_decision='VERIFIED_COMPLETE' and not v_all_pass then raise exception 'VERIFIED_COMPLETE_REQUIRES_ALL_GATES_PASS'; end if;

  insert into public.dd_governed_assignment_evaluations(
    assignment_id,attempt_id,checks,decision,failure_code,failure_reason,required_next_action,evaluator_version
  ) values (p_assignment_id,p_attempt_id,coalesce(p_checks,'{}'::jsonb),p_decision,p_failure_code,p_failure_reason,p_required_next_action,p_evaluator_version);

  update public.dd_governed_assignments
  set canonical_state=p_decision,state_reason=coalesce(p_failure_reason,p_required_next_action),
      evaluator_version=p_evaluator_version,
      verified_at=case when p_decision='VERIFIED_COMPLETE' then statement_timestamp() else verified_at end,
      updated_at=statement_timestamp()
  where id=p_assignment_id returning * into v_assignment;
  return v_assignment;
end $$;

revoke all on function private.dd_transition_governed_assignment(uuid,text,text,text,text) from public, anon, authenticated;
revoke all on function private.dd_submit_governed_assignment_evidence(uuid,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function private.dd_evaluate_governed_assignment(uuid,uuid,jsonb,text,text,text,text,text) from public, anon, authenticated;
grant execute on function private.dd_transition_governed_assignment(uuid,text,text,text,text) to service_role;
grant execute on function private.dd_submit_governed_assignment_evidence(uuid,text,text,text,jsonb) to service_role;
grant execute on function private.dd_evaluate_governed_assignment(uuid,uuid,jsonb,text,text,text,text,text) to service_role;
