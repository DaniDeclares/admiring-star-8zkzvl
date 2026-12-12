/* eslint-disable */
import React from 'react';
import HolidayCountdownBanner from '../components/HolidayCountdownBanner';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowRight, Briefcase, Building2, CheckCircle2, FileText, Home, Landmark, MapPin, Store } from 'lucide-react';
import { getFamilyVisuals } from '../data/serviceVisuals2026.js';

const audiences = [
  { icon: Home, title: 'Residents', body: 'Household support, organization, errands, laundry, pet care, home watch and concierge help.', href: '/catalog?audience=residents', image: 'Home & Cleaning' },
  { icon: Building2, title: 'Property Teams', body: 'Turn support, field coordination, documentation, readiness work, resident programs and recurring operations.', href: '/services/property', image: 'Property, Facilities & Field Operations' },
  { icon: MapPin, title: 'Real Estate', body: 'Listing readiness, transaction support, field verification, closing logistics and client experience support.', href: '/real-estate', image: 'Real Estate & Closing Support' },
  { icon: Briefcase, title: 'Businesses', body: 'Administrative, digital, workplace, logistics, creative and operational support for growing teams.', href: '/services/business-solutions', image: 'Administrative & Business Operations' },
  { icon: Landmark, title: 'Government + Institutions', body: 'Procurement-oriented facilities, administrative, logistics, documentation, supply and field support.', href: '/industries/government', image: 'Government & Institutional Procurement' },
];

const capabilities = [
  [Briefcase, 'Administrative & digital operations', 'Remote-friendly support that keeps the work behind the work moving.'],
  [MapPin, 'Logistics & field execution', 'Dispatchable pickup, delivery, sourcing, verification and on-the-ground support.'],
  [MapPin, 'Events & experiences', 'Planning, setup, production, guest support, community programming and closeout.'],
  [Store, 'Creative & production', 'Design, apparel, signage, print, content, media and branded assets.'],
  [FileText, 'Documents & coordination', 'Structured document, records, coordination and operational support within approved scope.'],
  [MapPin, 'Growth & relationship support', 'Prospecting, partnership development, referral support and commercial operations.'],
];

