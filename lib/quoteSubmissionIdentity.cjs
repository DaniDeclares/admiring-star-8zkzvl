const { createHash } = require('node:crypto');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])) : value;
function quoteIdentity(body,id){
 if(typeof id!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))throw new Error('INVALID_QUOTE_SUBMISSION_ID');
 return {submissionId:id.toLowerCase(),payloadHash:createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex')};
}
async function findQuoteReplay(tx,identity){
 // Lock only this random submission ID for the lifetime of the enclosing transaction.
 await tx.$queryRaw`select pg_advisory_xact_lock(hashtextextended(${identity.submissionId},0))::text as locked`;
 const rows=await tx.$queryRaw`select id,status,property_details->'quoteIntake'->>'payloadHash' as payload_hash from public.service_requests where property_details->'quoteIntake'->>'submissionId'=${identity.submissionId} limit 1`;
 const prior=rows[0];
 if(!prior)return null;
 if(prior.payload_hash!==identity.payloadHash)throw Object.assign(new Error('QUOTE_SUBMISSION_CONFLICT'),{code:'QUOTE_SUBMISSION_CONFLICT'});
 return {id:prior.id,status:prior.status};
}

exports.quoteIdentity = quoteIdentity;
exports.findQuoteReplay = findQuoteReplay;
