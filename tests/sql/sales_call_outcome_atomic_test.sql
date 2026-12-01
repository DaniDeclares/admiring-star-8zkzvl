-- Run ONLY against a disposable local Supabase database after candidate migrations.
-- Synthetic records and temporary test-only schema relaxations are inside one transaction and ROLLED BACK.
-- Never run in Production or a populated Tester database; never use real customers, calls or money.
begin;
-- The current schema keeps consent_phone NOT NULL DEFAULT false. Relax it only
-- inside this outer rollback-only transaction to exercise the defensive NULL path.
alter table public.dd_sales_queue alter column consent_phone drop not null;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","app_metadata":{"portal_role":"owner"}}',true);
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);

-- The fixture deliberately uses owner because the current base helper accepts
-- staff_admin, admin, owner, and staff app_metadata portal roles.
do $authorized_fixture$
begin
  if auth.uid() is null or not private.dd_is_staff_admin() then
    raise exception 'Authorized fixture does not satisfy private.dd_is_staff_admin().';
  end if;
end $authorized_fixture$;

-- Verify the RPC remains a narrowly granted SECURITY DEFINER function with an empty path.
do $rpc_boundary$
declare
  fn_oid oid;
  fn_is_definer boolean;
  fn_config text[];
  fn_acl aclitem[];
  fn_owner text;
  helper_oid oid;
  helper_config text[];
  helper_owner text;
  helper_volatility "char";
