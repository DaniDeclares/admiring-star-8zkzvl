import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Package } from 'lucide-react';
import DirectInquiryLinks from '../components/DirectInquiryLinks.jsx';
import { TopicInquiry } from '../components/InquiryServiceDirectory.jsx';
import './PublicJourney.css';

// Public Shopify product feed: no Admin credentials or checkout secrets in the browser.
// Shopify is the authority for product publication, variants, current prices and inventory.
const STORE = 'https://danideclares.myshopify.com';
const currency = (amount) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(amount));
const purchasable = (product) => product && product.published_at &&
  Array.isArray(product.variants) && product.variants.some((variant) => variant.available === true);
const productUrl = (product) => `${STORE}/products/${encodeURIComponent(product.handle)}`;

export default function ShopPage() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState('all');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(false); setFilter('all');
    fetch(`${STORE}/products.json?limit=250`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Catalog unavailable');
        return response.json();
      })
      .then((result) => {
        if (!Array.isArray(result.products)) throw new Error('Invalid catalog');
        setProducts(result.products.filter((product) => product?.published_at && product?.handle && Array.isArray(product.variants)));
        setError(false);
      })
      .catch((err) => { if (err.name !== 'AbortError') { setProducts([]); setError(true); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadAttempt]);

  const categories = useMemo(() => {
    const types = new Set(products.map((product) => product.product_type || 'Other'));
    return ['all', ...Array.from(types).sort()];
  }, [products]);
  const visible = products.filter((product) => filter === 'all' || (product.product_type || 'Other') === filter);

  return (
    <div className="dd-j-page">
      <header className="dd-j-hero">
        <div className="dd-j-wrap dd-j-hero-inner"><div>
          <p className="dd-j-kicker">DANI DECLARES MARKET · Print · Merchandise · Digital products</p>
          <h1>Shop DANI DECLARES</h1>
          <p>Explore merchandise and digital products when our live catalog is available. For custom printing or branded work, start with a quote inquiry.</p>
          <div className="dd-j-actions"><TopicInquiry title="Merchandise or custom print"/><a href="#shop-products" className="dd-j-text">Browse products <ArrowRight size={17} aria-hidden="true" /></a></div>
        </div></div>
      </header>
      <div id="shop-products" className="dd-j-wrap py-6 md:py-9 scroll-mt-24">
        {loading && <p role="status">Loading current products…</p>}
        {error && <div role="alert" className="dd-j-status"><strong>The live product catalog could not be loaded. Online product browsing is temporarily unavailable.</strong><p className="mt-2 text-sm">We cannot verify product prices, inventory or checkout right now. Ask us about merchandise or custom production; no order is confirmed until we review your request.</p><DirectInquiryLinks/><div className="dd-j-actions"><button type="button" className="dd-j-text" onClick={()=>setLoadAttempt(n=>n+1)}>Retry product catalog</button></div></div>}
        {!loading && !error && <>
          <div className="mb-7 flex flex-wrap gap-2" aria-label="Product categories">
            {categories.map((category) => <button key={category} type="button" aria-pressed={filter === category} onClick={() => setFilter(category)} className={`rounded-full border px-4 py-2 text-sm font-bold ${filter === category ? 'border-[#5b1624] bg-[#5b1624] text-white' : 'border-[#d9cbbf] bg-white text-[#5b1624]'}`}>{category === 'all' ? 'All products' : category}</button>)}
          </div>
          {visible.length === 0 && <p role="status">No published products in this category. You can still ask about custom merchandise.</p>}
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((product) => {
              const image = product.image?.src || product.images?.[0]?.src;
              const available = purchasable(product);
              const prices = product.variants.map((variant) => Number(variant.price)).filter(Number.isFinite);
              const low = Math.min(...prices);
              const high = Math.max(...prices);
              return <article key={product.id} className="flex overflow-hidden rounded-2xl border border-[#e3d2a8] bg-white shadow-sm flex-col">
                <a href={productUrl(product)} target="_blank" rel="noopener noreferrer" aria-label={`View ${product.title} in Shopify`} className="block aspect-square overflow-hidden bg-[#f6ede7]">
                  {image ? <img src={image} alt={product.image?.alt || product.title} loading="lazy" className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-[#6d5b60]"><Package size={48} aria-label="Image unavailable" /></div>}
                </a>
                <div className="flex flex-1 flex-col p-6">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--dd-burgundy)]">{product.product_type || 'DANI product'}</p>
                  <h2 className="text-xl font-black text-[#5b1624]">{product.title}</h2>
                  <div className="mt-auto pt-5">
                    <p className="mb-3 font-bold">{prices.length ? `${currency(low)}${low === high ? '' : ` – ${currency(high)}`}` : 'See store for price'}</p>
                    <a href={productUrl(product)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-[#6b1f2b] px-4 py-3 text-sm font-black text-white">{available ? 'View options & buy' : 'View product in store'} <ArrowRight size={16} /></a>
                  </div>
                </div>
              </article>;
            })}
          </div>
        </>}
        <section className="mt-8 dd-j-contact-card">
          <h2 className="text-2xl font-black">Need custom printing or a business service?</h2>
          <p className="dd-j-copy">Custom quotes, production requests and services continue through our service request process.</p>
          <Link to="/request-service" className="dd-j-button mt-3">Request a custom quote <ArrowRight size={18} /></Link>
        </section>
      </div>
    </div>
  );
}
