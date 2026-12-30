// Draft-only fallback: do not submit a request or confirm a quote/appointment.
export function buildInquiryEmail({ form, customerType, recipient, receiptUnconfirmed = false }) {
  const scope = String(form.details || '').trim().slice(0, 1200);
  const timing = [form.requestedDate, form.requestedTime].filter(Boolean).join(' ');
  const subject = receiptUnconfirmed ? 'Please check my service request - DANI DECLARES' : 'Service inquiry - DANI DECLARES';
  const body = [
    receiptUnconfirmed ? 'I could not confirm receipt of my online request. Please check whether it was received before creating a new one.' : 'I would like to discuss a service request.',
    'Customer type: ' + customerType,
    'Work requested: ' + (scope || 'I will describe the work here.'),
    'Preferred timing (Eastern, not reserved): ' + (timing || 'Flexible'),
    'Please confirm scope, availability, and a quote before proceeding.'
  ].join('\n\n');
  return 'mailto:' + recipient + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
}
