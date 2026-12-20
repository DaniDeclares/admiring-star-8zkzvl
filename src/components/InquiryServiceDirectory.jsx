import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { BUCKETS } from '../data/serviceCatalogFamilies.js';
import { siteConfig } from '../data/siteConfig';
import '../pages/PublicJourney.css';

// The existing taxonomy describes inquiry topics only, not a substitute for
// the governed live offer feed. Never attach a SKU, price, or booking action.
export function inquiryBuckets(audienceBuckets, search = '') {
  const q = search.trim().toLowerCase();
  return BUCKETS.filter(b => (!audienceBuckets || audienceBuckets.includes(b.key)) &&
    (!q || (b.label + ' ' + b.tagline).toLowerCase().includes(q)));
}

export function TopicInquiry({ title, vendor = false }) {
  const email = vendor ? siteConfig.emails.vendor : siteConfig.emails.admin;
  return <a className="dd-j-button" href={'mailto:' + email + '?subject=' + encodeURIComponent(title + ' inquiry - DANI DECLARES')}>Email about this work <ArrowRight size={17} aria-hidden="true" /></a>;
}

export default function InquiryServiceDirectory({ audienceBuckets, search }) {
  const items = inquiryBuckets(audienceBuckets, search);
  return <section className="dd-j-directory" aria-labelledby="dd-inquiry-topics">
    <p className="dd-j-kicker">Explore inquiry topics</p>
    <h2 id="dd-inquiry-topics">What kind of help do you need?</h2>
    <p className="dd-j-copy">Live service options and prices are temporarily unavailable. These are general inquiry topics, not a list of confirmed services or available appointments. We confirm eligibility, availability and quotes before accepting work.</p>
    {items.length ? <div className="dd-j-topic-grid">
      {items.map(b => <Link className="dd-j-topic" key={b.key} to={'/services/category/' + b.key}>
        <span><strong>{b.label}</strong><span>{b.tagline}</span></span><ArrowRight size={18} aria-hidden="true" />
      </Link>)}
    </div> : <p role="status">No inquiry topics match this search. Try a broader term or contact DANI directly.</p>}
  </section>;
}
