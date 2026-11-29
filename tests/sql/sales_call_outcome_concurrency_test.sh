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
read -r SALE_ID OP_A OP_B BARRIER_KEY SIGNAL_KEY < <(python3 -c "import uuid; print(uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), (uuid.uuid4().int & ((1 << 63) - 1)) or 1, (uuid.uuid4().int & ((1 << 63) - 1)) or 1)")
OWNER_ID='11111111-1111-4111-8111-111111111111'
A_LOG="$(mktemp)"
B_LOG="$(mktemp)"
C_LOG="$(mktemp)"
A_PID=''
B_PID=''
C_PID=''

cleanup() {
  for pid in "$A_PID" "$B_PID" "$C_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" || true
    fi
  done
  "${PSQL[@]}" -c "delete from public.dd_sales_queue where id = '$SALE_ID';" >/dev/null 2>&1 || true
  rm -f "$A_LOG" "$B_LOG" "$C_LOG"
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

# The coordinator owns two positive bigint advisory locks. B starts first and
# waits on BARRIER_KEY. A then locks the prospect row and waits on SIGNAL_KEY.
# The coordinator observes A's ungranted advisory lock in pg_locks, releases B,
# proves B is blocked by A via pg_blocking_pids(), and only then releases A.
timeout 90s "${PSQL[@]}" >"$C_LOG" 2>&1 <<SQL &
SELECT set_config('application_name', 'pr724_call_order_coordinator', false);
SELECT pg_backend_pid();
SELECT pg_advisory_lock($BARRIER_KEY::bigint);
SELECT pg_advisory_lock($SIGNAL_KEY::bigint);
DO \$barrier\$
DECLARE
  v_attempt integer;
  v_a_pid integer;
  v_b_pid integer;
  v_a_waiting boolean := false;
  v_b_barrier_waiting boolean := false;
  v_b_blocked_by_a boolean := false;
  v_snapshot jsonb;
  v_started_at timestamptz := clock_timestamp();
BEGIN
  v_attempt := 0;
  LOOP
    v_attempt := v_attempt + 1;
    PERFORM pg_stat_clear_snapshot();
    SELECT pid INTO v_a_pid
    FROM pg_stat_activity
    WHERE application_name = 'pr724_call_order_a'
    ORDER BY backend_start DESC LIMIT 1;

    SELECT pid INTO v_b_pid
    FROM pg_stat_activity
    WHERE application_name = 'pr724_call_order_b'
    ORDER BY backend_start DESC LIMIT 1;

    v_a_waiting := v_a_pid IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_locks
      WHERE pid = v_a_pid
        AND locktype = 'advisory'
        AND granted = false
        AND classid = (($SIGNAL_KEY::bigint >> 32)::oid)
        AND objid = (($SIGNAL_KEY::bigint & 4294967295)::oid)
        AND objsubid = 1
    );

    v_b_barrier_waiting := v_b_pid IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_locks
      WHERE pid = v_b_pid
        AND locktype = 'advisory'
        AND granted = false
        AND classid = (($BARRIER_KEY::bigint >> 32)::oid)
        AND objid = (($BARRIER_KEY::bigint & 4294967295)::oid)
        AND objsubid = 1
    );

    EXIT WHEN v_a_waiting AND v_b_barrier_waiting;
    EXIT WHEN v_attempt >= 300;
    PERFORM pg_sleep(0.05);
  END LOOP;

  IF NOT (v_a_waiting AND v_b_barrier_waiting) THEN
    SELECT jsonb_build_object(
      'step', 'wait_for_A_signal_and_B_barrier',
      'attempts', v_attempt,
      'elapsed_ms', round(extract(epoch from clock_timestamp() - v_started_at) * 1000)::bigint,
      'a_pid', v_a_pid,
      'b_pid', v_b_pid,
      'activity', (SELECT jsonb_agg(jsonb_build_object(
        'pid', pid, 'application_name', application_name, 'state', state,
        'wait_event_type', wait_event_type, 'wait_event', wait_event,
        'blocking_pids', pg_blocking_pids(pid), 'query', left(query, 300)
      )) FROM pg_stat_activity
        WHERE application_name IN ('pr724_call_order_a','pr724_call_order_b')),
      'locks', (SELECT jsonb_agg(jsonb_build_object(
        'pid', pid, 'locktype', locktype, 'mode', mode, 'granted', granted,
        'classid', classid, 'objid', objid, 'objsubid', objsubid,
        'transactionid', transactionid, 'relation', relation
      )) FROM pg_locks WHERE pid IN (v_a_pid, v_b_pid))
    ) INTO v_snapshot;
    RAISE EXCEPTION 'Timed out waiting for Session A signal-lock wait and Session B barrier wait: %', v_snapshot;
  END IF;

  RAISE NOTICE 'Handshake observed: A backend % holds the prospect transaction and waits on signal advisory key; B backend % waits on barrier key.', v_a_pid, v_b_pid;
  PERFORM pg_advisory_unlock($BARRIER_KEY::bigint);

  v_started_at := clock_timestamp();
  v_attempt := 0;
  LOOP
    v_attempt := v_attempt + 1;
    PERFORM pg_stat_clear_snapshot();
    v_b_blocked_by_a := v_a_pid = ANY(pg_blocking_pids(v_b_pid))
      AND EXISTS (
        SELECT 1 FROM pg_locks
        WHERE pid = v_a_pid
          AND locktype = 'transactionid'
          AND granted
      )
      AND EXISTS (
        SELECT 1 FROM pg_locks
        WHERE pid = v_b_pid
          AND NOT granted
          AND locktype = 'transactionid'
      );
    EXIT WHEN v_b_blocked_by_a;
    EXIT WHEN v_attempt >= 300;
    PERFORM pg_sleep(0.05);
  END LOOP;

  IF NOT v_b_blocked_by_a THEN
    SELECT jsonb_build_object(
      'step', 'wait_for_B_blocked_by_A',
      'attempts', v_attempt,
      'elapsed_ms', round(extract(epoch from clock_timestamp() - v_started_at) * 1000)::bigint,
      'a_pid', v_a_pid,
      'b_pid', v_b_pid,
      'a_transaction_lock', (SELECT jsonb_agg(jsonb_build_object(
        'locktype', locktype, 'mode', mode, 'granted', granted,
        'transactionid', transactionid, 'relation', relation
      )) FROM pg_locks WHERE pid = v_a_pid),
      'b_transaction_lock', (SELECT jsonb_agg(jsonb_build_object(
        'locktype', locktype, 'mode', mode, 'granted', granted,
        'transactionid', transactionid, 'relation', relation
      )) FROM pg_locks WHERE pid = v_b_pid),
      'b_blocking_pids', pg_blocking_pids(v_b_pid),
      'activity', (SELECT jsonb_agg(jsonb_build_object(
        'pid', pid, 'application_name', application_name, 'state', state,
        'wait_event_type', wait_event_type, 'wait_event', wait_event,
        'blocking_pids', pg_blocking_pids(pid), 'query', left(query, 300)
      )) FROM pg_stat_activity
        WHERE application_name IN ('pr724_call_order_a','pr724_call_order_b'))
    ) INTO v_snapshot;
    RAISE EXCEPTION 'Session B was not proven blocked by Session A before timeout: %', v_snapshot;
  END IF;

  RAISE NOTICE 'Blocking proof passed: B backend % is blocked by A backend %; releasing A signal lock.', v_b_pid, v_a_pid;
  PERFORM pg_advisory_unlock($SIGNAL_KEY::bigint);
