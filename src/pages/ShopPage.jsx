import React,{useState} from 'react';
import { Link,useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowRight,Package,Shirt,Gift,Printer,BookOpen,CreditCard } from 'lucide-react';
import {MERCH_EXAMPLES,MERCH_TOPICS,findMerchItem,merchRequestPath} from '../data/nativeMerchCatalog.js';
import {siteConfig} from '../data/siteConfig';
import './PublicJourney.css';
import './NativeMerch.css';

const icons={apparel:Shirt,drinkware:Package,accessories:Gift,print:Printer,nfc:CreditCard,digital:BookOpen};
const categories=['All designs',...new Set(MERCH_EXAMPLES.map(p=>p.category))];
function ProductImage({item}){
 const [failed,setFailed]=useState(false);
 return <div className="dd-merch-photo">{item.image&&!failed?<img src={item.image} alt={item.title+' — design example'} onError={()=>setFailed(true)} loading="lazy"/>:<Package size={48} aria-label="Image unavailable"/>}</div>;
}
function quoteEmail(item,quantity){
 const subject=encodeURIComponent('Merchandise inquiry: '+item.title);
 const body=encodeURIComponent('I would like to ask about '+item.title+'.\nQuantity: '+quantity+'\nDesign, sizes, colors and deadline: ');
 return 'mailto:'+siteConfig.emails.admin+'?subject='+subject+'&body='+body;
}
function MerchDetail({item}){
 const [quantity,setQuantity]=useState(1);
 const sample=item.example?findMerchItem(item.example):item; const validQuantity=Number.isInteger(Number(quantity))&&Number(quantity)>=1&&Number(quantity)<=10000; const confirmedQuantity=validQuantity?Number(quantity):1;
 return <div className="dd-j-page">
   <Helmet><title>{item.title} | DANI DECLARES Merchandise</title></Helmet>
   <section className="dd-j-wrap py-6 md:py-10">
    <Link className="dd-j-text" to="/shop">← Back to merchandise</Link>
    <div className="dd-merch-detail">
     <div>{sample?.image?<ProductImage key={sample.id} item={sample}/>:<div className="dd-merch-photo"><Package size={64} aria-hidden="true"/></div>}<p className="dd-merch-caption">Design inspiration; final specifications and availability are confirmed during review.</p></div>
     <div><p className="dd-j-kicker">{item.category} · DANI DECLARES</p><h1>{item.title}</h1>
      <p className="dd-j-copy">{item.description}</p><p className="dd-merch-price">Request a quote</p>
      <label htmlFor="merch-qty">Quantity</label><input id="merch-qty" type="number" min="1" max="10000" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)} onBlur={()=>setQuantity(confirmedQuantity)}/>
      <p className="dd-j-copy">Tell us your preferred design, sizes, colors, deadline and delivery requirements. No purchase or payment is confirmed until we review your request.</p>
      <div className="dd-j-actions"><Link className="dd-j-button" to={merchRequestPath(item.id,confirmedQuantity)}>Request this item <ArrowRight size={18} aria-hidden="true"/></Link><a className="dd-j-text" href={quoteEmail(item,confirmedQuantity)}>Email your inquiry</a></div>
     </div>
    </div>
   </section>
 </div>;
}
export default function ShopPage(){
 const {slug}=useParams();
 const [filter,setFilter]=useState('All designs');
 const [search,setSearch]=useState('');
 const visible=MERCH_EXAMPLES.filter(p=>(filter==='All designs'||p.category===filter)&&(p.title+' '+p.category).toLowerCase().includes(search.trim().toLowerCase()));
 if(slug){const item=findMerchItem(slug);return item?<MerchDetail key={slug} item={item}/>:<div className="dd-j-page dd-j-wrap py-10"><h1>Merchandise item not found</h1><Link className="dd-j-button" to="/shop">Browse merchandise</Link></div>;}
 return <div className="dd-j-page">
  <Helmet><title>Shop &amp; Merchandise | DANI DECLARES LLC</title><meta name="description" content="Explore DANI DECLARES merchandise, custom apparel, gifts, print and digital resources. Request a quote directly from DANI."/></Helmet>
  <header className="dd-merch-hero">
   <div className="dd-j-wrap dd-merch-hero-grid">
    <div><p className="dd-j-kicker">DANI DECLARES · SHOP &amp; MERCHANDISE</p><h1>Make it yours.</h1><p>Explore custom apparel, drinkware, gifts, branded products and practical digital resources. Start with a design or tell us what you have in mind.</p>
    <div className="dd-j-actions"><a className="dd-j-button" href="#merch-collections">Browse collections <ArrowRight size={18} aria-hidden="true"/></a><Link className="dd-j-text" to="/services/print-studio">Custom print &amp; branding →</Link></div></div>
    <div className="dd-merch-mosaic">{[MERCH_EXAMPLES[1],MERCH_EXAMPLES[5],MERCH_EXAMPLES[3]].map(p=><ProductImage key={p.id} item={p}/>)}</div>
   </div>
  </header>
  <div className="dd-j-wrap py-6 md:py-9">
   <section id="merch-collections" className="scroll-mt-28" aria-labelledby="merch-collection-heading">
    <p className="dd-j-kicker">Find your starting point</p><h2 id="merch-collection-heading" className="dd-merch-heading">Shop by collection</h2>
    <div className="dd-merch-collections">{MERCH_TOPICS.map(p=>{const Icon=icons[p.id]||Package;return <Link className="dd-merch-collection" key={p.id} to={'/shop/'+p.id}><Icon size={25} aria-hidden="true"/><span><strong>{p.title}</strong><span>{p.description}</span></span><ArrowRight size={17} aria-hidden="true"/></Link>})}</div>
   </section>
   <section id="merch-designs" className="mt-10 scroll-mt-28" aria-labelledby="merch-design-heading">
    <p className="dd-j-kicker">Explore previous designs</p><h2 id="merch-design-heading" className="dd-merch-heading">Merchandise inspiration</h2>
    <p className="dd-j-copy">These examples show design possibilities from our existing image collection. Ask for current options and a confirmed quote; they are not a live inventory or ready-to-buy listing.</p>
    <div className="dd-merch-controls"><input type="search" aria-label="Search merchandise designs" placeholder="Search designs" value={search} onChange={e=>setSearch(e.target.value)}/><div aria-label="Design categories" className="dd-merch-filters">{categories.map(c=><button type="button" key={c} aria-pressed={filter===c} onClick={()=>setFilter(c)}>{c}</button>)}</div></div>
    {visible.length===0?<p role="status">No designs match your search. Try another term or request a custom design.</p>:<div className="dd-merch-grid">{visible.map(p=><article className="dd-merch-card" key={p.id}><Link to={'/shop/'+p.id} aria-label={'View '+p.title}><ProductImage item={p}/></Link><div><p className="dd-j-kicker">{p.category}</p><h3><Link to={'/shop/'+p.id}>{p.title}</Link></h3><p className="dd-merch-caption">Quote required</p><Link to={'/shop/'+p.id} className="dd-j-button">View design <ArrowRight size={17} aria-hidden="true"/></Link></div></article>)}</div>}
   </section>
   <section className="dd-j-contact-card mt-9"><h2>Have a design of your own?</h2><p>Tell us the product, quantity, artwork and date you need it. We will review the available production options and confirm a quote.</p><div className="dd-j-actions"><Link to="/request-service" className="dd-j-button">Request a custom quote</Link><a className="dd-j-text" href={'mailto:'+siteConfig.emails.admin+'?subject=Custom%20merchandise%20inquiry'}>Email DANI</a></div></section>
  </div>
 </div>;
}
