import { createEstimateEconomicsSnapshot } from './estimateAssignments2026.js';
import { assertOriginalScopeRetained, bindEstimateRequest, QuoteScopeError } from './quoteScopeIntegrity2026.js';
const CHANNELS = Object.freeze({ regular_resident: 'CH01', apartment_resident: 'CH01', property_manager: 'CH02', realtor: 'CH03', business: 'CH04', government: 'CH05' });
const ESTIMATE_CLIENT_TYPES = Object.freeze({ regular_resident: 'other', apartment_resident: 'renter', property_manager: 'property_manager', realtor: 'realtor', business: 'business', government: 'other' });
const money = value => Math.round(Number(value || 0) * 100) / 100;
const specialDivision = family => family === 'REAL ESTATE' ? '03' : ['BUSINESS ADMIN','BUSINESS FIELD','OFFICE'].includes(family) ? '04' : family === 'EVENT' ? '10' : '01';

function normalizeSpecialCanonicalSku(serviceId) {
  const raw = String(serviceId || '').trim();
  const token = raw.replace(/^DSS-CAN-/, '');
  const match = token.match(/^(DNI)(\d{2})([A-Z])(\d{3})$/);
  return match ? `DNI-${match[2]}${match[3]}-${match[4]}` : null;
}

function buildSpecialRow(s) {
  return {
    sku:s.service_id,
    canonicalSku:normalizeSpecialCanonicalSku(s.service_id),
    name:s.service_name,
    division_id:Number(specialDivision(s.family)),
    service_family:s.family,
    pricing_type:'SPECIALS_OWNER_EXECUTABLE',
    billing_cycle:'ONETIME',
    starting_price:Number(s.price),
    base_price_cents:Math.round(Number(s.price)*100),
    public_price_display: `${String.fromCharCode(36)}${Number(s.price).toFixed(2)}${s.unit && !['visit','project','service','flat','treatment','job','load','cycle','package','area','tree','wreath','section','mantel','rug','chair','sofa','mattress','mirror','bath','event','dispatch','audit log','delivery','run','walk','coordination','document','plan','minimum'].includes(s.unit) ? '/'+s.unit : ''}`,
    commercial_status:'CANONICAL_ACTIVE',
    commercial_intent_status:'SELL_NOW',
    governedOfferStatus:'SELL_NOW',
    fulfillmentGateStatus:'READY',
    quoteQuestions:[],
    sourceType:'DANI_SPECIALS',
    specialUnit:s.unit,
    specialPrice:Number(s.price),
    specialFamily:s.family
  };
}

/**
 * Resolve the two catalog populations into one operator-facing offer graph.
 * Exact canonical overlaps collapse; price conflicts remain attached as explicit
 * special variants; special-only rows remain standalone. No pricing authority is
 * silently overwritten here.
 */
export function resolveCanonicalOffers(governed, specials, governedStatusBySku = new Map()) {
  const governedBySku = new Map(governed.map(row => [row.sku, row]));
  const resolved = [];

  for (const special of specials) {
    const canonicalSku = special.canonicalSku;
    if (!canonicalSku) {
      resolved.push(special);
      continue;
    }

    const statusRows = governedStatusBySku.get(canonicalSku) || [];
    const hasSellNowGoverned = statusRows.some(row => row.commercial_offer_status === 'SELL_NOW');
    const hasAnyGoverned = statusRows.length > 0;
    const base = governedBySku.get(canonicalSku);

    // A special cannot resurrect a canonical service that governance has locked
    // away. If there is no governed row at all, it remains a special-only offer.
    if (hasAnyGoverned && !hasSellNowGoverned) {
      continue;
    }

    // Without an explicit governed status row, do not silently promote a
    // special into the governed offer graph. Production catalog loading
    // supplies these status rows before resolution.
    if (!hasAnyGoverned) {
      resolved.push({ ...special, sku:canonicalSku, sourceSpecialSku:special.sku, canonicalOnlySpecial:true });
      continue;
    }

    if (!base) {
      resolved.push({ ...special, sku:canonicalSku, sourceSpecialSku:special.sku, canonicalOnlySpecial:true });
      continue;
    }

    const exactCommercialMatch = Number(base.base_price_cents || 0) === Number(special.base_price_cents || 0)
      && String(base.name || '').trim().toLowerCase() === String(special.name || '').trim().toLowerCase();

    if (exactCommercialMatch) {
      // Exact duplicate/alias: preserve provenance for diagnostics but do not
      // expose a second operator selection.
      base.aliasSources = [...(base.aliasSources || []), special.sku];
      continue;
    }

    base.offerVariants = [
      ...(base.offerVariants || []),
      {
        ...special,
        variantType:'DANI_SPECIAL',
        commercialResolution:'UNRESOLVED_PRICE_CONFLICT',
        canonicalSku,
        displayLabel:`DANI SPECIAL CAMPAIGN — ${Number(special.specialPrice).toFixed(2)}`
      }
    ];
    base.hasCommercialConflict = true;
  }

  // Preserve governed rows that did not have a canonical special.
  for (const base of governed) {
    if (!resolved.includes(base)) resolved.push(base);
  }

  return resolved;
}

