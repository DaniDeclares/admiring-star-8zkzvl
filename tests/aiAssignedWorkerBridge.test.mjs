import test from 'node:test';
import assert from 'node:assert/strict';
import {executeAssignedStep} from '../src/lib/aiAssignedWorkerBridge.js';

const input={assignmentId:'task-1',authorityRef:'ASANA:task-1'};
const runtimePolicy={
  policy_key:'test-runtime-policy',resource_governance_mode:'SHADOW',
  max_agent_turns:4,max_model_calls:1,max_tool_calls:8,max_retries:2,
  max_elapsed_seconds:60,token_budget:8000,cost_budget_usd:0.05,
};
const setup=(override={},policyOverrides={})=>{
  const calls=[];
  const adapters={
    recover:async()=>({...input,status:'READY',approved:true,revision:'r1',
      runtimeRunId:'runtime-run-1',resourceReservationKey:'model-call-1',
      objective:'Verify an existing product',expectedOutcome:'usable file',modelInferenceApproved:true,modelContextSanitized:true,modelApprovalRef:'approved-fixture',
      scope:{businessDomain:true,allowedSteps:['Inspect existing file']},
      routingFacts:{authorityResolved:true,scopeBounded:true,kind:'FORMAT',runtimePolicy:{...runtimePolicy,...policyOverrides}}}),
    recoverContext:async()=>({assignmentId:input.assignmentId,authorityRef:input.authorityRef,
      sourceRevision:'r1',currentVerified:true,contextSanitized:true,contradictionUnresolved:false,
      evidenceRefs:['ASANA:task-1:revision-r1'],sanitizedContext:'Already-approved synthetic scope'}),
    routeModel:async()=>({workerId:'file-qa',step:'Inspect existing file'}),
    listVerifiedWorkers:async()=>[{id:'file-qa',verified:true,authorized:true}],
    claimResourceDispatch:async()=>({claimed:true,claimRef:'dispatch-1'}),
    claim:async()=>{calls.push('claim');return {claimed:true,claimRef:'claim-1'}},
    execute:async()=>{calls.push('execute');return {path:'candidate.pdf'}},
    verify:async()=>{calls.push('verify');return {passed:true,evidenceRef:'evidence-1',outcome:'usable file'}},
    complete:async()=>{calls.push('complete');return {receiptRef:'receipt-1'}},
    deliver:async()=>{calls.push('deliver');return {deliveryRef:'owner-result-1',ownerRetrievable:true}},
    fail:async()=>{calls.push('fail')},...override};
  return {adapters,calls};
};

test('SHADOW blocks model dispatch when configured reservation identity is incomplete',async()=>{
  for (const missingField of ['runtimeRunId','resourceReservationKey']) {
    let modelCalls=0;
    const events=[];
    const h=setup({
      reserveResources:async()=>{events.push('reserve');return {authorized:true,status:'RESERVED'};},
      claimResourceDispatch:async()=>{events.push('dispatchClaim');return {claimed:true,claimRef:'dispatch-1'};},
      recover:async()=>{
        const current={...input,status:'READY',approved:true,revision:'r1',
          runtimeRunId:'runtime-run-1',resourceReservationKey:'model-call-1',
          objective:'Verify an existing product',expectedOutcome:'usable file',
          modelInferenceApproved:true,modelContextSanitized:true,modelApprovalRef:'approved-fixture',
          scope:{businessDomain:true,allowedSteps:['Inspect existing file']},
          routingFacts:{authorityResolved:true,scopeBounded:true,kind:'FORMAT',runtimePolicy},
        };
        delete current[missingField];
        return current;
      },
      routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
    });
    const result=await executeAssignedStep(input,h.adapters);
    assert.equal(result.state,'HELD');
    assert.equal(result.reason,'RESOURCE_RESERVATION_CONTEXT_UNAVAILABLE');
    assert.equal(modelCalls,0,missingField);
    assert.deepEqual(events,[]);
    assert.deepEqual(h.calls,[]);
  }
});

