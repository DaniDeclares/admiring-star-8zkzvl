import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {requiredScopeComponents,inspectQuoteScope,assertOriginalScopeRetained,bindEstimateRequest,QuoteScopeError} from '../src/lib/operations/quoteScopeIntegrity2026.js';

const scope={components:[
 {sku:'DNI-02A-009',name:'Make-Ready Cleaning'},
 {sku:'DNI-02A-016',name:'Punch List'},
 {sku:'DNI-02A-029',name:'Photo Report'}
]};
const catalog=new Map([['DNI-02A-009',{releaseState:'LIVE_READY',governedOfferStatus:'SELL_NOW',fulfillmentGateStatus:'READY'}]]);
test('three requested components stay visible; two unavailable components hold quote',()=>{
 const rows=requiredScopeComponents(scope);
 const r=inspectQuoteScope(rows,rows.map(x=>({serviceSku:x.sku})),catalog);
 assert.equal(r.requestedCount,3);
 assert.equal(r.visibleCount,3);
 assert.equal(r.rows.length,3);
 assert.equal(r.blocking.length,2);
 assert.deepEqual(r.rows.filter(x=>!x.canQuote).map(x=>x.sku),['DNI-02A-016','DNI-02A-029']);
 assert.equal(r.canCreate,false);
});
test('removed required row fails closed instead of silently reducing scope',()=>{
 const r=inspectQuoteScope(requiredScopeComponents(scope),[{serviceSku:'DNI-02A-009'}],catalog);
 assert.equal(r.blocking.length,2);
 assert.throws(()=>assertOriginalScopeRetained(scope,[{serviceSku:'DNI-02A-009'}]),/required components missing/);
});
test('unknown requested SKU is shown and cannot quote',()=>{
 const scope2={components:[{sku:'DNI-02A-009'},{sku:'DNI-FAKE-999'}]};
 const r=inspectQuoteScope(requiredScopeComponents(scope2),scope2.components.map(x=>({serviceSku:x.sku})),catalog);
 assert.equal(r.rows.length,2);assert.equal(r.canCreate,false);
 assert.match(r.rows[1].reason,/not in current authorized/i);
});
test('duplicate required SKU enforces quantity rather than a Set membership',()=>{
 const s={components:[{sku:'DNI-02A-009'},{sku:'DNI-02A-009'}]};
 assert.throws(()=>assertOriginalScopeRetained(s,[{serviceSku:'DNI-02A-009'}]),/missing/);
 assert.equal(inspectQuoteScope(requiredScopeComponents(s),[{serviceSku:'DNI-02A-009'}],catalog).blocking.length,1);
});
test('optional scope component omission does not block required scope',()=>{
 const s={components:[{sku:'DNI-02A-009'},{sku:'DNI-02A-016',is_required:false}]};
 assert.equal(inspectQuoteScope(requiredScopeComponents(s),[{serviceSku:'DNI-02A-009'}],catalog).canCreate,true);
 assert.equal(assertOriginalScopeRetained(s,[{serviceSku:'DNI-02A-009'}]),true);
});
test('non-live and non-ready offered services fail closed',()=>{
 const s={components:[{sku:'DNI-02A-016'}]};
 const rows=requiredScopeComponents(s);
 for(const status of [{releaseState:'HOLD',governedOfferStatus:'SELL_NOW',fulfillmentGateStatus:'READY'},{releaseState:'LIVE_READY',governedOfferStatus:'SELL_NOW',fulfillmentGateStatus:'PENDING'}]){
  assert.equal(inspectQuoteScope(rows,[{serviceSku:'DNI-02A-016'}],new Map([['DNI-02A-016',status]])).canCreate,false);
 }
});
test('all approved saved components pass with original quantities intact',()=>{
 const rows=requiredScopeComponents(scope);
 const approved=new Map(rows.map(x=>[x.sku,{releaseState:'LIVE_READY',governedOfferStatus:'SELL_NOW',fulfillmentGateStatus:'READY'}]));
 const lines=rows.map(x=>({serviceSku:x.sku}));
 assert.equal(inspectQuoteScope(rows,lines,approved).canCreate,true);
 assert.equal(assertOriginalScopeRetained(scope,lines),true);
});
test('staff UI and authoritative createEstimate both consume scope integrity guard',()=>{
 const root=new URL('../src/',import.meta.url);
 const ui=readFileSync(new URL('pages/portal/QuoteBuilderPage.jsx',root),'utf8');
 const api=readFileSync(new URL('lib/operations/quoteBuilder2026.js',root),'utf8');
 assert.match(ui,/scopeIntegrity\.canCreate/);
 assert.match(ui,/scopeIntegrity\.rows\.map/);
 assert.match(api,/assertOriginalScopeRetained\(sourceRequest\?\.scope_snapshot, requestedLineItems\)/);
});


