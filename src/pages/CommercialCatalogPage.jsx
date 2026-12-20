import React,{useEffect,useMemo,useState} from 'react';
import {useLocation,Link} from 'react-router-dom';
import {ArrowRight,Search,X} from 'lucide-react';
import {destinationFor} from './ConnectPage';
import {getFamilyVisuals} from '../data/serviceVisuals2026.js';
import DirectInquiryLinks from '../components/DirectInquiryLinks.jsx';
import InquiryServiceDirectory from '../components/InquiryServiceDirectory.jsx';
import './PublicJourney.css';
import {PACKAGE_INTAKE_SCOPE_GROUPS} from '../data/packageScopeInquiry2026.js';
import {AUDIENCE_LABELS,AUDIENCE_BUCKETS,groupServicesByBucket,groupedServices} from '../data/serviceCatalogFamilies.js';

export default function CommercialCatalogPage({context='services'}){
 const isPackages=context==='packages';
 const location=useLocation();
 const audience=useMemo(()=>new URLSearchParams(location.search).get('audience'),[location.search]);
 const audienceBuckets=audience&&AUDIENCE_BUCKETS[audience];
 const [services,setServices]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[q,setQ]=useState(''),[loadAttempt,setLoadAttempt]=useState(0);
 useEffect(()=>{
  let active=true;
  setLoading(true);setError('');
  fetch('/api/verify-commercial-intent?catalog=1').then(async r=>{
   const d=await r.json();
   if(!r.ok||!d.success||!Array.isArray(d.services))throw new Error('CATALOG_UNAVAILABLE');
   if(active)setServices(d.services);
  }).catch(()=>{if(active){setServices([]);setError('We could not load services right now. Please try again.');}})
   .finally(()=>{if(active)setLoading(false);});
  return ()=>{active=false;};
 },[loadAttempt]);
 const bucketGroups=useMemo(()=>groupServicesByBucket(services),[services]);
 const audienceFilteredGroups=useMemo(()=>{if(!audienceBuckets)return bucketGroups;return bucketGroups.filter(({bucket})=>audienceBuckets.includes(bucket.key));},[bucketGroups,audienceBuckets]);
 const visibleGroups=useMemo(()=>{const needle=q.trim().toLowerCase();if(!needle)return audienceFilteredGroups;return audienceFilteredGroups.map(({bucket,items})=>({bucket,items:items.filter(s=>`${s.name} ${s.family}`.toLowerCase().includes(needle))})).filter(({items})=>items.length);},[audienceFilteredGroups,q]);
 return <div className="dd-j-page">
  <section className="dd-j-hero has-photo">
    <div className="dd-j-wrap dd-j-hero-inner">
      <div>
        <p className="dd-j-kicker">DANI DECLARES · {isPackages?'SCOPE & PACKAGES':'SERVICES'}</p>
        <h1>{isPackages?'Start with the scope.':'Find the work you need handled.'}</h1>
        <p>{isPackages?'A package is a defined combination of work, not a one-size-fits-all promise. Describe the outcome and confirm an approved scope and quote before booking.':'Explore home, property, real estate, business, events and field support. Start with the work you need done; we confirm the right service and availability.'}</p>
        <div className="dd-j-actions">
          <a href="#service-discovery" className="dd-j-button">Explore service areas ↓</a>
          <Link to="/request-service" className="dd-j-text">Describe your project <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
      </div>
      <figure>
        <img src="/images/dani-batch/pexels-pavel-danilyuk-7937734.jpg" alt="Professionals coordinating projects and field work" fetchPriority="high" />
        <figcaption>Illustrative photography; scope and availability are confirmed during inquiry.</figcaption>
      </figure>
    </div>
  </section>
  {isPackages&&<section className="border-y border-[var(--dd-border-gold)] bg-[var(--dd-cream)]" aria-labelledby="scope-pathways-title">
    <div className="mx-auto max-w-7xl px-5 py-10 sm:px-8 md:py-14">
      <p className="text-xs font-black uppercase tracking-[.17em] text-[var(--dd-burgundy)]">32 existing scope definitions · inquiry only</p>
      <h2 id="scope-pathways-title" className="mt-3 max-w-3xl font-serif text-3xl font-bold text-[var(--dd-burgundy-deep)] sm:text-4xl">Explore package scopes by who needs the work handled.</h2>
      <p className="mt-4 max-w-4xl text-sm leading-7 text-[var(--dd-ink)]">These are DANI's existing intake-only scope definitions, not published, fixed-price packages. Exact component availability, eligibility, timing, and an itemized quote are confirmed through the appropriate request process. No instant booking or package price is implied.</p>
      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        {PACKAGE_INTAKE_SCOPE_GROUPS.map(group=><details key={group.key} className="group rounded-2xl border border-[var(--dd-border-gold)] bg-white p-5 shadow-sm" open={group.key==='CH01'||undefined}>
          <summary className="flex cursor-pointer items-center justify-between gap-3 text-[var(--dd-burgundy-deep)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dd-burgundy)]">
            <span className="text-lg font-bold">{group.label}</span><span className="shrink-0 rounded-full bg-[var(--dd-cream)] px-3 py-1 text-xs font-bold text-[var(--dd-burgundy)]">{group.items.length} scope pathways</span>
          </summary>
          <ul className="mt-5 space-y-2 border-t border-[var(--dd-border-gold)] pt-4">{group.items.map(name=><li key={name} className="flex items-start gap-2 text-sm leading-6 text-[var(--dd-ink)]"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--dd-burgundy)]"/>{name}</li>)}</ul>
          <p className="mt-4 text-xs font-semibold text-[var(--dd-burgundy)]">Scope inquiry only · Component-based quote · Subject to review</p>
        </details>)}
      </div>
      <div className="mt-7 flex flex-col items-stretch gap-4 rounded-2xl border border-[var(--dd-border-gold)] bg-white p-5 sm:flex-row sm:items-center">
        <p className="w-full max-w-2xl text-sm leading-6 text-[var(--dd-ink)] sm:w-auto sm:min-w-[220px] sm:flex-1">Looking for a combined outcome rather than one service? Describe it once and DANI can determine the next governed scope and quote step.</p>
        <Link to={destinationFor("/request-service",location.search)} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--dd-burgundy)] sm:w-auto px-5 py-3 text-sm font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--dd-burgundy)]">Request a scoped quote <ArrowRight className="ml-2 h-4 w-4"/></Link>
      </div>
      <p className="mt-4 text-xs leading-6 text-[var(--dd-muted)]">Seasonal home services are commercial inquiries and separate from DANI's community Holiday Mission.</p>
    </div>
  </section>}
  <div id="service-discovery" className="dd-j-wrap scroll-mt-24 py-6 md:py-9">
   {(!audience||audience==='residents'||audience==='resident'||audience==='CH01')&&!isPackages&&<section className="mb-6 rounded-2xl border border-[#e3d2a8] bg-white p-5 sm:p-6"><h2 className="text-xl font-black text-[#5b1624]">Residential cleaning</h2><p className="mt-2 text-sm">Compare standard and deep cleaning and request a personalized quote without booking or paying.</p><Link to="/request-service?residential=cleaning" className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#6b1f2b] px-5 py-3 text-sm font-bold text-white">Explore cleaning &amp; request a quote <ArrowRight size={17}/></Link></section>}
   {error&&<div role="alert" className="dd-j-status"><strong>Live service details are temporarily unavailable. Please try again.</strong> <button type="button" onClick={()=>setLoadAttempt(n=>n+1)} className="underline font-bold">Try again</button><DirectInquiryLinks /></div>}
   {audienceBuckets&&<div className="max-w-3xl mx-auto mb-6 flex flex-wrap items-center justify-center gap-3 rounded-2xl bg-[#f8ecd0] border border-[#dfc78e] px-5 py-3 text-sm"><span className="text-[#5a1624]">{error?'Inquiry topics for ':'Showing services for '}<strong>{AUDIENCE_LABELS[audience]||audience}</strong></span><Link to="/catalog" className="font-black uppercase tracking-wide text-xs text-[#855d15] hover:text-[#5a1624]">View all services</Link></div>}
   <div className="max-w-3xl mb-6"><div className="relative"><Search className="absolute left-4 top-3.5 w-5 h-5 text-[#8c777b]"/><input value={q} onChange={e=>setQ(e.target.value)} placeholder={error?"Search inquiry topics…":"Search services…"} aria-label="Search services" className="w-full pl-12 pr-12 py-4 rounded-2xl bg-white border border-[#e3d2a8] text-[#35272b] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#d2a83f]"/>{q&&<button type="button" onClick={()=>setQ('')} aria-label="Clear search" className="absolute right-3 top-2.5 rounded-xl p-2 text-[#756469] hover:bg-[#f8ecd0]"><X className="w-5 h-5"/></button>}</div><p className="mt-3 text-center text-xs text-[#756469]">{isPackages?'Search the full catalog to define your package scope; quoted combinations depend on the specific work.':error?'Search broad inquiry topics while live details are unavailable.':'Browse by service area. Exact options appear inside each one.'}</p></div>
   {loading?<div className="py-20 text-center text-[#756469]">Loading services…</div>:error?<InquiryServiceDirectory audienceBuckets={audienceBuckets} search={q}/>:<><div className="mb-6"><p className="text-xs font-black uppercase tracking-[.14em] text-[var(--dd-burgundy)]">Service areas</p><h2 className="mt-1 text-3xl md:text-4xl font-black text-[#5a1624]">What do you need handled?</h2></div>
    {visibleGroups.length===0?<div className="rounded-2xl bg-white border border-[#ead9b3] p-10 text-center"><h2 className="text-xl font-black text-[#5a1624]">No matching services</h2><p className="mt-2 text-[#756469]">Try a broader search{audienceBuckets?', or ':' or clear the search.'}{audienceBuckets&&<Link to="/catalog" className="font-black text-[#855d15] hover:text-[#5a1624]">view all services</Link>}{audienceBuckets?'.':''}</p></div>:<div className="grid md:grid-cols-2 xl:grid-cols-3 gap-6">{visibleGroups.map(({bucket,items})=>{const groups=groupedServices(items);const visual=getFamilyVisuals(bucket.visualFamily)[0];return <Link key={bucket.key} to={`/services/category/${bucket.key}`} className="group rounded-3xl bg-white border border-[#ead9b3] shadow-sm overflow-hidden transition-all hover:-translate-y-0.5 hover:shadow-lg hover:border-[#caa24a]"><div className="relative h-36 sm:h-44 overflow-hidden bg-[#eadfce]"><img src={visual?.imageUrl||'/dd-monogram.svg'} alt={visual?.altText||`${bucket.label} services`} className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" loading="lazy"/><div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent"/><div className="absolute inset-x-5 bottom-5"><p className="text-[10px] font-black uppercase tracking-[.18em] text-[#f0cf78]">Service area</p><h3 className="mt-1 text-xl font-bold text-white drop-shadow">{bucket.label}</h3></div></div><div className="px-5 py-4"><p className="text-sm text-[#6e5b60] leading-snug">{bucket.tagline}</p><div className="mt-3 flex items-center justify-between"><span className="text-sm font-semibold text-[#756469]">{groups.length} service{groups.length===1?'':'s'}</span><span className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-wider text-[#855d15] group-hover:text-[#5a1624]">Explore<ArrowRight className="w-4 h-4"/></span></div></div></Link>;})}</div>}
    <div className="max-w-3xl mx-auto mt-10 rounded-2xl bg-[#f8ecd0] border border-[#dfc78e] p-6"><p className="font-black text-[#5a1624]">One service area. One clear next step.</p><p className="mt-2 text-sm leading-6 text-[#6e5b60]">Open a service area to see its exact services, options, and pricing.</p></div>
   </>}
  </div>
 </div>;
}
