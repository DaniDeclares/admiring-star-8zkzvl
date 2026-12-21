#!/usr/bin/env node

/**
 * OWNER PERSONAL CANDIDATE MINER
 * Public-source discovery only. No login, DM, comment, follow, contact, or outreach.
 * Writes only evidence-backed candidate records to the existing owner-personal table.
 */

import { pathToFileURL } from 'node:url';

const UA='DANI-Owner-Personal-Candidate-Miner/1.0 (+public research; no contact)';
const SOURCE={
  name:'LavenderMarriageWorld:new',
  subreddit:'LavenderMarriageWorld',
  json:'https://www.reddit.com/r/LavenderMarriageWorld/new.json?limit=100&raw_json=1'
};

const male=/\b(?:m4f|male|man|guy|husband|\d{2}m|m\d{2})\b/i;
const explicitArrangement=/\b(?:lavender marriage|marriage of convenience|platonic marriage|platonic life partner|queerplatonic|qpp|co[- ]?parent(?:ing)? arrangement)\b/i;
const family=/\b(?:children|kids|child|family|father|dad|co[- ]?parent(?:ing)?)\b/i;
const financial=/\b(?:financial(?:ly)? stable|provider|career|accountant|engineer|doctor|lawyer|business owner|entrepreneur|professional|home owner|homeowner|stable income|steady job|employed)\b/i;
const bad=/\b(?:visa|green card|citizenship only|sugar daddy|allowance|pay me|send money|crypto|investment opportunity)\b/i;
const ageRe=/\b([2-6]\d)\s*(?:m|male|yo|years? old)\b/i;

