import test from 'node:test';
import assert from 'node:assert/strict';
import {resources,heldOrganizations,categories,filterResources,upcomingCalendar,reviewedOn} from '../src/data/communityResources.mjs';
test('12 program listings from 10 organizations and one held organization, distinct identifiers',()=>{
 assert.equal(resources.length,12); assert.equal(new Set(resources.map(r=>r.name)).size,10); assert.equal(heldOrganizations.length,1); assert.equal(new Set(resources.map(r=>r.id)).size,12);
 assert.ok(!resources.some(r=>r.name===heldOrganizations[0].name));
});
test('every listing has required eligibility, geography, application route and source link',()=>{
 for(const r of resources){for(const k of ['name','program','area','eligibility','access','dani','action']) assert.ok(r[k].trim());assert.equal(new URL(r.url).protocol,'https:');assert.ok(r.categories.every(c=>categories.includes(c))); }
 assert.match(reviewedOn,/^\d{4}-\d{2}-\d{2}$/);
});
test('case insensitive search and category filters',()=>{
 assert.ok(filterResources('  GED ').some(r=>r.id==='dekalb'));assert.ok(filterResources('furniture').some(r=>r.id==='simple-needs'));
 assert.deepEqual(filterResources('','Coaching','Remote').map(r=>r.id),['pic']);assert.equal(filterResources('nonexistent 123456').length,0);
});
test('calendar hides expired events and retains future or current entries',()=>{
 assert.equal(upcomingCalendar('2026-12-21').length,1);assert.equal(upcomingCalendar('2027-06-28').length,1);assert.equal(upcomingCalendar('2027-06-29').length,0);
});
test('no direct application or DANI intake APIs are part of directory data',()=>{
 for(const r of resources) assert.notEqual(new URL(r.url).hostname,'danideclares.com');
});
