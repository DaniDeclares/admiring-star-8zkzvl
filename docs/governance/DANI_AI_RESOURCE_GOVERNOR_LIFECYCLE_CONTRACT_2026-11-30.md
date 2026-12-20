# DANI AI Resource Governor — Five-Layer Lifecycle Contract

Date: 2026-11-30  
Status: Source-backed contract baseline for remediation planning; not Production authorization.  
Repository: `DaniDeclares/admiring-star-8zkzvl`  
PR: #722 — `feat/ai-resource-governor-shadow-20261120`  
Inspected source head: `0fd0ec78c145e6fc3260eae261425f013bda5a85`  
Base: `649f0963079995173cb9fe014ac54ec1cbe43ce9`

## 1. Purpose and scope

This contract separates five independently owned lifecycles. A state or fact in one lifecycle must not be inferred from, or silently mutate, another. The existing DANI run-control record and SQL governor remain the authoritative runtime and ledger authority; this specification does not introduce a second orchestrator, queue, scheduler, provider registry, or source of truth.

This document records the behavior required to remediate the 19 actionable inline findings currently tracked on PR #722 (the original 17 findings plus two supplemental bridge findings) and five advisory architecture findings. Advisory items can overlap the code paths of inline findings; they remain separately tracked because they describe broader integration or lifecycle consequences. When SHADOW has a configured reservation adapter, reservation, single-use dispatch claim, and usage-recorder availability remain mandatory before inference; SHADOW continuation applies to non-green measured usage after those prerequisites, not to an uncertain or denied reservation.

## 2. Five-layer model

| Layer | Authoritative owner | States / independent attributes | Invariant |
|---|---|---|---|
| Run | Existing `dd_agent_run_control` row and governed SQL functions | `ACTIVE` (current SQL representation: `RUNNING`), `PAUSED`, `CIRCUIT_BROKEN`, `COMPLETED` | A late receipt, policy retirement, or replay cannot silently reopen or overwrite a terminal run. |
| Reservation | SQL reservation/ledger functions and reservation receipt keyed by run + reservation ID | `RESERVED`, `SETTLED`, `RELEASED`, `RECONCILIATION_REQUIRED` | Reservation identity represents financial exposure; it is not permission to invoke a provider. |
| Dispatch | Assigned-worker bridge plus an atomic, durable single-use dispatch claim | `UNCLAIMED`, `CLAIMED`, `SKIPPED` | Only the successful atomic claimant may invoke the provider for that reservation/attempt. |
| Inference attempt | Existing worker bridge/provider adapter | `IN_FLIGHT`, `COMPLETED`, `FAILED`, `INTERRUPTED`, `UNKNOWN` | A timeout, null, malformed response, or transport exception never proves zero usage or that dispatch did not occur. |
| Usage receipt | Existing durable usage-receipt store in run-control ledger | `persisted` plus independent `accepted: true/false` and `complete: true/false` | Persistence, acceptance, and measurement completeness are independent facts and must replay without semantic drift. |

### 2.1 Reservation distinction

- `RESERVED` is valid only when dispatch is proven not to have started, or while the reservation is awaiting the single-use dispatch decision and there is no evidence of invocation.
- Once dispatch is claimed, the atomic claim records `inferenceStatus=IN_FLIGHT` and moves the reservation to `RECONCILIATION_REQUIRED` before provider invocation. A timeout, crash, interruption, or ambiguous result therefore leaves the financial commitment locked rather than appearing unstarted.
- `RELEASED` is permitted only with affirmative proof that dispatch did not start and the release operation is authorized, atomic, and idempotent. The inspected migration does not currently expose a dedicated cancellation/release function; do not emulate release by directly editing counters.
- `SETTLED` means the complete financial exposure for the reservation has been reconciled into actual ledger usage and the reservation exposure has been retired. A partial receipt or a persisted-but-incomplete receipt does not, by itself, settle the reservation.
- If some usage is confirmed but required measurements or remaining exposure are unresolved, persist the confirmed facts and keep the unresolved portion in `RECONCILIATION_REQUIRED`. Do not discard known usage to preserve a simpler state.

