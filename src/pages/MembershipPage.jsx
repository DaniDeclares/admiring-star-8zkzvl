import './PublicJourney.css';
import React from 'react';
import { Link } from 'react-router-dom';

export default function MembershipPage() {
  return (
    <div className="dd-j-page py-7 md:py-12">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-7">
          <span className="dd-j-kicker">Membership & Retainers</span>
          <h1 className="text-4xl sm:text-5xl font-bold text-[var(--dd-burgundy-deep)] mt-2 mb-3">Recurring Programs</h1>
          <p className="dd-j-copy">
            Need ongoing help? Ask about a recurring service, membership, retainer or contract. Each requires its own approved scope and terms.
          </p>
          <Link to="/request-service" className="dd-j-button mt-3">Request a recurring program →</Link>
        </div>

        <div className="grid md:grid-cols-2 gap-6 mb-10">
          {[
            ['Memberships', 'Ask about the Household Membership & Maintenance Program. Current inclusions, availability and pricing must be confirmed before enrollment.'],
            ['Retainers', 'Recurring business support requires a defined scope, service levels and an approved agreement.'],
            ['Recurring services', 'Weekly, bi-weekly and monthly delivery models are distinct from pricing and are not automatically memberships.'],
            ['Contract programs', 'Government and institutional recurring work is contract/SOW driven and does not inherit consumer pricing.'],
          ].map(([title, text]) => (
            <div key={title} className="dd-j-contact-card">
              <h2 className="text-xl font-bold text-[var(--dd-burgundy-deep)]">{title}</h2>
              <p className="dd-j-copy">{text}</p>
            </div>
          ))}
        </div>

        <div className="dd-j-contact-card">
          <h2 className="text-xl font-semibold text-[var(--dd-burgundy-deep)]">Request a recurring program</h2>
          <p className="dd-j-copy">Tell us the outcome, frequency, scope, location and customer context. We will route it through the governed catalog and quote path.</p>
          <Link to="/request-service" className="dd-j-button">
            Request proposal
          </Link>
        </div>
      </div>
    </div>
  );
}