test('SHADOW blocks action claim and execution when configured usage receipt is not durable',async()=>{
  for (const recorder of [
    async()=>{throw new Error('receipt store unavailable');},
    async()=>({persisted:false,accepted:false,status:'UNKNOWN'}),
  ]) {
    const events=[];
    const h=setup({
      reserveResources:async()=>{events.push('reserve');return {authorized:true,status:'RESERVED'};},
      routeModel:async()=>{events.push('model');return {
        workerId:'file-qa',step:'Inspect existing file',
        usage:{inputTokens:10,outputTokens:5,modelCalls:1,toolCalls:0,retries:0,wallTimeMs:100,costUsd:0.001},
      };},
      recordResourceUsage:async(args)=>{events.push('record');return recorder(args);},
      claim:async()=>{events.push('claim');return {claimed:true,claimRef:'claim-1'};},
      execute:async()=>{events.push('execute');return {path:'candidate.pdf'};},
    });
    const result=await executeAssignedStep(input,h.adapters);
    assert.equal(result.state,'HELD');
    assert.equal(result.reason,'RESOURCE_USAGE_RECEIPT_UNCONFIRMED');
    assert.equal(result.resourceReceipt.persistenceStatus,'UNCONFIRMED');
    assert.deepEqual(events,['reserve','model','record']);
    assert.deepEqual(h.calls,[]);
  }
});

test('one bounded claim executes and produces durable evidence',async()=>{
  const {adapters,calls}=setup();
  const r=await executeAssignedStep(input,adapters);
  assert.equal(r.state,'VERIFIED');
  assert.equal(r.claimRef,'claim-1');
  assert.equal(r.evidenceRef,'evidence-1');
  assert.equal(r.receiptRef,'receipt-1');
  assert.equal(r.deliveryRef,'owner-result-1');
  assert.equal(r.resourceReceipt.status,'UNKNOWN');
  assert.deepEqual(calls,['claim','execute','verify','complete','deliver']);
});
test('owner approval is necessary; LLM cannot choose unauthorized workers',async()=>{
  let h=setup({recover:async()=>({...input,status:'READY',approved:false})});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'NOT_AUTHORIZED');
  assert.deepEqual(h.calls,[]);
  h=setup({routeModel:async()=>({workerId:'unverified',step:'Inspect existing file'})});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'UNAUTHORIZED_WORKER');
  assert.deepEqual(h.calls,[]);
});
test('model proposals cannot change authorization; gated actions are held',async()=>{
  let h=setup({routeModel:async()=>({workerId:'file-qa',step:'Inspect existing file',actions:['OUTBOUND_MESSAGE']})});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'MODEL_PROPOSED_AUTHORITY_CHANGE');
  assert.deepEqual(h.calls,[]);
  h=setup({recover:async()=>({...input,status:'READY',approved:true,routingFacts:{actions:['PRODUCTION_MUTATION']}})});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'GOVERNED_REVIEW_REQUIRED');
  assert.deepEqual(h.calls,[]);
});
test('fresh context pickup fails closed before any model call',async()=>{
  let modelCalls=0;
  const h=setup({recoverContext:async()=>({
    assignmentId:input.assignmentId,authorityRef:input.authorityRef,
    sourceRevision:'stale',currentVerified:true,evidenceRefs:['stale-record']
  }),routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'}}});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'CONTEXT_PICKUP_UNVERIFIED');
  assert.equal(modelCalls,0);
  assert.deepEqual(h.calls,[]);
});
test('missing authoritative context does not become a guessed model prompt',async()=>{
  let modelCalls=0;
  const h=setup({recoverContext:async()=>{throw new Error('authority unavailable')},
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'}}});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'CONTEXT_PICKUP_UNAVAILABLE');
  assert.equal(modelCalls,0);
  assert.deepEqual(h.calls,[]);
});
test('external inference requires explicit approval and sanitized context',async()=>{
  const h=setup({recover:async()=>({...input,status:'READY',approved:true,
    scope:{businessDomain:true,allowedSteps:['Inspect existing file']},
    routingFacts:{authorityResolved:true,scopeBounded:true,kind:'FORMAT'},
    modelInferenceApproved:false,modelContextSanitized:false})});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'MODEL_INFERENCE_NOT_AUTHORIZED');
  assert.deepEqual(h.calls,[]);
});
test('model cannot invent unapproved work steps',async()=>{
  const h=setup({routeModel:async()=>({workerId:'file-qa',step:'Publish product'})});
  assert.equal((await executeAssignedStep(input,h.adapters)).reason,'STEP_NOT_IN_APPROVED_SCOPE');
  assert.deepEqual(h.calls,[]);
});
test('verification failure never becomes completion',async()=>{
  const {adapters,calls}=setup({verify:async()=>({passed:false})});
  assert.equal((await executeAssignedStep(input,adapters)).state,'FAILED');
  assert.deepEqual(calls,['claim','execute','fail']);
});
test('completed work without owner retrieval remains held, not verified',async()=>{
  const h=setup({deliver:async()=>({ownerRetrievable:false})});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'OWNER_RESULT_NOT_RETRIEVABLE');
  assert.equal(result.receiptRef,'receipt-1');
});
test('uncertain completion does not call failure or repeat the worker',async()=>{
  const h=setup({complete:async()=>{throw new Error('response lost')}});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'COMPLETION_UNCONFIRMED');
  assert.deepEqual(h.calls,['claim','execute','verify']);
});
test('delivery interruption holds completed receipt without marking it failed',async()=>{
  const h=setup({deliver:async()=>{throw new Error('owner surface unavailable')}});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.reason,'OWNER_RESULT_NOT_RETRIEVABLE');
  assert.equal(result.receiptRef,'receipt-1');
  assert.deepEqual(h.calls,['claim','execute','verify','complete']);
});
test('already completed tasks are not re-executed',async()=>{
  const h=setup({recover:async()=>({...input,status:'GREEN',receiptRef:'existing'})});
  assert.deepEqual(await executeAssignedStep(input,h.adapters),{state:'GREEN',receiptRef:'existing'});
  assert.deepEqual(h.calls,[]);
});

