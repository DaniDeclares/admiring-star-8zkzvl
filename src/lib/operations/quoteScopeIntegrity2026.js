/** Guard the originating customer scope without changing commercial gates. */
export class QuoteScopeError extends Error {
  constructor(message, status=422) { super(message); this.name='QuoteScopeError'; this.status=status; }
}
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const skuText=v=>typeof v==='string'?v.trim():'';
const role=v=>v==null||v===''?'PRIMARY':v;
const knownRoles=new Set(['PRIMARY','ADD_ON','COMPANION']);
// Additional scope-bearing numeric keys observed in the existing service quote schemas.
// Monetary inputs (budget, costs, vendor quotes) are not quantities and stay governed by pricing.
const extraQuantityKeys=new Set(['affected_areas','estimated_items','estimated_weight_lb','extra_staff','handlers','linear_footage','lodging_nights','miles_one_way','print_locations','sale_days','storage_months','stores','surface_area','visits']);
const normalizedKey=k=>k.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
const quantityKey=k=>{
  const key=normalizedKey(k);
  return key!=='after_hours'&&(extraQuantityKeys.has(key)||/(?:^|_)(?:quantity|qty|count|units|hours|minutes|pages|rows|records|files|rooms|bedrooms|bathrooms|sqft|square_footage|square_feet|linear_feet|stops|number_of)(?:$|_)/i.test(key));
};
const openEndedRoomCount=(k,v)=>['bedroom_count','bathroom_count'].includes(normalizedKey(k))&&v==='4+';
const quantityValue=(k,v)=>openEndedRoomCount(k,v)?4:numeric(v);
function numeric(v) {
  if ((typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0) return null;
  return Number(v);
}
function validateQuantities(obj) {
  for (const [k,v] of Object.entries(obj||{})) {
    if (quantityKey(k)&&v!==null&&v!==''&&quantityValue(k,v)===null) throw new QuoteScopeError('Invalid scope quantity: '+k);
    if(normalizedKey(k)==='after_hours'&&v!=null&&v!==''&&typeof v!=='boolean') throw new QuoteScopeError('Invalid after-hours scope flag.');
  }
}
export function bindEstimateRequest(existingEstimate, requestedRequestId) {
  if (requestedRequestId!=null&&typeof requestedRequestId!=='string') throw new QuoteScopeError('Invalid request reference.');
  const supplied=skuText(requestedRequestId)||null;
  if (!existingEstimate) return supplied;
  const linked=skuText(existingEstimate.service_request_id)||null;
  if (linked!==supplied) throw new QuoteScopeError('Saved estimate request association cannot be omitted, changed or detached.',409);
  return linked;
}
export function requiredScopeComponents(scope) {
  if (scope==null) return [];
  if (!record(scope)) throw new QuoteScopeError('Malformed saved scope.');
  if (!Object.prototype.hasOwnProperty.call(scope,'components')) return []; // legacy free-text inquiry
  if (!Array.isArray(scope.components)) throw new QuoteScopeError('Malformed saved scope components.');
  return scope.components.map((item,index)=>{
    if (!record(item)||!skuText(item.sku)|| (item.answers!=null&&!record(item.answers))) throw new QuoteScopeError('Malformed saved scope component.');
    if ((item.is_required!==undefined&&typeof item.is_required!=='boolean')||(item.isRequired!==undefined&&typeof item.isRequired!=='boolean')||(item.is_required!==undefined&&item.isRequired!==undefined&&item.is_required!==item.isRequired)) throw new QuoteScopeError('Malformed required-component flag.');
    const componentRole=role(item.componentRole??item.component_role);
    if(!knownRoles.has(componentRole)) throw new QuoteScopeError('Malformed saved component role.');
    validateQuantities(item.answers); if(item.quantity!=null&&numeric(item.quantity)===null)throw new QuoteScopeError('Invalid saved quantity.');
    return {sku:skuText(item.sku),name:skuText(item.name),required:item.is_required!==false&&item.isRequired!==false,index,componentRole,parentServiceSku:skuText(item.parentServiceSku??item.parent_service_sku),answers:item.answers||{},quantity:item.quantity};
  });
}
function validateLines(lines) {
  if(!Array.isArray(lines))throw new QuoteScopeError('Malformed quote line items.');
  for(const item of lines) {
    if(!record(item)||!skuText(item.serviceSku)||!knownRoles.has(role(item.componentRole))||(item.answers!=null&&!record(item.answers)))throw new QuoteScopeError('Malformed quote component.');
    validateQuantities(item.answers); if(item.quantity!=null&&numeric(item.quantity)===null)throw new QuoteScopeError('Invalid quote quantity.');
  }
}
function retains(row,item){
  if(row.sku!==skuText(item.serviceSku)||row.componentRole!==role(item.componentRole))return false;
  if(row.parentServiceSku&&row.parentServiceSku!==skuText(item.parentServiceSku))return false;
  if(row.quantity!=null&&(numeric(item.quantity??item.answers?.quantity)===null||numeric(item.quantity??item.answers?.quantity)<numeric(row.quantity)))return false;
  for(const [k,v] of Object.entries(row.answers||{})){
    if(normalizedKey(k)==='after_hours'&&v===true&&item.answers?.[k]!==true)return false;
    if(!quantityKey(k)||v==null||v==='')continue;
    const requested=item.answers?.[k];
    // Do not silently narrow the open-ended 4+ option to an exact four.
    if(openEndedRoomCount(k,v)&&!openEndedRoomCount(k,requested))return false;
    const n=quantityValue(k,requested); if(n===null||n<quantityValue(k,v)) return false;
  }
  return true;
}
// Match distinct lines to required rows first, including duplicate SKUs with unequal quantities.
function matchRows(rows,lines){
  const owners=new Map();
  function assign(i,seen){
    for(let j=0;j<lines.length;j++){
      if(seen.has(j)||!retains(rows[i],lines[j]))continue;
      seen.add(j); if(!owners.has(j)||assign(owners.get(j),seen)){owners.set(j,i);return true;}
    }
    return false;
  }
  rows.forEach((r,i)=>{if(r.required)assign(i,new Set());});
  // Optional components must never displace a required match.
  rows.forEach((r,i)=>{if(!r.required){const j=lines.findIndex((li,j)=>!owners.has(j)&&retains(r,li));if(j>=0)owners.set(j,i);}});
  return new Set(owners.values());
}
export function inspectQuoteScope(scopeComponents,lineItems,serviceBySku){
  try{
    validateLines(lineItems||[]);
    const selectedRows=matchRows(scopeComponents||[],lineItems||[]);
    const rows=(scopeComponents||[]).map((c,i)=>{
      const service=serviceBySku.get(c.sku),selected=selectedRows.has(i);
      const live=!!service&&service.releaseState==='LIVE_READY'&&service.governedOfferStatus==='SELL_NOW'&&service.fulfillmentGateStatus==='READY';
      const reason=!selected?'Required component absent or scope/quantity/role changed':!service?'Not in current authorized quote catalog; verify release hold or SKU':!live?'Commercial release/fulfillment not verified for this component':null;
      return {...c,selected,availableForQuote:live,reason,canQuote:selected&&live};
    });
    const unmatched=(lineItems||[]).filter(item=>!serviceBySku.has(item.serviceSku));
    const blocking=rows.filter(row=>row.required&&!row.canQuote);
    return {rows,blocking,unmatched,canCreate:blocking.length===0&&unmatched.length===0,requestedCount:rows.length,visibleCount:rows.length};
  }catch(error){return {rows:[],blocking:[],unmatched:[],canCreate:false,requestedCount:0,visibleCount:0,error:error.message};}
}
export function inspectSavedQuoteScope(scope,lineItems,serviceBySku){
  try{return inspectQuoteScope(requiredScopeComponents(scope),lineItems,serviceBySku);}
  catch(error){return {rows:[],blocking:[],unmatched:[],canCreate:false,requestedCount:0,visibleCount:0,error:error.message};}
}
export function assertOriginalScopeRetained(scope,requestedLineItems){
  validateLines(requestedLineItems);
  const required=requiredScopeComponents(scope).filter(c=>c.required);
  const selected=matchRows(required,requestedLineItems);
  const missing=required.filter((_,i)=>!selected.has(i)).map(row=>row.sku);
  if(missing.length)throw new QuoteScopeError('The original requested scope has required components missing or changed: '+missing.join(', ')+'. Review and explicitly revise the saved scope before creating a reduced quote.');
  return true;
}
