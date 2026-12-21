import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import HolidayCommunityPage from './HolidayCommunityPage.jsx';

const renderAt = (route) => renderToStaticMarkup(
  <HelmetProvider>
    <MemoryRouter initialEntries={[route]}>
      <Routes><Route path="/holiday/community" element={<HolidayCommunityPage />} /></Routes>
    </MemoryRouter>
  </HelmetProvider>
);

test('contributor invitation supports nationwide resource matching and verified contact', () => {
  const html = renderAt('/holiday/community?role=SPONSOR');
  expect(html).not.toContain('cdn.shopify.com');
  expect(html).toContain('Across the United States');
  expect(html).toContain('U.S. state or territory');
  expect(html).toContain('value="CA"');
  expect(html).toContain('value="HI"');
  expect(html).toContain('value="PR"');
  expect(html).toContain('holiday-participation-mode');
  expect(html).toContain('Your Skills. Someone');
  expect(html).toContain('Home &amp; Property Support');
  expect(html).toContain('Business &amp; Creative Skills');
  expect(html).toContain('Moving, Transportation &amp; Supplies');
  expect(html).toContain('Volunteer &amp; Community Support');
  expect(html).toContain('vendors@danideclares.com');
  expect(html).toContain('Holiday Mission 2026');
  expect(html).toContain('No purchase is required');
  expect(html).toContain('not confirmed assignments');
});

test('family support entry preserves private distinct form and nationwide contact', () => {
  const html = renderAt('/holiday/community?role=FAMILY_SUPPORT');
  expect(html).toContain('Community Support &amp; Opportunity');
  expect(html).not.toContain('cdn.shopify.com');
  expect(html).not.toContain('holiday-participation-mode');
  expect(html).toContain('vendors@danideclares.com');
  expect(html).toContain('U.S. state or territory');
  expect(html).toContain('Register your interest');
  expect(html).toContain('type="email"');
});
