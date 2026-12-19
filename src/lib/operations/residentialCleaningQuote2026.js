// Scope descriptions are inquiry prompts, not a guaranteed offer or price.
// Keep this fallback separate from the governed SKU catalog and checkout.
export const residentialCleaningOptions = Object.freeze([
  {value:'standard',label:'Standard cleaning / Resident Refresh',description:'For routine upkeep: discuss surface dusting, kitchen and bathroom surfaces, vacuuming, mopping and trash removal.'},
  {value:'deep',label:'Deep cleaning / Deep Structural Reset',description:'For a more detailed reset: discuss built-up grime, baseboards, edges, bathroom and kitchen detailing, and hard-to-reach areas.'},
  {value:'compare',label:'Compare both options'},
]);
export function residentialQuoteSummary(form, scope) {
  const option=residentialCleaningOptions.find(o=>o.value===scope.option);
  return [
    'Residential cleaning — scope inquiry, quote required',
    'Requested service: '+(option?.label||'Not selected'),
    'Square feet: '+(scope.sqft||'Not specified'),
    'Bedrooms: '+(scope.beds!==''?scope.beds:'Not specified'),
    'Bathrooms: '+(scope.baths||'Not specified'),
    'Condition: '+(scope.condition||'Not specified'),
    'Urgency: '+(scope.urgency||'Flexible'),
    'Additional work: '+(scope.extras||'None specified'),
    'Preferred timing (Eastern, not reserved): '+([form.requestedDate,form.requestedTime].filter(Boolean).join(' ')||'Flexible'),
    'Extra notes: '+(form.details||'None'),
  ].join('\n');
}
export function residentialQuotePayload(form, scope) {
  const option=residentialCleaningOptions.find(o=>o.value===scope.option);
  if(!option||!scope.sqft||scope.beds===''||!scope.baths||!scope.condition)throw new Error('Cleaning scope is incomplete');
  // Explicit allowlist: never forward a catalog SKU, price, community benefit,
  // commercial intent, referral or requestedStartAt from this quote-only entry.
  return {
    channelType:'B2C',commercialModel:'B2C',
    serviceType:option.label+' — quote request',
    name:form.name,email:form.email,phone:form.phone,
    locationAddress:form.locationAddress,locationCity:form.locationCity,
    locationState:form.locationState,locationZip:form.locationZip,
    budgetRange:form.budgetRange,
    details:residentialQuoteSummary(form,scope),
    timeline:([form.requestedDate,form.requestedTime].filter(Boolean).join(' ')||'Flexible')+' (Eastern; preference only)',
    requestedTimezone:'America/New_York',
  };
}