begin
  select p.oid, p.prosecdef, p.proconfig, p.proacl, pg_get_userbyid(p.proowner)
    into fn_oid, fn_is_definer, fn_config, fn_acl, fn_owner
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'dd_record_sales_call_outcome'
    and p.pronargs = 7;
  if fn_oid is null or not fn_is_definer then
    raise exception 'Call outcome RPC is missing or is not SECURITY DEFINER.';
  end if;
  if not coalesce(fn_config, '{}'::text[]) @> array['search_path=""']::text[] then
    raise exception 'Call outcome RPC must pin search_path to empty.';
  end if;
  if fn_owner in ('anon','authenticated') then
    raise exception 'Call outcome RPC must be owned by a trusted migration role, not an API caller role.';
  end if;
  raise notice 'Verified call outcome SECURITY DEFINER owner: %', fn_owner;
  if not has_function_privilege('authenticated', fn_oid, 'EXECUTE') then
    raise exception 'Authenticated role must have EXECUTE on the call outcome RPC.';
  end if;
  if has_function_privilege('anon', fn_oid, 'EXECUTE') then
    raise exception 'Anonymous role must not have EXECUTE on the call outcome RPC.';
  end if;
  if exists (
    select 1 from aclexplode(coalesce(fn_acl, acldefault('f', (select proowner from pg_proc where oid = fn_oid)))) a
    where a.grantee = 0 and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'PUBLIC must not have EXECUTE on the call outcome RPC.';
  end if;

  select p.oid, p.proconfig, pg_get_userbyid(p.proowner), p.provolatile
    into helper_oid, helper_config, helper_owner, helper_volatility
  from pg_proc p
  where p.oid = 'private.dd_owner_business_date(timestamptz)'::regprocedure;
  if helper_oid is null or helper_owner <> fn_owner then
    raise exception 'Private owner-date helper must exist and share the RPC trusted owner.';
  end if;
  if not coalesce(helper_config, '{}'::text[]) @> array['search_path=""']::text[]
     or helper_volatility <> 'i' then
    raise exception 'Private owner-date helper must be immutable and pin an empty search_path.';
  end if;
  if has_function_privilege('authenticated', helper_oid, 'EXECUTE')
     or has_function_privilege('anon', helper_oid, 'EXECUTE') then
    raise exception 'Private owner-date helper must not be directly executable by API roles.';
  end if;
end $rpc_boundary$;

do $proof$
declare
  sale_id uuid;
  first_call jsonb;
  retry jsonb;
  correction jsonb;
  n integer;
  attempts integer;
  denied boolean;
  probe_time timestamptz;
  session_probe_date date;
  rpc_definition text;
  due_date date := private.dd_owner_business_date(clock_timestamp());
begin
  -- At 06:00 New York time, Kiritimati is already on the next calendar date.
  -- Use a synthetic instant so the session-vs-owner date mismatch is deterministic
  -- regardless of the CI runner's UTC hour; the RPC must use the tested helper.
  probe_time := (due_date::timestamp + interval '6 hours') at time zone 'America/New_York';
  perform set_config('TimeZone', 'Pacific/Kiritimati', true);
  session_probe_date := (probe_time at time zone 'Pacific/Kiritimati')::date;
  if session_probe_date <> due_date + 1
     or private.dd_owner_business_date(probe_time) <> due_date then
    raise exception 'Owner business date did not remain New York-local when the session timezone was ahead.';
  end if;
  select pg_get_functiondef(
    'public.dd_record_sales_call_outcome(uuid,uuid,text,text,date,text,boolean)'::regprocedure
  ) into rpc_definition;
  if position('dd_owner_business_date' in rpc_definition) = 0 then
    raise exception 'Call outcome RPC no longer uses the tested owner business-date helper.';
  end if;

  insert into public.dd_sales_queue
    (contact_name,company_name,lane,source,source_confidence,consent_phone,
     contact_pressure_state,campaign_eligible,sales_metadata)
  values ('QA Fixture - Not a Buyer','QA Fixture - Not a Buyer','INBOUND','GMAIL_INBOUND',
          'VERIFIED',true,'NORMAL',false,'{"isolated_test":true}'::jsonb)
  returning id into sale_id;
  -- Refresh immediately before the first RPC so a midnight boundary cannot stale the fixture.
  due_date := private.dd_owner_business_date(clock_timestamp());
  first_call:=public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555501','NO_ANSWER',
    'Owner to review callback',due_date,'Synthetic, no contact made',false);
  if first_call->>'followup_status'<>'OWNER_TASK_OPEN' then
    raise exception 'No-answer did not prepare the owner task';
  end if;
  if first_call->>'outbound_sent'<>'false' or first_call->>'quote_created'<>'false' then
    raise exception 'Call outcome unexpectedly sent outreach or created a quote';
  end if;
  retry:=public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555501','NO_ANSWER',
    'Owner to review callback',due_date,'Synthetic, no contact made',false);
  if retry->>'idempotent'<>'true' or retry->>'contact_event_id'<>first_call->>'contact_event_id' then
    raise exception 'Request-key retry was not idempotent';
  end if;

  -- Re-sign this disposable synthetic receipt with a past owner-local due date.
  -- This models a previously committed receipt whose due date has since elapsed,
  -- without depending on the runner's UTC hour or mutating the database clock.
  due_date := private.dd_owner_business_date(clock_timestamp()) - 1;
  update public.dd_lead_contact_events
  set metadata = jsonb_set(
    metadata,
    '{request_signature}',
    to_jsonb(md5(jsonb_build_object(
      'sales_queue_id',sale_id,'outcome','NO_ANSWER',
      'action','Owner to review callback','due',due_date,
      'notes','Synthetic, no contact made','correction',false
    )::text)),
    false
  )
  where id = (first_call->>'contact_event_id')::uuid;
  retry:=public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555501','NO_ANSWER',
    'Owner to review callback',due_date,'Synthetic, no contact made',false);
  if retry->>'idempotent'<>'true' or retry->>'contact_event_id'<>first_call->>'contact_event_id' then
    raise exception 'Post-due-date retry did not return the original receipt.';
  end if;
  denied:=false;
  begin
    perform public.dd_record_sales_call_outcome(
      sale_id,'55555555-5555-4555-8555-555555555508','NO_ANSWER',
      'Owner to review callback',due_date,'New operation with overdue date',false);
  exception when invalid_parameter_value then denied:=true;
  end;
  if not denied then raise exception 'New operation with overdue date was not rejected.'; end if;
  select count(*) into n from public.dd_lead_contact_events
    where sales_queue_id=sale_id and event_type='CALL_OUTCOME';
  if n<>1 then raise exception 'Overdue new operation wrote an unexpected call event.'; end if;
  -- Later new operations use today's date in the owner's business timezone.
  due_date := private.dd_owner_business_date(clock_timestamp());

  if (select count(*) from public.dd_followup_tasks where sales_queue_id=sale_id and status='open')<>1 then
    raise exception 'Expected exactly one active owner follow-up';
  end if;
  if (select count(*) from public.dd_followup_tasks where sales_queue_id=sale_id and lead_id is null)<>1 then
    raise exception 'Missing lead bridge caused a missing task or an invented lead';
  end if;
  perform public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555502','QUOTE_REQUESTED',
    'Owner to review scope for quote',due_date,'Synthetic quote REQUEST only',false);
  if (select count(*) from public.dd_followup_tasks where sales_queue_id=sale_id and status='open')<>1 then
    raise exception 'Subsequent call duplicated follow-up task';
  end if;
  correction:=public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555503','NEEDS_INFO',
    'Owner to ask for scope detail',due_date,'Synthetic correction',true);
  select contact_attempts into attempts from public.dd_sales_queue where id=sale_id;
  if attempts<>2 or correction->>'is_correction'<>'true' then
    raise exception 'Correction counted as another call';
  end if;
  perform public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555504','NOT_INTERESTED',
    null,null,'Synthetic no-current-need',false);
  if exists(select 1 from public.dd_followup_tasks where sales_queue_id=sale_id and status='open') then
    raise exception 'No-current-need left a stale active follow-up';
  end if;
  perform public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555505','DO_NOT_CONTACT',
    null,null,'Synthetic DNC request',false);
  if (select do_not_contact from public.dd_sales_queue where id=sale_id) is distinct from true then
    raise exception 'Do-not-contact was not persisted';
  end if;
  denied:=false;
  begin
    perform public.dd_record_sales_call_outcome(
      sale_id,'55555555-5555-4555-8555-555555555506','NO_ANSWER',
      null,null,'Should be rejected',false);
  exception when insufficient_privilege then denied:=true;
  end;
  if not denied then raise exception 'DNC restriction was bypassed'; end if;
  retry:=public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555505','DO_NOT_CONTACT',
    null,null,'Synthetic DNC request',false);
  if retry->>'idempotent'<>'true' then raise exception 'DNC network retry duplicated'; end if;

  -- Correcting an earlier record is not a new contact and remains available under DNC.
  correction:=public.dd_record_sales_call_outcome(
    sale_id,'55555555-5555-4555-8555-555555555507','NOT_INTERESTED',
    null,null,'Synthetic correction after DNC; no new contact',true);
  select contact_attempts into attempts from public.dd_sales_queue where id=sale_id;
  if attempts<>4 or correction->>'is_correction'<>'true' then
    raise exception 'Historical correction was blocked or counted as a new call';
  end if;
  if (select do_not_contact from public.dd_sales_queue where id=sale_id) is distinct from true then
    raise exception 'Correcting call history silently removed the DNC restriction';
  end if;

  -- Deliberately conflicting request contents cannot share an operation key.
  denied:=false;
  begin
    perform public.dd_record_sales_call_outcome(
      sale_id,'55555555-5555-4555-8555-555555555501','VOICEMAIL',
      'Owner to review callback',due_date,'Changed data',false);
  exception when unique_violation then denied:=true;
  end;
  if not denied then raise exception 'Same-key conflicting payload was allowed'; end if;
