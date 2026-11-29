#!/usr/bin/env bash
set -euo pipefail

DB_CONTAINER="${1:-}"
if [[ -z "$DB_CONTAINER" ]]; then
  mapfile -t db_containers < <(docker ps --format '{{.Names}}' | grep '^supabase_db_' || true)
  if [[ "${#db_containers[@]}" -ne 1 ]]; then
    printf 'Expected exactly one local Supabase database container; found %s\n' "${#db_containers[@]}" >&2
    exit 1
  fi
  DB_CONTAINER="${db_containers[0]}"
fi

PSQL=(docker exec -i "$DB_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres)
read -r SALE_ID OP_A OP_B < <(python3 -c "import uuid; print(uuid.uuid4(), uuid.uuid4(), uuid.uuid4())")
OWNER_ID='11111111-1111-4111-8111-111111111111'
B_LOG="$(mktemp)"
B_PID=''

cleanup() {
  if [[ -n "$B_PID" ]] && kill -0 "$B_PID" 2>/dev/null; then
    wait "$B_PID" || true
  fi
  "${PSQL[@]}" -c "delete from public.dd_sales_queue where id = '$SALE_ID';" >/dev/null 2>&1 || true
  rm -f "$B_LOG"
}
trap cleanup EXIT

# Fresh random IDs keep this synthetic CI fixture isolated from all other rows.
"${PSQL[@]}" <<SQL
insert into public.dd_sales_queue
  (id, contact_name, company_name, lane, source, source_confidence,
   consent_phone, contact_pressure_state, campaign_eligible, sales_metadata)
values
  ('$SALE_ID', 'QA Concurrent Call Fixture', 'QA Concurrent Call Fixture',
   'INBOUND', 'GMAIL_INBOUND', 'VERIFIED', true, 'NORMAL', false,
   '{"isolated_test":"pr724_two_session_ordering"}'::jsonb);
SQL

# Session B starts its transaction first, then waits before attempting the RPC.
# Session A will acquire the prospect row lock during that wait and hold it
# across the point where B attempts the RPC. With transaction-start now(),
# B's event would be timestamped before A despite being inserted afterward.
"${PSQL[@]}" >"$B_LOG" 2>&1 <<SQL &
BEGIN;
SELECT set_config('application_name', 'pr724_call_order_b', true);
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"$OWNER_ID","app_metadata":{"portal_role":"owner"}}', true);
SELECT pg_sleep(8);
SELECT public.dd_record_sales_call_outcome(
  '$SALE_ID', '$OP_B', 'NO_ANSWER', NULL, NULL,
  'Session B transaction began first and waited for the prospect lock', false
);
COMMIT;
SQL
B_PID=$!

# Wait until B is demonstrably active in its transaction before starting A.
b_active=0
for _ in $(seq 1 200); do
  b_active="$("${PSQL[@]}" -Atqc "select count(*) from pg_stat_activity where application_name = 'pr724_call_order_b' and state = 'active' and query like '%pg_sleep%'")"
  if [[ "$b_active" -gt 0 ]]; then
    break
  fi
  sleep 0.05
done
if [[ "$b_active" -eq 0 ]]; then
  cat "$B_LOG" >&2
  printf 'Session B did not enter its pre-lock wait.\n' >&2
  exit 1
fi

# A starts after B, locks the prospect first, and inserts its event after
# holding the lock. B then wakes, waits for A to commit, and inserts second.
"${PSQL[@]}" <<SQL
BEGIN;
SELECT set_config('application_name', 'pr724_call_order_a', true);
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"$OWNER_ID","app_metadata":{"portal_role":"owner"}}', true);
SELECT id FROM public.dd_sales_queue WHERE id = '$SALE_ID' FOR UPDATE;
SELECT pg_sleep(12);
SELECT public.dd_record_sales_call_outcome(
  '$SALE_ID', '$OP_A', 'NO_ANSWER', NULL, NULL,
  'Session A acquired the row lock after session B began', false
);
COMMIT;
SQL

wait "$B_PID" || {
  cat "$B_LOG" >&2
  exit 1
}
B_PID=''

ordering="$("${PSQL[@]}" -Atqc "
  select
    (max(occurred_at) filter (where external_reference = '$OP_A'))
    <
    (min(occurred_at) filter (where external_reference = '$OP_B'))
  from public.dd_lead_contact_events
  where sales_queue_id = '$SALE_ID'
    and event_type = 'CALL_OUTCOME'
")"
if [[ "$ordering" != "t" ]]; then
  printf 'FAIL: call-event timestamps did not follow row-lock/insert order.\n' >&2
  "${PSQL[@]}" -c "
    select external_reference, occurred_at
    from public.dd_lead_contact_events
    where sales_queue_id = '$SALE_ID'
      and event_type = 'CALL_OUTCOME'
    order by occurred_at, id
  " >&2
  exit 1
fi

printf 'PASS: Session B began first, Session A acquired the row lock first, and occurred_at orders A before B.\n'