export async function getQuoteCatalog(supabase) {
  const { data: releaseRows, error: releaseError } = await supabase
    .from('dd_service_release_contract_v1')
    .select('canonical_sku,release_state,blocking_gate')
    .eq('release_state', 'LIVE_READY');
  if (releaseError) throw releaseError;

  const liveSkus = new Set((releaseRows || []).map(r => r.canonical_sku).filter(Boolean));
  if (!liveSkus.size) return [];

  const { data: offers, error } = await supabase.from('dd_governed_service_offers')
    .select('id,canonical_sku,service_name,division,commercial_object_type,commercial_offer_status,fulfillment_gate_status,runtime_service_id,pricing_rule_count,market_rule_count,channel_availability_count,priced_channel_count,ch01_a_priced,ch01_b_priced')
    .in('canonical_sku', [...liveSkus])
    .eq('commercial_offer_status', 'SELL_NOW')
    .order('division').order('canonical_sku');
  if (error) throw error;

  const ids = (offers || []).map(o => o.runtime_service_id).filter(Boolean);
  const { data: servicesById, error: serviceIdError } = ids.length ? await supabase.from('services').select('id,sku,name,service_family,pricing_type,billing_cycle,starting_price,base_price_cents,price_note,public_price_low,public_price_high,public_price_display,quote_input_schema,commercial_status,commercial_intent_status,resident_discount_eligible,is_active,intake_keywords').in('id', ids) : { data: [], error: null };
  if (serviceIdError) throw serviceIdError;
  const resolvedIds = new Set((servicesById || []).map(s => s.id));
  const missingSkus = (offers || []).filter(o => o.runtime_service_id && !resolvedIds.has(o.runtime_service_id)).map(o => o.canonical_sku).concat((offers || []).filter(o => !o.runtime_service_id).map(o => o.canonical_sku)).filter(Boolean);
  const { data: servicesBySku, error: skuError } = missingSkus.length ? await supabase.from('services').select('id,sku,name,service_family,pricing_type,billing_cycle,starting_price,base_price_cents,price_note,public_price_low,public_price_high,public_price_display,quote_input_schema,commercial_status,commercial_intent_status,resident_discount_eligible,is_active,intake_keywords').in('sku', [...new Set(missingSkus)]) : { data: [], error: null };
  if (skuError) throw skuError;
  const byId = new Map((servicesById || []).map(s => [s.id, s]));
  const bySku = new Map((servicesBySku || []).map(s => [s.sku, s]));
  const governed = (offers || []).map(o => {
    const s = byId.get(o.runtime_service_id) || bySku.get(o.canonical_sku) || {};
    return { ...s, sku:o.canonical_sku, canonicalSku:o.canonical_sku, name:o.service_name, division_id:Number(o.division), service_family:s.service_family || null, governedOfferStatus:o.commercial_offer_status, fulfillmentGateStatus:o.fulfillment_gate_status, commercial_status:s.commercial_status || o.commercial_offer_status, commercial_intent_status:s.commercial_intent_status || o.fulfillment_gate_status, publicPrice:s.public_price_display || (s.starting_price != null ? `Starting at ${Number(s.starting_price).toFixed(2)}` : 'Quote required'), quoteQuestions:s.quote_input_schema?.fields || [], sourceType:'GOVERNED', releaseState:'LIVE_READY' };
  });

  // DANI SPECIALS can only enter the operator graph when their canonical governed
  // counterpart is independently LIVE_READY. A special can never bypass release gates.
  const { data: specials, error: specialsError } = await supabase.from('danis_specials_offers')
    .select('service_id,family,service_name,unit,price,active,market')
    .eq('active', true).eq('market','GA').order('service_id');
  if (specialsError) throw specialsError;
  const specialRows = (specials || []).map(buildSpecialRow)
    .filter(s => s.canonicalSku && liveSkus.has(s.canonicalSku));

  return resolveCanonicalOffers(governed, specialRows, new Map());
}
// Quote pricing reads only ACTIVE + LOCKED rules, the same authority governedCommercialGate2026 uses.
// services.base_price_cents is a display column and is never a price source here.
export async function loadRules(supabase, serviceId, channelCode) {
  const { data, error } = await supabase.from('dd_service_pricing_rules').select('id,channel_code,pricing_type,billing_cycle,base_price_cents,resident_discount_eligible,lock_status,status').eq('service_id', serviceId).eq('channel_code', channelCode).eq('status', 'ACTIVE').eq('lock_status', 'LOCKED').order('effective_date',{ascending:false});
  if (error) throw error;
  return data || [];
}

// A canonical service can be SELL_NOW standalone AND separately eligible as an add-on
// with its own, typically lower, governed price -- same service identity, distinct
// commercial role. Only consulted when the line item is explicitly marked ADD_ON;
// PRIMARY/COMPANION lines always price at the service's normal standalone rate.
async function loadAddonRule(supabase, canonicalSku) {
  const { data, error } = await supabase.from('dd_service_addon_rules')
    .select('id,canonical_sku,addon_price_cents,status,eligible_parent_skus')
    .eq('canonical_sku', canonicalSku).eq('status', 'SELL_NOW').maybeSingle();
  if (error) throw error;
  return data || null;
}
async function resolveQuoteMarket(supabase, { state, city } = {}) {
  const stateCode=String(state||'').trim().toUpperCase();
  const cityName=String(city||'').trim();
  if(!stateCode) return { market:null, stateCode:null, resolution:'UNRESOLVED' };

  const {data:markets,error}=await supabase.from('dd_service_markets')
    .select('id,market_code,market_name,state_code,pricing_zone_code,dispatch_origin_code,status,notes')
    .eq('state_code',stateCode);
  if(error) throw error;
  const rows=markets||[];
  const exact=cityName ? rows.find(m=>String(m.market_name||'').trim().toLowerCase()===cityName.toLowerCase()) : null;
  const stateFallback=rows.find(m=>m.market_code===`${stateCode}_GENERAL`) || (stateCode==='SC'?rows.find(m=>m.market_code==='SC_GENERAL'):null);
  const market=exact||stateFallback||null;
  return {
    market,
    stateCode,
    city:cityName||null,
    resolution:exact?'EXACT_CITY':stateFallback?'STATE_FALLBACK':'STATE_ONLY'
  };
}