### 2.2 Receipt dimensions

A valid receipt can be `persisted=true, accepted=false, complete=false`. These fields mean:
- `persisted`: durable record exists for the receipt/attempt idempotency key.
- `accepted`: the usage decision was accepted under the pinned policy and current run budget; it is not a synonym for persistence.
- `complete`: every measurement required by the pinned policy and the execution type has affirmative, valid evidence; it is not a synonym for acceptance.

A replay returns the original persisted, accepted, and complete values. It must not recalculate acceptance from a later policy, current run status, or the fact that the receipt now exists.

## 3. Transition contract

| Layer | Permitted transitions and guards | Persistence and snapshot effects | Replay, concurrency, timeout, and failure output | Hold / reconciliation trigger |
|---|---|---|---|---|
| Run | `ACTIVE/RUNNING → PAUSED`, `CIRCUIT_BROKEN`, or `COMPLETED` only through the authoritative run-control decision. `PAUSED → ACTIVE/RUNNING` is not a generic governor transition; it requires the existing authorized resume path, explicit resume decision, pinned-policy evaluation, and resolution of blocking reservations or an expressly permitted reconciliation posture. `COMPLETED` and `CIRCUIT_BROKEN` are terminal for ordinary execution. | Run stores immutable `runtime_policy_key` and the budget/policy snapshot needed to interpret this run. Completion and enqueue must use that pinned reference, not re-resolve whichever policy is currently active. Late settlement may append ledger/receipt facts but cannot rewrite terminal run state. | Duplicate completion or late usage returns the authoritative current run state and a distinct settlement result. No hidden terminal-state mutation, unexpected exception rollback, or second completion. A committed breaker result remains durable. | In ENFORCE, hold completion for outstanding or uncertain reservation exposure, incomplete required metrics, missing model-free authorization, policy violation, or failed ledger invariant. In SHADOW, a run may complete only with a durable non-green PARTIAL/UNKNOWN resource status and owner-attention reconciliation handoff; it must never be reported green, and later settlement must remain possible without reopening the terminal run. |
| Reservation | `UNCLAIMED` reservation may be atomically created as `RESERVED`. `RESERVED → SETTLED` only after complete exposure reconciliation. `RESERVED → RELEASED` only when dispatch is affirmatively proven not started and authorized release exists. `RESERVED → RECONCILIATION_REQUIRED` when dispatch may have started or outcome is uncertain. `RECONCILIATION_REQUIRED → SETTLED` only after confirmed usage and all required exposure are reconciled. | Key by reservation ID + run ID + attempt/dispatch identity; bind pinned policy key and budget snapshot. Preserve cost precision accepted by validation and receipt payloads; reject unsupported precision before reserving rather than silently rounding. Maintain separate estimated, reserved, actual, and unresolved exposure. | Identical key + identical payload returns existing reservation state without adding counters. Same key with changed payload is rejected without mutating original. Concurrent reserve/settle operations serialize on authoritative row/unique key. Replay returns stored state, not a newly inferred state. | Any possible provider invocation without complete settlement; mismatch between reservation and ledger counters; ambiguous timeout; partial actual usage with unresolved exposure. |
| Dispatch | `UNCLAIMED → CLAIMED` is one atomic compare-and-set/unique insert for the reservation/attempt. Any replay or concurrent loser observes the existing claim and becomes `SKIPPED`; it must not call the provider. | Durable claim key is scoped to run + reservation + attempt and references the pinned policy snapshot. Claim is persisted before provider invocation. Claim identity and outcome must be available to recovery/reconciliation. | Only the successful claimant may invoke. A timeout after claim is not permission to claim again. Replayed callers receive the existing claim outcome; they reconcile or skip. A claim with uncertain provider start remains auditable and blocks blind retry. | Existing reservation without an exclusive dispatch decision; duplicate or uncertain provider invocation; claim persistence failure. |
| Inference attempt | `IN_FLIGHT → COMPLETED`, `FAILED`, `INTERRUPTED`, or `UNKNOWN`. A failure before dispatch can be proven not started; after claim, exception/timeout defaults to `UNKNOWN` unless provider evidence proves otherwise. Null/malformed response is normalized into an explicit outcome before any code path can throw while reading usage. | Store attempt identity, dispatch claim reference, provider/model metadata when known, raw/normalized usage evidence, and pinned policy ceiling context. Do not synthesize zero for missing metrics. | Null response, partial payload, malformed usage, timeout, or transport exception returns an explicit unknown/partial outcome and attempts durable receipt recording. Receipt persistence failure is separately surfaced; no automatic inference retry. | Attempt is `IN_FLIGHT`, `INTERRUPTED`, or `UNKNOWN`; provider may have incurred usage; usage persistence cannot be confirmed. |
| Usage receipt | Write once per receipt/attempt key. Persisted receipt carries independent accepted and complete booleans. Receipt correction/reconciliation is a separately auditable, idempotent update; replay cannot flip a prior decision. | Store reservation/run/attempt IDs, pinned policy key and budget snapshot, actual metrics, measurement provenance, cost at supported precision, persistence timestamp, acceptance decision/reason, completeness and missing/invalid metric list. A recorded receipt does not itself change a terminal run. | Identical replay returns the same persisted/accepted/complete decision and does not increment counters. Conflicting replay payload is rejected or sent to explicit reconciliation; it never returns accepted merely because status is `RECORDED`. Settlement of already-incurred usage remains possible after circuit break or policy retirement, without reopening the run. | Required metric missing/invalid; model-free path not affirmatively authorized; receipt not durable; accepted decision cannot be reconstructed; counter/receipt mismatch. |