END
\$barrier\$;
SQL
C_PID=$!

# Wait until the coordinator has both advisory locks before starting Session B.
c_ready=0
for _ in $(seq 1 200); do
  c_ready="$("${PSQL[@]}" -Atqc "
    select count(*) = 2
    from pg_locks l
    join pg_stat_activity a using (pid)
    where a.application_name = 'pr724_call_order_coordinator'
      and l.locktype = 'advisory' and l.granted
      and l.objsubid = 1
      and (
        (l.classid = (($BARRIER_KEY::bigint >> 32)::oid) and l.objid = (($BARRIER_KEY::bigint & 4294967295)::oid))
        or
        (l.classid = (($SIGNAL_KEY::bigint >> 32)::oid) and l.objid = (($SIGNAL_KEY::bigint & 4294967295)::oid))
      )
  ")"
  if [[ "$c_ready" == "t" ]]; then
    break
  fi
  sleep 0.05
done
if [[ "$c_ready" != "t" ]]; then
  cat "$C_LOG" >&2
  printf 'Coordinator did not acquire both advisory locks before timeout.\n' >&2
  exit 1
fi

# B begins its transaction first and waits on the coordinator-owned barrier.
timeout 45s "${PSQL[@]}" >"$B_LOG" 2>&1 <<SQL &
SELECT set_config('application_name', 'pr724_call_order_b', false);
SELECT pg_backend_pid();
BEGIN;
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"$OWNER_ID","app_metadata":{"portal_role":"owner"}}', true);
SELECT pg_advisory_lock($BARRIER_KEY::bigint);
SELECT public.dd_record_sales_call_outcome(
  '$SALE_ID', '$OP_B', 'NO_ANSWER', NULL, NULL,
  'Session B transaction began first and waited for the prospect lock', false
);
COMMIT;
SQL
B_PID=$!