async function loadMarketRule(supabase, { marketId, serviceId, channelCode } = {}) {
  if(!marketId||!serviceId) return null;
  const {data,error}=await supabase.from('dd_service_market_pricing_rules')
    .select('id,market_id,service_id,pricing_rule_id,channel_code,subchannel_code,price_override_cents,status,notes')
    .eq('market_id',marketId)
    .eq('service_id',serviceId)
    .eq('channel_code',channelCode)
    .eq('status','OWNER_APPROVED')
    .order('updated_at',{ascending:false})
    .limit(1)
    .maybeSingle();
  if(error) throw error;
  return data||null;
}

export function isHourlyBilled(service, rule) {
  const pricingType = String(rule?.pricing_type || service?.pricing_type || '').toUpperCase();
  const billingCycle = String(rule?.billing_cycle || service?.billing_cycle || '').toUpperCase();
  return billingCycle === 'HOURLY' || pricingType === 'PER_HOUR' || pricingType.includes('HOURLY');
}

// DESIGN INVARIANT (Engine E -- Quote/Underwritten, locked 2026-09-19): `condition` and
// `scope_summary`, where a service's quote_input_schema collects them, are informational by
// design and must never independently modify the calculated price below. They exist to support
// staff scope review (see the SCOPE_REVIEW flag), not to drive an unapproved condition-based
// multiplier. Introducing condition-based pricing automation is a deliberate future commercial-
// policy decision requiring documented tiers/formulas/testing/re-audit -- do not add it here as
// an implicit fix.
// Fail closed: with no ACTIVE+LOCKED rule price, the display price on the service row is not authority.
// Only the server-resolved quote applies this (client previews call calculate() with no rule on purpose).
// Apparel and bedroom-tier models price from their own governed schema, and DANI specials carry their own price.
export function missingLockedPriceFlag(service, rule) {
  const schema = service?.quote_input_schema || {};
  if (service?.sourceType === 'DANI_SPECIALS') return null;
  if (schema.pricing_model === 'BEDROOM_TIER' || schema.ui_mode === 'APPAREL_PRODUCTION') return null;
  return rule?.base_price_cents == null ? 'NO_LOCKED_PRICE_RULE' : null;
}
function configuredBasePrice(service, rule, answers) {
  const schema = service?.quote_input_schema || {};
  const model = schema.pricing_model;
  const uiMode = schema.ui_mode;

  // D11 apparel remains a configured quote until the authoritative TOTAL-price formula is locked.
  // Historical 12/$300, 24/$540 and 50/$1,050 figures are deposit anchors (materials + partial
  // labor), not customer totals. Never freeze or collect them as if they were full quote totals.
  if (uiMode === 'APPAREL_PRODUCTION') {
    const starting = rule?.base_price_cents != null ? Number(rule.base_price_cents) / 100 : Number(service.starting_price || service.public_price_low || 0);
    return { base: starting, flags: ['APPAREL_TOTAL_PRICE_REVIEW'] };
  }

  if (model !== 'BEDROOM_TIER') return { base: rule?.base_price_cents != null ? Number(rule.base_price_cents) / 100 : Number(service.starting_price || service.public_price_low || 0), flags: [] };

  const bedroom = String(answers?.bedroom_count ?? '').trim();
  const tier = (schema.tiers || []).find(t => String(t.value) === bedroom);
  if (!tier) return { base: 0, flags: ['LAYOUT_REVIEW'] };
  return { base: Number(tier.price || 0), flags: [] };
}

