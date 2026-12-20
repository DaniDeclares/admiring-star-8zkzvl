import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import HomePage from './HomePage.jsx';
import DirectInquiryLinks from '../components/DirectInquiryLinks.jsx';

let host, root, originalFetch;
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  originalFetch = global.fetch;
  global.fetch = jest.fn();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  global.fetch = originalFetch;
});
async function render(node) {
  await act(async () => root.render(<HelmetProvider><MemoryRouter>{node}</MemoryRouter></HelmetProvider>));
}
test('home puts direct inquiry first and retains online request without a catalog dependency', async () => {
  await render(<HomePage />);
  const hero = host.querySelector('.dd-ch-hero');
  expect(hero.querySelector('h1').textContent).toContain('More work handled.');
  expect(hero.querySelector('.dd-ch-button').getAttribute('href')).toMatch(/^mailto:admin@danideclares\.com\?/);
  expect(hero.querySelector('a[href="/request-service"]')).not.toBeNull();
  expect(host.querySelectorAll('.dd-ch-audience-link')).toHaveLength(5);
  expect(host.querySelector('a[href="/holiday/community"]')).not.toBeNull();
  expect(host.querySelector('a[href="/packages"]')).not.toBeNull();
  expect(host.querySelector('a[href="/shop"]')).not.toBeNull();
  expect(host.querySelector('form')).toBeNull();
  expect(host.querySelector('main')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
test('direct contact fallback opens customer-controlled email or phone, never submits or confirms a request', async () => {
  await render(<DirectInquiryLinks />);
  const links = [...host.querySelectorAll('a')].map(a => a.getAttribute('href'));
  expect(links).toEqual([
    'mailto:admin@danideclares.com?subject=Service%20inquiry%20-%20DANI%20DECLARES',
    'mailto:vendors@danideclares.com?subject=Business%20or%20property%20inquiry%20-%20DANI%20DECLARES',
    'tel:+14704857173'
  ]);
  expect(host.textContent).toContain('No booking or quote is confirmed');
  expect(host.textContent).toContain('Email opens a draft');
  expect(host.querySelector('form')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});