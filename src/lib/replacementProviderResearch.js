export const PROVIDER_RESEARCH_BUCKETS = Object.freeze({
  POTENTIALLY_READY: 'Potentially Ready',
  NEEDS_VERIFICATION: 'Needs Verification',
  DOES_NOT_MEET: 'Does Not Meet Requirements',
});

const PASS = new Set(['VERIFIED', 'APPROVED', 'CURRENT', 'WAIVED', 'NOT_REQUIRED', 'EXECUTED', 'CLEARED']);
const FAIL = new Set(['REJECTED', 'REVOKED', 'FAILED', 'EXPIRED', 'NOT_MET', 'DENIED', 'SUSPENDED']);

const status = value => String(value || '').trim().toUpperCase();
const time = value => {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};
const expiredBeforeJob = (value, jobStart) => {
  if (!value || jobStart === null) return false;
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw < new Date(jobStart).toISOString().slice(0, 10);
  }
  const parsed = time(value);
  return parsed !== null && parsed < jobStart;
};
export async function readAllPages(queryFactory, pageSize = 500) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryFactory().range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export function appointmentWindowKey(job) {
  if (!job?.id) return '';
  return [job.id, job.scheduled_start || '', job.scheduled_end || ''].join('|');
}

export function appointmentsMatchSelectedJob({ job, loading, error, loadedWindowKey }) {
  if (!job?.scheduled_start || !job?.scheduled_end) return true;
  return !loading && !error && loadedWindowKey === appointmentWindowKey(job);
}

const sameCapability = (row, key) => {
  const wanted = String(key || '').trim().toLowerCase();
  return wanted && [row.capability_key, row.canonical_sku, row.service_line]
    .some(value => String(value || '').trim().toLowerCase() === wanted);
};

function addUnique(target, message) {
  if (message && !target.includes(message)) target.push(message);
}

function currentDocument(doc, jobStart) {
  const expiryValue = doc.expiration_date || doc.expires_at;
  const verified = time(doc.verified_at);
  const uploaded = time(doc.uploaded_at);
  return status(doc.verification_status) === 'VERIFIED'
    && verified !== null
    && (uploaded === null || verified >= uploaded)
    && !expiredBeforeJob(expiryValue, jobStart);
}

function latestVersionDocuments(documents) {
  const latest = new Map();
  documents.forEach(doc => {
    const key = String(doc.document_type || 'DOCUMENT') + ':' + String(doc.capability_id || 'GENERAL');
    const current = latest.get(key);
    const version = Number(doc.version || 0);
    const currentVersion = Number(current?.version || 0);
    const uploaded = time(doc.uploaded_at) || 0;
    const currentUploaded = time(current?.uploaded_at) || 0;
    if (!current || version > currentVersion || (version === currentVersion && uploaded > currentUploaded)) {
      latest.set(key, doc);
    }
  });
  return [...latest.values()];
}

function capabilityEvidence(provider, docs, requiredKey, jobStart, hard, verify) {
  const appCaps = (provider.applicationCapabilities || []).filter(row => sameCapability(row, requiredKey));
  const providerCaps = (provider.providerCapabilities || []).filter(row =>
    String(row.capability_key || row.service_line || '').trim().toLowerCase() === String(requiredKey || '').trim().toLowerCase()
  );

  if (!appCaps.length && !providerCaps.some(row => row.is_authorized === true)) {
    addUnique(hard, 'Required capability is not present in an authorized provider record.');
    return;
  }

  if (!appCaps.length && providerCaps.some(row => row.is_authorized === true)) {
    addUnique(verify, 'Provider capability record conflicts with missing application-level verification evidence.');
  }

  for (const cap of appCaps) {
    const auth = status(cap.authorization_status);
    const evidence = status(cap.evidence_status);
    const requirement = status(cap.requirement_status);
    if (FAIL.has(auth) || FAIL.has(evidence) || FAIL.has(requirement)) {
      addUnique(hard, 'Required capability has a rejected, revoked, or failed verification state.');
    } else if (auth !== 'AUTHORIZED' || evidence !== 'VERIFIED' || !['VERIFIED', 'NOT_REQUIRED'].includes(requirement)) {
      addUnique(verify, 'Required capability evidence is missing or not fully verified.');
    }

    if (cap.requires_license === true) {
      const linked = docs.filter(doc => doc.capability_id === cap.id);
      const credentialDocs = latestVersionDocuments(linked.filter(doc => /license|credential|certification|permit/i.test(doc.document_type || '')));
      if (!credentialDocs.length) {
        addUnique(hard, 'A required license/credential document is missing for this capability.');
      } else if (credentialDocs.some(doc => status(doc.verification_status) === 'EXPIRED' || expiredBeforeJob(doc.expiration_date || doc.expires_at, jobStart))) {
        addUnique(hard, 'A required license/credential is expired before the scheduled job window.');
      } else if (!credentialDocs.some(doc => currentDocument(doc, jobStart))) {
        addUnique(verify, 'A required license/credential exists but its verification is missing, stale, or incomplete.');
      }
    }
  }
}