export function validateQuoteLineContract(service, answers, lineItem, requestedLineItems) {
  const schema=service?.quote_input_schema;
  if(!schema?.ui_mode?.startsWith('SPECIALIZED_')) return;
  const fields=[...(schema.fields||[]),...(schema.commercial_inputs||[])];
  for(const field of fields){
    const value=answers?.[field.key];
    if(field.required && (value===undefined || value===null || String(value).trim()==='')){
      throw new Error(`Missing required quote input: ${field.label || field.key}.`);
    }
    if(value!==undefined && value!==null){
      if(Array.isArray(field.options) && field.options.length && !field.options.map(String).includes(String(value).trim())){
        throw new Error(`Invalid quote input for ${service.sku}: ${field.label || field.key}.`);
      }
      if(field.type==='number' || field.min!==undefined || field.max!==undefined){
        const numeric=Number(value);
        if(!Number.isFinite(numeric)) throw new Error(`Invalid numeric quote input for ${service.sku}: ${field.label || field.key}.`);
        if(field.min!==undefined && numeric < Number(field.min)) throw new Error(`Quote input below minimum for ${service.sku}: ${field.label || field.key}.`);
        if(field.max!==undefined && numeric > Number(field.max)) throw new Error(`Quote input exceeds maximum for ${service.sku}: ${field.label || field.key}.`);
      }
    }
  }
  if(lineItem?.componentRole==='COMPANION'){
    const parent=requestedLineItems.find(x=>String(x?.parentLineId||'')===String(lineItem?.parentLineId||''));
    if(!parent) throw new Error(`Companion ${lineItem.serviceSku} is missing its parent component.`);
    const parentResolvedSchema=parent.__resolvedService?.quote_input_schema;
    const allowed=(parentResolvedSchema?.companion_lines||[]).some(c=>String(c.sku)===String(lineItem.serviceSku));
    if(!allowed) throw new Error(`Companion ${lineItem.serviceSku} is not authorized by the parent service contract.`);
  }
  const declared=new Set(fields.map(f=>f.key));
  const enginePrimitives=new Set(['apply_resident_discount','apartment_resident']);
  for(const key of Object.keys(answers||{})){
    if(!declared.has(key) && !enginePrimitives.has(key) && ['quantity','hours','miles_one_way','materials_cost','pass_through_cost','tax_rate_percent','deposit_percent','apply_standard_travel','rush'].includes(key)){
      throw new Error(`Undeclared quote input for ${service.sku}: ${key}.`);
    }
  }
}

function underwritingTriggered(schema, answers) {
  return (schema?.fields || [])
    .filter(field => field.classification === 'UNDERWRITING')
    .some(field => {
      const value = answers?.[field.key];
      if (value === true) return true;
      const normalized = String(value ?? '').trim().toLowerCase();
      return ['heavy','severe','substantial','biohazard','smoke','high','restricted'].includes(normalized);
    });
}

export function calculate(service, rule, answers) {
  const a = answers || {};
  const pricingType = String(rule?.pricing_type || service.pricing_type || '').toUpperCase();
  const configured = configuredBasePrice(service, rule, a);
  const ruleBase = configured.base;
  let base = ruleBase;
  const reviewFlags = [...configured.flags];
  const model = service?.quote_input_schema?.pricing_model;
  if (model === 'BEDROOM_TIER' && Boolean(a.severe_pet_mess)) {
    const modifier = (service.quote_input_schema?.modifiers || []).find(m => m.key === 'severe_pet_mess');
    if (modifier) base += Number(modifier.amount || 0);
  }
  const quantity = Math.max(1, Number(a.quantity || 1));
  const hours = Math.max(0, Number(a.hours || 0));
  const hourly = isHourlyBilled(service, rule);
  if (hourly) base *= Math.max(1,hours || 1);
  else if (pricingType.includes('PER_UNIT') || pricingType.includes('PER_BASKET') || pricingType.includes('PER_ITEM')) base *= quantity;
  else if (service.sourceType === 'DANI_SPECIALS' && ['basket','bed','window','chair','tree','room','bath','hour','document'].includes(String(service.specialUnit||'').toLowerCase())) base *= quantity;
  const travelFee = Boolean(a.apply_standard_travel) ? Math.max(0,Number(a.miles_one_way||0)-15)*2.5 : 0;
  const materials = Math.max(0,Number(a.materials_cost||0));
  const sourcingFee = materials*0.10;
  const passThrough = Math.max(0,Number(a.pass_through_cost||0));
  const rushFee = Boolean(a.rush) ? (base+travelFee)*0.25 : 0;
  const residentDiscount = Boolean(a.apply_resident_discount) && Boolean(rule?.resident_discount_eligible ?? false);
  const discount = residentDiscount ? base*0.15 : 0;
  const subtotal = Math.max(0,base-discount+travelFee+rushFee+materials+sourcingFee+passThrough);
  const taxRate = Math.max(0,Number(a.tax_rate_percent||0));
  const tax = subtotal*taxRate/100;
  const total = subtotal+tax;
  const deposit = total*Math.min(100,Math.max(0,Number(a.deposit_percent||0)))/100;
  if (model === 'BEDROOM_TIER' && Boolean(a.specialized_carpet_extraction)) reviewFlags.push('SPECIALTY_CARPET_SCOPE');
  if (model === 'BEDROOM_TIER' && Boolean(a.abandoned_property_or_furniture)) reviewFlags.push('DEBRIS_FURNITURE_SCOPE');
  if (underwritingTriggered(service?.quote_input_schema, a)) reviewFlags.push('UNDERWRITING_REVIEW');
  if (service.sourceType !== 'DANI_SPECIALS' && service.commercial_intent_status && service.commercial_intent_status !== 'SELL_NOW') reviewFlags.push('FULFILLMENT_OR_COMMERCIAL_GATE');
  if (service.sourceType !== 'DANI_SPECIALS' && ['VARIABLE_QUOTE','BESPOKE_SOW','SOW','SOW_PROCUREMENT','QUOTE','STARTING_AT','CONFIGURED'].some(t=>pricingType.includes(t))) reviewFlags.push('SCOPE_REVIEW');
  if (travelFee>0) reviewFlags.push('TRAVEL_CONFIRMATION');
  if (materials>0) reviewFlags.push('MATERIALS_CONFIRMATION');
  if (passThrough>0) reviewFlags.push('PASS_THROUGH_CONFIRMATION');
  if (taxRate===0) reviewFlags.push('TAX_REVIEW');
  if (Number(a.manual_base_price||0)>0) reviewFlags.push('MANUAL_BASE_IGNORED_GOVERNED_PRICING');
  return { baseSubtotal:money(base), residentDiscount:money(discount), travelFee:money(travelFee), rushFee:money(rushFee), materials:money(materials), sourcingFee:money(sourcingFee), passThrough:money(passThrough), tax:money(tax), taxRate, estimatedTotal:money(total), depositDue:money(deposit), reviewFlags, needsReview:reviewFlags.length>0, isHourly:hourly, ratePerUnit:money(ruleBase) };
}

