import React from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import "./FacilityVisitsPage.css";
import { TopicInquiry } from "../components/InquiryServiceDirectory.jsx";
import "./PublicJourney.css";

export default function FacilityVisitsPage() {
  return (
    <div className="facility-visits-page">
      <Helmet>
        <title>Facility Visits • Dani Declares</title>
        <meta
          name="description"
          content="Mobile notary appointments for hospitals, nursing homes, rehab centers, correctional facilities, and courthouses with coordinated, limited availability."
        />
      </Helmet>

      <header className="facility-visits-hero">
        <p className="facility-visits-eyebrow">Mobile Notary Services</p>
        <h1>Facility visits with clear, coordinated steps.</h1>
        <p>
          Ask about mobile notary coordination for facilities. Each visit requires confirmation of an appropriately qualified provider, facility access, travel and availability before scheduling.
        </p>
        <div className="dd-j-actions"><TopicInquiry title="Facility visit"/><Link className="dd-j-text" to="/request-service?channelType=B2C">Request a facility visit →</Link></div>
        <div className="facility-visits-badges">
          <span>Hospitals</span>
          <span>Nursing homes & assisted living</span>
          <span>Rehab centers</span>
          <span>Correctional facilities</span>
          <span>Courthouses</span>
        </div>
      </header>

      <section className="facility-visits-section">
        <div>
          <h2>How it works</h2>
          <ol className="facility-visits-steps">
            <li>
              <strong>Request:</strong> Describe the visit and facility requirements. Do not email confidential documents in the initial inquiry.
            </li>
            <li>
              <strong>Review:</strong> Confirm authorized provider availability, facility access and travel.
            </li>
            <li>
              <strong>Approve:</strong> Review the confirmed scope, fees and payment terms.
            </li>
            <li>
              <strong>Meet on-site:</strong> A qualified provider completes the agreed work only after confirmation.
            </li>
          </ol>
        </div>
        <div className="facility-visits-card">
          <h3>What to bring</h3>
          <ul>
            <li>Valid photo ID for each signer.</li>
            <li>Complete, unsigned documents ready for notarization.</li>
            <li>
              Required witnesses (availability varies by document and facility
              policy).
            </li>
          </ul>
          <p className="facility-visits-note">
            Limited availability applies to facility visits. We will confirm the
            appointment once access and travel details are verified.
          </p>
        </div>
      </section>

      <section className="facility-visits-cta">
        <div>
          <h2>Ready to request a facility visit?</h2>
          <p>
            Submit your booking request and we will follow up with confirmation
            details.
          </p>
        </div>
        <div className="facility-visits-actions">
          <Link to="/request-service?channelType=B2C" className="btn btn--primary">
            Request availability
          </Link>
          <p className="facility-visits-note">
            A request or payment alone does not confirm provider authorization or an appointment.
          </p>
        </div>
      </section>
    </div>
  );
}
