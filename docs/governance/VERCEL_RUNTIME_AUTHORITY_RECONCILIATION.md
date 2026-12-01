# Vercel Runtime Authority Reconciliation

**Status:** Review artifact only — not applied to any database  
**Base:** `9214aec34a6b84ec80d8de255d0e9a156d54071f`  
**Repository:** `DaniDeclares/admiring-star-8zkzvl`

## Decision

Vercel is the sole Production hosting authority. GitHub remains the canonical shared application-source authority, not a hosting provider. Netlify is retired and retained as historical evidence. A Vercel Preview deployment is not automatically a Tester environment: it may remain registered as Tester only when its distinct Preview deployment and its binding to the populated Tester Supabase project are independently evidenced.

| Authority key | Environment | Provider/system | Target state |
|---|---|---|---|
| `DANI_CANONICAL_APPLICATION_REPO` | SHARED | GitHub | Preserve canonical ACTIVE; preserve `deployment_provider` exactly as-is |
| `DANI_VERCEL_PRODUCTION` | PRODUCTION | Vercel | Canonical ACTIVE |
| `DANI_VERCEL_TESTER_PREVIEW` | TESTER | Vercel Preview | Noncanonical ACTIVE only with verified Preview + Tester DB binding; otherwise RETIRED |
| `DANI_NETLIFY_PRODUCTION` | PRODUCTION | Netlify | RETIRED in place; preserve row identity and historical evidence |

## Evidence baseline and interpretation

The inspected Vercel project is `admiring-star-8zkzvl-dhnz` (`prj_sjL4eMox6OLrt6daRuJxUJeKA1Ba`). Its inspected baseline Production deployment is `dpl_5iQvakhAQJ6okeZem1tffBwfSv8d`, state `READY`, target `PRODUCTION`, commit `9214aec34a6b84ec80d8de255d0e9a156d54071f`, with `danideclares.com` and `www.danideclares.com`. These deployment and commit values document the inspected baseline; the reconciliation function intentionally requires a fresh deployment ID and a valid current 40-character commit SHA rather than pinning the future execution to this now-stale deployment.

The latest inspected governance run, `LEARNING_GOVERNANCE:20261201133000176`, returned `PASS` against `DANI_NETLIFY_PRODUCTION`. That is a pass of the old registry-backed Netlify assertion; it is **not** evidence that the actual Production host was queried or verified. The function's former hard-coded `Netlify` provider allowed the stale authority row to satisfy its own stale assertion.

The existing scheduled job is `dani-brain-learning-governance`, ID `74`, every 30 minutes. The migration does not schedule, unschedule, rename, or manually invoke a cron job. It changes only the Production provider argument in the existing governance function. The function signature, return JSON shape, grants, and Tester behavior are preserved.

## Migration behavior

The forward migration:

1. Fails closed unless the named status check is exactly the known three-value check (`ACTIVE`, `SUPERSEDED`, `BLOCKED`), then extends it to include `RETIRED`.
2. Adds a partial unique index allowing at most one canonical ACTIVE authority per environment.
3. Creates an append-only reconciliation receipt table with RLS enabled, no browser-role access, and `service_role` SELECT-only access. INSERT is performed only by the restricted SECURITY DEFINER reconciliation function.
4. Defines `dd_reconcile_runtime_authority_v1` with a pinned search path, operation-key advisory lock, deterministic request fingerprint, idempotent same-payload replay, and rejection of key reuse with a changed payload.
5. Requires an approval reference and independently collected Vercel evidence no older than 24 hours (and not more than five minutes in the future). It records the evidence; it does not call Vercel or cryptographically authenticate caller-supplied JSON. The privileged caller must fetch and validate the deployment directly before invocation.
6. Retains the GitHub shared row without rewriting it; retires Netlify in place; upserts Vercel Production with deployment evidence; and handles Tester only through the explicit disposition gate.
7. Verifies the final canonical Production and shared-source invariants. Registry updates are inside a subtransaction. An exception rolls those updates back and records a `FAILED` receipt; failed preflight records `PREFLIGHT_BLOCKED`; successful reconciliation records `APPLIED`.