// loadRules returns newest effective_date first; the newest rule carrying a price wins.
export function selectBaseRule(rules) {
  const list = Array.isArray(rules) ? rules : [];
  return list.find(r=>r.base_price_cents!=null)||list[0]||null;
}

async function resolveQuoteLine(supabase, serviceSku, channelCode, marketContext = null, componentRole = 'PRIMARY') {
  const sku = String(serviceSku || '').trim();
  if (!sku) throw new Error('Choose a service.');

  const canonicalSku = sku.startsWith('DSS-') ? normalizeSpecialCanonicalSku(sku) : sku;
  if (!canonicalSku) throw new Error(`Service ${sku} has no governed canonical identity.`);

  const { data: release, error: releaseError } = await supabase
    .from('dd_service_release_contract_v1')
    .select('canonical_sku,release_state,blocking_gate')
    .eq('canonical_sku', canonicalSku)
    .maybeSingle();
  if (releaseError) throw releaseError;
  if (!release || release.release_state !== 'LIVE_READY') {
    throw new Error(`Service ${canonicalSku} is not LIVE_READY. Blocking gate: ${release?.blocking_gate || 'CANONICAL_IDENTITY'}.`);
  }

  if (sku.startsWith('DSS-')) {
    const { data: special, error: specialError } = await supabase
      .from('danis_specials_offers')
      .select('service_id,family,service_name,unit,price,active,market')
      .eq('service_id', sku).eq('active', true).eq('market', 'GA').maybeSingle();
    if (specialError) throw specialError;
    if (!special) throw new Error('That DANI SPECIALS service could not be resolved.');
    return {
      offer: { canonical_sku: canonicalSku, service_name: special.service_name, division: specialDivision(special.family), commercial_offer_status:'SELL_NOW', fulfillment_gate_status:'READY' },
      service: { sku:canonicalSku, name:special.service_name, service_family:special.family, pricing_type:'SPECIALS_OWNER_EXECUTABLE', billing_cycle:'ONETIME', starting_price:Number(special.price), public_price_display:`${Number(special.price).toFixed(2)}`, commercial_intent_status:'SELL_NOW', sourceType:'DANI_SPECIALS', specialUnit:special.unit, specialPrice:Number(special.price) },
      rule: null
    };
  }

  const { data: governedOffer, error: offerError } = await supabase
    .from('dd_governed_service_offers')
    .select('canonical_sku,service_name,division,commercial_offer_status,fulfillment_gate_status,runtime_service_id')
    .eq('canonical_sku', canonicalSku).eq('commercial_offer_status','SELL_NOW')
    .maybeSingle();
  if (offerError) throw offerError;
  if (!governedOffer?.runtime_service_id) throw new Error(`Service ${canonicalSku} is not currently quoteable.`);

  const { data: governedService, error: serviceError } = await supabase
    .from('services').select('*').eq('id', governedOffer.runtime_service_id).maybeSingle();
  if (serviceError) throw serviceError;
  if (!governedService) throw new Error(`The service record ${canonicalSku} could not be resolved.`);

  const rules = await loadRules(supabase, governedService.id, channelCode);
  const baseRule=selectBaseRule(rules);
  const marketRule=marketContext?.market?.id ? await loadMarketRule(supabase,{marketId:marketContext.market.id,serviceId:governedService.id,channelCode}) : null;
  let rule=marketRule?.price_override_cents!=null
    ? {...(baseRule||{}),base_price_cents:marketRule.price_override_cents,market_rule_id:marketRule.id,market_code:marketContext.market.market_code,market_pricing_status:marketRule.status}
    : baseRule;
  let addonPricingApplied=false;
  if (componentRole==='ADD_ON') {
    const addonRule=await loadAddonRule(supabase, canonicalSku);
    if (addonRule) {
      rule={...(rule||{}),base_price_cents:addonRule.addon_price_cents,pricing_source:'ADD_ON_RULE',addon_rule_id:addonRule.id};
      addonPricingApplied=true;
    }
  }
  return { offer:governedOffer, service:governedService, rule, marketRule, addonPricingApplied };
}
export function aggregateQuoteCalculations(lineItems) {
  const totals = lineItems.reduce((acc, item) => {
    const c=item.calculation;
    acc.baseSubtotal+=Number(c.baseSubtotal||0);
    acc.residentDiscount+=Number(c.residentDiscount||0);
    acc.travelFee+=Number(c.travelFee||0);
    acc.rushFee+=Number(c.rushFee||0);
    acc.materials+=Number(c.materials||0);
    acc.sourcingFee+=Number(c.sourcingFee||0);
    acc.passThrough+=Number(c.passThrough||0);
    acc.tax+=Number(c.tax||0);
    acc.estimatedTotal+=Number(c.estimatedTotal||0);
    acc.depositDue+=Number(c.depositDue||0);
    acc.reviewFlags.push(...(c.reviewFlags||[]));
    if(c.needsReview) acc.needsReview=true;
    return acc;
  },{baseSubtotal:0,residentDiscount:0,travelFee:0,rushFee:0,materials:0,sourcingFee:0,passThrough:0,tax:0,estimatedTotal:0,depositDue:0,reviewFlags:[],needsReview:false});
  return Object.fromEntries(Object.entries(totals).map(([k,v])=>Array.isArray(v)||typeof v==='boolean'?[k,v]:[k,money(v)]));
}

