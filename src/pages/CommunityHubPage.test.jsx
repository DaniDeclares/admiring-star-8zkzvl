import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import CommunityHubPage from './CommunityHubPage.jsx';
import { resources, filterResources, upcomingCalendar } from '../data/communityResources.mjs';

const renderAt = (route) => renderToStaticMarkup(
  <HelmetProvider><MemoryRouter initialEntries={[route]}><CommunityHubPage /></MemoryRouter></HelmetProvider>
);

test('hub overview has six navigation destinations and four participation pathways without a submission form', () => {
  const html=renderAt('/community');
  ['/community/resources','/community/organizations','/community/calendar','/community/opportunities','/community/home-transition'].forEach(path=>expect(html).toContain('href="'+path+'"'));
  ['I need resources','I have resources','I want to volunteer','I represent an organization'].forEach(label=>expect(html).toContain(label));
  expect(html).toContain('vendors@danideclares.com');
  expect(html).not.toContain('<form');
  expect(html).not.toContain('<main');
  expect(html).not.toContain('api/holiday-community-interest');
});
test('resources and organizations distinguish independent provider listings from confirmed partnerships',()=>{
  const html=renderAt('/community/resources');
  expect(html).toContain('12 listings');
  expect(html).toContain('Find community resources');
  expect(html).toContain('Who can apply');
  expect(html).toContain('How to access');
  expect(html).not.toContain('Operation Lean On Me');
  for (const r of resources) expect(html).toContain(r.url.replace(/&/g,'&amp;'));
  const orgs=renderAt('/community/organizations');
  expect(orgs).toContain('Potential DANI support');
  expect(orgs).toContain('not a confirmed DANI partner');
});
test('calendar, volunteer and home transition paths render distinct content with honest status',()=>{
  expect(renderAt('/community/calendar')).toContain('Community calendar');
  expect(renderAt('/community/opportunities')).toContain('No partner-authorized household requests');
  expect(renderAt('/community/home-transition')).toContain('No active housing placement or aid program is promised.');
  expect(renderAt('/COMMUNITY/RESOURCES/')).toContain('Find community resources');
});
test('filters and calendar expiry remain deterministic',()=>{
  expect(filterResources(' GED ').map(r=>r.id)).toContain('dekalb');
  expect(filterResources('','Coaching','Remote').map(r=>r.id)).toEqual(['pic']);
  expect(filterResources('no match 123456')).toEqual([]);
  expect(upcomingCalendar('2027-06-28')).toHaveLength(1);
  expect(upcomingCalendar('2027-06-29')).toHaveLength(0);
});