test('enforce mode reserves before inference and holds a measured overrun before claim/action',async()=>{
  const events=[];
  const h=setup({
    reserveResources:async(args)=>{
      events.push('reserve');
      assert.equal(args.runId,'runtime-run-1');
      assert.equal(args.reservationKey,'model-call-1');
      assert.equal(args.policyKey,'test-runtime-policy');
      return {authorized:true,status:'RESERVED',reservationId:'reservation-1'};
    },
    routeModel:async(args)=>{
      events.push('model');
      assert.equal(args.resourceGovernance.mode,'ENFORCE');
      assert.equal(args.resourceGovernance.preInferenceCapEnforced,true);
      return {workerId:'file-qa',step:'Inspect existing file',
        usage:{inputTokens:8001,outputTokens:500,modelCalls:1,toolCalls:1,retries:0,wallTimeMs:12000,costUsd:0.01}};
    },
    recordResourceUsage:async(args)=>{
      events.push('record');
      assert.equal(args.runId,'runtime-run-1');
      assert.equal(args.reservationKey,'model-call-1');
      return {persisted:true,accepted:false,status:'EXCEEDED',reason:'RESOURCE_BUDGET_EXCEEDED'};
    },
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.deepEqual(events,['reserve','model','record']);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_LIMIT_EXCEEDED');
  assert.deepEqual(result.resourceReceipt.exceeded,['totalTokens']);
  assert.deepEqual(h.calls,[]);
});

test('unknown usage remains visible and is carried through existing receipt adapters',async()=>{
  let completedResource=null;
  let deliveredResource=null;
  let modelEnvelope=null;
  const h=setup({
    routeModel:async(args)=>{
      modelEnvelope=args.resourceGovernance;
      return {workerId:'file-qa',step:'Inspect existing file'};
    },
    complete:async({resourceReceipt})=>{
      h.calls.push('complete');
      completedResource=resourceReceipt;
      return {receiptRef:'receipt-unknown-usage'};
    },
    deliver:async({resourceReceipt})=>{
      h.calls.push('deliver');
      deliveredResource=resourceReceipt;
      return {deliveryRef:'owner-result-unknown-usage',ownerRetrievable:true};
    },
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(modelEnvelope.mode,'SHADOW');
  assert.equal(modelEnvelope.policyKey,'test-runtime-policy');
  assert.equal(modelEnvelope.enforcementBoundary,'EXISTING_GOVERNED_AGENT_RUNTIME_RESERVATION_REQUIRED');
  assert.equal(modelEnvelope.preInferenceCapEnforced,false);
  assert.equal(result.state,'VERIFIED');
  assert.equal(result.resourceReceipt.status,'UNKNOWN');
  assert.equal(result.resourceReceipt.measurementComplete,false);
  assert.deepEqual(completedResource,result.resourceReceipt);
  assert.deepEqual(deliveredResource,result.resourceReceipt);
  assert.deepEqual(h.calls,['claim','execute','verify','complete','deliver']);
});

test('enforce mode holds when provider usage is missing instead of treating it as zero',async()=>{
  const events=[];
  const h=setup({
    reserveResources:async()=>{events.push('reserve');return {authorized:true,status:'RESERVED'};},
    routeModel:async()=>{events.push('model');return {workerId:'file-qa',step:'Inspect existing file'};},
    recordResourceUsage:async()=>{events.push('record');return {persisted:true,accepted:false,status:'UNKNOWN'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.deepEqual(events,['reserve','model','record']);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_USAGE_UNVERIFIED');
  assert.equal(result.resourceReceipt.status,'UNKNOWN');
  assert.equal(result.resourceReceipt.measurementComplete,false);
  assert.deepEqual(h.calls,[]);
});

test('enforce mode refuses to call the model without the existing runtime reservation adapter',async()=>{
  let modelCalls=0;
  const h=setup({
    recordResourceUsage:async()=>({persisted:true,accepted:true,status:'WITHIN_LIMITS'}),
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_RESERVATION_UNAVAILABLE');
  assert.equal(modelCalls,0);
  assert.deepEqual(h.calls,[]);
});

test('enforce mode independently refuses a missing usage recorder when reservation exists',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED'}),
    recordResourceUsage:undefined,
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_RESERVATION_UNAVAILABLE');
  assert.equal(modelCalls,0);
  assert.deepEqual(h.calls,[]);
});

test('synthetic file worker produces a retrievable artifact without duplicate execution',async()=>{
  const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createHash}=await import('node:crypto');
  const dir=await mkdtemp(join(tmpdir(),'dani-bridge-'));
  const output=join(dir,'approved-synthetic-output.txt');
  let executionCount=0;
  let completed=null;
  const h=setup({
    recover:async()=>completed?({...input,status:'GREEN',receiptRef:completed}):
      ({...input,status:'READY',approved:true,revision:'r1',
        runtimeRunId:'runtime-run-synthetic',resourceReservationKey:'model-call-synthetic',
        objective:'Produce a synthetic QA artifact',expectedOutcome:'verified output',
        scope:{allowedSteps:['Write synthetic proof']},modelInferenceApproved:true,
        modelContextSanitized:true,modelApprovalRef:'synthetic-approved',
        routingFacts:{authorityResolved:true,scopeBounded:true,kind:'FORMAT',runtimePolicy}}),
    routeModel:async()=>({workerId:'file-qa',step:'Write synthetic proof'}),
    execute:async()=>{executionCount++;await writeFile(output,'DANI governed synthetic test output');
      return {output};},
    verify:async({result})=>{const bytes=await readFile(result.output);
      const hash=createHash('sha256').update(bytes).digest('hex');
      return {passed:bytes.toString()==='DANI governed synthetic test output',
        evidenceRef:'SHA256:'+hash,outcome:'verified output'};},
    complete:async()=>{completed='receipt-synthetic';return {receiptRef:completed};},
    deliver:async()=>({ownerRetrievable:(await readFile(output,'utf8')).startsWith('DANI governed'),
      deliveryRef:output})
  });
  try {
    const first=await executeAssignedStep(input,h.adapters);
    assert.equal(first.state,'VERIFIED',first.reason||JSON.stringify(first));
    assert.ok(first.evidenceRef.startsWith('SHA256:'));
    assert.equal(await readFile(first.deliveryRef,'utf8'),'DANI governed synthetic test output');
    assert.equal((await executeAssignedStep(input,h.adapters)).state,'GREEN');
    assert.equal(executionCount,1);
  } finally { await rm(dir,{recursive:true,force:true}); }
});


test('resource usage is evaluated before invalid proposal rejection and receipt is preserved',async()=>{
  const h=setup({
    routeModel:async()=>({usage:{inputTokens:8001,outputTokens:0},step:null,workerId:null}),
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'MODEL_PROPOSAL_INVALID');
  assert.equal(result.resourceReceipt.status,'EXCEEDED');
  assert.deepEqual(h.calls,[]);
});

test('resource receipt survives completion and delivery failures without retry',async()=>{
  const completion=setup({complete:async()=>{throw new Error('completion unavailable')}});
  const completed=await executeAssignedStep(input,completion.adapters);
  assert.equal(completed.state,'HELD');
  assert.equal(completed.reason,'COMPLETION_UNCONFIRMED');
  assert.equal(completed.resourceReceipt.status,'UNKNOWN');
  assert.deepEqual(completion.calls,['claim','execute','verify']);

  const delivery=setup({deliver:async()=>{throw new Error('delivery unavailable')}});
  const delivered=await executeAssignedStep(input,delivery.adapters);
  assert.equal(delivered.state,'HELD');
  assert.equal(delivered.reason,'OWNER_RESULT_NOT_RETRIEVABLE');
  assert.equal(delivered.resourceReceipt.status,'UNKNOWN');
  assert.deepEqual(delivery.calls,['claim','execute','verify','complete']);
});


test('model adapter exception preserves an unknown usage receipt and never retries or releases the reservation',async()=>{
  const events=[];
  const h=setup({
    reserveResources:async()=>{events.push('reserve');return {authorized:true,status:'RESERVED'};},
    routeModel:async()=>{events.push('model');throw new Error('transport timed out after dispatch');},
    recordResourceUsage:async(args)=>{
      events.push('record');
      assert.deepEqual(args.usage,{});
      assert.equal(args.outcome,'INFERENCE_OUTCOME_UNKNOWN');
      assert.equal(args.reservationKey,'model-call-1');
      return {persisted:true,accepted:false,status:'UNKNOWN',reason:'RESOURCE_USAGE_UNKNOWN'};
    },
    claim:async()=>{events.push('claim');return {claimed:true,claimRef:'claim-1'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'MODEL_INFERENCE_OUTCOME_UNKNOWN');
  assert.equal(result.resourceReceipt.status,'UNKNOWN');
  assert.equal(result.resourceReceipt.persistenceStatus,'PERSISTED_UNVERIFIED');
  assert.deepEqual(events,['reserve','model','record']);
  assert.deepEqual(h.calls,[]);
});

test('model adapter exception holds when unknown usage persistence cannot be confirmed',async()=>{
  const events=[];
  const h=setup({
    reserveResources:async()=>{events.push('reserve');return {authorized:true,status:'RESERVED'};},
    routeModel:async()=>{events.push('model');throw new Error('unknown dispatch state');},
    recordResourceUsage:async()=>{events.push('record');throw new Error('receipt store unavailable');},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_USAGE_RECEIPT_UNCONFIRMED');
  assert.equal(result.resourceReceipt.status,'UNKNOWN');
  assert.equal(result.resourceReceipt.persistenceStatus,'UNCONFIRMED');
  assert.deepEqual(events,['reserve','model','record']);
  assert.deepEqual(h.calls,[]);
});

test('null model response is normalized and usage recording is attempted before the hold',async()=>{
  const events=[];
  const h=setup({
    reserveResources:async()=>{events.push('reserve');return {authorized:true,status:'RESERVED'};},
    routeModel:async()=>{events.push('model');return null;},
    recordResourceUsage:async(args)=>{events.push('record');assert.deepEqual(args.usage,{});return {persisted:true,accepted:false,status:'UNKNOWN'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.deepEqual(events,['reserve','model','record']);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_USAGE_UNVERIFIED');
  assert.equal(result.resourceReceipt.status,'UNKNOWN');
});
test('settlement exception preserves reservation identity and unconfirmed receipt state',async()=>{
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED'}),
    routeModel:async()=>({workerId:'file-qa',step:'Inspect existing file',usage:{inputTokens:1,outputTokens:1,modelCalls:1,toolCalls:0,retries:0,wallTimeMs:10,costUsd:0}}),
    recordResourceUsage:async()=>{throw new Error('ledger unavailable');},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_USAGE_RECEIPT_UNCONFIRMED');
  assert.equal(result.resourceReceipt.reservationKey,'model-call-1');
  assert.equal(result.resourceReceipt.persistenceStatus,'UNCONFIRMED');
  assert.deepEqual(result.resourceReceipt.observed,{inputTokens:1,outputTokens:1,modelCalls:1,toolCalls:0,retries:0,wallTimeMs:10,costUsd:0,totalTokens:2});
});

test('reservation replay without a fresh single-use dispatch claim never invokes the provider',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED',reservationId:'reservation-1'}),
    recordResourceUsage:async()=>({persisted:true,accepted:true,status:'WITHIN_LIMITS'}),
    claimResourceDispatch:async()=>({claimed:false,skipped:true,reason:'RESOURCE_DISPATCH_ALREADY_CLAIMED',claimRef:'dispatch-1'}),
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_DISPATCH_ALREADY_CLAIMED');
  assert.equal(modelCalls,0);
  assert.deepEqual(h.calls,[]);
});
test('ENFORCE holds before inference when the atomic dispatch-claim adapter is missing',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED'}),
    recordResourceUsage:async()=>({persisted:true,accepted:true,status:'WITHIN_LIMITS'}),
    claimResourceDispatch:undefined,
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_DISPATCH_CLAIM_UNAVAILABLE');
  assert.equal(modelCalls,0);
});

test('SHADOW does not redispatch an already-recorded reservation',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:false,alreadyExists:true,status:'RECORDED',reservationId:'reservation-1'}),
    recordResourceUsage:async()=>({persisted:true,accepted:true,status:'WITHIN_LIMITS'}),
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_RESERVATION_REPLAY_NOT_DISPATCHABLE');
  assert.equal(modelCalls,0);
});
test('SHADOW holds an invalid reservation instead of dispatching without a ledger record',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:false,status:'INVALID',reason:'RESOURCE_ESTIMATE_INVALID'}),
    recordResourceUsage:async()=>({persisted:true,accepted:true,status:'WITHIN_LIMITS'}),
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_RESERVATION_INVALID');
  assert.equal(modelCalls,0);
});

test('measures and persists usage before rejecting a malformed model proposal',async()=>{
  const events=[];
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED'}),
    claimResourceDispatch:async()=>({claimed:true,claimRef:'dispatch-overrun-1'}),
    routeModel:async()=>{events.push('model');return {usage:{inputTokens:9001}};},
    recordResourceUsage:async(args)=>{events.push('record');assert.equal(args.usage.inputTokens,9001);return {persisted:true,accepted:false,status:'EXCEEDED'};},
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.deepEqual(events,['model','record']);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_LIMIT_EXCEEDED');
  assert.equal(result.resourceReceipt.status,'EXCEEDED');
  assert.equal(result.resourceReceipt.dispatchClaimRef,'dispatch-overrun-1');
});
test('malformed model proposal retains its resource receipt when usage is otherwise acceptable',async()=>{
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED'}),
    claimResourceDispatch:async()=>({claimed:true,claimRef:'dispatch-invalid-proposal'}),
    routeModel:async()=>({usage:{inputTokens:1,outputTokens:1,modelCalls:1,toolCalls:0,retries:0,wallTimeMs:10,costUsd:0}}),
    recordResourceUsage:async()=>({persisted:true,accepted:true,status:'WITHIN_LIMITS'}),
  },{resource_governance_mode:'ENFORCE'});
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'MODEL_PROPOSAL_INVALID');
  assert.equal(result.resourceReceipt.status,'WITHIN_LIMITS');
  assert.equal(result.resourceReceipt.persistenceStatus,'CONFIRMED');
});
test('completion and delivery failures retain the computed resource receipt',async()=>{
  const baseProposal={workerId:'file-qa',step:'Inspect existing file',usage:{inputTokens:1,outputTokens:1,modelCalls:1,toolCalls:0,retries:0,wallTimeMs:10,costUsd:0}};
  const completion=setup({
    routeModel:async()=>baseProposal,
    complete:async()=>{throw new Error('completion store unavailable');},
  });
  const completionResult=await executeAssignedStep(input,completion.adapters);
  assert.equal(completionResult.state,'HELD');
  assert.equal(completionResult.reason,'COMPLETION_UNCONFIRMED');
  assert.equal(completionResult.resourceReceipt.observed.totalTokens,2);

  const delivery=setup({
    routeModel:async()=>baseProposal,
    complete:async()=>({receiptRef:'receipt-1'}),
    deliver:async()=>{throw new Error('delivery unavailable');},
  });
  const deliveryResult=await executeAssignedStep(input,delivery.adapters);
  assert.equal(deliveryResult.state,'HELD');
  assert.equal(deliveryResult.reason,'OWNER_RESULT_NOT_RETRIEVABLE');
  assert.equal(deliveryResult.resourceReceipt.observed.totalTokens,2);
});


test('SHADOW holds when a configured reservation adapter has an uncertain outcome',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>{throw new Error('reservation response lost after possible commit');},
    recordResourceUsage:async()=>({persisted:true,accepted:true,complete:true,status:'WITHIN_LIMITS'}),
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_RESERVATION_UNCONFIRMED');
  assert.equal(result.resourceReceipt.reservationKey,'model-call-1');
  assert.equal(result.resourceReceipt.persistenceStatus,'UNCONFIRMED');
  assert.equal(modelCalls,0);
});

test('SHADOW holds a denied configured reservation rather than dispatching unreserved',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:false,status:'UNKNOWN',reason:'RUNTIME_POLICY_UNAVAILABLE'}),
    recordResourceUsage:async()=>({persisted:true,accepted:true,complete:true,status:'WITHIN_LIMITS'}),
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_RESERVATION_DENIED');
  assert.equal(modelCalls,0);
});

test('SHADOW does not create a reservation unless its settlement recorder exists',async()=>{
  let modelCalls=0;
  const h=setup({
    reserveResources:async()=>({authorized:true,status:'RESERVED'}),
    recordResourceUsage:undefined,
    routeModel:async()=>{modelCalls++;return {workerId:'file-qa',step:'Inspect existing file'};},
  });
  const result=await executeAssignedStep(input,h.adapters);
  assert.equal(result.state,'HELD');
  assert.equal(result.reason,'RESOURCE_USAGE_RECORDER_UNAVAILABLE');
  assert.equal(modelCalls,0);
});
