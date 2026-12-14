import React from 'react';
import {createRoot} from 'react-dom/client';
import {act} from 'react-dom/test-utils';
import {BrowserRouter, Link, Routes, Route} from 'react-router-dom';
import PortalAccessRoute from './PortalAccessRoute.jsx';
import CommercialCatalogPage from './CommercialCatalogPage.jsx';
import ShopPage from './ShopPage.jsx';
import {HelmetProvider} from 'react-helmet-async';
import {MERCH_EXAMPLES} from '../data/nativeMerchCatalog.js';
import RequestServicePage from './RequestServicePage.jsx';

jest.mock('../lib/supabaseClient.js',()=>({supabase:{auth:{getSession:async()=>({data:{session:null}})},from:()=>{const q={};for(const name of ['select','neq','order','lt','in','eq','or'])q[name]=()=>q;q.then=resolve=>Promise.resolve({data:[],error:null}).then(resolve);return q;}}}));
jest.mock('../lib/posthogAnalytics.js',()=>({capture:jest.fn(),captureServiceLifecycle:jest.fn()}));
jest.mock('../lib/sentry.js',()=>({captureSentryEvent:jest.fn(),captureSentryException:jest.fn()}));

let host,root;
const render=async element=>{await act(async()=>{root.render(element);});};
const click=async element=>{expect(element).toBeTruthy();await act(async()=>{element.dispatchEvent(new MouseEvent('click',{bubbles:true}));});};
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);window.history.replaceState({},'', '/');global.fetch=jest.fn();});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();jest.restoreAllMocks();delete global.fetch;});
const response=services=>({ok:true,json:async()=>({success:true,services})});

test('property signup navigation to providers resets the actual form without refresh',async()=>{
 window.history.replaceState({},'', '/portal/access');
 await render(<BrowserRouter><Link to="/providers">Provider route</Link><Link to="/portal/access?role=business">Business route</Link><Routes><Route path="/portal/access" element={<PortalAccessRoute/>}/><Route path="/providers" element={<PortalAccessRoute/>}/></Routes></BrowserRouter>);
 await click([...host.querySelectorAll('button')].find(b=>b.textContent.includes('Property Manager / Apartment')));
 expect(host.textContent).toContain('Property Manager / Apartment');
 await click([...host.querySelectorAll('a')].find(a=>a.textContent==='Provider route'));
 expect(window.location.pathname).toBe('/providers');
 expect(host.textContent).toContain('Business Details');
 expect(host.textContent).not.toContain('Property Manager / Apartment');
 await click([...host.querySelectorAll('a')].find(a=>a.textContent==='Business route'));
 expect(host.textContent).not.toContain('Business Details');
 expect(host.textContent).toContain('Business');
 await act(async()=>{await new Promise(resolve=>{window.addEventListener('popstate',resolve,{once:true});window.history.back();});});
 expect(window.location.pathname).toBe('/providers');
 expect(host.textContent).toContain('Business Details');
 await act(async()=>{await new Promise(resolve=>{window.addEventListener('popstate',resolve,{once:true});window.history.forward();});});
 expect(window.location.search).toBe('?role=business');
 expect(host.textContent).not.toContain('Business Details');
});

test('direct provider navigation renders provider form',async()=>{
 window.history.replaceState({},'', '/providers');
 await render(<BrowserRouter><PortalAccessRoute/></BrowserRouter>);
 expect(host.textContent).toContain('Business Details');
 expect(host.textContent).not.toContain('Property Manager / Apartment');
});

test.each(['network','http','malformed'])('catalog %s failure is recoverable and does not claim no matches',async kind=>{
 if(kind==='network')fetch.mockRejectedValueOnce(new Error('Failed to fetch'));
 if(kind==='http')fetch.mockResolvedValueOnce({ok:false,json:async()=>({success:false})});
 if(kind==='malformed')fetch.mockResolvedValueOnce({ok:true,json:async()=>({success:true,services:{}})});
 await render(<BrowserRouter><CommercialCatalogPage/></BrowserRouter>);
 expect(host.querySelector('[role="alert"]').textContent).toContain('Please try again');
 expect(host.textContent).not.toContain('No matching services');
 fetch.mockResolvedValueOnce(response([]));
 await click([...host.querySelectorAll('button')].find(b=>b.textContent==='Try again'));
 expect(fetch).toHaveBeenCalledTimes(2);
 expect(host.querySelector('[role="alert"]')).toBeNull();
 expect(host.textContent).toContain('No matching services');
});

test.each([undefined,'From $40 per approved scope'])('service request uses approved public wording (%s)',async publicPriceDisplay=>{
 const service={serviceId:'DNI-11A-017',name:'DTF Apparel',division:'11',family:'Apparel',model:'QUOTE',baseCustomerPrice:25,publicPriceDisplay,authorizedChannels:['CH04'],commercialOfferStatus:'INTAKE_ONLY',releaseState:'LIVE_READY'};
 fetch.mockImplementation(async()=>response([service]));
 window.history.replaceState({},'', '/request-service?service=DNI-11A-017');
 await render(<BrowserRouter><RequestServicePage/></BrowserRouter>);
 expect(host.textContent).toContain(publicPriceDisplay||'Quote required');
 expect(host.textContent).not.toContain('Starting at');
 expect(fetch.mock.calls.every(([,options])=>!options?.method||options.method==='GET')).toBe(true);
});

test('native merchandise lists verified local design examples with only internal product links',async()=>{
 await render(<HelmetProvider><BrowserRouter><ShopPage/></BrowserRouter></HelmetProvider>);
 expect(fetch).not.toHaveBeenCalled();
 expect(host.querySelectorAll('article')).toHaveLength(MERCH_EXAMPLES.length);
 expect(host.textContent).toContain('Request a custom quote');
 expect(host.textContent).toContain('not a live inventory');
 expect([...host.querySelectorAll('article img')].every(i=>i.getAttribute('src').startsWith('/images/products/'))).toBe(true);
 expect([...host.querySelectorAll('article a')].every(a=>a.getAttribute('href').startsWith('/shop/'))).toBe(true);
 expect(host.querySelector('a[href*="myshopify.com"]')).toBeNull();
});
test('native collection filtering works without a remote product feed',async()=>{
 await render(<HelmetProvider><BrowserRouter><ShopPage/></BrowserRouter></HelmetProvider>);
 await click([...host.querySelectorAll('button')].find(b=>b.textContent==='Drinkware'));
 expect(host.querySelectorAll('article')).toHaveLength(1);
 expect(host.querySelector('article h3').textContent).toBe('Lettered Glass Mug');
 expect(fetch).not.toHaveBeenCalled();
});
test('native item detail offers an internal quote and direct email but no payment or redirect',async()=>{
 window.history.replaceState({},'', '/shop/real-mvp-towel');
 await render(<HelmetProvider><BrowserRouter><Routes><Route path="/shop/:slug" element={<ShopPage/>}/></Routes></BrowserRouter></HelmetProvider>);
 expect(host.querySelector('h1').textContent).toBe('The Real MVP Towel');
 expect(host.querySelector('a[href="/request-service?merch=real-mvp-towel&quantity=1"]')).not.toBeNull();
 expect(host.querySelector('a[href^="mailto:admin@danideclares.com"]')).not.toBeNull();
 expect(host.textContent).not.toMatch(/Buy Now|View options & buy|\$\d/);
 expect(fetch).not.toHaveBeenCalled();
});
