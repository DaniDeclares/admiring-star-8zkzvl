import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import CommercialCatalogPage from './CommercialCatalogPage.jsx';
import ServiceCategoryPage from './ServiceCategoryPage.jsx';
import ShopPage from './ShopPage.jsx';
import {HelmetProvider} from 'react-helmet-async';
import RequestServicePage from './RequestServicePage.jsx';
import { captureServiceLifecycle } from '../lib/posthogAnalytics.js';
import { inquiryBuckets } from '../components/InquiryServiceDirectory.jsx';
import { AUDIENCE_BUCKETS } from '../data/serviceCatalogFamilies.js';

jest.mock('../lib/supabaseClient.js', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } }
}));
jest.mock('../lib/posthogAnalytics.js', () => ({
  captureServiceLifecycle: jest.fn()
}));

let host, root, originalFetch;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  originalFetch = global.fetch;
  global.fetch = jest.fn();
  captureServiceLifecycle.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  global.fetch = originalFetch;
  window.history.replaceState({}, '', '/');
});
const response = (body, ok = true) => Promise.resolve({ ok, json: async () => body });
async function render(node, route = '/') {
  await act(async () => root.render(<MemoryRouter initialEntries={[route]} future={{v7_startTransition:true,v7_relativeSplatPath:true}}>{node}</MemoryRouter>));
}
test('outage directory uses only canonical inquiry topics and respects audience and search', () => {
  expect(inquiryBuckets().length).toBe(11);
  const items = inquiryBuckets(AUDIENCE_BUCKETS.property);
  expect(items.map(b=>b.key)).toEqual(['home-resident-concierge','property-facilities','logistics-mobile-field']);
  expect(inquiryBuckets(undefined, 'administrative').map(b=>b.key)).toContain('business-admin-support');
  expect(inquiryBuckets(undefined, 'nonexistent-inquiry-xyz')).toEqual([]);
});
test('failed catalog shows searchable inquiry topics, then retry restores the actual live service directory', async () => {
  fetch.mockImplementationOnce(() => response({success:false}, false))
    .mockImplementationOnce(() => response({success:true,services:[{serviceId:'fixture-1',sku:'fixture-1',name:'Data Entry',family:'04A Administrative & Document Services',division:'04',publicPriceDisplay:'$129'}]}));
  await render(<CommercialCatalogPage/>, '/catalog?audience=business');
  expect(host.querySelector('[role=alert]').textContent).toContain('temporarily unavailable');
  const directory = host.querySelector('.dd-j-directory');
  expect(directory.textContent).toContain('not a list of confirmed services');
  expect(directory.querySelectorAll('.dd-j-topic')).toHaveLength(AUDIENCE_BUCKETS.business.length);
  expect(directory.textContent).not.toMatch(/\$\d/);
  expect(directory.querySelector('a[href*="?service="]')).toBeNull();
  await act(async () => [...host.querySelectorAll('button')].find(b=>b.textContent==='Try again').click());
  expect(host.querySelector('.dd-j-directory')).toBeNull();
  expect(host.querySelector('a[href="/services/category/business-admin-support"]')).not.toBeNull();
  expect(host.querySelector('a[href="/services/category/notary-signing"]')).toBeNull();
});
test('known category remains identifiable in outage with no invented price or service identifier', async () => {
  fetch.mockImplementation(() => response({success:false},false));
  await render(<Routes><Route path="/services/category/:slug" element={<ServiceCategoryPage/>}/></Routes>, '/services/category/home-resident-concierge');
  expect(host.querySelector('h1').textContent).toBe('Home & Resident Concierge');
  expect(host.textContent).toContain('No appointment or service is confirmed');
  expect(host.textContent).toContain('Household Concierge, Organization & Errands');
  expect(host.querySelector('a[href*="?service="]')).toBeNull();
  expect(host.querySelector('a[href^="mailto:admin@danideclares.com"]')).not.toBeNull();
});
test('native merchandise works independently of the unavailable live catalog',async()=>{
 fetch.mockImplementation(()=>response({success:false},false));
 await render(<HelmetProvider><ShopPage/></HelmetProvider>, '/shop');
 expect(host.querySelector('h1').textContent).toBe('Make it yours.');
 expect(host.querySelectorAll('article')).toHaveLength(6);
 expect(host.querySelector('[role=alert]')).toBeNull();
 expect(host.querySelector('a[href*="myshopify.com"]')).toBeNull();
 expect(fetch).not.toHaveBeenCalled();
});
test('merchandise quote request pre-fills only a recognized inquiry item and quantity',async()=>{
 window.history.replaceState({}, '', '/request-service?merch=custom-tee&quantity=12');
 fetch.mockImplementation(()=>response({success:false},false));
 await render(<RequestServicePage/>, '/request-service?merch=custom-tee&quantity=12');
 expect(host.querySelector('textarea[name=details]').value).toContain('Merchandise inquiry: Custom T-shirt');
 expect(host.querySelector('textarea[name=details]').value).toContain('Quantity: 12');
 expect(host.querySelector('button[type=submit]').disabled).toBe(false);
});
test('unverified linked request cannot submit a stale selection and offers direct inquiry or explicit general request', async () => {
  window.history.replaceState({}, '', '/request-service?service=unverified');
  fetch.mockImplementation(() => response({success:false},false));
  await render(<RequestServicePage/>, '/request-service?service=unverified');
  expect(host.querySelector('[role=alert]').textContent).toContain('linked selection cannot be verified');
  expect(host.querySelector('button[type=submit]').disabled).toBe(true);
  expect(host.querySelector('[role=alert] a[href="/request-service"]')).not.toBeNull();
  await act(async()=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(fetch.mock.calls.every(([,opts])=>!opts?.method||opts.method==='GET')).toBe(true);
  expect(host.querySelector('a[href^="mailto:admin@danideclares.com"]')).not.toBeNull();
});

// Only a successful persisted request with a real reference is a creation event.
// A failed POST or success-shaped response without a saved ID must not be counted.
test('failed intake emits failure, never a created-request analytics event', async () => {
  fetch.mockImplementation((url, options) => options?.method === 'POST'
    ? response({ success: false, error: 'TEST_ONLY_INTAKE_FAILURE' }, false)
    : response({ success: false }, false));
  await render(<RequestServicePage/>, '/request-service');
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.textContent).toContain('TEST_ONLY_INTAKE_FAILURE');
  expect(captureServiceLifecycle.mock.calls.filter(([event]) => event === 'service_request_created')).toHaveLength(0);
  expect(captureServiceLifecycle).toHaveBeenCalledWith('service_request_failed', expect.objectContaining({ route: '/request-service' }));
});

