// src/pages/WeddingsPage.jsx
import React from "react";
import { Helmet } from "react-helmet-async";
import { getServiceSections, servicePages } from "../data/services.js";
import TravelFeesBlock from "../components/TravelFeesBlock.jsx";
import ServiceCta from "../components/ServiceCta.jsx";
import "./WeddingsPage.css";
import { Link } from "react-router-dom";
import { TopicInquiry } from "../components/InquiryServiceDirectory.jsx";
import "./PublicJourney.css";

// These filenames live under public/weddings/ (not public/images/weddings/,
// which doesn't exist -- every one of these was 404ing before this fix).
const GALLERY_IMAGES = [
  "barn-ceiling-drapery.jpg",
  "barn-hanging-glass-orbs.jpg",
  "WeddingDress_Hanging_Archway.jpg",
  "rustic-barn-wedding-reception-with-greenery-on-wooden-table.jpg",
  "FloralWedding_Couple_GoldChairs.jpg",
  "LakefrontWedding_CeremonySetup.jpg",
  "Bride_Mom_Veil_Prep.jpg",
  "VintageCar_BrideGroom_BouquetKiss.jpg",
  "wooden-coffee-table.jpg",
  "MansionWedding_Bride_Portrait.jpg",
  "MansionWedding_CoupleOnStairs.jpg",
  "MountainBride_CircleArch_Bouquet.jpg",
  "GoldenWedding_CoupleCloseUp.jpg",
  "MilitaryWedding_AisleWalk.jpg",
];

export default function WeddingsPage() {
  const sections = getServiceSections(servicePages.weddings);

  return (
    <div className="weddings-page">
      <Helmet>
        <title>Officiant Services • Dani Declares</title>
        <meta
          name="description"
          content="Wedding officiant inquiries including elopements, courthouse-style and custom ceremonies. Scope, availability and quote are confirmed before booking."
        />
      </Helmet>

      <header className="weddings-hero">
        <h1>Officiant Services</h1>
        <p>Thoughtful, personalized ceremony inquiries. We confirm scope, location, qualified availability and a quote before booking.</p>
        <div className="dd-j-actions"><TopicInquiry title="Ceremony"/><Link className="dd-j-text" to="/request-service?service=DNI-10A-022">Request a ceremony quote →</Link></div>
      </header>

      {sections.map((section) => (
        <section key={section.id} className="package-list">
          <h2>{section.title}</h2>
          <p className="section-desc">{section.description}</p>
          <div className="packages-grid">
            {section.items.map((pkg) => (
              <div className="package-card" key={pkg.name}>
                <h3>{pkg.name}</h3>
                <p className="package-price">Request a confirmed quote</p>
                {pkg.details && <p className="package-desc">{pkg.details}</p>}
              </div>
            ))}
          </div>
        </section>
      ))}

      <TravelFeesBlock />

      <section className="gallery-section">
        <h2>Wedding inspiration</h2>
        <div className="gallery-grid">
          {GALLERY_IMAGES.map((filename) => (
            <div className="gallery-img-wrapper" key={filename}>
              <img onError={(e) => { e.target.onerror = null; e.target.src = process.env.PUBLIC_URL + "/images/festival/festival-crowd-01.jpg"; }}
                src={`${process.env.PUBLIC_URL}/weddings/${filename}`}
                alt={`Wedding inspiration ${filename}`}
                className="gallery-img"
                loading="lazy"
              />
            </div>
          ))}
        </div>
      </section>

      <section className="why-choose">
        <h2>Why Choose Dani Declares?</h2>
        <ul>
          <li>Officiant eligibility and service area confirmed for each ceremony</li>
          <li>Scope and budget reviewed for each ceremony</li>
          <li>Rehearsal coordination, decor setup, and vendor liaison</li>
          <li>Payment terms and appointment confirmed after review</li>
          <li>Specialized in intimate, creative, and multicultural ceremonies</li>
        </ul>
      </section>

      {/* ServiceCta's default serviceId->URL resolution only understands the
          legacy capability-id catalog and falls back silently to "notary"
          when it can't find a match -- "officiant" was never a real id there,
          so this button was quietly sending wedding customers into a notary
          booking. Pass the real canonical_sku directly instead. */}
      <ServiceCta
        serviceId="officiant"
        bookingLabel="Request Officiant Consultation"
        link="/request-service?service=DNI-10A-022"
      />
    </div>
  );
}
