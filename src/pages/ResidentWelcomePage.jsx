import React from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ClipboardList, Home, ShoppingBag, PawPrint, KeyRound, Gift, CheckCircle2, Phone } from 'lucide-react';
import './ResidentWelcomePage.css';

const frontDoors = [
  {code:'CH01-F02', title:'Household Concierge & Errands', Icon:ShoppingBag, detail:'Ask about errands, household restocking, package coordination and everyday tasks.'},
  {code:'CH01-F01', title:'Home Cleaning & Home Reset', Icon:Home, detail:'Describe the space, condition and type of cleaning or reset you need.'},
  {code:'CH01-F03', title:'Pet & Plant Care', Icon:PawPrint, detail:'Tell us about routine care needs so we can review scope, eligibility and availability.'},
  {code:'CH01-F04', title:'Home Watch & Away Support', Icon:KeyRound, detail:'Request a review of household check-ins and support while you are away.'},
  {code:'CH01-F05', title:'Move, Guest & Seasonal Support', Icon:Gift, detail:'Ask about preparation for guests, moves and seasonal household transitions.'},
];

const attributionKeys = ['utm_source','utm_medium','utm_campaign','utm_content','ref','referral'];

function requestPath(params, frontDoor) {
  const query = new URLSearchParams();
  query.set('channelType','B2C');
  if (frontDoor) query.set('frontDoor',frontDoor);
  for (const key of attributionKeys) {
    const value = params.get(key);
    if (value) query.set(key,value);
  }
  query.set('audience','resident');
  return '/request-service?' + query.toString();
}

export default function ResidentWelcomePage() {
  const [params] = useSearchParams();
  return (
    <div className="dd-resident-entry">
      <Helmet>
        <title>Household Concierge & Everyday Support | DANI DECLARES LLC</title>
        <meta name="description" content="Tell DANI what your household needs handled. Request a scope, pricing and availability review for errands and household support." />
      </Helmet>
      <section className="dd-resident-hero" aria-labelledby="dd-resident-title">
        <div className="dd-resident-wrap dd-resident-hero-grid">
          <div>
            <p className="dd-resident-eyebrow">DANI DECLARES LLC / RESIDENT CONCIERGE</p>
            <h1 id="dd-resident-title">More work handled.<br/>Less on your plate.</h1>
            <p className="dd-resident-lead">One place to ask for help with your household to-do list. Tell us what you need, where and when. We'll review the request and confirm the options that fit.</p>
            <div className="dd-resident-actions">
              <Link className="dd-resident-button dd-resident-primary" to={requestPath(params,'CH01-F02')}>Request concierge help <ArrowRight size={18} aria-hidden="true" /></Link>
              <a className="dd-resident-button dd-resident-secondary" href="tel:+14704857173"><Phone size={17} aria-hidden="true"/> (470) 485-7173</a>
            </div>
            <p className="dd-resident-note">Requests are reviewed for scope, location, price and availability. Submission is not a confirmed booking.</p>
          </div>
          <aside className="dd-resident-brief" aria-label="What to include in your request">
            <ClipboardList size={32} aria-hidden="true"/>
            <h2>What's on your list?</h2>
            <p>Start with the outcome, not the service code.</p>
            <ul>
              {['The task or result you need','Where the work is needed','Your preferred date and time','Relevant access, items or quantities'].map(item=><li key={item}><CheckCircle2 size={18} aria-hidden="true"/>{item}</li>)}
            </ul>
            <p>Do not include passwords, payment card details or other sensitive access information in your request.</p>
          </aside>
        </div>
      </section>
      <section className="dd-resident-wrap dd-resident-section" aria-labelledby="dd-resident-needs">
        <p className="dd-resident-kicker">START WITH YOUR NEED</p>
        <h2 id="dd-resident-needs">What would you like handled?</h2>
        <p className="dd-resident-intro">Choose a starting point for your inquiry. These categories are not a list of guaranteed available services.</p>
        <div className="dd-resident-grid">
          {frontDoors.map(({code,title,Icon,detail})=>(
            <article className="dd-resident-card" key={code}>
              <span className="dd-resident-icon"><Icon size={24} aria-hidden="true"/></span>
              <h3>{title}</h3>
              <p>{detail}</p>
              <Link className="dd-resident-card-link" to={requestPath(params,code)} aria-label={'Request review: '+title}>Request review <ArrowRight size={17} aria-hidden="true"/></Link>
            </article>
          ))}
        </div>
      </section>
      <section className="dd-resident-wrap dd-resident-section" aria-labelledby="dd-resident-process">
        <div className="dd-resident-process">
          <h2 id="dd-resident-process">How requests work</h2>
          <ol>
            <li><strong>Tell us what needs doing.</strong><span>Use the existing DANI request form and share your preferred timing.</span></li>
            <li><strong>Review the proposed scope.</strong><span>DANI checks service eligibility, availability, location and pricing before confirming work.</span></li>
            <li><strong>Confirm the next step.</strong><span>Only approved, confirmed work proceeds to the applicable scheduling and payment process.</span></li>
          </ol>
          <Link className="dd-resident-button dd-resident-primary" to={requestPath(params)}>Start a household request <ArrowRight size={18} aria-hidden="true"/></Link>
          <p className="dd-resident-note">This is a request-and-review service, not instant dispatch. Not every request can be fulfilled.</p>
        </div>
      </section>
    </div>
  );
}
