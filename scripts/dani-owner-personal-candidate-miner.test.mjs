import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { runMiner } from './dani-owner-personal-candidate-miner.mjs';

// Even a regression bypassing the injected fetch must not reach the network.
globalThis.fetch=async()=>{throw new Error('Network forbidden in offline regression');};

const source='https://www.reddit.com/r/LavenderMarriageWorld/new.json?limit=100&raw_json=1';
const base='https://database.example.invalid';
const key='synthetic-test-key';
const listing=(...posts)=>({kind:'Listing',data:{children:posts.map(data=>({kind:'t3',data}))}});
const post=(id='abc123',extra={})=>({
  id,subreddit:'LavenderMarriageWorld',permalink:'/r/LavenderMarriageWorld/comments/'+id+'/synthetic/',
  title:'36M seeking a lavender marriage',selftext:'Engineer with a steady job seeking a family arrangement with children.',
  author:'fictional-test-author',over_18:false,removed_by_category:null,...extra
});
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8'}});
function fixture(responses){
  const calls=[];
  const fetchImpl=async (url,options={})=>{
    calls.push({url,options});
    assert.ok(responses.length,'unexpected fetch; no real network is permitted');
    const next=responses.shift();
    if(next instanceof Error)throw next;
    return next;
  };
  return {calls,fetchImpl};
}
async function expectBlocked(response,reason){
  const {calls,fetchImpl}=fixture([response]);
  await assert.rejects(runMiner({base,key,fetchImpl}),e=>
    e.code==='NO_PUBLIC_CANDIDATE_SOURCE_REACHABLE'&&e.reason===reason);
  assert.deepEqual(calls.map(c=>c.url),[source]);
  assert.equal(calls[0].options.method,'GET');
  assert.equal(calls[0].options.redirect,'error');
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.equal(calls[0].options.headers.Authorization,undefined);
  assert.equal(calls[0].options.headers.apikey,undefined);
}
for(const [status,reason] of [[401,'SOURCE_ACCESS_DENIED'],[403,'SOURCE_ACCESS_DENIED'],[404,'SOURCE_NOT_FOUND'],[429,'SOURCE_RATE_LIMITED'],[503,'SOURCE_HTTP_UNAVAILABLE']]){
  test('HTTP '+status+' blocks without fallback or database calls',async()=>expectBlocked(json({private:'do not log'},status),reason));
}
test('network or redirect denial blocks without a second request',async()=>expectBlocked(new TypeError('synthetic fetch failure'),'SOURCE_NETWORK_OR_REDIRECT_FAILURE'));
test('source timeout blocks without a second request',async()=>expectBlocked(new DOMException('synthetic timeout','TimeoutError'),'SOURCE_TIMEOUT'));
test('body timeout blocks without writes',async()=>expectBlocked({
  ok:true,headers:new Headers({'content-type':'application/json'}),
  json:async()=>{throw new DOMException('synthetic timeout','TimeoutError');}
},'SOURCE_TIMEOUT'));
test('HTTP 200 HTML is not a successful empty listing',async()=>expectBlocked(new Response('<html>blocked</html>',{headers:{'content-type':'text/html'}}),'SOURCE_INVALID_RESPONSE'));
test('HTTP 200 RSS cannot establish candidate safety',async()=>expectBlocked(new Response('<feed><entry/></feed>',{headers:{'content-type':'application/atom+xml'}}),'SOURCE_INVALID_RESPONSE'));
test('HTTP 200 invalid JSON is blocked',async()=>expectBlocked(new Response('{broken',{headers:{'content-type':'application/json'}}),'SOURCE_INVALID_RESPONSE'));
test('HTTP 200 JSON error envelope is not an empty listing',async()=>expectBlocked(json({error:403}),'SOURCE_INVALID_RESPONSE'));
test('HTTP 200 malformed children is not an empty listing',async()=>expectBlocked(json({kind:'Listing',data:{children:{}}}),'SOURCE_INVALID_RESPONSE'));
for(const [field,value] of [['over_18',undefined],['removed_by_category',undefined],['author',undefined],['subreddit','Other'],['permalink','https://external.invalid/comments/abc123/'],['permalink','/r/LavenderMarriageWorld/comments/other/'],['permalink','/r/LavenderMarriageWorld/comments/abc123/..'],['title',42]]){
  test('invalid '+field+' '+String(value)+' blocks the entire listing before any write',async()=>expectBlocked(json(listing(post('valid1'),post('abc123',{[field]:value}))),'SOURCE_INVALID_POST_METADATA'));
}
test('valid empty listing is an honest zero in dry-run, not a source failure',async()=>{
  const {calls,fetchImpl}=fixture([json(listing())]);
  assert.deepEqual(await runMiner({dryRun:true,fetchImpl}),{
    status:'DRY_RUN_COMPLETED',source:'LavenderMarriageWorld:new',transport:'JSON',
    scanned_posts:0,qualified_candidates:0,production_write:false,outreach_authorized:false
  });
  assert.equal(calls.length,1);
});
test('dry-run deduplicates, keeps existing filters, excludes removed/mature/deleted and emits no candidate details',async()=>{
  const entries=[
    post(),post(),post('adult',{over_18:true}),post('removed',{removed_by_category:'moderator'}),
    post('deleted',{author:'[deleted]'}),post('deleted2',{selftext:'[removed]'}),
    post('scam',{title:'36M seeking a lavender marriage; send money'}),post('nomatch',{title:'Hello',selftext:'Hello'})
  ];
  const {calls,fetchImpl}=fixture([json(listing(...entries))]);
  const result=await runMiner({dryRun:true,fetchImpl,base,key});
  assert.equal(result.scanned_posts,entries.length);
  assert.equal(result.qualified_candidates,1);
  assert.equal(result.outreach_authorized,false);
  assert.equal(result.production_write,false);
  assert.equal(calls.length,1);
  assert.equal(result.candidates,undefined);
  assert.doesNotMatch(JSON.stringify(result),/synthetic-test-author|abc123|Engineer/);
});
test('existing governed write path and RPC are preserved with synthetic fetch only',async()=>{
  const {calls,fetchImpl}=fixture([json(listing(post(),post())),new Response(null,{status:201}),json({status:'COMPLETED',cards_created:1,outreach_authorized:false})]);
  const result=await runMiner({base,key,fetchImpl});
  assert.equal(result.status,'COMPLETED');
  assert.equal(result.upserted,1);
  assert.equal(result.outreach_authorized,false);
  assert.deepEqual(calls.map(c=>c.url),[source,base+'/rest/v1/dd_owner_personal_candidates?on_conflict=candidate_key',base+'/rest/v1/rpc/dd_refresh_owner_personal_candidate_cards']);
  const row=JSON.parse(calls[1].options.body);
  assert.equal(row.candidate_key,'HUSBAND:REDDIT:abc123');
  assert.equal(row.source_url,'https://www.reddit.com'+post().permalink);
  assert.equal(row.verification_status,'PARTIAL');
  assert.equal(row.card_status,'REVIEW_READY');
  assert.equal(row.family_fit_status,'UNKNOWN_ASK');
  assert.equal(row.outreach_authorized,false);
  assert.equal(calls[1].options.method,'POST');
  assert.equal(calls[1].options.headers.Authorization,'Bearer '+key);
  assert.equal(calls[1].options.headers.Prefer,'resolution=merge-duplicates,return=minimal');
  assert.deepEqual(JSON.parse(calls[2].options.body),{p_limit:25});
});
test('database 402 remains a database failure, never a source success or card refresh',async()=>{
  const {calls,fetchImpl}=fixture([json(listing(post())),json({message:'exceed_db_size_quota private details'},402)]);
  await assert.rejects(runMiner({base,key,fetchImpl}),{message:'Supabase HTTP 402 (exceed_db_size_quota)'});
  assert.equal(calls.length,2);
});
test('production mode with absent credentials fails before even source fetch',async()=>{
  const {calls,fetchImpl}=fixture([]);
  await assert.rejects(runMiner({fetchImpl}),/Production Supabase credentials are required/);
  assert.equal(calls.length,0);
});
test('CLI remains nonzero on source denial; mocked fetch cannot leave the process',()=>{
  const preloader='data:text/javascript,'+encodeURIComponent("globalThis.fetch=async (url,opts)=>{if(url!=="+JSON.stringify(source)+")throw Error('unexpected request');return new Response('{}',{status:403,headers:{'content-type':'application/json'}})}");
  const command=spawnSync(process.execPath,['--import',preloader,new URL('./dani-owner-personal-candidate-miner.mjs',import.meta.url).pathname,'--dry-run'],{encoding:'utf8',env:{PATH:process.env.PATH}});
  assert.equal(command.status,1);
  assert.match(command.stderr,/NO_PUBLIC_CANDIDATE_SOURCE_REACHABLE: SOURCE_ACCESS_DENIED \(HTTP 403\)/);
  assert.equal(command.stdout,'');
});
test('workflow preserves live schedule and read-only permissions; PR job is offline',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/dani-owner-personal-candidate-miner.yml',import.meta.url),'utf8');
  assert.match(workflow,/cron: '17 \*\/6 \* \* \*'/);
  assert.match(workflow,/contents: read/);
  assert.doesNotMatch(workflow,/contents: write|pull-requests: write/);
  const [prJob,liveJob]=workflow.split('  mine:');
  assert.match(prJob,/node --test scripts\/dani-owner-personal-candidate-miner.test.mjs/);
  assert.doesNotMatch(prJob,/PRODUCTION_SUPABASE_|secrets\./);
  assert.match(liveJob,/github.event_name != 'pull_request'/);
});
