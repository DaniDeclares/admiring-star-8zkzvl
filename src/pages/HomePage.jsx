import React from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowRight, Home, Building2, MapPin, Briefcase, Landmark, Mail } from 'lucide-react';
import { siteConfig } from '../data/siteConfig';
import './HomePage.css';

const audiences = [
  { icon: Home, title: 'For your home', description: 'Household help, organization and everyday support.', to: '/catalog?audience=residents', label: 'Residents' },
  { icon: Building2, title: 'For your properties', description: 'Make-ready, field coordination and property operations.', to: '/services/property', label: 'Property Teams' },
  { icon: MapPin, title: 'For your clients', description: 'Listing preparation, field support and coordination.', to: '/real-estate', label: 'Real Estate' },
  { icon: Briefcase, title: 'For your business', description: 'Administrative, creative and operational support.', to: '/services/business-solutions', label: 'Businesses' },
  { icon: Landmark, title: 'For your organization', description: 'Facilities, logistics and procurement inquiries.', to: '/industries/government', label: 'Government + Institutions' },
];

const inquiryEmail = 'mailto:' + siteConfig.emails.admin + '?subject=' + encodeURIComponent('Service inquiry — DANI DECLARES');

export default function HomePage() {
  return (
    <div className="dd-customer-home">
      <Helmet>
        <title>DANI DECLARES LLC | Home, Property & Business Support in Atlanta</title>
        <meta name="description" content="DANI DECLARES helps residents, property teams, real estate professionals, businesses and institutions scope and coordinate home, administrative, field and operational support." />
      </Helmet>

      <section className="dd-ch-hero" aria-labelledby="dd-ch-title">
        <div className="dd-ch-wrap dd-ch-hero-grid">
          <div className="dd-ch-hero-copy">
            <p className="dd-ch-kicker">Atlanta area · Home, property &amp; business</p>
            <h1 id="dd-ch-title">More work handled.<br />Less on your plate.</h1>
            <p className="dd-ch-lede">From getting a property ready to organizing your business, DANI helps you scope and coordinate the work that needs to get done.</p>
            <div className="dd-ch-actions">
              <a className="dd-ch-button" href={inquiryEmail}>Email your request <Mail size={19} aria-hidden="true" /></a>
              <Link className="dd-ch-text-link" to="/request-service">Online request form <ArrowRight size={18} aria-hidden="true" /></Link>
            </div>
            <p className="dd-ch-note">Contact us at {siteConfig.emails.admin} or call {siteConfig.phoneNumbers.public.display}. We confirm scope, availability and quote before work begins.</p>
          </div>
          <figure className="dd-ch-hero-photo">
            <img src="/images/dani-batch/pexels-pavel-danilyuk-7937734.jpg" alt="Professionals planning work together" fetchPriority="high" />
            <figcaption>Illustrative photography of service settings, not DANI staff or past client projects.</figcaption>
          </figure>
        </div>
      </section>

      <section className="dd-ch-audience" aria-labelledby="dd-ch-audience-title">
        <div className="dd-ch-wrap">
          <div className="dd-ch-section-head">
            <div><p className="dd-ch-kicker">Find your starting point</p><h2 id="dd-ch-audience-title">What can we take off your list?</h2></div>
            <Link className="dd-ch-text-link" to="/catalog">Browse the full catalog <ArrowRight size={18} aria-hidden="true" /></Link>
          </div>
          <div className="dd-ch-audience-list">
            {audiences.map(({icon: Icon, title, description, to, label}) => (
              <Link className="dd-ch-audience-link" key={label} to={to}>
                <span className="dd-ch-audience-icon"><Icon size={24} strokeWidth={1.6} aria-hidden="true" /></span>
                <span className="dd-ch-audience-copy"><span className="dd-ch-audience-label">{label}</span><strong>{title}</strong><span>{description}</span></span>
                <ArrowRight size={19} className="dd-ch-audience-arrow" aria-hidden="true" />
              </Link>
            ))}
          </div>
          <figure className="dd-ch-examples">
            <div>
              <img src="/images/dani-batch/pexels-rdne-5591641.jpg" alt="Organizing household storage" loading="lazy" />
              <img src="/images/dani-batch/pexels-rdne-8293769.jpg" alt="Field professional documenting property conditions" loading="lazy" />
              <img src="/images/dani-batch/pexels-thirdman-8469939.jpg" alt="People enjoying an event together" loading="lazy" />
            </div>
            <figcaption>Illustrative photography of service settings, not DANI staff or past client projects.</figcaption>
          </figure>
          <div className="dd-ch-discover">
            <Link to="/packages">Need several things handled? <strong>Define a package scope</strong> <ArrowRight size={16} aria-hidden="true" /></Link>
            <Link to="/shop">Looking for products or downloads? <strong>Visit the DANI shop</strong> <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      <section className="dd-ch-process" aria-labelledby="dd-ch-process-title">
        <div className="dd-ch-wrap">
          <p className="dd-ch-kicker">We handle the execution</p>
          <h2 id="dd-ch-process-title">Start with the need, not the service name.</h2>
          <div className="dd-ch-steps">
            <div><span>01</span><h3>Tell us your need</h3><p>Describe the outcome, timing and location.</p></div>
            <div><span>02</span><h3>Confirm your scope</h3><p>We review the work, eligibility and availability with you.</p></div>
            <div><span>03</span><h3>Get it handled</h3><p>Once the quote and terms are approved, we coordinate the agreed work.</p></div>
          </div>
        </div>
      </section>

      <section id="holiday-2026" className="dd-ch-seasonal" aria-labelledby="dd-ch-season-title">
        <div className="dd-ch-wrap">
          <p className="dd-ch-kicker">Holiday 2026 · Two distinct ways to connect</p>
          <h2 id="dd-ch-season-title">Seasonal help. Community connection.</h2>
          <div className="dd-ch-season-grid">
            <article>
              <p className="dd-ch-kicker">Holiday services &amp; products</p>
              <h3>Finish the year with less on your list.</h3>
              <p>Ask about holiday takedown, post-event resets and year-end administrative support. Availability and scope are confirmed before booking.</p>
              <Link className="dd-ch-text-link" to="/request-service">Ask about seasonal work <ArrowRight size={18} aria-hidden="true" /></Link>
              <div className="dd-ch-season-links"><Link to="/catalog">Explore services</Link><Link to="/shop">Shop DANI</Link></div>
            </article>
            <article>
              <p className="dd-ch-kicker">Holiday Mission · Community participation</p>
              <h3>Your Skills. Someone's Next Step.</h3>
              <p>Families, volunteers, businesses and organizations can privately express interest or offer skills, resources and introductions. Participation does not require a purchase or donation. This is not a guarantee of aid, funding or housing placement.</p>
              <Link className="dd-ch-text-link" to="/holiday/community">Explore the Holiday Mission <ArrowRight size={18} aria-hidden="true" /></Link>
              <details className="dd-ch-mission-invitation">
                <summary>View the approved Holiday Mission invitation</summary>
                <figure><img src="https://cdn.shopify.com/s/files/1/0763/0825/0763/files/DANI_Holiday_Mission_Contributor_Flyer_2026_Approved.png?v=1794112626" alt="Approved DANI Holiday Mission contributor flyer" loading="lazy" /><figcaption>Approved Holiday Mission invitation</figcaption></figure>
              </details>
            </article>
          </div>
        </div>
      </section>
      <section className="dd-ch-close" aria-labelledby="dd-ch-close-title">
        <div className="dd-ch-wrap dd-ch-close-inner">
          <div><h2 id="dd-ch-close-title">Let's get the work handled.</h2><p>One conversation to find the right next step.</p></div>
          <div className="dd-ch-actions"><Link className="dd-ch-button" to="/request-service">Start a request <ArrowRight size={19} aria-hidden="true" /></Link><a className="dd-ch-text-link" href={inquiryEmail}>Email DANI</a></div>
        </div>
      </section>
    </div>
  );
}
