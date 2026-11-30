# AI Efficiency & Resource Governor — Shadow Capability

Date: 2026-11-20 (implementation clarification updated 2026-11-30)
Status: Draft implementation. Exact-head CI, independent review, real adapter verification, and owner approval remain required.
Authority: Existing DANI Intent-to-Outcome Engine, AI Execution Governor, assigned-worker bridge, verified worker registry, existing runtime policy, and existing `dd_agent_run_control` record.

## Scope and non-duplication

Extends `src/lib/aiExecutionGovernor.js`, `src/lib/aiAssignedWorkerBridge.js`, and the existing governed-agent database runtime. Does not create another agent, queue, scheduler, model registry, telemetry store, memory store, dashboard, integration, or source of truth. Tester and Production remain isolated. This PR's migration is a candidate for disposable local replay only; it has not been applied remotely.

## Initial resource ceilings (shadow policy hypotheses)

| Execution tier | Input tokens | Output tokens | Model calls | Wall time |
|---|---:|---:|---:|---:|
| Deterministic | 0 | 0 | 0 | 30 s |
| Bounded worker | 8,000 | 2,000 | 1 | 60 s |
| General reasoning | 24,000 | 4,000 | 1 | 120 s |
| Frontier review | 40,000 | 6,000 | 1 | 180 s |

These are conservative starting hypotheses, not observed DANI usage distributions, vendor prices, model guarantees, or provider-enforced limits. Do not use them to forecast spend or rank vendors. Per-task overrides are accepted only for the known numeric resource fields and non-negative finite values. Task-local `resourceLimits.costUsd` is not an authoritative ceiling and is rejected as an override. Cost is evaluated against `runtimePolicy.cost_budget_usd`; no cost ceiling is invented when the pinned runtime policy has none. Runtime policy values remain authoritative.

## Measurement contract

The existing `routeModel` adapter receives `resourceGovernance` with the resolved runtime-policy limits, requested estimates, standardized field names, and explicit enforcement-boundary flags. When available, it must return normalized `usage` values:
- `inputTokens`: total input tokens billed/consumed for the model call(s)
- `outputTokens`: total output tokens billed/consumed
- `modelCalls`: number of model invocations attributable to this step
- `toolCalls`: number of tool calls attributable to this step
- `retries`: number of retries attributable to this step
- `wallTimeMs`: elapsed inference time for this step
- `costUsd`: provider-reported cost only when a trusted adapter can normalize it

Missing measurements are `UNKNOWN` or `PARTIAL`, never zero and never `WITHIN_LIMITS`. Invalid values are `INVALID`. `WITHIN_LIMITS` is reported only when every configured measurement is present and valid. An overrun is `EXCEEDED`. Unknown, partial, or invalid usage is a measurement gap, not a pass.

## Actual reservation, inference, and enforcement sequence

1. The bridge recovers the current assignment, approvals, sanitized context, verified workers, and the existing runtime policy. Unresolved policy holds before model inference.
2. In `ENFORCE` mode, the bridge requires the existing runtime run ID, reservation key, and reservation/usage-record adapters. It calls the existing SQL reservation function before inference. The database locks the existing run-control row, checks the active policy, elapsed time, model-call count, token/cost estimates, and existing reservations, then records a reservation receipt and increments reserved counters. Missing estimates, invalid estimates, or exceeded estimates fail closed in `ENFORCE`.
3. In `SHADOW` mode, reservation is optional when the existing run context and adapter are available. Missing or failed reservation does not convert unknown measurements into a pass or activate enforcement.
4. Only after a successful required reservation does the bridge call the existing `routeModel` adapter. This is a **pre-inference reservation gate**, not a provider-side hard cap: the database can reject an estimate before dispatch, but it cannot itself constrain what a model provider consumes after the request is sent.
5. After a successful model response, the bridge evaluates normalized usage and records actual usage against the reservation through the existing run-control SQL function before claim or worker action. The function locks the run row, rejects absent/invalid usage as unknown/invalid, replaces the estimate with actual usage, releases the settled reservation counters, and increments actual usage counters. In `ENFORCE`, missing/invalid usage pauses the run; an actual overrun breaks the circuit. No automatic retry is authorized.
6. If `routeModel` throws or times out, the bridge now treats the inference outcome as **unknown**, not as proof that no model call occurred. If a reservation was confirmed, it attempts to record an unknown-usage receipt through the existing usage adapter. It does not release the reservation or retry the model call. If receipt persistence cannot be confirmed, the result is held as `RESOURCE_USAGE_RECEIPT_UNCONFIRMED`; otherwise it is held as `MODEL_INFERENCE_OUTCOME_UNKNOWN`. The reservation remains unsettled for reconciliation.
7. Completion checks existing run counters and receipts. In `ENFORCE`, exceeded, unknown, partial, or unsettled usage cannot produce a green completion. The external-action gate additionally requires a completed run and a green resource status with no outstanding reservation counters.

