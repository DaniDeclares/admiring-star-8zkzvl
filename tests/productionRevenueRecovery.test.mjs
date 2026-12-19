import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteIdentity,findQuoteReplay } from '../lib/quoteSubmissionIdentity.cjs';
import { resolveDeliveryGate,processNotificationOutbox } from '../lib/notificationOutbox.cjs';
const id='12345678-1234-4234-8234-123456789abc';
test('canonical submission hash stable and detects changed scope',()=>{assert.deepEqual(quoteIdentity({b:2,a:1},id),quoteIdentity({a:1,b:2},id));assert.notEqual(quoteIdentity({a:1},id).payloadHash,quoteIdentity({a:2},id).payloadHash);assert.throws(()=>quoteIdentity({},'not-id'));});
test('replay takes transaction lock before lookup and returns same ID',async()=>{const q=quoteIdentity({a:1},id);let calls=[];const tx={$queryRaw:async(s,...params)=>{calls.push(s.join('?'));return calls.length===1?[]:[{id,status:'new',payload_hash:q.payloadHash}];}};assert.deepEqual(await findQuoteReplay(tx,q),{id,status:'new'});assert.match(calls[0],/pg_advisory_xact_lock/);assert.match(calls[1],/service_requests/);});
test('changed payload conflicts; unknown key is new',async()=>{const q=quoteIdentity({},id);let n=0;await assert.rejects(findQuoteReplay({$queryRaw:async()=>++n===1?[]:[{id,payload_hash:'other'}]},q),{code:'QUOTE_SUBMISSION_CONFLICT'});assert.equal(await findQuoteReplay({$queryRaw:async()=>[]},q),null);});
const requestId='22345678-1234-4234-8234-123456789abc';
const testEnv=()=>({NOTIFICATION_DELIVERY_ENABLED:'true',NOTIFICATION_RELEASE_AFTER:'2026-12-19T20:30:00Z',NOTIFICATION_ONLY_EVENT_ID:id,NOTIFICATION_TEST_REQUEST_ID:requestId,NOTIFICATION_TEST_RECIPIENT:'owner@example.invalid',NOTIFICATION_TEST_EXPIRES_AT:new Date(Date.now()+300000).toISOString()});
test('delivery gate fails closed without exact event, request, recipient and a short expiry',()=>{
  assert.equal(resolveDeliveryGate({}).allowed,false);
  const env=testEnv();
  for (const key of Object.keys(env)) {const missing={...env};delete missing[key];assert.equal(resolveDeliveryGate(missing).allowed,false,key);}
  for (const override of [{NOTIFICATION_ONLY_EVENT_ID:'bad'},{NOTIFICATION_TEST_REQUEST_ID:'bad'},{NOTIFICATION_TEST_RECIPIENT:'bad'},{NOTIFICATION_TEST_EXPIRES_AT:new Date(Date.now()-1000).toISOString()},{NOTIFICATION_TEST_EXPIRES_AT:new Date(Date.now()+3600000).toISOString()},{NOTIFICATION_DELIVERY_MODE:'LIVE'},{NOTIFICATION_RELEASE_AFTER:'2026-12-01T00:00:00Z'}])
    assert.equal(resolveDeliveryGate({...env,...override}).allowed,false);
  const gate=resolveDeliveryGate(env);assert.equal(gate.onlyEventId,id);assert.equal(gate.requestId,requestId);assert.equal(gate.recipient,'owner@example.invalid');
});
test('worker cannot claim a single event without authorization and exact SQL predicates',async()=>{
  let called=0;const cutoff=new Date('2026-12-19T20:30:00Z');const env=testEnv();
  const db={$queryRaw:async(s,...args)=>{called++;const q=s.join('?');for(const pattern of [/created_at >=/,/id =/,/aggregate_id =/,/CUSTOMER_REQUEST_RECEIVED/,/payload->>'to' =/,/attempts = 0/,/status = 'PENDING'/,/provider_email_id is null/,/now\(\) </])assert.match(q,pattern);assert.ok(args.includes(cutoff)&&args.includes(id)&&args.includes(requestId)&&args.includes(env.NOTIFICATION_TEST_RECIPIENT));return [];}};
  await assert.rejects(processNotificationOutbox({db}),{code:'MISSING_RELEASE_CUTOFF'});
  await assert.rejects(processNotificationOutbox({db,releaseAfter:cutoff,onlyEventId:id,env:{}}),{code:'SINGLE_EVENT_TEST_NOT_AUTHORIZED'});
  await assert.rejects(processNotificationOutbox({db,releaseAfter:cutoff,onlyEventId:requestId,env}),{code:'SINGLE_EVENT_TEST_NOT_AUTHORIZED'});
  await assert.rejects(processNotificationOutbox({db,releaseAfter:cutoff,env}),{code:'SINGLE_EVENT_TEST_NOT_AUTHORIZED'});
  assert.equal(called,0);const result=await processNotificationOutbox({db,releaseAfter:cutoff,onlyEventId:id,env});assert.equal(called,1);assert.equal(result.maxRetries,1);
});

