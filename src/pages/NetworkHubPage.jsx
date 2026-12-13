import './PublicJourney.css';
import React from 'react';
import { Link } from 'react-router-dom';
import { Users, Building2, ShieldCheck, ArrowRight } from 'lucide-react';

export default function NetworkHubPage() {
  return (
    <div className="dd-j-page py-8 md:py-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-7">
          <span className="dd-j-kicker">Partner Ecosystem & Roster</span>
          <h1 className="text-4xl sm:text-5xl font-bold text-[var(--dd-burgundy-deep)] mt-2 mb-4">Dani Declares Partner Network</h1>
          <p className="dd-j-copy">Explore vendor, corporate, referral and network relationships. Applications do not authorize work; required qualifications and agreements must be reviewed.</p>
          <Link to="/connect" className="dd-j-button">Explore ways to connect →</Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-16">
          <div className="dd-j-contact-card flex flex-col justify-between">
            <div>
              <Users className="w-8 h-8 text-[var(--dd-burgundy)] mb-4" />
              <h3 className="text-2xl font-bold text-[var(--dd-burgundy-deep)] mb-2">Approved Vendor Roster</h3>
              <p className="text-[var(--dd-muted)] text-sm mb-6">For field contractors, cleaners, drivers, and print specialists seeking dispatch work.</p>
            </div>
            <Link to="/portal/vendors" className="dd-j-text">
              Vendor Onboarding <ArrowRight className="ml-2 w-4 h-4" />
            </Link>
          </div>

          <div className="dd-j-contact-card flex flex-col justify-between">
            <div>
              <ShieldCheck className="w-8 h-8 text-[var(--dd-burgundy)] mb-4" />
              <h3 className="text-2xl font-bold text-[var(--dd-burgundy-deep)] mb-2">GovCon & Corporate Teaming</h3>
              <p className="text-[var(--dd-muted)] text-sm mb-6">Explore teaming and procurement support (UEI: TD4TSG48LHN9). Registration and compliance requirements are reviewed per opportunity.</p>
            </div>
            <Link to="/industries/government" className="dd-j-text">
              Subcontracting Teaming <ArrowRight className="ml-2 w-4 h-4" />
            </Link>
          </div>

          <div className="dd-j-contact-card flex flex-col justify-between">
            <div>
              <Building2 className="w-8 h-8 text-[var(--dd-burgundy)] mb-4" />
              <h3 className="text-2xl font-bold text-[var(--dd-burgundy-deep)] mb-2">Property Management Roster</h3>
              <p className="text-[var(--dd-muted)] text-sm mb-6">For property teams exploring turnover and field support. Vendor documents and fulfillment eligibility are verified during review.</p>
            </div>
            <Link to="/services/property" className="dd-j-text">
              Explore property support <ArrowRight className="ml-2 w-4 h-4" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
