import { normalizeHolidayInterest } from './holidayCommunityInterest.js';
const valid = {
  name:'Sample Adult',email:'sample@example.org',city:'Decatur, GA',
  role:'FAMILY_SUPPORT',area:'HOUSEHOLD_ITEMS',contactConsent:true,
  attribution:{utm_source:'facebook',utm_campaign:'holiday-2026',ref:'DJ-Atlanta'},
};
test('family intake preserves source without requiring a street address or household details', () => {
 const result = normalizeHolidayInterest(valid,new Date('2026-11-07T18:00:00Z'));
 expect(result.ok).toBe(true);
 expect(result.record.status).toBe('NEW');
 expect(result.record.attribution.ref).toBe('DJ-Atlanta');
 expect(result.record).not.toHaveProperty('service_id');
 expect(result.record).not.toHaveProperty('locationAddress');
});
test('business sponsor can identify its organization without becoming a commercial lead',()=>{
 const result=normalizeHolidayInterest({...valid,role:'SPONSOR',organization:'Local Housing Partner LLC'});
 expect(result.ok).toBe(true);
 expect(result.record.organization).toBe('Local Housing Partner LLC');
 expect(result.record.source).toBe('WEBSITE_HOLIDAY_2026');
});
test('consent and valid declared role are mandatory',()=>{
 expect(normalizeHolidayInterest({...valid,contactConsent:false}).errors).toContain('CONSENT_REQUIRED');
 expect(normalizeHolidayInterest({...valid,role:'APPROVED_PROVIDER'}).errors).toContain('ROLE_INVALID');
});
test('input is bounded and does not accept unknown beneficiary status',()=>{
 const result=normalizeHolidayInterest({...valid,note:'x'.repeat(2000),attribution:{utm_content:'y'.repeat(1000)}});
 expect(result.record.note.length).toBe(600);
 expect(result.record.attribution.utm_content.length).toBe(120);
});

test('nationwide intake persists a normalized city and state without new database columns', () => {
  const result = normalizeHolidayInterest({...valid,city:'Seattle',region:'WA',role:'VOLUNTEER',participationMode:'REMOTE',note:'Research and outreach'});
  expect(result.ok).toBe(true);
  expect(result.record.city).toBe('Seattle, WA');
  expect(result.record.note).toBe('Participation: Remotely / from anywhere. Research and outreach');
  expect(result.record).not.toHaveProperty('region');
  expect(result.record).not.toHaveProperty('participationMode');
});
test('new clients must supply a recognized U.S. region while legacy payloads remain valid', () => {
  expect(normalizeHolidayInterest({...valid,city:'Juneau',region:'AK'}).record.city).toBe('Juneau, AK');
  expect(normalizeHolidayInterest({...valid,city:'San Juan',region:'PR'}).record.city).toBe('San Juan, PR');
  expect(normalizeHolidayInterest({...valid,region:''}).errors).toContain('REGION_INVALID');
  expect(normalizeHolidayInterest({...valid,region:'XX'}).errors).toContain('REGION_INVALID');
  expect(normalizeHolidayInterest({...valid,role:'VOLUNTEER',participationMode:'UNKNOWN'}).errors).toContain('PARTICIPATION_MODE_INVALID');
  expect(normalizeHolidayInterest(valid).record.city).toBe('Decatur, GA');
});