function insuranceEvidence(provider, docs, jobStart, hard, verify) {
  const app = provider.application || {};
  const org = provider.organization || {};
  const readinessExpiryValue = org.insurance_expiry || app.insurance_expiry;
  const readinessExpiry = time(readinessExpiryValue);
  const insuranceDocs = latestVersionDocuments(docs.filter(doc => /insurance|coi|certificate.of.insurance/i.test(doc.document_type || '')));
  const currentDocs = insuranceDocs.filter(doc => currentDocument(doc, jobStart));
  const expiredDocs = insuranceDocs.filter(doc =>
    status(doc.verification_status) === 'EXPIRED' || expiredBeforeJob(doc.expiration_date || doc.expires_at, jobStart)
  );
  const appStatus = status(app.insurance_status);

  if (appStatus === 'REJECTED' || appStatus === 'EXPIRED') {
    addUnique(hard, 'Insurance or provider compliance is explicitly rejected/expired.');
    return;
  }
  if (appStatus === 'NOT_REQUIRED') return;
  if (expiredBeforeJob(readinessExpiryValue, jobStart) || (expiredDocs.length && !currentDocs.length)) {
    if (currentDocs.length || (readinessExpiry === null && appStatus === 'VERIFIED')) {
      addUnique(verify, 'Insurance records conflict; current and expired evidence must be reconciled.');
    } else {
      addUnique(hard, 'Insurance is expired before the scheduled job window.');
    }
    return;
  }
  if (appStatus !== 'VERIFIED' || readinessExpiry === null || !currentDocs.length) {
    addUnique(verify, 'Current insurance verification and unexpired evidence are not both confirmed.');
  }
  const verifiedAfterUpload = insuranceDocs.some(doc => {
    const verified = time(doc.verified_at);
    const uploaded = time(doc.uploaded_at);
    return uploaded !== null && verified !== null && uploaded > verified;
  });
  if (verifiedAfterUpload) addUnique(verify, 'A newer insurance document was uploaded after the last verification.');
}

function applicationRequirements(provider, hard, verify) {
  const org = provider.organization;
  if (!org) {
    addUnique(verify, 'Provider organization record is missing or not linked.');
  } else {
    if (org.is_active === false) addUnique(hard, 'Provider organization is inactive.');
    else if (org.is_active !== true) addUnique(verify, 'Provider organization active status is unconfirmed.');
    const orgCompliance = status(org.compliance_status);
    if (FAIL.has(orgCompliance)) addUnique(hard, 'Provider organization compliance has a known failed/rejected state.');
    else if (orgCompliance !== 'VERIFIED') addUnique(verify, 'Provider organization compliance is not currently VERIFIED.');
  }
  const app = provider.application;
  if (!app) {
    addUnique(hard, 'No provider application record is linked to this active provider.');
    return;
  }
  const required = [
    ['tax_form_status', 'Tax form'],
    ['identity_status', 'Identity'],
    ['agreement_status', 'Agreement'],
    ['background_check_status', 'Background check'],
    ['compliance_status', 'Compliance'],
  ];
  for (const [field, label] of required) {
    const value = status(app[field]);
    if (FAIL.has(value)) addUnique(hard, label + ' has a known failed/rejected state.');
    else if (!PASS.has(value) && !(field === 'background_check_status' && value === 'CLEARED')) {
      addUnique(verify, label + ' is missing or not currently verified.');
    }
  }
  const appStatus = status(app.application_status);
  if (['REJECTED', 'SUSPENDED', 'DENIED'].includes(appStatus)) addUnique(hard, 'Provider application is rejected or suspended.');
  else if (!['APPROVED', 'ACTIVE'].includes(appStatus)) addUnique(verify, 'Provider application is not in an approved/active state.');
}