test('same SKU cannot reduce or omit a saved numeric quantity, and invalid quantities fail',()=>{
 const s={components:[{sku:'A',answers:{unit_count:10}}]};
 for (const answers of [{unit_count:1},{},{unit_count:'bad'},{unit_count:-1}]) assert.throws(()=>assertOriginalScopeRetained(s,[{serviceSku:'A',answers}]),QuoteScopeError);
 assert.equal(assertOriginalScopeRetained(s,[{serviceSku:'A',answers:{unit_count:'10'}}]),true);
 assert.equal(assertOriginalScopeRetained(s,[{serviceSku:'A',answers:{unit_count:11}}]),true);
});
test('malformed populated scope rejects rather than silently becoming empty',()=>{
 for (const scope of [{components:{}},{components:null},{components:[null]},{components:[{sku:'A',answers:[]}]}]) assert.throws(()=>assertOriginalScopeRetained(scope,[{serviceSku:'A'}]),QuoteScopeError);
 assert.equal(assertOriginalScopeRetained({},[{serviceSku:'A'}]),true);
});
test('required role and parent preserved',()=>{
 for(const r of ['ADD_ON','COMPANION'])assert.throws(()=>assertOriginalScopeRetained({components:[{sku:'A',componentRole:'PRIMARY'}]},[{serviceSku:'A',componentRole:r}]),QuoteScopeError);
 assert.throws(()=>assertOriginalScopeRetained({components:[{sku:'A',componentRole:'COMPANION',parentServiceSku:'P'}]},[{serviceSku:'A',componentRole:'COMPANION',parentServiceSku:'X'}]),QuoteScopeError);
});
test('distinct duplicate SKU lines with different quantities can match without greedy false rejection',()=>{
 const s={components:[{sku:'A',answers:{quantity:1}},{sku:'A',answers:{quantity:10}}]};
 assert.equal(assertOriginalScopeRetained(s,[{serviceSku:'A',answers:{quantity:10}},{serviceSku:'A',answers:{quantity:1}}]),true);
});
test('saved estimate association cannot be omitted swapped detached or attached without authority',()=>{
 for(const value of [undefined,null,'','other'])assert.throws(()=>bindEstimateRequest({service_request_id:'req'},value),e=>e instanceof QuoteScopeError&&e.status===409);
 assert.throws(()=>bindEstimateRequest({service_request_id:null},'req'),QuoteScopeError);
 assert.equal(bindEstimateRequest({service_request_id:'req'},'req'),'req');
 assert.equal(bindEstimateRequest(null,'req'),'req');
});

test('all additional numeric scope keys observed in the governed service schemas reject reductions or omission',()=>{
 for(const key of ['affected_areas','estimated_items','estimated_weight_lb','extra_staff','handlers','linear_footage','lodging_nights','miles_one_way','print_locations','sale_days','storage_months','stores','surface_area','visits']){
  const saved={components:[{sku:'A',answers:{[key]:10}}]};
  for(const answers of [{[key]:9},{},{[key]:false},{[key]:'bad'}]) assert.throws(()=>assertOriginalScopeRetained(saved,[{serviceSku:'A',answers}]),QuoteScopeError,key);
  assert.equal(assertOriginalScopeRetained(saved,[{serviceSku:'A',answers:{[key]:'10'}}]),true,key);
 }
});
test('real bedroom and bathroom 4+ options retain open-ended scope without coercion',()=>{
 for(const key of ['bedroom_count','bathroom_count']){
  const saved={components:[{sku:'A',answers:{[key]:'4+'}}]};
  assert.equal(assertOriginalScopeRetained(saved,[{serviceSku:'A',answers:{[key]:'4+'}}]),true);
  assert.throws(()=>assertOriginalScopeRetained(saved,[{serviceSku:'A',answers:{[key]:4}}]),QuoteScopeError);
  assert.equal(assertOriginalScopeRetained({components:[{sku:'A',answers:{[key]:'3'}}]},[{serviceSku:'A',answers:{[key]:'4+'}}]),true);
 }
});
test('after-hours boolean is not mistaken for numeric hours and cannot be downgraded',()=>{
 const saved={components:[{sku:'A',answers:{after_hours:true,hours:2}}]};
 assert.equal(assertOriginalScopeRetained(saved,[{serviceSku:'A',answers:{after_hours:true,hours:2}}]),true);
 assert.throws(()=>assertOriginalScopeRetained(saved,[{serviceSku:'A',answers:{after_hours:false,hours:2}}]),QuoteScopeError);
 assert.equal(assertOriginalScopeRetained({components:[{sku:'A',answers:{after_hours:false}}]},[{serviceSku:'A',answers:{after_hours:false}}]),true);
});
test('monetary inputs are not treated as customer scope quantities',()=>{
 const saved={components:[{sku:'A',answers:{monthly_budget:500,materials_cost:50,product_cost:100}}]};
 assert.equal(assertOriginalScopeRetained(saved,[{serviceSku:'A',answers:{monthly_budget:400,materials_cost:40,product_cost:90}}]),true);
});
