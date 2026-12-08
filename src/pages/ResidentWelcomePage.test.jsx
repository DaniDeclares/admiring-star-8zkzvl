import React from 'react';
import {createRoot} from 'react-dom/client';
import {act} from 'react-dom/test-utils';
import {MemoryRouter} from 'react-router-dom';
import {HelmetProvider} from 'react-helmet-async';
import ResidentWelcomePage from './ResidentWelcomePage.jsx';

let host, root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);global.fetch=jest.fn();});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();delete global.fetch;});
async function render(path='/resident-concierge'){
 await act(async()=>root.render(<HelmetProvider><MemoryRouter initialEntries={[path]}><ResidentWelcomePage/></MemoryRouter></HelmetProvider>));
}
test('resident concierge links to the existing five governed front doors without selecting a price or service',async()=>{
 await render();
 const links=[...host.querySelectorAll('a[aria-label^="Request review:"]')];
 expect(links).toHaveLength(5);
 expect(links.map(a=>new URL(a.href).searchParams.get('frontDoor')).sort()).toEqual(['CH01-F01','CH01-F02','CH01-F03','CH01-F04','CH01-F05']);
 for(const a of links){const u=new URL(a.href);expect(u.pathname).toBe('/request-service');expect(u.searchParams.get('channelType')).toBe('B2C');expect(u.searchParams.has('service')).toBe(false);}
 const primary=[...host.querySelectorAll('a')].find(a=>a.textContent.includes('Request concierge help'));
 expect(new URL(primary.href).searchParams.get('frontDoor')).toBe('CH01-F02');
 expect(fetch).not.toHaveBeenCalled();
});
test('request links preserve approved attribution but never pass unrecognized query data',async()=>{
 await render('/resident-concierge?ref=example&referral=other&utm_campaign=concierge&utm_source=social&service=invalid&channelType=B2G&email=private%40example.invalid');
 for(const a of [...host.querySelectorAll('a[href^="/request-service"]')]){
  const p=new URL(a.href).searchParams;expect(p.get('ref')).toBe('example');expect(p.get('referral')).toBe('other');expect(p.get('utm_campaign')).toBe('concierge');expect(p.get('utm_source')).toBe('social');expect(p.get('audience')).toBe('resident');expect(p.get('channelType')).toBe('B2C');expect(p.has('service')).toBe(false);expect(p.has('email')).toBe(false);
 }
});
test('held offerings are inquiries only, no instant checkout, payment links or nested main landmark',async()=>{
 await render();
 expect(host.textContent).toContain('Submission is not a confirmed booking.');
 expect(host.textContent).toContain('not instant dispatch');
 expect(host.textContent).toContain('not a list of guaranteed available services');
 expect(host.querySelector('main')).toBeNull();
 expect(host.querySelector('form')).toBeNull();
 expect(host.querySelector('a[href*="/pay?"]')).toBeNull();
 expect(fetch).not.toHaveBeenCalled();
});
