export function isSalesContactRestricted(row, now = new Date()) {
  const pressure = String(row?.contact_pressure_state ?? 'NORMAL').toUpperCase();
  const nextPermitted = row?.next_permitted_contact_at ? new Date(row.next_permitted_contact_at) : null;
  const inCooldown = nextPermitted && Number.isFinite(nextPermitted.getTime()) && nextPermitted > now;
  return Boolean(row?.do_not_contact) || pressure !== 'NORMAL' || Boolean(inCooldown) || row?.consent_phone === false;
}

export function canRecordSalesCall(contactRestricted, isCorrection) { return !contactRestricted || Boolean(isCorrection); }