## 4. Cross-layer rules and boundary decisions

1. **No generic resume transition.** The governor must not turn `PAUSED` into `ACTIVE/RUNNING` just because a policy is now active or a late receipt arrived. Resume is a distinct authorized run-control decision. It must honor the run's pinned policy reference; changing the active policy does not rewrite an in-flight run's policy.
2. **No terminal-state mutation on settlement.** A settlement transaction may durably update reservation/receipt/ledger facts after `CIRCUIT_BROKEN`, `COMPLETED`, or policy retirement. It must not set the run back to `PAUSED` or `RUNNING`, and must not erase the terminal decision. If settlement cannot safely update the terminal run row, use a separate append-only reconciliation record keyed to the existing run/reservation; do not create a parallel authority.
3. **Settlement is not receipt persistence.** A receipt can be persisted but incomplete and/or rejected. Reservation state remains `RECONCILIATION_REQUIRED` until all financial exposure is reconciled. Confirmed usage must not be lost while unresolved exposure remains locked.
4. **Estimate is not actual budget.** On complete measured settlement, replace the reservation estimate with actual usage, then compare aggregate actual + outstanding reserved exposure against the pinned run budget. Exceeding an individual estimate does not alone trip the circuit if the aggregate run budget remains within limits.
5. **Missing is not zero.** Token lower bounds may establish an overrun even when another token component is missing. Otherwise missing required measurements remain incomplete/unknown. Tool-call and retry counts must distinguish measured zero from omitted values.
6. **Model-free completion requires affirmative evidence.** Zero model calls and zero reservations are not sufficient by themselves. Completion needs an explicit authorized model-free execution classification and proof that no model dispatch occurred.
7. **Policy snapshot is immutable for the run.** A before-insert database trigger captures the full `dd_agent_runtime_policy` row into `dd_agent_run_control.runtime_policy_snapshot`; the run's policy key and snapshot cannot be changed later. Reservation, dispatch, settlement, completion, and enqueue use that snapshot. Current `is_active` gates new reservations/dispatch only; policy edits or retirement cannot change existing run ceilings or prevent settlement. New runs capture the current policy row.
8. **Cost precision is end-to-end.** The reservation input, persisted numeric columns, JSON receipt, counters, and acceptance comparison must share a documented precision. If the chosen database precision is `numeric(12,6)`, reject more precise input before reservation or preserve precision consistently; never silently truncate a cost that can change an acceptance decision.
9. **Atomic dispatch and ledger writes are distinct.** A run-row lock that serializes reservation creation does not serialize the later provider invocation. Dispatch requires its own durable single-use claim.
10. **No production adapter is implied.** The inspected branch documents no demonstrated non-test caller of `executeAssignedStep` and no production provider adapter proven to supply trusted normalized usage. The bridge remains an integration seam until actual call sites and provider adapters are evidenced.