export function evaluateReplacementCandidate({ job, provider, requiredCapabilityKey, appointments = [], exactWindowConfirmation = null, now = Date.now() }) {
  const hard = [];
  const verify = [];
  const jobStart = time(job?.scheduled_start);
  const jobEnd = time(job?.scheduled_end);
  const docs = provider.documents || [];

  if (provider.is_active === false) addUnique(hard, 'Provider record is inactive.');
  if (jobStart === null || jobEnd === null || jobEnd <= jobStart) addUnique(verify, 'The job does not have a complete, valid scheduled window.');
  if (!String(requiredCapabilityKey || '').trim()) addUnique(verify, 'A job-specific required capability key has not been selected.');

  applicationRequirements(provider, hard, verify);
  insuranceEvidence(provider, docs, jobStart, hard, verify);
  if (requiredCapabilityKey) capabilityEvidence(provider, docs, requiredCapabilityKey, jobStart, hard, verify);

  const activeAppointments = appointments.filter(row => {
    if (row.provider_id !== provider.id) return false;
    if (['CANCELLED', 'CANCELED', 'REJECTED', 'COMPLETED'].includes(status(row.appointment_status))) return false;
    const start = time(row.starts_at);
    const end = time(row.ends_at);
    return start !== null && end !== null && jobStart !== null && jobEnd !== null && start < jobEnd && end > jobStart;
  });
  if (activeAppointments.length) addUnique(verify, 'A provider appointment overlaps this job window; availability needs reconciliation.');

  const confirmation = exactWindowConfirmation;
  const exactConfirmed = Boolean(
    confirmation
    && confirmation.provider_id === provider.id
    && time(confirmation.confirmed_at) !== null
    && jobStart !== null && jobEnd !== null
    && time(confirmation.scheduled_start) === jobStart
    && time(confirmation.scheduled_end) === jobEnd
    && status(confirmation.status) === 'CONFIRMED'
  );
  const schedule = (provider.availability || []).filter(slot => slot.is_active);
  if (!exactConfirmed) {
    if (!schedule.length) addUnique(verify, 'No active recurring availability record is on file.');
    else addUnique(verify, 'Recurring weekly availability is not exact-date/time provider confirmation.');
    addUnique(verify, 'No authoritative provider confirmation matches the exact scheduled start and end.');
  }

  let bucket = PROVIDER_RESEARCH_BUCKETS.POTENTIALLY_READY;
  if (hard.length) bucket = PROVIDER_RESEARCH_BUCKETS.DOES_NOT_MEET;
  else if (verify.length || !exactConfirmed) bucket = PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION;

  const evidence = [
    { source: 'dd_providers / dd_provider_organizations', observedAt: provider.updated_at || provider.organization?.updated_at || null, detail: 'Provider identity and organization status' },
    { source: 'dd_provider_applications', observedAt: provider.application?.updated_at || null, detail: 'Application, tax, identity, insurance, agreement and compliance states' },
    { source: 'dd_provider_capabilities', observedAt: maxTimestamp((provider.providerCapabilities || []).map(row => row.created_at)), detail: 'Provider-level service capability mapping' },
    { source: 'dd_provider_application_capabilities', observedAt: maxTimestamp((provider.applicationCapabilities || []).map(row => row.updated_at)), detail: 'Service-specific authorization and evidence' },
    { source: 'Owner-entered job capability key', observedAt: null, detail: 'Owner-supplied exact requirement; not read from the broadly granted work-package slot table' },
    { source: 'dd_provider_application_documents', observedAt: maxTimestamp(docs.map(row => row.verified_at || row.uploaded_at)), detail: 'Document verification and expiration' },
    { source: 'dd_provider_availability', observedAt: maxTimestamp(schedule.map(row => row.updated_at)), detail: 'Recurring weekly schedule only; not exact-window confirmation' },
    { source: 'dd_job_appointments', observedAt: maxTimestamp(activeAppointments.map(row => row.updated_at)), detail: activeAppointments.length ? 'Overlapping appointment record(s) found' : 'No overlapping appointment returned for this window' },
  ];

  return { bucket, hardBlockers: hard, verificationItems: verify, evidence, exactWindowConfirmed: exactConfirmed };
}

function maxTimestamp(values) {
  const valid = values.map(time).filter(value => value !== null);
  return valid.length ? new Date(Math.max(...valid)).toISOString() : null;
}

