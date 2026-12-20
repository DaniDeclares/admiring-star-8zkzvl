import {residentialQuotePayload,residentialQuoteSummary} from './residentialCleaningQuote2026';
const form={name:'Example',email:'example@example.invalid',locationAddress:'Example street',locationCity:'Atlanta',locationState:'GA',locationZip:'30329',requestedDate:'2026-12-20',requestedTime:'11:30',details:'Kitchen',serviceId:'unsafe',frontDoorCode:'unsafe',commercialIntent:{frozenPriceSnapshot:1},requestedStartAt:'unsafe',channelType:'B2B'};
const scope={option:'compare',sqft:'700',beds:'1',baths:'1',condition:'Routine upkeep',urgency:'Same day / rush requested',extras:'Oven'};
test('cleaning quote captures preference and scope without a payable offer or booking hold',()=>{
 const p=residentialQuotePayload(form,scope);
 expect(p.channelType).toBe('B2C');
 expect(p.details).toContain('Square feet: 700');
 expect(p.details).toContain('Compare both options');
 expect(p.details).toContain('Same day / rush requested');
 expect(p.timeline).toContain('11:30');
 for(const field of ['serviceId','pricingServiceId','frontDoorCode','commercialIntent','requestedStartAt','frozenPriceSnapshot','referralCode'])expect(p).not.toHaveProperty(field);
});
test('scope email omits contact and street address',()=>{
 const s=residentialQuoteSummary(form,scope);
 expect(s).not.toContain(form.email);
 expect(s).not.toContain(form.locationAddress);
});
test('incomplete and unknown quote selections fail closed',()=>{
 expect(()=>residentialQuotePayload(form,{...scope,option:'unknown'})).toThrow();
 expect(()=>residentialQuotePayload(form,{...scope,beds:''})).toThrow();
});