export async function createEstimate(supabase, body) {
  const updateEstimateId=String(body.updateEstimateId||'').trim()||null;
  let existingEstimate=null;
  if(updateEstimateId){
    const {data,error}=await supabase.from('dd_estimates').select('id,public_reference,estimate_status,service_request_id').eq('id',updateEstimateId).maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('Saved estimate not found.');
    existingEstimate=data;
  }
  const requestId=bindEstimateRequest(existingEstimate,body.requestId);
  let sourceRequest=null;
  let sourceLeadId=null;
  if(requestId){
    const {data:req,error:reqError}=await supabase.from('service_requests').select('id,lead_id,scope_snapshot').eq('id',requestId).maybeSingle();
    if(reqError) throw reqError;
    if(!req) throw new Error('The originating website request could not be found. Refresh the request and try again.');
    sourceRequest=req;
    sourceLeadId=req.lead_id||null;
  }
  const serviceSku=String(body.serviceSku||'').trim();
  if(!serviceSku) throw new Error('Choose a service.');
  const clientType=String(body.clientType||'business');
  const channelCode=CHANNELS[clientType]||'CH04';
  const marketContext=await resolveQuoteMarket(supabase,{state:body.state||'GA',city:body.city||''});
  if (body.lineItems!=null && (!Array.isArray(body.lineItems)||!body.lineItems.length)) throw new QuoteScopeError('Malformed or empty quote line items.');
  const requestedLineItems = Array.isArray(body.lineItems) && body.lineItems.length
    ? body.lineItems
    : [{ serviceSku: body.serviceSku, answers: body.answers || {} }];
  if (requestedLineItems.length > 25) throw new Error('An estimate can contain at most 25 service components.');
  assertOriginalScopeRetained(sourceRequest?.scope_snapshot, requestedLineItems);
  const resolvedLineItems = [];
  for (const item of requestedLineItems) {
    const itemSku = String(item?.serviceSku || '').trim();
    if (!itemSku) throw new Error('Every package component must have a service.');
    const itemAnswers = { ...(item.answers || {}), apply_resident_discount:false, apartment_resident:clientType==='apartment_resident' };
    const itemComponentRole=String(item?.componentRole||'PRIMARY');
    const resolved = await resolveQuoteLine(supabase, itemSku, channelCode, marketContext, itemComponentRole);
    item.__resolvedService=resolved.service;
    const calcService = {
      ...resolved.service,
      commercial_intent_status: resolved.offer.fulfillment_gate_status==='READY'
        ? (resolved.offer.commercial_offer_status==='SELL_NOW'?'SELL_NOW':resolved.offer.commercial_offer_status)
        : resolved.offer.fulfillment_gate_status
    };
    validateQuoteLineContract(calcService, itemAnswers, item, requestedLineItems);
    const calculation = calculate(calcService, resolved.rule, itemAnswers);
    const noLockedPrice = missingLockedPriceFlag(calcService, resolved.rule);
    if (noLockedPrice) {
      calculation.reviewFlags = [...new Set([...(calculation.reviewFlags || []), noLockedPrice])];
      calculation.needsReview = true;
    }
    const marketNeedsReview = marketContext.stateCode==='SC' && !resolved.marketRule;
    if(marketNeedsReview){
      calculation.reviewFlags=[...new Set([...(calculation.reviewFlags||[]),'SC_MARKET_RESEARCH_REQUIRED'])];
      calculation.needsReview=true;
    } else if(marketContext.market && !resolved.marketRule) {
      calculation.reviewFlags=[...new Set([...(calculation.reviewFlags||[]),'MARKET_BASELINE_USED'])];
      calculation.needsReview=true;
    }
    if (itemComponentRole==='ADD_ON' && !resolved.addonPricingApplied) {
      // Asked to price this as an add-on, but no governed add-on rule exists yet for
      // this SKU -- fall back to its standalone price (already computed above) rather
      // than inventing a discount, and make that fallback visible for review.
      calculation.reviewFlags=[...new Set([...(calculation.reviewFlags||[]),'ADD_ON_PRICE_NOT_GOVERNED_USED_STANDALONE'])];
      calculation.needsReview=true;
    }
    resolvedLineItems.push({
      serviceSku:itemSku,
      canonicalSku:resolved.offer.canonical_sku,
      serviceName:resolved.offer.service_name,
      sourceType:resolved.service.sourceType||'GOVERNED',
      divisionId:resolved.service.division_id||resolved.offer.division||'01',
      runtimeServiceId:resolved.service.id||resolved.offer.runtime_service_id||null,
      publicPrice:resolved.service.public_price_display||resolved.service.price_note||(resolved.service.starting_price!=null?`Starting at ${Number(resolved.service.starting_price).toFixed(2)}`:'Quote required'),
      parentLineId:item?.parentLineId||null,
      parentServiceSku:item?.parentServiceSku||null,
      componentRole:item?.componentRole||'PRIMARY',
      answers:itemAnswers,
      marketSnapshot:{
        marketId:marketContext.market?.id||null,
        marketCode:marketContext.market?.market_code||null,
        stateCode:marketContext.stateCode,
        city:marketContext.city,
        resolution:marketContext.resolution,
        marketStatus:marketContext.market?.status||null,
        marketRuleId:resolved.marketRule?.id||null,
        marketPricingStatus:resolved.marketRule?.status||null,
        pricingSource:resolved.marketRule?'OWNER_APPROVED_MARKET_OVERRIDE':'BASE_SERVICE_RULE'
      },
      calculation
    });
  }
  const primary = resolvedLineItems[0];
  const calculation = aggregateQuoteCalculations(resolvedLineItems);

  // Package pricing is re-resolved and re-validated here, server-side, against
  // dd_governed_packages -- never trusted from the client. Quote Builder may suggest a
  // package match client-side, but the price that lands on the frozen estimate always
  // comes from this authoritative lookup.
  const packageCode = String(body.packageCode || '').trim();
  if (packageCode) {
    const { data: pkg, error: pkgError } = await supabase.from('dd_governed_packages')
      .select('id,package_code,package_name,commercial_offer_status,package_price_cents,pricing_type,dd_governed_package_components(canonical_sku,is_required)')
      .eq('package_code', packageCode).maybeSingle();
    if (pkgError) throw pkgError;
    if (!pkg || pkg.commercial_offer_status !== 'SELL_NOW') throw new Error('That package is not currently authorized for sale.');
    const requiredSkus = (pkg.dd_governed_package_components || []).filter(c => c.is_required).map(c => c.canonical_sku);
    const selectedSkus = new Set(resolvedLineItems.map(li => li.canonicalSku));
    const missing = requiredSkus.filter(sku => !selectedSkus.has(sku));
    if (missing.length) throw new Error(`This package requires ${missing.join(', ')} to be included before it can be applied.`);
    if (pkg.pricing_type === 'FIXED_PACKAGE') {
      if (pkg.package_price_cents == null) throw new Error('This package has no governed price set yet.');
      // Package economics are the package's own governed price, not the arithmetic sum
      // of its components -- the delta is recorded as an explicit, itemized adjustment
      // rather than silently changing any component's own price.
      const packagePrice = money(pkg.package_price_cents / 100);
      const componentSum = calculation.baseSubtotal;
      const delta = money(packagePrice - componentSum);
      calculation.packageCode = pkg.package_code;
      calculation.packageName = pkg.package_name;
      calculation.packagePriceAdjustment = delta;
      calculation.baseSubtotal = packagePrice;
      calculation.estimatedTotal = money(calculation.estimatedTotal + delta);
      calculation.reviewFlags = [...new Set([...(calculation.reviewFlags || []), 'PACKAGE_PRICE_OVERRIDE_APPLIED'])];
      calculation.needsReview = true;
    } else {
      // SUM_OF_COMPONENTS: the package's own pricing rule says to use the sum of its
      // governed component prices, so no override is applied -- just record which
      // package this was sold under, for provenance.
      calculation.packageCode = pkg.package_code;
      calculation.packageName = pkg.package_name;
    }
  }

  if (!requestId && !updateEstimateId) {
    const channelType = clientType === 'property_manager' ? 'B2B_APT' : clientType === 'realtor' ? 'B2B_RE' : clientType === 'government' ? 'B2G' : clientType === 'business' ? 'B2B' : 'B2C';
    const { data: lead, error: leadError } = await supabase.from('leads').insert({
      full_name: String(body.clientName || '').trim() || null,
      email: String(body.clientEmail || '').trim() || null,
      phone: String(body.clientPhone || '').trim() || null,
      organization_name: String(body.organizationName || '').trim() || null,
      status: 'new',
      notes: 'Sales-created quote during live customer call.'
    }).select('id').single();
    if (leadError) throw leadError;
    const { data: createdRequest, error: requestError } = await supabase.from('service_requests').insert({
      lead_id: lead.id,
      organization_id: body.organizationId || null,
      service_category: channelType === 'B2B_APT' ? 'PROPERTY_OPERATIONS' : channelType === 'B2B_RE' ? 'REAL_ESTATE' : channelType === 'B2G' ? 'GOVERNMENT' : 'BUSINESS_SOLUTIONS',
      service_needed: primary.serviceName || primary.serviceSku,
      location_address: String(body.locationAddress || '').trim() || null,
      timeline: String(body.timeline || '').trim() || null,
      request_details: String(body.clientNotes || '').trim() || 'Quote created during a live sales call.',
      property_details: { operationsRouting: { channelType, workflow: 'B2B_PROPOSAL', source: 'SALES_CALL' }, pricingServiceId: primary.serviceSku, source: 'SALES_CALL' },
      status: 'PROPOSAL_PENDING',
      priority: String(body.priority || 'normal')
    }).select('id,lead_id').single();
    if (requestError) throw requestError;
    sourceRequest = createdRequest;
    sourceLeadId = lead.id;
  }

  calculation.reviewFlags=[...new Set(calculation.reviewFlags)];
  const service = {
    division_id:primary.divisionId,
    sourceType:primary.sourceType,
    public_price_display:primary.publicPrice
  };
  const offer = { canonical_sku:primary.canonicalSku, service_name:primary.serviceName, division:primary.divisionId };
  const publicReference=existingEstimate?.public_reference||`EST-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;
  const payload={public_reference:publicReference,division_slug:String(service.division_id||offer.division||'01').padStart(2,'0'),source_slug:resolvedLineItems.length>1?'package_quote':(service.sourceType==='DANI_SPECIALS'?'danis_specials_owner_quote':'admin_quote_builder'),lead_id:sourceLeadId,service_request_id:sourceRequest?.id||null,client_name:String(body.clientName||'').trim()||null,client_phone:String(body.clientPhone||'').trim()||null,client_email:String(body.clientEmail||'').trim()||null,client_type:ESTIMATE_CLIENT_TYPES[clientType]||'other',organization_name:String(body.organizationName||'').trim()||null,location_address:String(body.locationAddress||'').trim()||null,city:String(body.city||'').trim()||null,state:String(body.state||'GA').trim().toUpperCase()||null,zip_code:String(body.zipCode||'').trim()||null,market_id:marketContext.market?.id||null,market_code:marketContext.market?.market_code||null,jurisdiction_snapshot:{stateCode:marketContext.stateCode,city:marketContext.city,marketCode:marketContext.market?.market_code||null,marketName:marketContext.market?.market_name||null,pricingZoneCode:marketContext.market?.pricing_zone_code||null,dispatchOriginCode:marketContext.market?.dispatch_origin_code||null,resolution:marketContext.resolution,marketStatus:marketContext.market?.status||null,capturedAt:new Date().toISOString()},timeline:String(body.timeline||'').trim()||null,rush_requested:Boolean(primary.answers.rush),requested_date:body.requestedDate||null,intake_answers:{serviceSku:primary.serviceSku,serviceName:primary.serviceName,originalClientType:clientType,channelCode,sourceType:primary.sourceType,marketSnapshot:{marketId:marketContext.market?.id||null,marketCode:marketContext.market?.market_code||null,stateCode:marketContext.stateCode,city:marketContext.city,resolution:marketContext.resolution,marketStatus:marketContext.market?.status||null},answers:primary.answers,lineItems:resolvedLineItems,pricingSnapshot:{capturedAt:new Date().toISOString(),package:true,lineItems:resolvedLineItems,reviewFlags:calculation.reviewFlags,...calculation}},client_notes:String(body.clientNotes||'').trim()||null,internal_notes:String(body.internalNotes||'').trim()||null,estimate_status:body.preserveEstimateStatus && existingEstimate ? existingEstimate.estimate_status : (calculation.needsReview?'needs_review':'estimated'),priority:String(body.priority||'normal'),base_subtotal:calculation.baseSubtotal,addon_subtotal:Math.max(0,calculation.baseSubtotal-(resolvedLineItems[0]?.calculation.baseSubtotal||0)),travel_fee:calculation.travelFee,rush_fee:calculation.rushFee,supplies_fee:calculation.sourcingFee+calculation.materials,pass_through_fee:calculation.passThrough,tax_amount:calculation.tax,estimated_total:calculation.estimatedTotal,deposit_due:calculation.depositDue,quote_disclaimer:'Estimate generated from the current DANI DECLARES commercial catalog. Package components retain their individual quote inputs and governed pricing snapshots. Final price remains subject to scope, location, materials/pass-throughs, fulfillment authorization, tax review and applicable service-specific gates.'};
  let estimate, estimateError;
  if(updateEstimateId){
    const result=await supabase.from('dd_estimates').update(payload).eq('id',updateEstimateId).select('id,public_reference,estimate_status,estimated_total,deposit_due,quote_disclaimer').single();
    estimate=result.data; estimateError=result.error;
  }else{
    const result=await supabase.from('dd_estimates').insert(payload).select('id,public_reference,estimate_status,estimated_total,deposit_due,quote_disclaimer').single();
    estimate=result.data; estimateError=result.error;
  }
  if(estimateError) throw estimateError;
  const economics = await createEstimateEconomicsSnapshot(supabase, { estimateId:estimate.id, resolvedLineItems, calculation, fulfillmentPlan:Array.isArray(body.fulfillmentPlan)?body.fulfillmentPlan:[], actorUserId:body.actorUserId||null, channelCode });
  const { data: refreshedEstimate, error: refreshError } = await supabase.from('dd_estimates').select('id,public_reference,estimate_status,estimated_total,deposit_due,quote_disclaimer,economics_status,assignment_readiness_status,active_economics_snapshot_id').eq('id',estimate.id).single();
  if(refreshError) throw refreshError;
  return {estimate:refreshedEstimate,service:{sku:offer.canonical_sku,name:offer.service_name,publicPrice:service.public_price_display||service.price_note||(service.starting_price!=null?`Starting at ${Number(service.starting_price).toFixed(2)}`:'Quote required')},calculation,economics};
}
/**
 * Resolve the two catalog populations into one operator-facing offer graph.
 * Exact canonical overlaps collapse; price conflicts remain attached as explicit
 * special variants; special-only rows remain standalone. No pricing authority is
 * silently overwritten here.
 */
