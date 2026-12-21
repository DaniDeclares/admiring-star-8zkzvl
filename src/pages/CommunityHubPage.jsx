import React, { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useLocation } from 'react-router-dom';
import { categories, filterResources, reviewedOn, upcomingCalendar, updates } from '../data/communityResources.mjs';
import './CommunityHubPage.css';

const base='/community';
const tabs=[['','Overview'],['/resources','Resources'],['/organizations','Organizations'],['/calendar','Calendar'],['/opportunities','Get involved'],['/home-transition','Home transitions']];
const mail=(subject)=>'mailto:vendors@danideclares.com?subject='+encodeURIComponent(subject);
const pathways=[
 ['I need resources','Browse assistance and application routes. No registration required.',base+'/resources'],
 ['I have resources','Tell us what goods, skills, space or transportation you can offer.',mail('Community Resource Offer')],
 ['I want to volunteer','Explore existing opportunities and express interest in a bounded task.',base+'/opportunities'],
 ['I represent an organization','Share your public programs or ask about potential collaboration.',mail('Community Organization Inquiry')]
];
function Directory({organizations=false}) {
 const [query,setQuery]=useState('');
 const [category,setCategory]=useState('');
 const [scope,setScope]=useState('');
 const results=filterResources(query,category,scope);
 return <section aria-labelledby="directory-title">
   <h2 id="directory-title">{organizations?'Organizations & programs':'Find community resources'}</h2>
   <p>Independent public resources. Confirm availability, eligibility and deadlines directly with the provider.</p>
   <div className="community-filters">
     <label>Search programs<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Furniture, GED, coaching…" /></label>
     <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
     <label>Location or scope<select value={scope} onChange={e=>setScope(e.target.value)}><option value="">All locations</option><option value="Georgia">Georgia and regional programs</option><option value="Remote">Virtual opportunities</option></select></label>
   </div>
   <p role="status">{results.length} {results.length===1?'listing':'listings'}</p>
   <div className="community-grid">{results.map(r=><article key={r.id} className="community-card">
     <p className="community-location">{r.area}</p><h3>{r.name}</h3><p><strong>{r.program}</strong></p><p>{r.summary}</p>
     <dl><dt>Who can apply</dt><dd>{r.eligibility}</dd><dt>How to access</dt><dd>{r.access}</dd>{organizations&&<><dt>Potential DANI support</dt><dd>{r.dani}</dd></>}</dl>
     <a className="community-action" href={r.url}>{r.action}</a>
     <p className="community-footnote">Public source reviewed {reviewedOn}. Independent listing; not a confirmed DANI partner.</p>
   </article>)}</div>
   {!results.length&&<p>No matching resources. Try another category or contact 211 for local referrals.</p>}
 </section>;
}
function Calendar(){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const value=type=>parts.find(part=>part.type===type).value;
 const entries=upcomingCalendar(value('year')+'-'+value('month')+'-'+value('day'));
 return <section><h2>Community calendar</h2><p>Provider-published events and deadlines. Check with the organizer before attending or applying.</p>
 {entries.length?entries.map(e=><article key={e.id} className="community-card"><time dateTime={e.date}>{e.date}</time><h3>{e.name}</h3><p>{e.detail}</p><a className="community-action" href={e.url}>Check official dates</a></article>):<p>No upcoming dates are listed yet.</p>}</section>;
}
function Opportunities(){return <section><h2>Ways to participate</h2><div className="community-grid">
 <article className="community-card"><h3>Volunteer locally</h3><p>Find existing opportunities through established organizations.</p><a className="community-action" href="https://www.handsonatlanta.org/volunteer">Browse Hands On Atlanta</a></article>
 <article className="community-card"><h3>Volunteer remotely</h3><p>Explore the trained volunteer coach program, including its one-year commitment.</p><a className="community-action" href="https://www.picusa.org/becomeacoach">Explore Partners in Change</a></article>
 <article className="community-card"><h3>Offer a resource or skill</h3><p>Share your general service area, contribution and availability. No assignment is guaranteed.</p><a className="community-action" href={mail('Community Resource Offer')}>Email your offer</a></article>
 </div><h2>Current community needs</h2><p>No partner-authorized household requests are published at this time. Please use the directory for immediate resource information.</p></section>;}
export default function CommunityHubPage(){
 const {pathname}=useLocation();
 const section=pathname.toLowerCase().replace(/\/+$/,'').slice(base.length);
 return <div className="community-hub">
  <Helmet><title>Community &amp; Resource Network | DANI DECLARES</title><meta name="description" content="Explore community resources, programs, calendars and volunteer opportunities through DANI DECLARES." /></Helmet>
  <header className="community-hero"><div className="dd-page-shell">
   <Link to="/connect">All ways to connect</Link>
   <h1>Community &amp; Resource Network</h1>
   <p>Find practical help. Share what you have. Connect with organizations already serving communities.</p>
   <div className="community-hero-actions"><Link className="community-action" to={base+'/resources'}>Find resources</Link><Link className="community-action community-outline" to={base+'/opportunities'}>Get involved</Link></div>
  </div></header>
  <div className="dd-page-shell community-body">
   <nav className="community-tabs" aria-label="Community navigation">{tabs.map(([path,label])=><Link key={path} to={base+path} aria-current={section===path?'page':undefined}>{label}</Link>)}</nav>
   {section===''&&<>
    <section><h2>How would you like to connect?</h2><div className="community-grid">{pathways.map(([title,detail,href])=><article key={title} className="community-card"><h3>{title}</h3><p>{detail}</p>{href.startsWith('mailto:')?<a className="community-action" href={href}>Email DANI</a>:<Link className="community-action" to={href}>Explore options</Link>}</article>)}</div></section>
    <section><h2>Our initiatives</h2><div className="community-grid"><article className="community-card"><h3>Holiday Mission</h3><p>Our seasonal effort to connect people with existing holiday and community support.</p><Link to="/holiday/community">Holiday Mission information</Link><p className="community-footnote">For inquiries, use the community email below while the seasonal registration workflow is being verified.</p></article><article className="community-card"><h3>Home Transition Network</h3><p>Developing a year-round approach to practical move-in and settling-in resources.</p><Link to={base+'/home-transition'}>Explore the initiative</Link></article></div></section>
    <section><h2>Mission updates</h2>{updates.map(u=><article key={u.date} className="community-card"><time dateTime={u.date}>{u.date}</time><h3>{u.title}</h3><p>{u.detail}</p></article>)}</section>
   </>}
   {section==='/resources'&&<Directory />}
   {section==='/organizations'&&<Directory organizations />}
   {section==='/calendar'&&<Calendar />}
   {section==='/opportunities'&&<Opportunities />}
   {section==='/home-transition'&&<section><h2>Home Transition Network</h2><p>We are developing connections between established organizations and contributors for practical household transitions. Partner organizations retain authority over eligibility, household information and direct aid.</p><Link className="community-action" to={base+'/resources'}>Browse practical resources</Link><p>No active housing placement or aid program is promised.</p></section>}
   <aside className="community-notice"><h2>Questions or resource corrections?</h2><p>Email <a href={mail('Community Resource Inquiry')}>vendors@danideclares.com</a> with a general inquiry, your city/state and an official program link if applicable. Do not send children's names, addresses, documents, medical details or other sensitive information.</p><p>DANI DECLARES LLC is a for-profit coordinator, not a charity or eligibility decision-maker. No purchase or donation is required. Listing or contacting an organization does not guarantee aid or a partnership.</p></aside>
  </div>
 </div>;
}