export function buildCandidateReviewSummary(candidate) {
  const evaluation = candidate?.evaluation || {};
  const hardBlockers = Array.isArray(evaluation.hardBlockers) ? evaluation.hardBlockers : [];
  const verificationItems = Array.isArray(evaluation.verificationItems) ? evaluation.verificationItems : [];
  const evidence = Array.isArray(evaluation.evidence) ? evaluation.evidence : [];
  const currentEvidenceCount = evidence.filter(item => time(item.observedAt) !== null).length;
  const applicationStatus = candidate?.application?.application_status || 'Not recorded';
  const organizationCompliance = candidate?.organization?.compliance_status || 'Not verified';

  const rationale = [];
  if (hardBlockers.length) {
    rationale.push(hardBlockers.length + ' mandatory gate' + (hardBlockers.length === 1 ? '' : 's') + ' failed.');
    rationale.push('A high rating, proximity, or owner preference cannot override a failed mandatory gate.');
  } else if (verificationItems.length || evaluation.exactWindowConfirmed !== true) {
    rationale.push(verificationItems.length + ' verification item' + (verificationItems.length === 1 ? '' : 's') + ' remain unresolved.');
    if (evaluation.exactWindowConfirmed !== true) rationale.push('The exact scheduled job window is not authoritatively confirmed by the provider.');
  } else {
    rationale.push('No known mandatory gate failed in the currently available evidence.');
    rationale.push('Exact scheduled-window provider confirmation is present.');
  }

  return {
    bucket: evaluation.bucket || 'Not evaluated',
    hardBlockerCount: hardBlockers.length,
    verificationCount: verificationItems.length,
    evidenceSourceCount: evidence.length,
    timestampedEvidenceCount: currentEvidenceCount,
    exactWindowConfirmed: evaluation.exactWindowConfirmed === true,
    applicationStatus,
    organizationCompliance,
    rationale,
  };
}

export function buildComplianceTimeline({ documents = [], applicationEvents = [] }) {
  const latestVersion = new Map();
  documents.forEach(doc => {
    const key = String(doc.document_type || 'DOCUMENT') + ':' + String(doc.capability_id || 'GENERAL');
    const version = Number(doc.version || 0);
    latestVersion.set(key, Math.max(latestVersion.get(key) || 0, version));
  });
  const items = [
    ...documents.map(doc => {
      const key = String(doc.document_type || 'DOCUMENT') + ':' + String(doc.capability_id || 'GENERAL');
      const currentVersion = Number(doc.version || 0) === latestVersion.get(key);
      const currentVerification = currentVersion && currentDocument(doc, Date.now());
      return {
        id: 'doc:' + doc.id,
        at: doc.verified_at || doc.uploaded_at || null,
        title: doc.document_type || 'Provider document',
        status: currentVerification ? 'Current verification' : currentVersion ? 'Current record - verification needed' : 'Historical / superseded version',
        source: 'dd_provider_application_documents',
        detail: [doc.issuing_authority, doc.jurisdiction, doc.expiration_date ? 'Expires ' + doc.expiration_date : null].filter(Boolean).join(' | '),
        historical: !currentVersion,
      };
    }),
    ...applicationEvents.map(event => ({
      id: 'event:' + event.id,
      at: event.created_at,
      title: String(event.event_type || 'Application event').replace(/_/g, ' '),
      status: 'Historical event',
      source: 'dd_provider_application_events',
      detail: [event.from_status, event.to_status].filter(Boolean).join(' -> '),
      historical: true,
    })),
  ];
  return items.filter(item => time(item.at) !== null).sort((a, b) => time(a.at) - time(b.at));
}

export function buildDraftReassignmentPacket({ job, candidates, dispositions, createdAt = new Date().toISOString() }) {
  const lines = [
    'DANI DECLARES — DRAFT REASSIGNMENT RESEARCH PACKET',
    'Status: DRAFT ONLY — NOT AN ASSIGNMENT OR AUTHORIZATION',
    'Created: ' + createdAt,
    'Job: ' + (job?.public_reference || job?.job_title || job?.id || 'Not selected'),
    'Scheduled window: ' + (job?.scheduled_start || 'Not recorded') + ' — ' + (job?.scheduled_end || 'Not recorded'),
    'Required capability: ' + (candidates[0]?.requiredCapabilityKey || 'Not selected'),
    '',
    'OWNER DISPOSITIONS',
  ];
  candidates.forEach(candidate => {
    const choice = dispositions[candidate.id] || 'No owner disposition selected';
    lines.push('- ' + (candidate.dba_name || candidate.legal_name || candidate.provider_code || candidate.id));
    lines.push('  Bucket: ' + candidate.evaluation.bucket);
    lines.push('  Owner disposition: ' + choice);
    lines.push('  Exact window confirmed: ' + (candidate.evaluation.exactWindowConfirmed ? 'Yes' : 'No'));
    lines.push('  Blockers: ' + [...candidate.evaluation.hardBlockers, ...candidate.evaluation.verificationItems].join(' | '));
    lines.push('  Evidence sources:');
    (candidate.evaluation.evidence || []).forEach(item => lines.push('    - ' + item.source + ': ' + item.detail + ' (observed: ' + (item.observedAt || 'timestamp unavailable') + ')'));
  });
  lines.push(
    '',
    'CONTROL BOUNDARY',
    'This packet is a read-only research draft. It does not assign or authorize a provider, contact or notify anyone, dispatch work, create an offer, change job/provider records, initiate payment, or alter credentials/compliance status.',
  );
  return lines.join('\n');
}