end $proof$;

-- Missing or false phone consent blocks new call outcomes, but not historical corrections.
do $consent$
declare
  consent_sale_id uuid;
  denied boolean;
  attempts integer;
begin
  insert into public.dd_sales_queue
    (contact_name,company_name,lane,source,source_confidence,consent_phone,
     contact_pressure_state,campaign_eligible,sales_metadata)
  values ('QA Consent Fixture','QA Consent Fixture','INBOUND','GMAIL_INBOUND',
          'VERIFIED',true,'NORMAL',false,'{"isolated_test":true}'::jsonb)
  returning id into consent_sale_id;
  perform public.dd_record_sales_call_outcome(
    consent_sale_id,'55555555-5555-4555-8555-555555555601','NO_ANSWER',
    null,null,'Synthetic consent fixture call',false);

  update public.dd_sales_queue set consent_phone=false where id=consent_sale_id;
  denied:=false;
  begin
    perform public.dd_record_sales_call_outcome(
      consent_sale_id,'55555555-5555-4555-8555-555555555602','NO_ANSWER',
      null,null,'Must fail when phone consent is false',false);
  exception when insufficient_privilege then denied:=true;
  end;
  if not denied then raise exception 'False phone consent did not block a new call outcome.'; end if;

  update public.dd_sales_queue set consent_phone=null where id=consent_sale_id;
  denied:=false;
  begin
    perform public.dd_record_sales_call_outcome(
      consent_sale_id,'55555555-5555-4555-8555-555555555603','NO_ANSWER',
      null,null,'Must fail when phone consent is unknown',false);
  exception when insufficient_privilege then denied:=true;
  end;
  if not denied then raise exception 'Unknown phone consent did not block a new call outcome.'; end if;

  perform public.dd_record_sales_call_outcome(
    consent_sale_id,'55555555-5555-4555-8555-555555555604','NO_ANSWER',
    null,null,'Historical correction with unknown consent; no new contact',true);
  select contact_attempts into attempts from public.dd_sales_queue where id=consent_sale_id;
  if attempts<>1 then raise exception 'Historical correction under unknown consent counted as a new contact.'; end if;
end $consent$;

-- The authenticated RPC is not a public staff bypass: non-staff app_metadata must fail closed.
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","app_metadata":{"portal_role":"customer"}}',true);
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $authorization$
declare
  sale_id uuid;
  denied boolean := false;
begin
  insert into public.dd_sales_queue
    (contact_name,company_name,lane,source,source_confidence,consent_phone,
     contact_pressure_state,campaign_eligible,sales_metadata)
  values ('QA Fixture - Unauthorized','QA Fixture - Unauthorized','INBOUND','GMAIL_INBOUND',
          'VERIFIED',true,'NORMAL',false,'{"isolated_test":true}'::jsonb)
  returning id into sale_id;
  begin
    perform public.dd_record_sales_call_outcome(
      sale_id,'55555555-5555-4555-8555-555555555599','NO_ANSWER',
      null,null,'Synthetic unauthorized call attempt',false);
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then
    raise exception 'Non-staff caller was able to record a sales call outcome';
  end if;
end
$authorization$;
rollback;