test('success-shaped intake without canonical request ID is not counted as delivered', async () => {
  fetch.mockImplementation((url, options) => options?.method === 'POST'
    ? response({ success: true, requestId: '' })
    : response({ success: false }, false));
  await render(<RequestServicePage/>, '/request-service');
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.textContent).toContain('We could not verify a saved request reference');
  expect(host.textContent).not.toContain('Request received.');
  expect(captureServiceLifecycle.mock.calls.filter(([event]) => event === 'service_request_created')).toHaveLength(0);
});

test('verified intake emits exactly one request-created event with the real request ID', async () => {
  fetch.mockImplementation((url, options) => options?.method === 'POST'
    ? response({ success: true, requestId: 'TEST_ONLY_CANONICAL_ID', paymentPending: false })
    : response({ success: false }, false));
  await render(<RequestServicePage/>, '/request-service');
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.textContent).toContain('Request received.');
  expect(host.textContent).toContain('TEST_ONLY_CANONICAL_ID');
  const created = captureServiceLifecycle.mock.calls.filter(([event]) => event === 'service_request_created');
  expect(created).toHaveLength(1);
  expect(created[0][1]).toEqual(expect.objectContaining({ request_id: 'TEST_ONLY_CANONICAL_ID', route: '/request-service' }));
});