# Do not start A until pg_locks confirms B is queued on the barrier.
b_waiting=0
for _ in $(seq 1 200); do
  b_waiting="$("${PSQL[@]}" -Atqc "
    select count(*) from pg_locks l
    join pg_stat_activity a using (pid)
    where a.application_name = 'pr724_call_order_b'
      and l.locktype = 'advisory' and not l.granted
      and l.classid = (($BARRIER_KEY::bigint >> 32)::oid)
      and l.objid = (($BARRIER_KEY::bigint & 4294967295)::oid)
      and l.objsubid = 1
  ")"
  if [[ "$b_waiting" -gt 0 ]]; then
    break
  fi
  sleep 0.05
done
if [[ "$b_waiting" -eq 0 ]]; then
  cat "$B_LOG" >&2
  printf 'Session B did not queue on the coordinator barrier before timeout.\n' >&2
  exit 1
fi

# A starts only after B is confirmed waiting. It locks the prospect row, then
# blocks on SIGNAL_KEY until the coordinator proves B is blocked by A.
timeout 45s "${PSQL[@]}" >"$A_LOG" 2>&1 <<SQL &
SELECT set_config('application_name', 'pr724_call_order_a', false);
SELECT pg_backend_pid();
BEGIN;
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"$OWNER_ID","app_metadata":{"portal_role":"owner"}}', true);
SELECT id FROM public.dd_sales_queue WHERE id = '$SALE_ID' FOR UPDATE;
SELECT pg_advisory_lock($SIGNAL_KEY::bigint);
SELECT public.dd_record_sales_call_outcome(
  '$SALE_ID', '$OP_A', 'NO_ANSWER', NULL, NULL,
  'Session A acquired the row lock after Session B began', false
);
COMMIT;
SQL
A_PID=$!

# The coordinator has bounded waits and emits backend/lock snapshots on failure.
wait "$C_PID" || {
  cat "$C_LOG" >&2
  cat "$A_LOG" >&2
  cat "$B_LOG" >&2
  printf 'Coordinator handshake failed; see lock and blocking snapshots above.\n' >&2
  exit 1
}
C_PID=''

wait "$A_PID" || {
  cat "$A_LOG" >&2
  exit 1
}
A_PID=''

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

cat "$C_LOG" "$A_LOG" "$B_LOG"
printf 'PASS: pg_locks proved A waiting on the signal advisory lock; pg_blocking_pids proved B blocked by A; occurred_at orders A before B.\n'