const process = [
  ['01', 'Tell us what is happening', 'You do not have to know the exact service name. Start with the need, problem or outcome.'],
  ['02', 'We keep the needs together', 'DANI reviews every requested responsibility, including work spanning divisions, and checks the applicable commercial and fulfillment requirements.'],
  ['03', 'Confirm the scope', 'Straightforward services move through governed pricing; variable or larger work can move through a documented quote or proposal.'],
  ['04', 'Get it handled', 'We coordinate the approved work, provide updates, collect evidence where needed and close the loop.'],
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#fbf8f1] text-[#24151a]">
      <HolidayCountdownBanner />
      <Helmet>
        <title>DANI DECLARES LLC | We Handle the Execution</title>
        <meta name="description" content="DANI DECLARES helps residents, property teams, real estate professionals, businesses and institutions get work handled across operations, logistics, events, creative production and field support." />
      </Helmet>

      <section className="relative overflow-hidden bg-[#45141d] text-white">
        <div className="absolute inset-0 opacity-20" style={{backgroundImage:'radial-gradient(circle at 20% 20%, rgba(201,164,92,.6), transparent 35%), radial-gradient(circle at 80% 70%, rgba(201,164,92,.25), transparent 30%)'}} />
        <div className="relative max-w-7xl mx-auto px-5 sm:px-8 py-20 md:py-28 grid lg:grid-cols-[1.15fr_.85fr] gap-12 items-end">
          <div>
            <p className="text-[#e5d2a5] text-xs font-black uppercase tracking-[.22em]">DANI DECLARES • OPERATIONS • EXECUTION • SUPPORT</p>
            <h1 style={{color: "#ffffff"}} className="mt-5 max-w-5xl text-5xl sm:text-6xl md:text-7xl font-black leading-[.95]">
              We handle the execution.
              <span className="block text-[#d9b65a]">Across the work on your plate.</span>
            </h1>
            <p className="mt-7 max-w-3xl text-lg md:text-xl leading-relaxed text-white/80">
              Tell us what you need accomplished—even when it spans multiple services. DANI helps scope and coordinate the right administrative, household, property, business, creative and logistical support under one relationship.
            </p>
            <div className="mt-9 flex flex-col sm:flex-row gap-3">
              <Link to="/request-service" className="inline-flex items-center justify-center rounded-xl bg-[#c9a45c] px-7 py-4 text-[#45141d] font-black">
                Tell us what you need <ArrowRight className="ml-2 w-5 h-5" />
              </Link>
              <Link to="/solutions" className="inline-flex items-center justify-center rounded-xl border border-white/30 px-7 py-4 text-white font-black">
                See how DANI helps
              </Link>
            </div>
          </div>

          <div className="rounded-3xl border border-white/20 bg-white/8 p-5 md:p-7 backdrop-blur">
            <div className="grid grid-cols-3 gap-2 overflow-hidden rounded-2xl" aria-label="Examples of household, property and event work">
              <img src="/images/dani-batch/pexels-rdne-5591641.jpg" alt="Organizing household storage" className="h-36 w-full object-cover sm:h-44" loading="eager" />
              <img src="/images/dani-batch/pexels-rdne-8293769.jpg" alt="Field professional documenting property conditions" className="h-36 w-full object-cover sm:h-44" loading="eager" />
              <img src="/images/dani-batch/pexels-thirdman-8469939.jpg" alt="People enjoying an event together" className="h-36 w-full object-cover sm:h-44" loading="eager" />
            </div>
            <p className="mt-3 text-[11px] leading-5 text-white/65">Illustrative photography of service settings—not DANI staff or past client projects.</p>
            <p className="mt-5 text-[#e5d2a5] text-xs font-black uppercase tracking-[.18em]">One accountable starting point</p>
            <h2 className="mt-3 text-3xl font-black text-white">Home. Property. Business. Real estate. Institutions.</h2>
            <p className="mt-4 text-white/70 leading-relaxed">
              Cleaning is one part of what we handle. DANI also coordinates administrative support, calls and scheduling, customer follow-up, marketing, print, digital systems, property work and more. We confirm scope, eligibility, availability and approval before committing to execution.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              {['Resident support','Field execution','Business operations','Creative + events'].map(item => (
                <div key={item} className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-bold text-white/85">{item}</div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-5 sm:px-8 py-16 md:py-20">
        <div className="max-w-3xl">
          <p className="text-[#a17a2a] text-xs font-black uppercase tracking-[.18em]">Who we serve</p>
          <h2 className="mt-3 text-3xl sm:text-4xl font-black text-[#45141d]">Start with who you are and what you need handled.</h2>
          <p className="mt-4 text-[#6e6264] text-lg">DANI keeps the internal complexity behind the scenes so the front door stays clear.</p>
        </div>

        <div className="mt-10 grid md:grid-cols-2 xl:grid-cols-5 gap-5">
          {audiences.map(({icon: Icon, title, body, href, image}) => {
            const visual = getFamilyVisuals(image)[0];
            return (
              <Link key={title} to={href} className="group rounded-3xl overflow-hidden bg-white border border-[#ead9b3] shadow-sm hover:-translate-y-1 hover:shadow-lg transition-all">
                <div className="relative h-40 overflow-hidden bg-[#efe2ca]">
                  <img src={visual?.imageUrl || '/dd-monogram.svg'} alt={visual?.altText || title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" loading="lazy" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#45141d]/75 to-transparent" />
                  <div className="absolute left-4 bottom-4 flex items-center gap-2 text-white">
                    <div className="rounded-xl bg-white/90 p-2"><Icon className="w-5 h-5 text-[#6b1f2b]" /></div>
                    <span className="font-black">{title}</span>
                  </div>
                </div>
                <div className="p-6">
                  <p className="text-sm leading-relaxed text-[#6e6264]">{body}</p>
                  <span className="mt-5 inline-flex items-center text-sm font-black text-[#6b1f2b]">Explore <ArrowRight className="ml-2 w-4 h-4" /></span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <nav aria-label="Explore DANI services and products" className="border-y border-[#e1d2b5] bg-white">
        <div className="mx-auto grid max-w-7xl gap-4 px-5 py-7 sm:grid-cols-3 sm:px-8">
          <Link to="/catalog" className="group flex items-center justify-between gap-4 rounded-2xl border border-[#e8d6b2] bg-[#fbf8f1] px-5 py-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6b1f2b]">
            <span><span className="block text-xs font-black uppercase tracking-widest text-[var(--dd-burgundy)]">Find a service</span><strong className="mt-1 block text-lg text-[#45141d]">Browse the full catalog</strong></span><ArrowRight className="h-5 w-5 shrink-0 text-[#6b1f2b] transition-transform group-hover:translate-x-1" />
          </Link>
          <Link to="/packages" className="group flex items-center justify-between gap-4 rounded-2xl border border-[#e8d6b2] bg-[#fbf8f1] px-5 py-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6b1f2b]">
            <span><span className="block text-xs font-black uppercase tracking-widest text-[var(--dd-burgundy)]">Define an outcome</span><strong className="mt-1 block text-lg text-[#45141d]">Define a package scope</strong></span><ArrowRight className="h-5 w-5 shrink-0 text-[#6b1f2b] transition-transform group-hover:translate-x-1" />
          </Link>
          <Link to="/shop" className="group flex items-center justify-between gap-4 rounded-2xl border border-[#e8d6b2] bg-[#fbf8f1] px-5 py-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6b1f2b]">
            <span><span className="block text-xs font-black uppercase tracking-widest text-[var(--dd-burgundy)]">Products & downloads</span><strong className="mt-1 block text-lg text-[#45141d]">Visit the DANI shop</strong></span><ArrowRight className="h-5 w-5 shrink-0 text-[#6b1f2b] transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </nav>

      <section className="bg-[#f2eadc] border-y border-[#e1d2b5]">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 md:py-20">
          <div className="max-w-3xl">
            <p className="text-[#a17a2a] text-xs font-black uppercase tracking-[.18em]">What DANI can coordinate</p>
            <h2 className="mt-3 text-3xl sm:text-4xl font-black text-[#45141d]">A broad service portfolio without a complicated buying experience.</h2>
          </div>
          <div className="mt-10 grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {capabilities.map(([Icon, title, body]) => (
              <div key={title} className="rounded-2xl bg-white border border-[#ead9b3] p-6">
                <Icon className="w-6 h-6 text-[#8e661e]" />
                <h3 className="mt-4 text-xl font-black text-[#45141d]">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#6e6264]">{body}</p>
              </div>
            ))}
          </div>
          <div className="mt-8">
            <Link to="/catalog" className="inline-flex items-center rounded-xl bg-[#6b1f2b] px-6 py-4 text-white font-black">Browse the full service catalog <ArrowRight className="ml-2 w-5 h-5" /></Link>
          </div>
        </div>
      </section>

      <section id="holiday-2026" aria-labelledby="holiday-pathways-title" className="border-y border-[#e1d2b5] bg-[#fff5e9]">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-8 md:py-20">
          <p className="text-xs font-black uppercase tracking-[.18em] text-[var(--dd-burgundy)]">Holiday 2026 · Two distinct ways to connect</p>
          <h2 id="holiday-pathways-title" className="mt-3 max-w-3xl text-3xl font-black text-[#45141d] sm:text-4xl">Holiday work to handle. Community steps to take.</h2>
          <p className="mt-4 max-w-3xl text-base leading-7 text-[#6e6264]">DANI's seasonal services and shop are commercial offerings. The Holiday Mission is a separate community initiative; no purchase or donation is required to participate.</p>
          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <article className="flex flex-col justify-between rounded-3xl border border-[#e8d6b2] bg-white p-6 shadow-sm sm:p-8">
              <div>
                <p className="text-xs font-black uppercase tracking-[.15em] text-[var(--dd-burgundy)]">Holiday services &amp; products</p>
                <h3 className="mt-3 text-2xl font-black text-[#45141d]">Let DANI handle the seasonal work.</h3>
                <p className="mt-4 text-sm leading-7 text-[#6e6264]">Explore seasonal preparation, events, home services, printing, merchandise and digital products. Scope, availability, and prices are confirmed through the appropriate service or shop process.</p>
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link to="/catalog" className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#6b1f2b] px-5 py-3 text-sm font-black text-white">Explore services <ArrowRight className="ml-2 h-4 w-4" /></Link>
                <Link to="/shop" className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#6b1f2b] px-5 py-3 text-sm font-black text-[#6b1f2b]">Shop DANI</Link>
              </div>
            </article>
            <article className="grid overflow-hidden rounded-3xl border border-[#e8d6b2] bg-white shadow-sm sm:grid-cols-[minmax(0,1fr)_minmax(160px,.75fr)]">
              <div className="flex flex-col justify-between p-6 sm:p-8">
                <div>
                  <p className="text-xs font-black uppercase tracking-[.15em] text-[var(--dd-burgundy)]">Holiday Mission · Community participation</p>
                  <h3 className="mt-3 text-2xl font-black text-[#45141d]">Your Skills. Someone's Next Step.</h3>
                  <p className="mt-4 text-sm leading-7 text-[#6e6264]">Families, volunteers, businesses and organizations can privately express interest or offer skills, resources and introductions. This is not a guarantee of aid, funding or housing placement.</p>
                </div>
                <Link to="/holiday/community" className="mt-6 inline-flex min-h-[44px] items-center justify-center self-start rounded-xl bg-[#6b1f2b] px-5 py-3 text-sm font-black text-white">Explore the Holiday Mission <ArrowRight className="ml-2 h-4 w-4" /></Link>
              </div>
              <figure className="flex min-h-[220px] flex-col justify-center bg-[#f7ebdc] p-4">
                <img src="https://cdn.shopify.com/s/files/1/0763/0825/0763/files/DANI_Holiday_Mission_Contributor_Flyer_2026_Approved.png?v=1794112626" alt="Approved DANI Holiday Mission contributor flyer" loading="lazy" className="h-auto w-full rounded-lg object-contain" />
                <figcaption className="mt-2 text-center text-xs text-[#6e6264]">Approved Holiday Mission invitation</figcaption>
              </figure>
            </article>
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-5 sm:px-8 py-16 md:py-20">
        <div className="max-w-3xl">
          <p className="text-[#a17a2a] text-xs font-black uppercase tracking-[.18em]">How it works</p>
          <h2 className="mt-3 text-3xl sm:text-4xl font-black text-[#45141d]">A clear path from “I need help” to “it is handled.”</h2>
        </div>
        <div className="mt-10 grid md:grid-cols-2 xl:grid-cols-4 gap-5">
          {process.map(([number, title, body]) => (
            <div key={number} className="rounded-2xl bg-white border border-[#ead9b3] p-6">
              <div className="text-3xl font-black text-[#c9a45c]">{number}</div>
              <h3 className="mt-4 text-xl font-black text-[#45141d]">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#6e6264]">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-[#45141d] text-white">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 md:py-20">
          <div className="grid md:grid-cols-3 gap-6 items-stretch">
            <div className="md:col-span-2">
              <p className="text-[#e5d2a5] text-xs font-black uppercase tracking-[.18em]">More gets handled</p>
              <h2 className="mt-3 text-3xl sm:text-4xl font-black text-white">Tell us the work sitting on your plate.</h2>
              <p className="mt-4 text-white/75 text-lg leading-relaxed max-w-2xl">
                We will help identify the appropriate DANI path—whether that means a direct service, a quote, a project, a recurring program or a procurement conversation.
              </p>
            </div>
            <div className="rounded-2xl bg-white/8 border border-white/15 p-6 flex flex-col justify-between">
              <div>
                <p className="text-sm text-white/60">Ready to start?</p>
                <p className="mt-2 text-xl font-black">Describe the outcome.</p>
              </div>
              <Link to="/request-service" className="mt-6 inline-flex items-center justify-center rounded-xl bg-[#c9a45c] px-5 py-4 text-[#45141d] font-black">Start a request <ArrowRight className="ml-2 w-5 h-5" /></Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
