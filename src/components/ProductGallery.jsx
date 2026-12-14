import React from 'react';
import {Link} from 'react-router-dom';
import {MERCH_EXAMPLES} from '../data/nativeMerchCatalog.js';
import '../pages/NativeMerch.css';

// Legacy component now uses the same native inquiry examples as ShopPage.
export default function ProductGallery(){return <div className="dd-merch-grid">{MERCH_EXAMPLES.map(item=><article className="dd-merch-card" key={item.id}><Link to={'/shop/'+item.id}><div className="dd-merch-photo"><img src={item.image} alt={item.title+' — design example'} loading="lazy"/></div></Link><div><h3>{item.title}</h3><p className="dd-merch-caption">Request a confirmed quote</p><Link to={'/shop/'+item.id} className="dd-j-button">View design</Link></div></article>)}</div>}