## 5. Source-backed observations at inspected head

- The usage SQL resolves an active pinned policy before checking whether a receipt is already `RECORDED`; if the policy is inactive, it writes `PAUSED` and `UNKNOWN`. This can overwrite a terminal run before replay handling. Required correction: resolve the stored receipt/replay first; policy unavailability may hold only a nonterminal run and must not block settlement of already-incurred usage against its stored snapshot.
- The usage SQL currently returns `accepted=true` for a `RECORDED` receipt replay without preserving the original accepted decision. Required correction: persist and replay the decision separately.
- The usage SQL permits recording only while run status is `RUNNING` or `PAUSED`; after an actual overrun it sets `CIRCUIT_BROKEN`. Required correction: provide a settlement path for already-incurred usage after breaker/terminalization that does not authorize new work or mutate terminal run state.
- Incomplete or uncertain usage must create an idempotent P1 handoff in the existing `dd_owner_attention_queue`, keyed by run + reservation, so a human reconciliation owner can resolve the durable reservation without blind provider retry.
- The completion SQL uses `coalesce(p_tool_calls_used,0)` and `coalesce(p_retries_used,0)`; omitted metrics can therefore be treated as measured zero. Required correction: distinguish omitted from explicit zero under ENFORCE.
- The completion SQL has a zero-model-call/zero-reservation shortcut to `WITHIN_LIMITS`; this needs explicit model-free authorization evidence.
- The completion SQL re-resolves active policy rather than consistently using the run's stored `runtime_policy_key`; completion and enqueue must use the pinned run policy.
- The migration stores cost in `numeric(12,6)`; reserve input accepts general `numeric`. Precision must be aligned or excess precision rejected before reservation.
- The bridge reserves before calling `routeModel`, but the reservation adapter can return an existing authorized reservation; no exclusive dispatch claim is shown before provider invocation. Reservation replay is not a dispatch lock.
- The bridge's inference exception path treats usage as unknown and attempts receipt persistence, but dispatch claim ownership and provider-start uncertainty must be tied to the durable reservation/attempt lifecycle.
- The bridge must evaluate/persist available usage before rejecting malformed model proposals and return the same resource receipt on completion and delivery failures.
- The governance document currently describes task-level cost overrides and some SHADOW hold behavior imprecisely; it must state that runtime policy supplies the authoritative cost ceiling and distinguish non-green SHADOW receipts from holds on inference exceptions.
- Existing SQL tests contain nullable comparisons that can fail to assert required JSON fields when the extracted value is NULL. Use null-safe assertions such as `IS DISTINCT FROM`.

These observations are source findings, not proof of a Production execution path. This contract does not claim that a real provider adapter or non-test caller has been found.

## 6. Remediation mapping: all 19 inline findings + 5 advisory findings

The 24 entries below are tracked once each. Where an advisory finding overlaps an inline defect, the advisory item retains its broader integration scope and cross-references the inline item rather than duplicating the defect.