## Failure, idempotency, and cleanup invariants

- A reservation key is idempotent only for the same request payload: an identical repeat returns its existing receipt without creating a second reservation; reuse with different estimates, provider, or model is rejected as `RESERVATION_KEY_PAYLOAD_MISMATCH` and leaves the original reservation unchanged.
- The run-control row is locked during reservation and usage recording, serializing concurrent reservations/settlements for that run.
- A usage receipt already marked `RECORDED` is not counted twice.
- Unknown inference outcome is not equivalent to zero usage and is not evidence that inference never started.
- A transport exception must not trigger an automatic retry or reservation release. The request may have reached the provider and incurred cost.
- The current SQL does **not** expose a separate reservation-cancel/release function. Reservations are settled by confirmed usage recording. If the system later proves that inference was never dispatched, a narrowly authorized, idempotent cancellation path would be a separate reviewed change; do not simulate one by editing counters directly.
- If actual usage exceeds the estimate, usage recording replaces the estimate with actual usage and compares the resulting aggregate run total with the pinned run budget. Exceeding an individual estimate alone does not trip the circuit; the aggregate total may remain `WITHIN_LIMITS`. In `ENFORCE`, only an actual aggregate policy overrun breaks the circuit.
- If usage persistence fails after inference, the run remains held. Do not repeat inference to recover a missing receipt.

## Receipt persistence and integration proof

The reservation and usage SQL functions durably write receipts and counters to the existing `dd_agent_run_control` row. This establishes the database persistence mechanism in the candidate migration; it does **not** establish that a live Production executor invokes `executeAssignedStep`, that a real provider adapter supplies trustworthy normalized usage, or that the existing completion/delivery adapters preserve the resource receipt in the owner-facing artifact. Those adapter and runtime integrations remain unverified until inspected and tested at their actual call sites.

Repository call-site inspection on this branch found no non-test caller of `executeAssignedStep`. The bridge is an integration seam, not proof of live Production execution. No production adapter implementation has yet been demonstrated to normalize provider usage or honor provider-side hard caps. No policy row is authorized for promotion to `ENFORCE` by this PR.

## Operational controls and staged promotion

1. Keep existing policy rows in `SHADOW`; do not enable provider enforcement or change resource ceilings based on unverified estimates.
2. On measured overrun, hold before claim/action, surface the receipt, and do not retry automatically.
3. On measured overrun or missing/invalid usage in `SHADOW`, preserve a non-green receipt while the bridge may continue under existing action authority; never label it within limits or green. An inference exception holds in either mode because the provider outcome may be billable and uncertain.
4. Preserve existing authorization, security, independent-review, release, and owner-approval gates.
5. Promote only after the actual executor/provider adapter supports trustworthy normalized usage, bounded pre-inference estimates, reliable receipt persistence, exact-head tests and independent review pass, and the owner approves the specific bounded enforcement scope.

## Proof required

1. Run existing and new governor tests and bridge behavioral tests at the exact branch head.
2. Cover missing, partial, invalid, exact-limit, overrun-before-claim, adapter exception, unknown receipt persistence failure, identical and mismatched idempotency-key reuse, concurrent reservation, no-retry, and receipt propagation. The SQL fixture now explicitly checks exact token/cost limits and mismatched key reuse.
3. Identify the real executor and model adapter; verify normalization and provider-side cap semantics from its implementation or provider response, not from model-generated text.
4. Verify the existing authoritative completion/delivery path retains resource measurements and remains owner-retrievable.
5. Independently review policy values, SQL security/privileges, locking, settlement, and failure handling.
6. Reconcile this branch with current `main`, then run exact-head CI and migration replay.
7. Obtain owner approval before any staged enforcement, Production wiring, merge, migration application, or deployment.

## Rollback

Revert this PR's resource-governance changes only. Existing routing, assignment, approval, and worker execution authorities remain unchanged. Do not alter existing runtime policy rows or manually rewrite reservation counters as a rollback shortcut.
