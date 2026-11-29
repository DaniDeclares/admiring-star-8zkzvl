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
read -r SALE_ID OP_A OP_B BARRIER_KEY SIGNAL_KEY < <(python3 -c "import uuid; print(uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4().int & ((1 << 63) - 1), uuid.uuid4().int & ((1 << 63) - 1))")
OWNER_ID='11111111-1111-4111-8111-111111111111'
B_LOG="$(mktemp)"
C_LOG="$(mktemp)"
B_PID=''
C_PID=''

cleanup() {
  if [[ -n "$B_PID" ]] && kill -0 "$B_PID" 2>/dev/null; then
    kill "$B_PID" 2>/dev/null || true
    wait "$B_PID" || true
  fi
  if [[ -n "$C_PID" ]] && kill -0 "$C_PID" 2>/dev/null; then
    kill "$C_PID" 2>/dev/null || true
    wait "$C_PID" || true
  fi
  "${PSQL[@]}" -c "delete from public.dd_sales_queue where id = '$SALE_ID';" >/dev/null 2>&1 || true
  rm -f "$B_LOG" "$C_LOG"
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

# A coordinator session owns both locks. B waits on the first; A takes the
# prospect row lock and then waits on the second. The coordinator releases B only
# after it observes B blocked inside the RPC on A's row lock, then releases A.
"${PSQL[@]}" >"$C_LOG" 2>&1 <<SQL &
SELECT set_config('application_name', 'pr724_call_order_coordinator', false);
SELECT pg_advisory_lock($BARRIER_KEY);
SELECT pg_advisory_lock($SIGNAL_KEY);
DO \$barrier\$
DECLARE
  v_attempt integer;
  v_a_waiting boolean := false;
  v_b_waiting boolean := false;
BEGIN
  FOR v_attempt IN 1..200 LOOP
    IF EXISTS (
      SELECT 1 FROM pg_stat_activity
      WHERE application_name = 'pr724_call_order_a'
        AND state = 'active'
        AND wait_event_type = 'Lock'
        AND query LIKE '%pg_advisory_lock%'
    ) THEN
      v_a_waiting := true;
      EXIT;
    END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  IF NOT v_a_waiting THEN
    RAISE EXCEPTION 'Session A did not wait on the signal lock after acquiring the prospect row.';
  END IF;

  -- B can now enter the RPC, but A still owns the prospect row lock.
  PERFORM pg_advisory_unlock(${BARRIER_KEY}::bigint);
  FOR v_attempt IN 1..200 LOOP
    IF EXISTS (
      SELECT 1 FROM pg_stat_activity
      WHERE application_name = 'pr724_call_order_b'
        AND state = 'active'
        AND wait_event_type = 'Lock'
        AND query LIKE '%dd_record_sales_call_outcome%'
    ) THEN
      v_b_waiting := true;
      EXIT;
    END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  IF NOT v_b_waiting THEN
    RAISE EXCEPTION 'Session B did not block in the call-outcome RPC on Session A row lock.';
  END IF;

  PERFORM pg_advisory_unlock(${SIGNAL_KEY}::bigint);
  RAISE NOTICE 'Released Session A only after Session B was blocked in the RPC.';
END
\$barrier\$;
SQL
C_PID=$!

# The coordinator is in its bounded wait only after it has acquired both locks.
c_ready=0
for _ in $(seq 1 200); do
  c_ready="$("${PSQL[@]}" -Atqc "select count(*) from pg_stat_activity where application_name = 'pr724_call_order_coordinator' and state = 'active' and query like 'DO %'")"
  if [[ "$c_ready" -gt 0 ]]; then
    break
  fi
  sleep 0.05
done
if [[ "$c_ready" -eq 0 ]]; then
  cat "$C_LOG" >&2
  printf 'Coordinator did not acquire the advisory barrier before timeout.\n' >&2
  exit 1
fi

# B's transaction starts before A's and waits at the coordinator-owned barrier.
"${PSQL[@]}" >"$B_LOG" 2>&1 <<SQL &
BEGIN;
SELECT set_config('application_name', 'pr724_call_order_b', true);
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"$OWNER_ID","app_metadata":{"portal_role":"owner"}}', true);
SELECT pg_advisory_lock($BARRIER_KEY);
SELECT public.dd_record_sales_call_outcome(
  '$SALE_ID', '$OP_B', 'NO_ANSWER', NULL, NULL,
  'Session B transaction began first and waited for the prospect lock', false
);
SELECT pg_advisory_unlock($BARRIER_KEY);
COMMIT;
SQL
B_PID=$!

b_waiting=0
for _ in $(seq 1 200); do
  b_waiting="$("${PSQL[@]}" -Atqc "select count(*) from pg_stat_activity where application_name = 'pr724_call_order_b' and state = 'active' and wait_event_type = 'Lock' and query like '%pg_advisory_lock%'")"
  if [[ "$b_waiting" -gt 0 ]]; then
    break
  fi
  sleep 0.05
done
if [[ "$b_waiting" -eq 0 ]]; then
  cat "$B_LOG" >&2
  printf 'Session B did not block on the coordinator-owned advisory barrier before timeout.\n' >&2
  exit 1
fi

# A starts after B's transaction is waiting, acquires the prospect row lock,
# then waits on SIGNAL_KEY. The coordinator releases B and waits until B is
# blocked in the RPC on A's row lock before releasing A to record its event.
"${PSQL[@]}" <<SQL
BEGIN;
SELECT set_config('application_name', 'pr724_call_order_a', true);
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"$OWNER_ID","app_metadata":{"portal_role":"owner"}}', true);
SELECT id FROM public.dd_sales_queue WHERE id = '$SALE_ID' FOR UPDATE;
SELECT pg_advisory_lock($SIGNAL_KEY);
SELECT public.dd_record_sales_call_outcome(
  '$SALE_ID', '$OP_A', 'NO_ANSWER', NULL, NULL,
  'Session A acquired the row lock after session B began', false
);
SELECT pg_advisory_unlock($SIGNAL_KEY);
COMMIT;
SQL

wait "$C_PID" || {
  cat "$C_LOG" >&2
  exit 1
}
C_PID=''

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