| ID | Review source / finding | Primary lifecycle row(s) | Required remediation and proof |
|---|---|---|---|
| I-01 | Inline — cost ceiling documentation | Run + Usage receipt | Correct docs to identify pinned runtime policy `cost_budget_usd` as authoritative; test/document rejected task override behavior. |
| I-02 | Inline — estimate vs run budget | Reservation + Usage receipt | Document and test estimate replacement with actual usage and aggregate run-budget comparison; a per-call estimate overrun alone is not a circuit break. |
| I-03 | Inline — SHADOW hold semantics | Run + Usage receipt | Document non-green SHADOW receipts separately from inference exceptions, which hold in either mode; test worker continuation/hold outcomes. |
| I-04 | Inline — exclusive dispatch decision | Dispatch + Reservation | Add atomic single-use dispatch claim; concurrent/replayed caller must not invoke provider twice. |
| I-05 | Inline — null model response before usage read | Inference attempt + Usage receipt | Normalize null/malformed proposal safely; persist explicit unknown/partial usage receipt before returning hold/rejection. |
| I-06 | Inline — reservation key on settlement exception | Reservation + Usage receipt + Run | Return reservation identity and measured/persistence status on settlement failure; retain hold and never release uncertain exposure. |
| I-07 | Inline — lower-bound token overrun | Usage receipt | Evaluate sum of valid known token measurements as a lower bound; report proven overrun even if another token field is missing; otherwise remain incomplete. |
| I-08 | Inline — unknown measurement completeness | Usage receipt | A named policy with no usable configured measurement remains incomplete/unknown; test no-ceiling and partial-ceiling policies. |
| I-09 | Inline — cost precision | Reservation + Usage receipt | Align input/storage/receipt/counter precision or reject unsupported precision before reservation; boundary tests at precision edge. |
| I-10 | Inline — terminal run before policy lookup/replay | Run + Usage receipt | Handle recorded receipt replay and terminal-state preservation before any policy-unavailable mutation; late writes cannot pause/overwrite terminal runs. |
| I-11 | Inline — settlement replay acceptance | Usage receipt | Persist original accepted decision and replay it exactly; no counter increments or accepted=true inference from RECORDED. |
| I-12 | Inline — settlement after circuit break | Reservation + Usage receipt + Run | Allow confirmed incurred usage to settle against pinned snapshot after breaker; preserve terminal run state and prevent new work. |
| I-13 | Inline — required tool/retry measurements | Usage receipt + Run | Distinguish omitted tool/retry metrics from measured zero; ENFORCE completion holds when required evidence is missing. |
| I-14 | Inline — policy pinning in completion/enqueue | Run + Reservation + Usage receipt | Completion and enqueue use run's stored policy snapshot; policy switch cannot weaken an in-flight run's gate. |
| I-15 | Inline — denied reservation cannot become green | Run + Dispatch + Usage receipt | Require affirmative model-free authorization before zero-counter exemption; denied/missing-estimate run cannot become green. |
| I-16 | Inline — null-safe SQL assertions | Verification for all five layers | Replace nullable comparisons with null-safe assertions; prove required JSON fields fail tests when absent. |
| I-17 | Inline — isolate missing reservation adapter test | Dispatch + Reservation + bridge test | Separate reservation-adapter-missing and usage-recorder-missing cases; each test must supply the other adapter and prove its own guard. |
| I-18 | Supplemental inline — evaluate usage before rejecting malformed proposal | Inference attempt + Usage receipt | Persist and evaluate available provider usage before rejecting a proposal with missing worker/step fields; proven overruns retain the resource hold and receipt. |
| I-19 | Supplemental inline — preserve receipt on completion/delivery failure | Usage receipt + Run | Every post-evaluation completion, execution, and delivery failure/hold returns the computed resource receipt so callers can reconcile measured usage and persistence state. |
| A-01 | Advisory — reservation replay vs provider duplicate dispatch | Reservation + Dispatch + Inference | Prove provider invocation is guarded by a durable single-use claim; replay reconciles existing claim, never re-dispatches. Cross-reference I-04, I-17, and I-18. |
| A-02 | Advisory — interrupted inference reconciliation owner | Reservation + Dispatch + Inference + Usage receipt | Write an idempotent P1 handoff to the existing `dd_owner_attention_queue`, keyed by run + reservation, for incomplete/uncertain usage. Preserve the reservation and prevent blind retry; SHADOW may complete only with non-green PARTIAL/UNKNOWN status and a late-settlement path; ENFORCE blocks completion until exposure is reconciled. |
| A-03 | Advisory — late usage after policy retirement | Run + Reservation + Usage receipt | Permit settlement against pinned stored snapshot; policy retirement cannot mutate terminal run state. Cross-reference I-10, I-12, I-14. |
| A-04 | Advisory — privileged SQL zero-counter bypass | Run + Dispatch + Usage receipt | Enforce model-free authorization and evidence at authoritative SQL boundary, not only in bridge; test privileged function path. Cross-reference I-13 and I-15. |
| A-05 | Advisory — legacy completion breaker contract | Run | Document and test durable `CIRCUIT_BROKEN` return semantics versus former raise/rollback behavior; callers must inspect returned authorization/status rather than rely only on exceptions. |

