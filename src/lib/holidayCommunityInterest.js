// Public Holiday 2026 community expressions of interest. This is NOT a service
// booking, cash donation, provider approval, benefit determination or referral award.
export const HOLIDAY_INTEREST_ROLES = Object.freeze({
  FAMILY_SUPPORT: 'A family seeking support',
  COMMUNITY_ORG: 'An organization identifying needs or offering connections',
  SPONSOR: 'A business or individual offering resources',
  VOLUNTEER: 'Someone offering time or professional skills',
});
export const HOLIDAY_INTEREST_AREAS = Object.freeze({
  HOUSING_TRANSITION: 'Housing transition or move-in essentials',
  HOUSEHOLD_ITEMS: 'Household supplies and practical necessities',
  MOVING_LOGISTICS: 'Moving, transportation or logistics',
  SERVICES: 'Professional services or volunteer assistance',
  REFERRALS: 'Organization referrals and coordination',
  OTHER: 'Other practical support',
});
export const HOLIDAY_US_REGIONS = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  AS: 'American Samoa',
  GU: 'Guam',
  MP: 'Northern Mariana Islands',
  PR: 'Puerto Rico',
  VI: 'U.S. Virgin Islands',
});
export const HOLIDAY_PARTICIPATION_MODES = Object.freeze({
  LOCAL: 'In my local community',
  REMOTE: 'Remotely / from anywhere',
  BOTH: 'Locally and remotely',
  MULTI_REGION: 'Multiple locations or nationwide',
});
const owns = (map, key) => Object.prototype.hasOwnProperty.call(map, key);
export const HOLIDAY_CONTACT_CONSENT = 'I agree that DANI DECLARES may contact me about this Holiday 2026 community inquiry. Submitting does not guarantee assistance, partnership, or work. My information is not permission for marketing.';
const clean = (v, len) => Array.from(String(v ?? ''), ch => { const code = ch.charCodeAt(0); return code < 32 || code === 127 ? ' ' : ch; }).join('').replace(/\s+/g, ' ').trim().slice(0, len);
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const ATTRIBUTION_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref'];
export function normalizeHolidayInterest(body = {}, now = new Date()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, errors: ['INVALID_BODY'] };
  const name = clean(body.name, 120);
  const email = clean(body.email, 254).toLowerCase();
  const phone = clean(body.phone, 40);
  // Keep the existing database contract; new forms submit a separate region and
  // persist a normalized City, ST in the existing city column. Legacy clients
  // that supplied a combined city/general area remain compatible.
  const hasRegion = Object.prototype.hasOwnProperty.call(body, 'region');
  const region = clean(body.region, 20).toUpperCase();
  const locality = clean(body.city, hasRegion ? 96 : 100);
  const city = hasRegion && owns(HOLIDAY_US_REGIONS, region) && locality
    ? locality + ', ' + region : locality;
  const mode = clean(body.participationMode, 40);
  const organization = clean(body.organization, 150);
  const role = String(body.role || '');
  const area = String(body.area || '');
  const modePrefix = role !== 'FAMILY_SUPPORT' && owns(HOLIDAY_PARTICIPATION_MODES, mode)
    ? 'Participation: ' + HOLIDAY_PARTICIPATION_MODES[mode] + '. ' : '';
  const note = clean(modePrefix + clean(body.note, 600), 600);
  const errors = [];
  if (!name) errors.push('NAME_REQUIRED');
  if (!EMAIL_RE.test(email)) errors.push('EMAIL_INVALID');
  if (phone && !/^[0-9+().\-\s]{7,40}$/.test(phone)) errors.push('PHONE_INVALID');
  if (!locality) errors.push('CITY_REQUIRED');
  if (hasRegion && !owns(HOLIDAY_US_REGIONS, region)) errors.push('REGION_INVALID');
  if (mode && (!owns(HOLIDAY_PARTICIPATION_MODES, mode) || role === 'FAMILY_SUPPORT')) errors.push('PARTICIPATION_MODE_INVALID');
  if (!owns(HOLIDAY_INTEREST_ROLES, role)) errors.push('ROLE_INVALID');
  if (!owns(HOLIDAY_INTEREST_AREAS, area)) errors.push('AREA_INVALID');
  if (body.contactConsent !== true) errors.push('CONSENT_REQUIRED');
  const attribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = clean(body.attribution?.[key], 120);
    if (value) attribution[key] = value;
  }
  attribution.landing_path = '/holiday/community';
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], record: {
    name, email, phone: phone || null, city, organization: organization || null, role, area,
    note: note || null, attribution, status: 'NEW',
    contact_consent: true, consent_at: now.toISOString(),
    consent_text: HOLIDAY_CONTACT_CONSENT,
    source: 'WEBSITE_HOLIDAY_2026',
  }};
}
