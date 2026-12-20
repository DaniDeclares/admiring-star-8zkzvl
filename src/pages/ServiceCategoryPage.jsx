import DirectInquiryLinks from '../components/DirectInquiryLinks.jsx';
import { TopicInquiry } from '../components/InquiryServiceDirectory.jsx';
import './PublicJourney.css';
import React,{useEffect,useMemo,useState} from 'react';
import {useParams,Link} from 'react-router-dom';
import {ArrowRight,ChevronLeft} from 'lucide-react';
import {getServiceVisuals} from '../data/serviceVisuals2026.js';
import {groupServicesByBucket,groupServicesByEcosystem,groupedServices,priceValue,priceLabelFor,money,bucketByKey,HOME_ECOSYSTEMS} from '../data/serviceCatalogFamilies.js';

function ServiceCard({base,variants,hidePublicPrice=false}){
 const sorted=[...variants].sort((a,b)=>priceValue(a)-priceValue(b));
 const hasVariants=sorted.length>1;
 const lowest=sorted[0];
 const gated=sorted.some(service=>service.checkoutEligible!==true);
 const ctaLabel=hidePublicPrice||gated?'Request Custom Scope Quote':hasVariants?'Choose options':'Request service';
 const visual=getServiceVisuals(lowest.division,lowest.name,lowest.serviceId)[0];
 return <div className="rounded-2xl border border-[#ead9b3] bg-white overflow-hidden hover:border-[#caa24a] transition">
  {visual&&<div className="h-32 sm:h-40 overflow-hidden bg-[#eadfce]"><img src={visual.imageUrl} alt={visual.altText||`${base} service`} className="w-full h-full object-cover" loading="lazy"/></div>}
  <div className="p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><h3 className="font-black text-[#5a1624] text-lg leading-tight">{base}</h3><p className="mt-1 text-sm text-[#806d72]">{hasVariants?`${sorted.length} options available`:lowest.unit||'Service'}</p></div>
    <span className="shrink-0 font-black text-[#6b1f2b]">{hidePublicPrice?'Solicitation / quote':gated?'Quote required':hasVariants?`From ${money(priceValue(lowest))}`:priceLabelFor(lowest)}</span>
   </div>
   {gated&&<p className="mt-2 text-xs font-bold text-[#9b6b00]">Custom scope — we'll confirm exact pricing after intake.</p>}
   <a href={`/request-service?service=${encodeURIComponent(lowest.serviceId)}`} className="mt-3 inline-flex items-center gap-1 text-xs font-black uppercase tracking-wide text-[#855d15] hover:text-[#5a1624]">{ctaLabel}<ArrowRight className="w-4 h-4"/></a>
  </div>
 </div>;
}

export default function ServiceCategoryPage(){
 const {slug}=useParams();
 const [services,setServices]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[loadAttempt,setLoadAttempt]=useState(0);
 useEffect(()=>{
  let active=true;
  setLoading(true);setError('');
  fetch('/api/verify-commercial-intent?catalog=1').then(async r=>{
   const d=await r.json();
   if(!r.ok||!d.success||!Array.isArray(d.services))throw new Error('CATALOG_UNAVAILABLE');
   if(active)setServices(d.services);
  }).catch(()=>{if(active){setServices([]);setError('Live service details are temporarily unavailable.');}}).finally(()=>{if(active)setLoading(false);});
  return ()=>{active=false;};
 },[loadAttempt]);
 const bucketGroups=useMemo(()=>groupServicesByBucket(services),[services]);
 const match=useMemo(()=>bucketGroups.find(({bucket})=>bucket.key===slug),[bucketGroups,slug]);
 const knownBucket=bucketByKey(slug);
 const displayBucket=match?.bucket||knownBucket;
 const groups=match?groupedServices(match.items):[];
 // The Home & Resident Concierge bucket spans 7 real service_family values
 // covering very different jobs, so its page splits into 5 sub-sections
 // ("ecosystems") instead of one flat list. Every other bucket keeps the
 // single flat list it always had.
 const hidePublicPrice=slug==='government-procurement';
 const sections=useMemo(()=>{
  if(!match)return [];
  if(match.bucket.key==='home-resident-concierge'){
   return groupServicesByEcosystem(match.items).map(({ecosystem,items})=>({label:ecosystem.label,groups:groupedServices(items)}));
  }
  return [{label:null,groups:groupedServices(match.items)}];
 },[match]);
 return <div className="dd-j-page">
  <section className="dd-j-hero">
   <div className="dd-j-wrap dd-j-hero-inner">
    <div>
     <Link to="/services" className="dd-j-text"><ChevronLeft size={17} aria-hidden="true"/>All service areas</Link>
     <p className="dd-j-kicker">DANI DECLARES · SERVICES</p>
     <h1>{displayBucket?displayBucket.label:loading?'Loading…':'Service area not found'}</h1>
     {displayBucket&&<p>{displayBucket.tagline}{match? ` ${groups.length} service${groups.length===1?'':'s'} in this area.`:''}</p>}
     {displayBucket&&<div className="dd-j-actions"><TopicInquiry title={displayBucket.label} vendor={['property-facilities','business-admin-support','government-procurement','real-estate-closing'].includes(slug)}/><Link to="/request-service" className="dd-j-text">Online request form <ArrowRight size={17} aria-hidden="true"/></Link></div>}
    </div>
   </div>
  </section>
  <section aria-label="Available services" className="dd-j-wrap py-6 md:py-9">
   {error&&<div role="alert" className="dd-j-status"><strong>{error}</strong> <button type="button" className="underline font-bold" onClick={()=>setLoadAttempt(n=>n+1)}>Try again</button><DirectInquiryLinks /></div>}
   {loading?<div className="py-20 text-center text-[#756469]">Loading services…</div>:error?<div className="dd-j-directory"><p className="dd-j-kicker">Inquiry only</p><h2>{knownBucket?'Discuss your requirements':'Choose a service area'}</h2><p className="dd-j-copy">Live options, eligibility and pricing cannot be verified right now. No appointment or service is confirmed. {knownBucket?'Contact DANI to discuss the outcome you need.':'Return to the service directory to browse general inquiry topics.'}</p>{slug==='home-resident-concierge'&&<ul className="space-y-2 pl-5 list-disc">{HOME_ECOSYSTEMS.map(e=><li key={e.key}>{e.label}</li>)}</ul>}<div className="dd-j-actions">{knownBucket?<TopicInquiry title={knownBucket.label} vendor={slug==='government-procurement'||slug==='property-facilities'}/>:<Link className="dd-j-button" to="/services">Browse inquiry topics</Link>}</div></div>:!match?<div className="rounded-2xl bg-white border border-[#ead9b3] p-10 text-center"><h2 className="text-xl font-black text-[#5a1624]">{knownBucket?'No live services currently listed':'We couldn’t find that service area'}</h2><p className="mt-2 text-[#756469]">{knownBucket?'Contact DANI to ask about eligibility and availability.':'It may have moved.'} <Link to="/services" className="font-black text-[#855d15] hover:text-[#5a1624]">Browse all service areas</Link>.</p>{knownBucket&&<div className="dd-j-actions"><TopicInquiry title={knownBucket.label}/></div>}</div>:<div className="space-y-10">{sections.map((section,i)=><div key={section.label||i}>{section.label&&<h2 className="mb-4 text-xs font-black uppercase tracking-[.15em] text-[#9b6b00]">{section.label}</h2>}<div className="space-y-4">{section.groups.map(([base,variants])=><ServiceCard key={base} base={base} variants={variants} hidePublicPrice={hidePublicPrice}/>)}</div></div>)}</div>}
  </section>
 </div>;
}