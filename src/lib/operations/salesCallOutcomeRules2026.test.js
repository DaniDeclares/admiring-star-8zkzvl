import { canRecordSalesCall, isSalesContactRestricted } from './salesCallOutcomeRules2026.js';

test('contact restriction blocks new outbound call outcomes', () => {
  expect(isSalesContactRestricted({ do_not_contact: true })).toBe(true);
  expect(isSalesContactRestricted({ contact_pressure_state: 'PAUSED' })).toBe(true);
  expect(isSalesContactRestricted({ consent_phone: false })).toBe(true);
  expect(isSalesContactRestricted({ contact_pressure_state: 'UNKNOWN' })).toBe(true);
  expect(isSalesContactRestricted({ contact_pressure_state: '' })).toBe(true);
  expect(isSalesContactRestricted({})).toBe(false);
  expect(isSalesContactRestricted({ next_permitted_contact_at: '2026-11-29T00:00:00Z' }, new Date('2026-11-28T00:00:00Z'))).toBe(true);
  expect(canRecordSalesCall(true, false)).toBe(false);
});

test('historical corrections remain possible without authorizing new outreach', () => {
  expect(canRecordSalesCall(true, true)).toBe(true);
  expect(canRecordSalesCall(false, false)).toBe(true);
});
