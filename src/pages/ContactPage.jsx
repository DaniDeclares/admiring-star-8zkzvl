import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { siteConfig } from '../data/siteConfig';
import DirectInquiryLinks from '../components/DirectInquiryLinks.jsx';
import { TopicInquiry } from '../components/InquiryServiceDirectory.jsx';
import './PublicJourney.css';
import { Mail, Phone, MapPin, Send, CheckCircle2 } from 'lucide-react';

const CATEGORY_CHANNEL_MAP = {
  business: 'B2B',
  property: 'B2B_APT',
  notary: 'B2C',
  creative: 'B2B',
  events: 'B2C',
};
const CATEGORY_LABELS = {
  business: 'Business Infrastructure & PMO',
  property: 'Property Turnover & Field Resets',
  notary: 'Mobile Notary & Legal Couriers',
  creative: 'Custom Printing, Apparel & NFC',
  events: 'Weddings & Event Logistics',
};

export default function ContactPage() {
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    category: 'business',
    message: '',
    locationAddress: '', locationCity: '', locationState: 'GA', locationZip: ''
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/intake-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          channelType: CATEGORY_CHANNEL_MAP[formData.category] || 'B2B',
          category: formData.category,
          serviceType: CATEGORY_LABELS[formData.category] || 'Contact form inquiry',
          details: formData.message,
          locationAddress: formData.locationAddress,
          locationCity: formData.locationCity,
          locationState: formData.locationState,
          locationZip: formData.locationZip,
        }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.error || 'We could not submit your request.');
      setSubmitted(true);
    } catch (err) {
      setError(err.message || 'We could not submit your request. Please try again or call us directly.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="dd-j-page">
      <header className="dd-j-hero has-photo">
        <div className="dd-j-wrap dd-j-hero-inner">
          <div>
            <p className="dd-j-kicker">DANI DECLARES LLC · Get in touch</p>
            <h1>Tell us what you need handled.</h1>
            <p>Home, property, real estate, business, event or institutional work. Contact us directly or use the request form below.</p>
            <div className="dd-j-actions"><TopicInquiry title="General service"/><a href="#contact-details" className="dd-j-text">Use the online form →</a><Link to="/catalog" className="dd-j-text">Browse service areas →</Link></div>
          </div>
          <figure><img src="/images/dani-batch/pexels-rdne-8293769.jpg" alt="Field professional reviewing the condition of a property" loading="lazy" /><figcaption>Illustrative photography. Scope and availability depend on review.</figcaption></figure>
        </div>
      </header>
      <div id="contact-details" className="dd-j-wrap py-6 md:py-9 scroll-mt-24">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,.6fr)] gap-6 mb-8">
          <div className="order-2 lg:order-1 dd-j-form w-full p-6 sm:p-8 bg-white border border-[var(--dd-border-gold)]">
            <h2 className="text-2xl font-bold text-[var(--dd-burgundy-deep)] mb-4">Share the details</h2>
            {submitted ? (
              <div className="dd-j-status flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 flex-shrink-0" />
                <div>
                  <h4 className="font-bold">Your request was received.</h4>
                  <p className="text-sm text-[var(--dd-muted)]">Your information has been submitted for review. Any next step depends on the actual scope and availability.</p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {error && <div role="alert" className="p-4 rounded-xl bg-[var(--dd-cream)] border border-[var(--dd-border)] text-[var(--dd-ink)] text-sm">{error}<DirectInquiryLinks /></div>}
                <div>
                  <label htmlFor="dd-contact-name" className="block text-sm font-bold text-[var(--dd-burgundy-deep)] mb-1">Your Name</label>
                  <input type="text" required autoComplete="name" id="dd-contact-name" value={formData.name} onChange={(e) => setFormData({...formData, name: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="dd-contact-email" className="block text-sm font-bold text-[var(--dd-burgundy-deep)] mb-1">Email Address</label>
                    <input type="email" required autoComplete="email" id="dd-contact-email" value={formData.email} onChange={(e) => setFormData({...formData, email: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]" />
                  </div>
                  <div>
                    <label htmlFor="dd-contact-phone" className="block text-sm font-bold text-[var(--dd-burgundy-deep)] mb-1">Phone Number</label>
                    <input type="tel" required autoComplete="tel" id="dd-contact-phone" value={formData.phone} onChange={(e) => setFormData({...formData, phone: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]" />
                  </div>
                </div>
                <div>
                  <label htmlFor="dd-contact-category" className="block text-sm font-bold text-[var(--dd-burgundy-deep)] mb-1">Project Category</label>
                  <select id="dd-contact-category" value={formData.category} onChange={(e) => setFormData({...formData, category: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]">
                    <option value="business">Business Infrastructure & PMO</option>
                    <option value="property">Property Turnover & Field Resets</option>
                    <option value="notary">Mobile Notary & Legal Couriers</option>
                    <option value="creative">Custom Printing, Apparel & NFC</option>
                    <option value="events">Weddings & Event Logistics</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="dd-contact-locationAddress" className="block text-sm font-bold text-[var(--dd-burgundy-deep)] mb-1">Service Address</label>
                  <input type="text" required placeholder="Street address" id="dd-contact-locationAddress" value={formData.locationAddress} onChange={(e) => setFormData({...formData, locationAddress: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <input type="text" required placeholder="City" aria-label="City" value={formData.locationCity} onChange={(e) => setFormData({...formData, locationCity: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]" />
                  <select required aria-label="State" value={formData.locationState} onChange={(e) => setFormData({...formData, locationState: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]"><option value="GA">GA</option><option value="SC">SC</option></select>
                  <input type="text" required inputMode="numeric" pattern="[0-9]{5}(-[0-9]{4})?" placeholder="ZIP" aria-label="ZIP" value={formData.locationZip} onChange={(e) => setFormData({...formData, locationZip: e.target.value})} className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]" />
                </div>
                <div>
                  <label htmlFor="dd-contact-message" className="block text-sm font-bold text-[var(--dd-burgundy-deep)] mb-1">Project Details / Scope</label>
                  <textarea rows="4" required id="dd-contact-message" value={formData.message} onChange={(e) => setFormData({...formData, message: e.target.value})} placeholder="Describe timeline, location, and specific deliverables..." className="w-full bg-white border border-[var(--dd-border-gold)] rounded-lg px-4 py-3 text-[var(--dd-ink)]"></textarea>
                </div>
                <button type="submit" disabled={loading} className="dd-j-button w-full disabled:opacity-60">
                  {loading ? 'Submitting…' : 'Send your request'} <Send className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>

          <div className="order-1 lg:order-2 space-y-5">
            <div className="dd-j-contact-card">
              <h2 className="mb-4">Contact & service area</h2>
              <div className="space-y-4 text-sm text-[var(--dd-ink)]">
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-[var(--dd-burgundy)] flex-shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-[var(--dd-burgundy-deep)]">Service region:</strong>
                    <p>Metro Atlanta, Georgia & Regional South Carolina</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Phone className="w-5 h-5 text-[var(--dd-burgundy)] flex-shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-[var(--dd-burgundy-deep)]">Phone:</strong>
                    <p><a className="underline font-semibold" href={"tel:" + siteConfig.phoneNumbers.public.tel}>{siteConfig.phoneNumbers.public.display}</a></p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Mail className="w-5 h-5 text-[var(--dd-burgundy)] flex-shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-[var(--dd-burgundy-deep)]">Email:</strong>
                    <p><a className="underline font-semibold" href={"mailto:" + siteConfig.emails.vendor}>{siteConfig.emails.vendor}</a><br/><a className="underline font-semibold" href={"mailto:" + siteConfig.emails.admin}>{siteConfig.emails.admin}</a></p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
