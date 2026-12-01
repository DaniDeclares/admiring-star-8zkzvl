/**
 * One governed DANI assignment step. Integration seam, not a new orchestrator.
 * The existing task authority owns claims, records, retries and state.
 * The LLM proposes; verified capabilities and current approvals decide.
 */
import { evaluateResourceUsage, routeExecutionTask } from './aiExecutionGovernor.js';
const hasText = x => typeof x === 'string' && x.trim().length > 0;
const held = reason => ({state:'HELD',reason});
export async function executeAssignedStep(input, adapters) {
  if (!hasText(input?.assignmentId) || !hasText(input?.authorityRef)) return held('INVALID_ASSIGNMENT');
  const required=['recover','recoverContext','routeModel','listVerifiedWorkers','claim','execute','verify','complete','deliver','fail'];
  if (!required.every(k=>typeof adapters?.[k]==='function')) return held('ADAPTER_NOT_CONNECTED');
  const current=await adapters.recover({assignmentId:input.assignmentId,authorityRef:input.authorityRef});
  if (!current || current.assignmentId!==input.assignmentId || current.authorityRef!==input.authorityRef) return held('CURRENT_AUTHORITY_UNVERIFIED');
  if (current.status==='GREEN') return {state:'GREEN',receiptRef:current.receiptRef||null};
  if (current.status!=='READY' || current.approved!==true) return held('NOT_AUTHORIZED');
  if (current.scope?.personalData===true && current.scope?.businessDomain===true) return held('DATA_BOUNDARY_REQUIRES_REVIEW');
  const route=routeExecutionTask(current.routingFacts||{});
  if (route.ownerApprovalRequired || route.independentReviewRequired) return held('GOVERNED_REVIEW_REQUIRED');
  // Never send task context to an external inference provider by implication.
  if (current.modelInferenceApproved!==true || current.modelContextSanitized!==true || !hasText(current.modelApprovalRef)) return held('MODEL_INFERENCE_NOT_AUTHORIZED');
  if (route.resourceGovernance?.policyResolved!==true) return held('RESOURCE_POLICY_UNRESOLVED');
  const available=await adapters.listVerifiedWorkers({tier:route.tier,authorityRef:current.authorityRef});
  if (!Array.isArray(available)) return held('NO_VERIFIED_WORKER');
  const workers=available.filter(w=>hasText(w?.id)&&w.verified===true&&w.authorized===true);
  if (!workers.length) return held('NO_AUTHORIZED_WORKER');
  // Fresh task-scoped context from existing authoritative stores. A model-written
  // summary is never sufficient evidence of current state.
  let pickup;
  try {
    pickup=await adapters.recoverContext({assignmentId:current.assignmentId,authorityRef:current.authorityRef,expectedRevision:current.revision,contextRefs:route.contextPolicy.include});
  } catch { return held('CONTEXT_PICKUP_UNAVAILABLE'); }
  if (pickup?.assignmentId!==current.assignmentId || pickup?.authorityRef!==current.authorityRef ||
      pickup?.sourceRevision!==current.revision || pickup?.currentVerified!==true || pickup?.contextSanitized!==true ||
      pickup?.contradictionUnresolved===true || !Array.isArray(pickup?.evidenceRefs) || pickup.evidenceRefs.length===0 ||
      !pickup.evidenceRefs.every(hasText)) return held('CONTEXT_PICKUP_UNVERIFIED');

  const resourceMode=route.resourceGovernance.mode;
  const runtimeRunId=current.runtimeRunId;
  const reservationKey=current.resourceReservationKey;
  const hasResourceContext=hasText(runtimeRunId)&&hasText(reservationKey);
  // A configured reservation adapter opts this execution into governed resource
  // accounting. Missing run identity must never silently bypass reservation/claim.
  if (typeof adapters.reserveResources==='function' && !hasResourceContext) {
    return held('RESOURCE_RESERVATION_CONTEXT_UNAVAILABLE');
  }
  if (resourceMode==='ENFORCE' && (!hasResourceContext ||
      typeof adapters.reserveResources!=='function' || typeof adapters.recordResourceUsage!=='function')) {
    return held('RESOURCE_RESERVATION_UNAVAILABLE');
  }
  if (resourceMode==='ENFORCE' && typeof adapters.claimResourceDispatch!=='function') {
    return held('RESOURCE_DISPATCH_CLAIM_UNAVAILABLE');
  }

  let resourceReservation=null;
  let dispatchClaim=null;
  let executionRoute=route;
  if (hasResourceContext && typeof adapters.reserveResources==='function') {
    // Once a reservation adapter is configured, its reservation and settlement
    // path must be reliable in SHADOW as well as ENFORCE. A lost response may
    // follow a committed reservation, so never infer that dispatch is safe.
    if (typeof adapters.recordResourceUsage!=='function') {
      return {state:'HELD',reason:'RESOURCE_USAGE_RECORDER_UNAVAILABLE',resourceReceipt:{
        persisted:false,accepted:false,complete:false,status:'UNKNOWN',
        persistenceStatus:'NOT_CONFIGURED',reservationKey,durableReceipt:null,
      }};
    }
    try {
      resourceReservation=await adapters.reserveResources({
        runId:runtimeRunId,
        reservationKey,
        policyKey:route.resourceGovernance.policyKey,
        estimatedInputTokens:route.resourceGovernance.requested.inputTokens,
        estimatedOutputTokens:route.resourceGovernance.requested.outputTokens,
        estimatedCostUsd:route.resourceGovernance.requested.costUsd,
      });
    } catch {
      return {state:'HELD',reason:'RESOURCE_RESERVATION_UNCONFIRMED',resourceReceipt:{
        persisted:false,accepted:false,complete:false,status:'UNKNOWN',
        persistenceStatus:'UNCONFIRMED',reservationKey,durableReceipt:null,
      }};
    }
    if (resourceReservation?.authorized!==true) {
      const reason=resourceReservation?.status==='INVALID'
        ? 'RESOURCE_RESERVATION_INVALID'
        : resourceReservation?.alreadyExists===true
          ? 'RESOURCE_RESERVATION_REPLAY_NOT_DISPATCHABLE'
          : 'RESOURCE_RESERVATION_DENIED';
      return {state:'HELD',reason,resourceReservation,resourceReceipt:{
        persisted:resourceReservation?.persisted===true,
        accepted:false,complete:false,status:resourceReservation?.status||'UNKNOWN',
        persistenceStatus:resourceReservation?.persisted===true?'PERSISTED_UNVERIFIED':'UNCONFIRMED',
        reservationKey,durableReceipt:resourceReservation,
      }};
    }
    if (resourceReservation?.authorized===true) {
      if (typeof adapters.claimResourceDispatch!=='function') {
        return {state:'HELD',reason:'RESOURCE_DISPATCH_CLAIM_UNAVAILABLE',resourceReservation};
      }
      try {
        dispatchClaim=await adapters.claimResourceDispatch({
          runId:runtimeRunId,
          reservationKey,
          policyKey:route.resourceGovernance.policyKey,
          reservation:resourceReservation,
        });
      } catch {
        return {state:'HELD',reason:'RESOURCE_DISPATCH_CLAIM_UNCONFIRMED',resourceReservation};
      }
      if (dispatchClaim?.claimed!==true || !hasText(dispatchClaim.claimRef)) {
        return {
          state:'HELD',
          reason:dispatchClaim?.reason||'RESOURCE_DISPATCH_ALREADY_CLAIMED',
          resourceReservation,
          dispatchClaim,
        };
      }
      executionRoute={
        ...route,
        resourceGovernance:{
          ...route.resourceGovernance,
          preInferenceCapEnforced:resourceMode==='ENFORCE',
          preInferenceReservationRecorded:true,
          dispatchClaimed:true,
        },
      };
    }
  }

  // In ENFORCE mode, the existing run-control reservation must be confirmed before
  // this inference call. The bridge itself never fabricates a reservation.
  let proposal;
  try {
    proposal=await adapters.routeModel({
      assignmentId:current.assignmentId,objective:current.objective,tier:route.tier,
      context:pickup.sanitizedContext||null,contextEvidenceRefs:pickup.evidenceRefs,
      modelApprovalRef:current.modelApprovalRef,workerIds:workers.map(w=>w.id),
      resourceGovernance:executionRoute.resourceGovernance,
      resourceReservation,
    });
  } catch {
    // A rejected/timed-out adapter call does not prove inference never started.
    // Preserve the reservation and record UNKNOWN usage; never release or retry
    // a potentially billable call based only on a transport exception.
    const unknownResourceReceipt=evaluateResourceUsage({route:executionRoute,usage:{}});
    let durableResourceReceipt=null;
    let persistenceStatus='NOT_CONFIGURED';
    if (resourceReservation?.authorized===true && typeof adapters.recordResourceUsage==='function') {
      try {
        durableResourceReceipt=await adapters.recordResourceUsage({
          runId:runtimeRunId,
          reservationKey,
          usage:{},
          reservation:resourceReservation,
          outcome:'INFERENCE_OUTCOME_UNKNOWN',
        });
        persistenceStatus=durableResourceReceipt?.persisted===true
          ? (durableResourceReceipt?.accepted===true?'CONFIRMED':'PERSISTED_UNVERIFIED')
          : 'UNCONFIRMED';
      } catch {
        persistenceStatus='UNCONFIRMED';
      }
    }
    return {
      state:'HELD',
      reason:persistenceStatus==='UNCONFIRMED'?'RESOURCE_USAGE_RECEIPT_UNCONFIRMED':'MODEL_INFERENCE_OUTCOME_UNKNOWN',
      resourceReceipt:{
        ...unknownResourceReceipt,
        persistenceStatus,
        dispatchClaimRef:dispatchClaim?.claimRef||null,
        reservationKey:hasResourceContext?reservationKey:null,
        durableReceipt:durableResourceReceipt,
      },
      resourceReservation,
    };
  }
  // Normalize provider usage and persist it through the existing run-control adapter
  // before claim/action. Missing metrics remain unknown; no automatic retry occurs.
  const measuredResourceReceipt=evaluateResourceUsage({route:executionRoute,usage:proposal?.usage||{}});
  let durableResourceReceipt=null;
  let persistenceStatus=resourceReservation?.authorized===true?'RESERVATION_ONLY':resourceReservation?'REJECTED':'NOT_CONFIGURED';
  if (resourceReservation?.authorized===true && typeof adapters.recordResourceUsage==='function') {
    try {
      durableResourceReceipt=await adapters.recordResourceUsage({
        runId:runtimeRunId,
        reservationKey,
        usage:proposal?.usage||{},
        reservation:resourceReservation,
      });
      persistenceStatus=durableResourceReceipt?.persisted===true
          ? (durableResourceReceipt?.accepted===true?'CONFIRMED':'PERSISTED_UNVERIFIED')
          : 'UNCONFIRMED';
    } catch {
      persistenceStatus='UNCONFIRMED';
    }
    // SHADOW records are observational, but once a recorder is configured the
    // bridge must not claim or execute work without a confirmed durable receipt.
    if (durableResourceReceipt?.persisted!==true) {
      return {
        state:'HELD',
        reason:'RESOURCE_USAGE_RECEIPT_UNCONFIRMED',
        resourceReceipt:{
          ...measuredResourceReceipt,
          persistenceStatus:'UNCONFIRMED',
          dispatchClaimRef:dispatchClaim?.claimRef||null,
          reservationKey:hasResourceContext?reservationKey:null,
          durableReceipt:durableResourceReceipt,
        },
      };
    }
    if (resourceMode==='ENFORCE' && durableResourceReceipt?.accepted!==true) {
      return {
        state:'HELD',
        reason:durableResourceReceipt?.status==='EXCEEDED'?'RESOURCE_LIMIT_EXCEEDED':'RESOURCE_USAGE_UNVERIFIED',
        resourceReceipt:{
          ...measuredResourceReceipt,
          persistenceStatus,
          dispatchClaimRef:dispatchClaim?.claimRef||null,
          reservationKey:hasResourceContext?reservationKey:null,
          durableReceipt:durableResourceReceipt,
        },
      };
    }
    if (resourceMode==='ENFORCE' && (durableResourceReceipt?.persisted!==true || durableResourceReceipt?.accepted!==true)) {
      return {
        state:'HELD',
        reason:durableResourceReceipt?.status==='EXCEEDED'
          ? 'RESOURCE_LIMIT_EXCEEDED'
          : durableResourceReceipt?.persisted===true
            ? 'RESOURCE_USAGE_UNVERIFIED'
            : 'RESOURCE_USAGE_RECEIPT_UNCONFIRMED',
        resourceReceipt:{
          ...measuredResourceReceipt,
          persistenceStatus,
          dispatchClaimRef:dispatchClaim?.claimRef||null,
          reservationKey:hasResourceContext?reservationKey:null,
          durableReceipt:durableResourceReceipt,
        },
      };
    }
  }

  const resourceReceipt={
    ...measuredResourceReceipt,
    persistenceStatus,
    dispatchClaimRef:dispatchClaim?.claimRef||null,
    reservationKey:hasResourceContext?reservationKey:null,
    durableReceipt:durableResourceReceipt,
  };
  if (resourceMode==='ENFORCE' && resourceReceipt.status!=='WITHIN_LIMITS') {
    return {state:'HELD',reason:resourceReceipt.status==='EXCEEDED'?'RESOURCE_LIMIT_EXCEEDED':'RESOURCE_USAGE_UNVERIFIED',resourceReceipt};
  }
  const heldWithResource = reason => ({...held(reason),resourceReceipt});
  if (!hasText(proposal?.workerId)||!hasText(proposal?.step)) return heldWithResource('MODEL_PROPOSAL_INVALID');

  const allowedSteps=current.scope?.allowedSteps;
  if (!Array.isArray(allowedSteps)||!allowedSteps.includes(proposal.step)) return heldWithResource('STEP_NOT_IN_APPROVED_SCOPE');
  if (!workers.some(w=>w.id===proposal.workerId)) return heldWithResource('UNAUTHORIZED_WORKER');
  if (proposal.actions?.length || proposal.changeAuthority || proposal.allowNetwork===true) return heldWithResource('MODEL_PROPOSED_AUTHORITY_CHANGE');
  const claim=await adapters.claim({assignmentId:current.assignmentId,authorityRef:current.authorityRef,expectedRevision:current.revision,workerId:proposal.workerId,step:proposal.step,contextEvidenceRefs:pickup.evidenceRefs});
  if (claim?.claimed!==true||!hasText(claim.claimRef)) return heldWithResource('CLAIM_DENIED');
  let proof;
  try {
    const result=await adapters.execute({claimRef:claim.claimRef,workerId:proposal.workerId,step:proposal.step,scope:current.scope});
    proof=await adapters.verify({claimRef:claim.claimRef,result,expectedOutcome:current.expectedOutcome});
  } catch {
    // The worker may already have performed the action. Never auto-retry.
    try { await adapters.fail({claimRef:claim.claimRef,code:'EXECUTION_INTERRUPTED'}); }
    catch { return {state:'HELD',claimRef:claim.claimRef,reason:'FAILURE_RECORD_UNCONFIRMED',resourceReceipt}; }
    return {state:'FAILED',claimRef:claim.claimRef,reason:'EXECUTION_INTERRUPTED',resourceReceipt};
  }
  if (proof?.passed!==true||!hasText(proof.evidenceRef)) {
    try { await adapters.fail({claimRef:claim.claimRef,code:'VERIFICATION_FAILED'}); }
    catch { return {state:'HELD',claimRef:claim.claimRef,reason:'FAILURE_RECORD_UNCONFIRMED',resourceReceipt}; }
    return {state:'FAILED',claimRef:claim.claimRef,reason:'VERIFICATION_FAILED',resourceReceipt};
  }
  let receipt;
  try { receipt=await adapters.complete({claimRef:claim.claimRef,evidenceRef:proof.evidenceRef,outcome:proof.outcome,resourceReceipt,resourceReservation}); }
  catch { return {state:'HELD',claimRef:claim.claimRef,reason:'COMPLETION_UNCONFIRMED',resourceReceipt}; }
  if (!hasText(receipt?.receiptRef)) return {state:'HELD',claimRef:claim.claimRef,reason:'COMPLETION_UNCONFIRMED',resourceReceipt};
  let delivered;
  try {
    delivered=await adapters.deliver({assignmentId:current.assignmentId,authorityRef:current.authorityRef,claimRef:claim.claimRef,receiptRef:receipt.receiptRef,evidenceRef:proof.evidenceRef,resourceReceipt,resourceReservation});
  } catch { return {state:'HELD',claimRef:claim.claimRef,receiptRef:receipt.receiptRef,reason:'OWNER_RESULT_NOT_RETRIEVABLE',resourceReceipt}; }
  if (delivered?.ownerRetrievable!==true || !hasText(delivered?.deliveryRef)) return {state:'HELD',claimRef:claim.claimRef,receiptRef:receipt.receiptRef,reason:'OWNER_RESULT_NOT_RETRIEVABLE',resourceReceipt};
  return {state:'VERIFIED',claimRef:claim.claimRef,evidenceRef:proof.evidenceRef,receiptRef:receipt.receiptRef,deliveryRef:delivered.deliveryRef,resourceReceipt,resourceReservation};
}