Receipt snapshots contain the complete authority registry before and after, the governance function definition hash, and the existing cron job row. The evidence object stores the submitted Production and Tester evidence and decision. The receipt is append-only; no direct service-role UPDATE or DELETE is granted.

## Evidence contract

Production evidence must include and match:

- Vercel project ID and slug above
- a non-empty deployment ID from the fresh lookup, state `READY`, target `PRODUCTION`
- repository `DaniDeclares/admiring-star-8zkzvl`, Production branch `main`, and the current deployment's 40-character commit SHA
- both production domains
- branch and a recent `verified_at` timestamp

Tester `KEEP_VERIFIED` evidence must include:

- the same Vercel project ID
- a distinct Preview deployment ID and target `PREVIEW`
- environment `TESTER`
- database project ref `okvepooyxurujcwgfoju`
- verification timestamp

A Preview deployment alone, a generic Vercel Preview URL, or a repository branch name is insufficient to prove Tester database binding. If this evidence is not available, choose `RETIRE`; do not infer Tester semantics or silently change them.

## Before/after receipt contract

Each operation receipt is keyed by a caller-supplied unique operation key and contains:

- request fingerprint and operation version
- repository and environment
- complete before-state snapshot, including the governance function definition hash, the existing cron job row, and latest governance run
- submitted evidence and explicit Tester disposition
- complete after-state snapshot with the same governance/cron/run proof (or unchanged registry state after rollback)
- outcome: `APPLIED`, `PREFLIGHT_BLOCKED`, or `FAILED`
- actor, approval reference, timestamps, and error detail where applicable

Same key + same fingerprint returns the existing receipt without replaying mutations. Same key + different fingerprint is rejected. An exception during registry mutation rolls back the registry changes before the FAILED receipt is written.

## Gated rollout

1. Review this branch's SQL, tests, and evidence contract. Do not replay or rewrite historical migration `20261001170000_dani_brain_learning_closure_and_authority_v1.sql`.
2. Validate the migration against a disposable database reconstructed from the intended migration lineage. Confirm the migration ledger/source timestamp mapping first; the Tester ledger previously showed related applied entries with timestamps different from the repository filename.
3. Run `supabase/tests/runtime_authority_vercel_reconciliation.sql` only in that isolated database. It is wrapped in `BEGIN … ROLLBACK`.
4. Capture a fresh read-only before-state receipt from each intended target and re-verify the Vercel Production deployment directly.
5. Obtain an explicit Tester disposition from the owner and explicit authorization for the specific populated database write. The migration and reconciliation function are separate gates; this branch is not authorization to apply either to a live project.
6. If and only if authorized, apply the reviewed migration to the named target, then invoke the reconciliation function once with a unique operation key, independently verified evidence, explicit disposition, and approval reference. Capture and inspect the resulting receipt.
7. Observe the existing job 74's next scheduled run. Confirm the Production authority result points to `DANI_VERCEL_PRODUCTION` and provider `Vercel`. Do not add a second scheduler or manually run governance as part of this rollout.

## Current blockers / owner decisions

- **Tester disposition:** undecided. Choose `RETIRE` unless the distinct Preview deployment and its binding to Tester project `okvepooyxurujcwgfoju` can be proven.
- **Live write authorization:** not granted. No populated Tester or Production database execution is permitted under the current instruction.
- **Migration lineage:** reconcile repository migration filename and the previously observed Tester migration ledger timestamps before any apply operation.
- **Evidence freshness:** re-fetch the Production deployment and verify the commit/domains at execution time; the values above are the inspected baseline, not a perpetual attestation.

## Recovery

If preflight returns `PREFLIGHT_BLOCKED`, no registry mutation occurs; correct the evidence or owner decision and use a new operation key if the payload changes. If the function returns `FAILED`, registry changes are rolled back and the receipt records the failure; inspect the error and before/after snapshots before any retry. Never delete or edit a receipt. If the governance run remains FAIL after the next scheduled interval, inspect the Vercel authority row and evidence first; do not restore Netlify or create another cron job.
