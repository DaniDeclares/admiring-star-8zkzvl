import { canRecordSalesCall, isSalesContactRestricted } from './salesCallOutcomeRules2026.js';

test('contact restriction blocks new outbound call outcomes', () => {
  expect(isSalesContactRestricted({ do_not_contact: true })).toBe(true);
  expect(isSalesContactRestricted({ contact_pressure_state: 'PAUSED' })).toBe(true);
  expect(isSalesContactRestricted({ consent_phone: false })).toBe(true);
  expect(isSalesContactRestricted({ consent_phone: null })).toBe(true);
  expect(isSalesContactRestricted({ consent_phone: undefined })).toBe(true);
  expect(isSalesContactRestricted({ consent_phone: true })).toBe(false);
  expect(isSalesContactRestricted({ contact_pressure_state: 'UNKNOWN' })).toBe(true);
  expect(isSalesContactRestricted({ contact_pressure_state: '' })).toBe(true);
  expect(isSalesContactRestricted({})).toBe(true);
  expect(isSalesContactRestricted({ next_permitted_contact_at: '2026-11-29T00:00:00Z' }, new Date('2026-11-28T00:00:00Z'))).toBe(true);
  expect(canRecordSalesCall(true, false)).toBe(false);
});

test('historical corrections remain possible without authorizing new outreach', () => {
  const unknownConsentRestricted = isSalesContactRestricted({ consent_phone: null });
  const falseConsentRestricted = isSalesContactRestricted({ consent_phone: false });
  expect(canRecordSalesCall(unknownConsentRestricted, true)).toBe(true);
  expect(canRecordSalesCall(falseConsentRestricted, true)).toBe(true);
  expect(canRecordSalesCall(true, false)).toBe(false);
  expect(canRecordSalesCall(false, false)).toBe(true);
});