## 7. Implementation dependency order and acceptance gates

Implementation follows the lifecycle dependencies, not file order:

1. **Track 1 — Dispatch and reservation lifecycle:** I-04, I-17, A-01, A-02. Establish atomic dispatch claim, reservation lifecycle, interruption/reconciliation ownership, and no duplicate provider invocation.
2. **Track 2 — Immutable policy and terminal states:** I-10, I-14, A-03, A-05. Pin policy snapshots; preserve terminal states; define durable breaker return contract and safe late settlement.
3. **Track 3 — Fail-closed completion evidence:** I-13, I-15, A-04. Remove missing-to-zero defaults and require affirmative model-free proof at SQL boundary.
4. **Track 4 — Settlement correctness:** I-09, I-11, I-12. Preserve cost precision, replay accepted decision, and settle already-incurred usage after breaker without reopening the run.
5. **Track 5 — Bridge failure handling:** I-05, I-06, I-18, I-19. Normalize null/partial/unknown inference outcomes, evaluate usage before proposal rejection, and preserve reservation/receipt metadata through every execution, completion, and delivery failure result.
6. **Track 6 — Measurement, documentation, and test contract:** I-01, I-02, I-03, I-07, I-08, I-16. Correct evaluator semantics, documentation, and null-safe regression assertions.

### Acceptance evidence for a future implementation revision

- Node CI and focused bridge/unit tests at the exact new commit.
- Migration ledger preflight.
- Four-candidate isolated Supabase replay; never Tester or Production.
- SQL regression under `ON_ERROR_STOP=1`.
- Browser regression for the contained front door.
- Concurrency/replay tests for dispatch and settlement, including two simultaneous callers, timeout after claim, late settlement after breaker, policy retirement, and partial receipt.
- Fresh independent review against the exact new commit.
- Source-backed proof of any real provider adapter/caller before claiming live execution integration.

Passing these checks is evidence for that exact revision. It does not itself authorize marking the PR ready, merging, applying remote migrations, deploying, wiring a Production provider, or promoting any policy to `ENFORCE`.

## 8. Authorization and environment boundary

The original contract commit was documentation-only; subsequent remediation commits changed the bridge, evaluator, SQL migration, tests, and governance documentation. The governor migration has now been applied to both Tester and Production with the repository version recorded exactly. No policy rows, credentials, or Production provider wiring were changed, and no policy was promoted to ENFORCE. Keep PR #722 draft until the fresh review and exact-head release evidence are complete. Production application deployment and merge remain gated on those checks.


### SHADOW completion handoff detail
A non-green SHADOW completion with unsettled reservations writes one idempotent run-level P1 handoff to the existing `dd_owner_attention_queue` (`source_record_id = run_id || ':run-completion'`). This supplements per-reservation reconciliation items and remains separate from the terminal run state.