import {readFile} from 'node:fs/promises';
test('actual intake handler: quote persistence, retry, conflict, transaction rollback and no booking',async()=>{
 const body={requestMode:'RESIDENTIAL_CLEANING_QUOTE',channelType:'B2C',commercialModel:'B2C',serviceType:'Standard cleaning — quote request',name:'Synthetic Owner Test',email:'synthetic@example.invalid',locationAddress:'100 Synthetic Proof Way',locationCity:'Atlanta',locationState:'GA',locationZip:'30300',details:'700 sq ft'};
 let state={leads:[],requests:[],events:[]},failQueue=false,serial=0,activeTx;
 const envBefore=process.env.NOTIFICATION_EMAIL;
 process.env.NOTIFICATION_EMAIL='operator@example.invalid';
 const api={quoteIdentity,findQuoteReplay,createClient:()=>{throw Error('External client forbidden in isolated test');},buildIntakeRoutingContext:()=>({commercialModel:'B2C'}),routeIntake:()=>({channel:'CH01',initialState:'NEW'}),getChannelGovernanceDecision:()=>{throw Error('Unexpected commerce');},resolveCH01CommercialSelection:()=>{throw Error('Unexpected commerce');},resolveVerifiedCommunity:()=>{throw Error('Unexpected community');},sanitizeMarketingAttribution:()=>({}),captureServerException:()=>{},flushServerSentry:async()=>{},publishOperationalEvent:async(event,tx)=>{assert.equal(tx,activeTx);if(failQueue)throw Error('synthetic event persistence failure');tx.draft.events.push(event);},prisma:{$transaction:async(fn)=>{
   const draft=structuredClone(state);
   const tx={draft,$queryRaw:async(sql,...args)=>{const statement=sql.join('?');if(statement.includes('pg_advisory_xact_lock'))return [];if(statement.includes('service_requests'))return draft.requests.filter(r=>r.property_details.quoteIntake?.submissionId===args[0]).map(r=>({id:r.id,status:r.status,payload_hash:r.property_details.quoteIntake.payloadHash}));throw Error('Unexpected raw query');},
    lead:{create:async({data})=>{const row={id:'lead-'+(++serial),...data};draft.leads.push(row);return row;}},
    serviceRequest:{create:async({data})=>{const row={id:'request-'+(++serial),...data};draft.requests.push(row);return row;}},
    dd_estimates:{create:()=>{throw Error('Quote attempted estimate creation');}},
    $queryRawUnsafe:()=>{throw Error('Quote attempted booking, referral, or privileged write');}};
   activeTx=tx;const result=await fn(tx);state=draft;return result;
 }}};
 globalThis.__daniRevenueHarness=api;
 try{
  const source=(await readFile(new URL('../api-handlers/intake-webhook.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'');
  const shim='const { '+Object.keys(api).join(',')+' }=globalThis.__daniRevenueHarness;\n';
  const {default:handler}=await import('data:text/javascript;base64,'+Buffer.from(shim+source).toString('base64'));
  async function submit(data,key=id){const res={statusCode:null,value:null,status(code){this.statusCode=code;return this;},json(value){this.value=value;return value;}};await handler({method:'POST',headers:{'x-dani-quote-submission-id':key},body:data},res);return res;}
  const first=await submit(body);assert.equal(first.statusCode,200);assert.equal(first.value.paymentPending,false);assert.equal(first.value.booking,null);assert.equal(state.leads.length,1);assert.equal(state.requests.length,1);assert.equal(state.events.length,2);
  const retry=await submit(body);assert.equal(retry.statusCode,200);assert.equal(retry.value.requestId,first.value.requestId);assert.equal(retry.value.replayed,true);assert.equal(state.events.length,2);assert.equal(state.requests.length,1);
  const conflict=await submit({...body,details:'changed'});assert.equal(conflict.statusCode,409);assert.equal(state.requests.length,1);
  const booking=await submit({...body,requestedStartAt:'2027-01-01T12:00:00Z'});assert.equal(booking.statusCode,400);assert.equal(state.requests.length,1);
  failQueue=true;const failed=await submit(body,'22345678-1234-4234-8234-123456789abc');assert.equal(failed.statusCode,500);assert.equal(state.leads.length,1);assert.equal(state.requests.length,1);assert.equal(state.events.length,2);
 }finally{delete globalThis.__daniRevenueHarness;if(envBefore===undefined)delete process.env.NOTIFICATION_EMAIL;else process.env.NOTIFICATION_EMAIL=envBefore;}
});

// Vercel loads transpiled CommonJS handlers; smoke-test without require(ESM).
import { execFileSync } from 'node:child_process';
test('deployed CommonJS runtime can require both gated libraries',()=>{
 const requireSmoke = "const q=require('./lib/quoteSubmissionIdentity.cjs'); const n=require('./lib/notificationOutbox.cjs'); if(typeof q.quoteIdentity!=='function'||typeof q.findQuoteReplay!=='function'||typeof n.processNotificationOutbox!=='function'||n.resolveDeliveryGate({}).allowed!==false) process.exit(1);";
 execFileSync(process.execPath,['--no-experimental-require-module','-e',requireSmoke],{cwd:new URL('../',import.meta.url)});
});
