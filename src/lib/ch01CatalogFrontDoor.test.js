import handler, { governedCH01FrontDoors, publicCatalogService, publicCommercialPriceResult } from '../../api-handlers/verify-commercial-intent.js';

import { createClient } from '@supabase/supabase-js';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const row = (sku, door, over = {}) => ({ sku, front_door_code: door, channel_code: 'CH01', status: 'LOCKED', customer_visible_candidate: true, disposition: 'FRONT_DOOR', ...over });

describe('catalog publishes the governed CH01 front door per service', () => {
 test('a SKU adjudicated to one door gets that door', () => {
  expect(governedCH01FrontDoors([row('DNI-01A-021', 'CH01-F01')]).get('DNI-01A-021')).toBe('CH01-F01');
 });
 test('a SKU adjudicated to several doors gets none, so the customer chooses', () => {
  expect(governedCH01FrontDoors([row('S', 'CH01-F01'), row('S', 'CH01-F02', { disposition: 'CONTROLLED_QUOTE' })]).has('S')).toBe(false);
 });
 test('unlocked, hidden, excluded or non-CH01 rows never publish a door', () => {
  const doors = governedCH01FrontDoors([
   row('A', 'CH01-F01', { status: 'DRAFT' }),
   row('B', 'CH01-F01', { customer_visible_candidate: false }),
   row('C', 'CH01-F01', { disposition: 'EXCLUDED' }),
   row('D', 'CH02-F01', { channel_code: 'CH02' }),
  ]);
  expect(doors.size).toBe(0);
 });
});

describe('public catalog never publishes internal economics', () => {
 test('internal cost, margin notes and legacy special prices are stripped; governed fields stay', () => {
  const out = publicCatalogService({ serviceId: 'DNI-04A-001', baseCustomerPrice: 149, checkoutEligible: false, checkoutGateReason: 'ECONOMICS_NOT_RECONCILED', approvedSpecialOfferCount: 1, internalCost: '1 hrs @ $75/hr', marginEconomics: '49.7%', approvedSpecialOffers: [{ price: 45 }] });
  expect(out).toEqual({ serviceId: 'DNI-04A-001', baseCustomerPrice: null, publicPriceLow: null, publicPriceHigh: null, publicPriceDisplay: 'Quote required', checkoutEligible: false, checkoutGateReason: 'ECONOMICS_NOT_RECONCILED', approvedSpecialOfferCount: 1 });
 });
});


describe('public commercial price confirmation', () => {
 test.each(['SERVICE_NOT_LIVE_READY:BLOCKED','QUOTE_REQUIRED','COMMERCIAL_NOT_SELL_NOW','FULFILLMENT_NOT_READY','ECONOMICS_NOT_RECONCILED'])('never freezes a charge when %s blocks checkout', reason => {
  expect(publicCommercialPriceResult({eligible:false,reason},140,'CH01')).toEqual({checkoutEligible:false,frozenPriceSnapshot:null,gateReason:reason});
 });
 test.each([null,undefined,0,-1,NaN,Infinity])('blocks non-payable amount %s', amount => {
  expect(publicCommercialPriceResult({eligible:true,price:140},amount,'CH01')).toEqual({checkoutEligible:false,frozenPriceSnapshot:null,gateReason:'GOVERNED_PRICE_UNAVAILABLE'});
 });
 test('rejects a CH01 mismatch between a display/gate price and the authoritative price', () => {
  expect(publicCommercialPriceResult({eligible:true,price:100,reason:'READY_FOR_DIRECT_CHECKOUT'},140,'CH01')).toEqual({checkoutEligible:false,frozenPriceSnapshot:null,gateReason:'GOVERNED_PRICE_MISMATCH'});
 });
 test('freezes a matching cleared CH01 amount', () => {
  expect(publicCommercialPriceResult({eligible:true,price:140,reason:'READY_FOR_DIRECT_CHECKOUT'},140,'CH01')).toEqual({checkoutEligible:true,frozenPriceSnapshot:140,gateReason:'READY_FOR_DIRECT_CHECKOUT'});
 });
 test('uses the verified channel amount on a non-CH01 path', () => {
  expect(publicCommercialPriceResult({eligible:true,price:140,reason:'READY_FOR_DIRECT_CHECKOUT'},330,'CH02')).toEqual({checkoutEligible:true,frozenPriceSnapshot:330,gateReason:'READY_FOR_DIRECT_CHECKOUT'});
 });
});
describe('public catalog fail closed', () => {
 test('missing eligibility never exposes a price', () => {
  expect(publicCatalogService({baseCustomerPrice:140,publicPriceLow:100,publicPriceHigh:200,publicPriceDisplay:'$100'})).toMatchObject({checkoutEligible:false,baseCustomerPrice:null,publicPriceLow:null,publicPriceHigh:null,publicPriceDisplay:'Quote required'});
 });
 test('a provider quota failure is an honest temporary outage, not a customer validation error', async () => {
  const keys=['SUPABASE_URL','PRODUCTION_SUPABASE_SECRET_KEY'];
  const prior=keys.map(key=>process.env[key]);
  const log=jest.spyOn(console,'error').mockImplementation(()=>{});
  try {
   process.env.SUPABASE_URL='https://example.invalid';
   process.env.PRODUCTION_SUPABASE_SECRET_KEY='synthetic-only';
   createClient.mockReturnValue({from:()=>({select:async()=>({data:null,error:{message:'synthetic exceed_db_size_quota'}})})});
   const res={status:jest.fn().mockReturnThis(),json:jest.fn()};
   await handler({method:'GET',query:{catalog:'1'}},res);
   expect(res.status).toHaveBeenCalledWith(503);
   expect(res.json).toHaveBeenCalledWith({success:false,code:'COMMERCIAL_SERVICE_UNAVAILABLE',error:'Service details are temporarily unavailable. Please try again later. No appointment or payment has been started.'});
  } finally {
   keys.forEach((key,index)=>{if(prior[index]===undefined)delete process.env[key];else process.env[key]=prior[index];});
   createClient.mockReset();
   log.mockRestore();
  }
 });
});
