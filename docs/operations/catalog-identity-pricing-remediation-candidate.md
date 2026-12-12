# DANI Catalog Identity & Pricing Remediation — Implementation Candidate

**Status:** Draft PR candidate; isolated branch only; not merged or deployed.  
**Production:** Read-only inspection only. No Production or Tester writes were performed.  
**Scope:** Remove obsolete CH06 pricing-coverage logic and provide deterministic, non-mutating planners for ledger reconciliation and pricing-research admission.

## What this candidate changes

1. Replaces `dd_refresh_pricing_coverage()` so its channel scope is limited to CH01–CH05.
2. Hardens that function's `search_path` to `pg_catalog, public` and qualifies application objects with `public.`.
3. Adds pure JavaScript planning helpers:
   - `planMasterLedgerReconciliation()`
   - `planPricingResearchAdmission()`
4. Adds unit tests for the 467/177 identity reconciliation fixture, superseded preservation, stale SKU review, duplicate identity holds, channel eligibility, CH06 exclusion, queue idempotency, and audited-vs-theoretical economics.
5. Does not add an automatic queue producer, ledger writer, RLS policy, grant, trigger, schedule, or release-state transition.

The planning helpers return candidate actions and exceptions only. They do not call Supabase and always report `writes_performed: 0`.

## Production schema and security findings from read-only inspection

### Identity and runtime joins

- `dd_master_service_universe.id` is the immutable master identity.
- `dd_master_service_reconciliation_ledger.master_record_id` is a foreign key to that master ID and has a unique constraint/index.
- The ledger also has a foreign key from `runtime_service_id` to `services.id`.
- All 467 current `CANONICAL_ACTIVE` master records have exactly one `services` row matching `services.sku = master.canonical_sku`.
- The ledger contains 307 rows; 177 active master IDs are absent.
- Do not create runtime services to fill ledger gaps. The runtime rows already exist.
- A ledger row's classification is not authoritative over current master lifecycle or identity lineage. Conflicts are emitted as exceptions, not auto-flipped.

### Queue and channel model

- `dd_service_pricing_research_queue` has a unique index on `(service_id, geography_scope)`.
- `channel_scope` is `text[]`, so a service/geography queue row aggregates multiple applicable channels.
- `dd_service_channel_availability` has a primary key on `(service_id, channel_code)`, a foreign key to `services.id`, and a foreign key to `dd_commercial_channels.code`.
- The inspected availability table contains 1,022 rows, all linked to runtime services, across CH01–CH05.
- Status counts: ACTIVE 817; ELIGIBLE 30; PENDING 159; QUOTE_REQUIRED 15; INACTIVE 1.
- The candidate treats ACTIVE and ELIGIBLE as qualifying channel statuses; all other statuses fail closed. This is a conservative implementation rule for owner review, not a claim that these statuses authorize customer release.
- The existing queue key means one row per service/geography, not one row per channel. Channel codes are aggregated and sorted into the array.
- The default geography is the existing queue default, METRO_ATLANTA. This planner parameter can be changed explicitly by a caller; it does not infer additional geographies.

### Pricing evidence

- The existing economics refresh recognizes AUDITED, VERIFIED, and GOVERNED as evidence states for its readiness logic. The planner marks only literal AUDITED as audited; THEORETICAL_BASELINE remains theoretical.
- Queue admission does not require an audited baseline because research can be conducted to fill missing evidence.
- Queue admission does not set customer prices, provider payouts, margins, payment flags, or commercial release state.
- The current Production pricing queue is empty; this candidate does not populate it.

### RLS, grants, and privileged functions

- RLS is enabled on the pricing queue, market evidence, economic baselines, coverage snapshots, master universe, and reconciliation ledger.
- The four pricing tables have no RLS policies. No anon/authenticated table grants were returned for those pricing tables; service_role and postgres have broad table privileges. With no policies, ordinary client roles remain denied by RLS.
- The ledger has one authenticated SELECT policy limited to active portal identities with staff_admin or procurement role. The ledger also has service_role and postgres table privileges.
- The master universe has explicit deny-all policies for anon and authenticated.
- `dd_refresh_pricing_coverage()` is SECURITY DEFINER, owned by postgres, with `search_path=public`; its ACL grants execution to postgres and service_role, not anon/authenticated/PUBLIC.
- `dd_run_commercial_intelligence_cycle()` and `dd_run_research_pipeline_controller()` are also SECURITY DEFINER wrappers that call the pricing refresh function. Their ACLs likewise grant postgres and service_role execution.
- The inspected functions contain no explicit caller-role or owner-approval check. The pricing refresh function is currently a maintenance refresh, not an owner-approval mechanism.
- The public schema grants USAGE but not CREATE to anon, authenticated, or service_role. The candidate still puts pg_catalog first and fully qualifies table references as defense in depth.