function textOf(post){ return [post.title||'',post.selftext||''].join('\n').trim(); }
function ageOf(text){ const m=text.match(ageRe); return m?m[1]:null; }
function locationOf(text){
  const m=text.match(/\b(?:based in|living in|live in|from)\s+([A-Z][A-Za-z .,'-]{2,60})(?:[.\n,]|$)/);
  return m?m[1].trim():null;
}

function candidate(post){
  const body=textOf(post);
  if(!male.test(body)||!explicitArrangement.test(body)||bad.test(body)) return null;
  const hasFamily=family.test(body), hasFinancial=financial.test(body);
  if(!hasFamily||!hasFinancial) return null;

  const age=ageOf(body);
  const loc=locationOf(body);
  return {
    candidate_key:'HUSBAND:REDDIT:'+post.id,
    display_name:[age?age+'M':null,loc].filter(Boolean).join(' — ')||'Public Reddit candidate',
    source_url:'https://www.reddit.com'+post.permalink,
    source_system:'REDDIT_PUBLIC',
    public_age:age,
    public_location:loc,
    relationship_sought:body.slice(0,1800),
    career_financial_signals:(body.match(financial)?.[0]||'Public career/financial signal observed'),
    family_fit_status:'UNKNOWN_ASK',
    platonic_practical_fit:'EXPLICIT',
    red_flags:[],
    verified_facts:{
      public_post:true,
      explicit_arrangement:true,
      family_signal:true,
      financial_or_career_signal:true,
      reddit_post_id:post.id,
      subreddit:post.subreddit,
      observed_utc:new Date().toISOString()
    },
    owner_questions:[
      'Are six children and a blended household compatible with what you want?',
      'What does financial/provider stability mean in practice for you?',
      'What household, co-parenting and private-life boundaries would you expect?'
    ],
    why_interesting:'Public post explicitly combines a practical/platonic marriage model, family interest, and a career/financial stability signal.',
    confidence:0.70,
    verification_status:'PARTIAL',
    card_status:'REVIEW_READY',
    outreach_authorized:false,
    last_verified_at:new Date().toISOString(),
    updated_at:new Date().toISOString()
  };
}

// RSS is discovery-only: it cannot establish the existing mature/removed/deleted
// content gates. Do not synthesize those facts or fall back around access denial.
const SOURCE_TIMEOUT_MS=10_000;
function sourceError(reason,status){
  const err=new Error('NO_PUBLIC_CANDIDATE_SOURCE_REACHABLE: '+reason+(status===undefined?'':' (HTTP '+status+')'));
  err.code='NO_PUBLIC_CANDIDATE_SOURCE_REACHABLE';
  err.reason=reason;
  return err;
}

function validateListing(listing){
  if(listing?.kind!=='Listing'||!Array.isArray(listing?.data?.children)||listing.data.children.length>100){
    throw sourceError('SOURCE_INVALID_RESPONSE');
  }
  // An empty, structurally valid Listing is different from malformed input.
  return listing.data.children.map(child=>{
    const post=child?.data;
    if(child?.kind!=='t3'||!post||
       typeof post.id!=='string'||!(/^[a-z0-9]{1,16}$/i.test(post.id))||
       typeof post.subreddit!=='string'||post.subreddit.toLowerCase()!==SOURCE.subreddit.toLowerCase()||
       typeof post.permalink!=='string'||
       !new RegExp('^/r/'+SOURCE.subreddit+'/comments/'+post.id+'(?:/[a-z0-9_-]+)?/?$','i').test(post.permalink)||
       typeof post.title!=='string'||typeof post.selftext!=='string'||
       typeof post.author!=='string'||!post.author.trim()||
       typeof post.over_18!=='boolean'||
       !(post.removed_by_category===null||typeof post.removed_by_category==='string')){
      // Missing metadata is unknown, never evidence that a post is safe.
      throw sourceError('SOURCE_INVALID_POST_METADATA');
    }
    return post;
  });
}

async function fetchPosts(fetchImpl){
  let response;
  try{
    response=await fetchImpl(SOURCE.json,{
      method:'GET',
      headers:{'User-Agent':UA,'Accept':'application/json'},
      redirect:'error',
      signal:AbortSignal.timeout(SOURCE_TIMEOUT_MS)
    });
  }catch(e){
    throw sourceError(e?.name==='TimeoutError'||e?.name==='AbortError'?'SOURCE_TIMEOUT':'SOURCE_NETWORK_OR_REDIRECT_FAILURE');
  }
  if(!response.ok){
    const status=response.status;
    const reason=status===401||status===403?'SOURCE_ACCESS_DENIED':
      status===429?'SOURCE_RATE_LIMITED':status===404?'SOURCE_NOT_FOUND':'SOURCE_HTTP_UNAVAILABLE';
    throw sourceError(reason,status);
  }
  const mediaType=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if(mediaType!=='application/json'&&!/^application\/[a-z0-9.+-]+\+json$/.test(mediaType)){
    throw sourceError('SOURCE_INVALID_RESPONSE');
  }
  let listing;
  try{
    listing=await response.json();
  }catch(e){
    throw sourceError(e?.name==='TimeoutError'||e?.name==='AbortError'?'SOURCE_TIMEOUT':'SOURCE_INVALID_RESPONSE');
  }
  return {transport:'JSON',posts:validateListing(listing)};
}

async function supabase(fetchImpl,base,key,path,opts={}){
  const r=await fetchImpl(base+'/rest/v1/'+path,{
    ...opts,
    headers:{
      apikey:key,
      Authorization:'Bearer '+key,
      'Content-Type':'application/json',
      Prefer:opts.prefer||'',
      ...(opts.headers||{})
    }
  });
  const text=await r.text();
  if(!r.ok) throw new Error('Supabase HTTP '+r.status+(text.includes('exceed_db_size_quota')?' (exceed_db_size_quota)':''));
  return text?JSON.parse(text):null;
}

export async function runMiner({dryRun=false,base='',key='',fetchImpl=globalThis.fetch}={}){
  if(!dryRun&&(!base||!key)) throw new Error('Production Supabase credentials are required');
  const {transport,posts}=await fetchPosts(fetchImpl);
  const found=new Map();

  for(const post of posts){
    if(post.over_18||post.removed_by_category!==null||post.author==='[deleted]'||['[deleted]','[removed]'].includes(post.selftext.trim())) continue;
    const c=candidate(post);
    if(c) found.set(c.candidate_key,c);
  }

  if(dryRun){
    return {
      status:'DRY_RUN_COMPLETED',
      source:SOURCE.name,
      transport,
      scanned_posts:posts.length,
      qualified_candidates:found.size,
      production_write:false,
      outreach_authorized:false
    };
  }

  let upserted=0;
  for(const c of found.values()){
    await supabase(fetchImpl,base,key,'dd_owner_personal_candidates?on_conflict=candidate_key',{
      method:'POST',
      prefer:'resolution=merge-duplicates,return=minimal',
      body:JSON.stringify(c)
    });
    upserted++;
  }

  const refreshed=await supabase(fetchImpl,base,key,'rpc/dd_refresh_owner_personal_candidate_cards',{
    method:'POST',
    body:JSON.stringify({p_limit:25})
  });

  return {
    status:'COMPLETED',
    source:SOURCE.name,
    transport,
    scanned_posts:posts.length,
    qualified_candidates:found.size,
    upserted,
    hq_refresh:refreshed,
    outreach_authorized:false
  };
}

async function main(){
  const dryRun=process.argv.includes('--dry-run')||process.env.DANI_MINER_DRY_RUN==='1';
  const base=(process.env.PRODUCTION_SUPABASE_URL||'').replace(/\/+$/,'');
  const key=process.env.PRODUCTION_SUPABASE_SERVICE_ROLE_KEY||'';
  console.log(JSON.stringify(await runMiner({dryRun,base,key})));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(e=>{ console.error(e.message); process.exitCode=1; });
}