## RLS and grant plan — proposal only, no policy changes

1. Keep pricing queue, market evidence, economic baseline, and coverage snapshot tables server-only. Do not add authenticated or anon policies merely to make a UI work.
2. Preserve the ledger's existing staff_admin/procurement SELECT policy unless a separate access review establishes a different need.
3. Do not grant client INSERT/UPDATE/DELETE on pricing or ledger tables.
4. Before any future write executor is introduced, replace broad service-role table DML dependence with a narrowly scoped server-side RPC or executor contract, with explicit table/column scope, bounded batch size, environment check, and audit receipt. This is a separate security change and must not be bundled implicitly into this CH06 fix.
5. Any future SECURITY DEFINER writer must use a fixed safe search_path (pg_catalog first), fully qualify all application objects, validate arguments and target environment, reject unapproved invocation, and have EXECUTE revoked from PUBLIC/anon/authenticated.
6. Test both allowed and denied behavior under anon, authenticated staff/non-staff, service_role, and function-owner contexts in Tester before any Production policy or grant change.

## Future bounded execution design — not implemented here

### Ledger reconciliation

- Source key: `master_record_id`, never service name.
- Insert candidates only for active master rows missing from the ledger and with one exact runtime SKU match.
- Propose a null-SKU backfill only when the immutable master ID joins exactly and the master SKU is non-null.
- Hold non-null SKU conflicts, runtime ID conflicts, active SKU collisions, duplicate classifications, and ambiguous lifecycle/classification combinations for owner review.
- Never write to or assign SKUs to superseded rows; preserve their history and notes.
- Do not automatically reclassify duplicate variants.

### Pricing queue admission

- Require CANONICAL_ACTIVE master identity, non-null canonical SKU, one exact runtime service match, no unresolved ledger identity conflict, and at least one channel availability row with status ACTIVE or ELIGIBLE in CH01–CH05.
- Exclude PENDING, QUOTE_REQUIRED, INACTIVE, unknown channel codes, and CH06.
- Aggregate eligible channel codes into one queue row for the existing `(service_id, geography_scope)` key.
- If the queue key already exists, return it as already queued; do not duplicate or overwrite it.
- If multiple existing rows violate the unique key, report an exception and stop.
- Keep evidence status separate from admission. Missing or theoretical economics may remain in research; neither is audited pricing authority.

### Pre-flight and receipt requirements

Before any database mutation is separately authorized:
- Confirm exact project ID and environment.
- Recompute active master, ledger, runtime, availability, queue, and duplicate-key counts.
- Produce a dry-run manifest containing target IDs, prior values, proposed values, operation type, and stable run/idempotency key.
- Enforce expected row-count bounds and abort if counts or hashes differ from the reviewed manifest.
- Capture before-state snapshots for every target row.
- Apply one bounded transaction where supported.
- Capture after-state receipts and exception rows.
- Verify the 467 active identities are represented once; no superseded record was changed; no duplicate identity was collapsed; no CH06 value was emitted; queue keys are unique; and no price/release/provider/payment fields changed.
- Prepare a deterministic compensating rollback before execution. Do not rely on deleting all inserted rows without checking whether subsequent work has attached to them.

## Validation

Run the focused test with the repository's Create React App/Jest test runner:

```bash
CI=true npm test -- --watchAll=false --runInBand src/lib/operations/catalogIdentityPricingRemediation.test.js
```

The tests in this branch are intended to prove planning behavior only. They do not prove SQL migration application, RLS behavior, or live database mutation safety.

## Explicitly out of scope

- Applying this migration to Tester or Production.
- Populating the pricing queue or backfilling the ledger.
- Adding RLS policies or changing grants.
- Changing pricing, margins, service activation, payment state, provider assignments, or customer checkout.
- Changing any schedule, controller, deployment, or release gate.
