import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabaseClient.js';
import {
  PROVIDER_RESEARCH_BUCKETS,
  evaluateReplacementCandidate,
  buildComplianceTimeline,
  buildDraftReassignmentPacket,
  buildCandidateReviewSummary,
  readAllPages,
  appointmentWindowKey,
  appointmentsMatchSelectedJob,
} from '../../lib/replacementProviderResearch.js';

const BUCKET_ORDER = [
  PROVIDER_RESEARCH_BUCKETS.POTENTIALLY_READY,
  PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION,
  PROVIDER_RESEARCH_BUCKETS.DOES_NOT_MEET,
];
const OWNER_DISPOSITIONS = [
  'Advance to owner confirmation',
  'Hold — verify evidence',
  'Exclude from this job',
  'Owner declined',
];

function dateLabel(value) {
  if (!value) return 'No source timestamp';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}

function freshnessLabel(value) {
  if (!value) return 'Freshness unavailable';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Freshness unavailable';
  const ageHours = Math.max(0, (Date.now() - timestamp) / 3600000);
  if (ageHours < 24) return 'Observed within 24 hours';
  if (ageHours < 24 * 7) return 'Observed within 7 days';
  return 'Last observed ' + Math.floor(ageHours / 24) + ' days ago';
}

function CandidateComparisonTable({ candidates, dispositions }) {
  if (!candidates.length) return null;
  return (
    <div style={{ marginTop: 18, overflowX: 'auto', border: '1px solid var(--dd-gold)', borderRadius: 12, background: 'var(--dd-ivory)' }}>
      <div style={{ padding: '14px 16px 8px' }}>
        <p style={{ margin: 0, fontSize: 11, fontWeight: 800, letterSpacing: 1.4, color: 'var(--dd-burgundy)' }}>PROVIDER DECISION SUPPORT · CANONICAL DANI DATA</p>
        <h3 style={{ margin: '4px 0 4px' }}>Candidate Comparison</h3>
        <p style={{ margin: 0, fontSize: 13, color: '#555' }}>Side-by-side gate comparison for owner review. All statuses below come from DANI's existing research engine and authoritative source records.</p>
      </div>
      <table style={{ width: '100%', minWidth: 900, borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr>
            {['Provider','Bucket','Hard gates','Verify','Exact window','Application','Org compliance','Owner disposition'].map(label => (
              <th key={label} style={{ textAlign: 'left', padding: '10px 12px', borderTop: '1px solid #e7dfd5', borderBottom: '1px solid #e7dfd5' }}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {candidates.map(candidate => {
            const summary = buildCandidateReviewSummary(candidate);
            return (
              <tr key={candidate.id}>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee', fontWeight: 700 }}>{candidate.dba_name || candidate.legal_name || candidate.provider_code || 'Provider'}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{summary.bucket}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{summary.hardBlockerCount}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{summary.verificationCount}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{summary.exactWindowConfirmed ? 'Confirmed' : 'Not confirmed'}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{summary.applicationStatus}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{summary.organizationCompliance}</td>
                <td style={{ padding: '10px 12px', borderBottom: '1px solid #eee' }}>{dispositions[candidate.id] || 'Not selected'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CandidateCard({ candidate, disposition, onDispositionChange }) {
  const timeline = buildComplianceTimeline({
    documents: candidate.documents,
    applicationEvents: candidate.applicationEvents,
  });
  const reviewSummary = buildCandidateReviewSummary(candidate);
  return (
    <article style={{ padding: 16, border: '1px solid #e7dfd5', borderRadius: 12, marginBottom: 12, background: '#fff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>{candidate.dba_name || candidate.legal_name || candidate.provider_code || 'Provider record'}</strong>
          <div style={{ color: '#666', fontSize: 12, marginTop: 4 }}>
            {candidate.provider_code || 'No provider code'} · {candidate.application?.application_status || 'No linked application'}
          </div>
        </div>
        <strong>{candidate.evaluation.bucket}</strong>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 12, marginTop: 14 }}>
        <div>
          <strong>Job-specific capability</strong>
          <div>{candidate.requiredCapabilityKey || 'Not selected'}</div>
          <small>{candidate.evaluation.hardBlockers.length ? candidate.evaluation.hardBlockers.join(' ') : 'No known mandatory failure in currently staff-readable records'}</small>
        </div>
        <div>
          <strong>Availability</strong>
          <div>{candidate.availability.length ? candidate.availability.length + ' recurring weekly slot(s)' : 'No active schedule on file'}</div>
          <small>Exact scheduled-window confirmation: {candidate.evaluation.exactWindowConfirmed ? 'Confirmed' : 'Not confirmed'}</small>
        </div>
        <div>
          <strong>Organization eligibility</strong>
          <div>{candidate.organization ? (candidate.organization.is_active === true ? 'Active' : candidate.organization.is_active === false ? 'Inactive' : 'Unconfirmed') : 'Organization record missing'}</div>
          <small>Compliance: {candidate.organization?.compliance_status || 'Not verified'}</small>
        </div>
        <div>
          <strong>Service coverage</strong>
          <div>{candidate.application?.service_area || candidate.organization?.service_cluster || 'Not recorded'}</div>
          <small>{candidate.application?.service_radius_miles ? candidate.application.service_radius_miles + ' mile radius' : 'Radius not recorded'}</small>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8, marginTop: 14 }}>
        <div style={{ padding: 10, borderRadius: 9, background: 'var(--dd-cream)' }}><strong>{reviewSummary.hardBlockerCount}</strong><div style={{ fontSize: 12 }}>hard gate{reviewSummary.hardBlockerCount === 1 ? '' : 's'}</div></div>
        <div style={{ padding: 10, borderRadius: 9, background: 'var(--dd-cream)' }}><strong>{reviewSummary.verificationCount}</strong><div style={{ fontSize: 12 }}>verification item{reviewSummary.verificationCount === 1 ? '' : 's'}</div></div>
        <div style={{ padding: 10, borderRadius: 9, background: 'var(--dd-cream)' }}><strong>{reviewSummary.timestampedEvidenceCount}/{reviewSummary.evidenceSourceCount}</strong><div style={{ fontSize: 12 }}>evidence sources timestamped</div></div>
        <div style={{ padding: 10, borderRadius: 9, background: 'var(--dd-cream)' }}><strong>{reviewSummary.exactWindowConfirmed ? 'Yes' : 'No'}</strong><div style={{ fontSize: 12 }}>exact-window confirmation</div></div>
      </div>

      <div style={{ marginTop: 12, padding: 12, borderLeft: '4px solid var(--dd-gold)', background: 'var(--dd-ivory)' }}>
        <strong>Why DANI placed this provider here</strong>
        <ul style={{ marginBottom: 0 }}>{reviewSummary.rationale.map(item => <li key={item}>{item}</li>)}</ul>
      </div>

      {candidate.evaluation.hardBlockers.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <strong>Mandatory blockers</strong>
          <ul>{candidate.evaluation.hardBlockers.map(item => <li key={item}>{item}</li>)}</ul>
        </div>
      )}

      {candidate.evaluation.verificationItems.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <strong>Needs verification</strong>
          <ul>{candidate.evaluation.verificationItems.map(item => <li key={item}>{item}</li>)}</ul>
        </div>
      )}

      <details style={{ marginTop: 12 }}>
        <summary><strong>Evidence sources and freshness</strong></summary>
        <ul style={{ marginTop: 8 }}>
          {candidate.evaluation.evidence.map(item => (
            <li key={item.source} style={{ marginBottom: 8 }}>
              <strong>{item.source}</strong> — {item.detail}
              <div style={{ color: '#666', fontSize: 12 }}>{dateLabel(item.observedAt)} · {freshnessLabel(item.observedAt)}</div>
            </li>
          ))}
        </ul>
      </details>

      <details style={{ marginTop: 10 }}>
        <summary><strong>Chronological compliance timeline ({timeline.length})</strong></summary>
        {!timeline.length ? <p>No document or application-event history is available.</p> : (
          <ol style={{ marginTop: 8 }}>
            {timeline.map(item => (
              <li key={item.id} style={{ marginBottom: 9 }}>
                <strong>{item.title}</strong> — {item.status}
                <div style={{ color: '#666', fontSize: 12 }}>{dateLabel(item.at)} · {item.source}</div>
                {item.detail && <div style={{ fontSize: 12 }}>{item.detail}</div>}
              </li>
            ))}
          </ol>
        )}
        <p style={{ fontSize: 12, color: '#666' }}>Application events and older document versions are historical evidence. Only the latest document version with current verified status is labeled current verification.</p>
      </details>

      <label style={{ display: 'grid', gap: 6, marginTop: 14, maxWidth: 430, fontWeight: 700 }}>
        Owner disposition — draft only
        <select value={disposition || ''} onChange={event => onDispositionChange(candidate.id, event.target.value)} style={{ padding: 10, border: '1px solid #ccc', borderRadius: 8 }}>
          <option value="">Choose an owner disposition</option>
          {OWNER_DISPOSITIONS.map(choice => <option key={choice} value={choice}>{choice}</option>)}
        </select>
      </label>
    </article>
  );
}

export default function ReplacementProviderResearchPanel({
  applications = [],
  applicationEvidenceReady = false,
  applicationRefreshVersion = 0,
  onRefreshApplications,
}) {
  const [jobs, setJobs] = useState([]);
  const [providers, setProviders] = useState([]);
  const [organizations, setOrganizations] = useState([]);
  const [providerCapabilities, setProviderCapabilities] = useState([]);
  const [availability, setAvailability] = useState([]);
  const applicationCapabilities = useMemo(() => applications.flatMap(app => app.capabilities || []), [applications]);
  const documents = useMemo(() => applications.flatMap(app => app.documents || []), [applications]);
  const applicationEvents = useMemo(() => applications.flatMap(app => app.events || []), [applications]);
  const [appointments, setAppointments] = useState([]);
  const [appointmentsWindowKey, setAppointmentsWindowKey] = useState('');
  const [jobId, setJobId] = useState('');
  const [requiredCapabilityKey, setRequiredCapabilityKey] = useState('');
  const [dispositions, setDispositions] = useState({});
  const [packetVisible, setPacketVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [appointmentsLoading, setAppointmentsLoading] = useState(false);
  const [appointmentsError, setAppointmentsError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [refreshSequence, setRefreshSequence] = useState(0);
  const [error, setError] = useState('');
  const [refreshedAt, setRefreshedAt] = useState(null);

  const load = async ({ refreshApplications = false } = {}) => {
    setLoading(true);
    setAppointmentsLoading(false);
    setAppointmentsError('');
    setAppointmentsWindowKey('');
    setError('');
    setDispositions({});
    setPacketVisible(false);
    try {
      if (refreshApplications && onRefreshApplications) await onRefreshApplications();
      // Operational records use the signed-in Supabase client and existing RLS.
      // Restricted application documents/events reuse the existing staff-gated
      // provider-application-review function via the parent page; no new service
      // role path is introduced here.
      const [jobRows, providerRows, organizationRows, providerCapabilityRows, availabilityRows] = await Promise.all([
        readAllPages(() => supabase.from('dd_jobs')
          .select('id,public_reference,job_title,job_status,scheduled_start,scheduled_end,location_address,scope_summary,division_slug,service_request_id,work_order_id')
          .not('job_status', 'in', '("completed","COMPLETED","cancelled","CANCELLED","closed","CLOSED")')
          .order('scheduled_start', { ascending: true, nullsFirst: false }).order('id', { ascending: true })),
        readAllPages(() => supabase.from('dd_providers')
          .select('id,org_id,provider_code,is_active,created_at,updated_at').order('id', { ascending: true })),
        readAllPages(() => supabase.from('dd_provider_organizations')
          .select('id,name,vendor_type,is_active,legal_name,compliance_status,insurance_expiry,agreement_status,agreement_effective_date,service_cluster,qualification_status,compliance_tier,updated_at')
          .order('id', { ascending: true })),
        readAllPages(() => supabase.from('dd_provider_capabilities')
          .select('provider_id,capability_key,service_line,is_authorized,service_id,created_at')
          .order('provider_id', { ascending: true }).order('capability_key', { ascending: true }).order('created_at', { ascending: true })),
        readAllPages(() => supabase.from('dd_provider_availability')
          .select('id,provider_id,weekday,start_time,end_time,timezone,is_active,updated_at')
          .eq('is_active', true).order('provider_id', { ascending: true }).order('weekday', { ascending: true }).order('id', { ascending: true })),
      ]);
      setJobs(jobRows);
      setProviders(providerRows);
      setOrganizations(organizationRows);
      setProviderCapabilities(providerCapabilityRows);
      setAvailability(availabilityRows);
      setAppointments([]);
      setLoaded(true);
      setRefreshSequence(value => value + 1);
      setRefreshedAt(new Date().toISOString());
    } catch (e) {
      setJobs([]);
      setProviders([]);
      setOrganizations([]);
      setProviderCapabilities([]);
      setAvailability([]);
      setAppointments([]);
      setLoaded(false);
      setError(e?.message || 'Provider research could not be loaded under the current staff/RLS permissions. No candidate should be treated as cleared.');
    } finally {
      setLoading(false);
    }
  };

  // The panel's explicit refresh button owns subsequent reloads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const selectedJob = jobs.find(job => job.id === jobId) || null;

  useEffect(() => {
    setDispositions({});
    setPacketVisible(false);
  }, [applicationRefreshVersion]);

  useEffect(() => {
    let active = true;
    const windowKey = appointmentWindowKey(selectedJob);
    const loadAppointments = async () => {
      if (!selectedJob?.scheduled_start || !selectedJob?.scheduled_end) {
        setAppointments([]);
        setAppointmentsError('');
        setAppointmentsWindowKey(windowKey);
        setAppointmentsLoading(false);
        return;
      }
      setAppointments([]);
      setAppointmentsWindowKey('');
      setAppointmentsLoading(true);
      setAppointmentsError('');
      try {
        const rows = await readAllPages(() => supabase.from('dd_job_appointments')
          .select('id,job_id,provider_id,starts_at,ends_at,appointment_status,customer_confirmed_at,updated_at')
          .lt('starts_at', selectedJob.scheduled_end)
          .gt('ends_at', selectedJob.scheduled_start)
          .order('starts_at', { ascending: true }).order('id', { ascending: true }));
        if (!active) return;
        setAppointments(rows);
        setAppointmentsWindowKey(windowKey);
      } catch (appointmentError) {
        if (!active) return;
        setAppointments([]);
        setAppointmentsError(appointmentError.message || 'Appointment conflict records could not be read. Availability remains unverified.');
        setError(appointmentError.message || 'Appointment conflict records could not be read. Availability remains unverified.');
      } finally {
        if (active) setAppointmentsLoading(false);
      }
    };
    loadAppointments();
    return () => { active = false; };
  }, [selectedJob, refreshSequence]);

  const appointmentsReady = appointmentsMatchSelectedJob({
    job: selectedJob,
    loading: appointmentsLoading,
    error: appointmentsError,
    loadedWindowKey: appointmentsWindowKey,
  });

  const candidates = useMemo(() => {
    if (!selectedJob || !requiredCapabilityKey.trim() || appointmentsError || !appointmentsReady || !applicationEvidenceReady || !loaded) return [];
    const latestApplication = new Map();
    applications.forEach(app => {
      const prior = latestApplication.get(app.provider_id);
      if (!prior || new Date(app.updated_at || 0).getTime() > new Date(prior.updated_at || 0).getTime()) {
        latestApplication.set(app.provider_id, app);
      }
    });
    const orgById = new Map(organizations.map(org => [org.id, org]));
    return providers.map(provider => {
      const application = latestApplication.get(provider.id) || null;
      const org = orgById.get(provider.org_id) || null;
      const appId = application?.id;
      const candidate = {
        ...provider,
        id: provider.id,
        legal_name: application?.legal_name || org?.legal_name || org?.name,
        dba_name: application?.dba_name || org?.name,
        organization: org,
        application,
        applicationCapabilities: applicationCapabilities.filter(row => row.application_id === appId),
        providerCapabilities: providerCapabilities.filter(row => row.provider_id === provider.id),
        documents: documents.filter(row => row.application_id === appId),
        applicationEvents: applicationEvents.filter(row => row.application_id === appId),
        availability: availability.filter(row => row.provider_id === provider.id),
        requiredCapabilityKey: requiredCapabilityKey.trim(),
      };
      candidate.evaluation = evaluateReplacementCandidate({
        job: selectedJob,
        provider: candidate,
        requiredCapabilityKey: requiredCapabilityKey.trim(),
        appointments,
      });
      return candidate;
    }).filter(candidate => candidate.is_active);
  }, [selectedJob, requiredCapabilityKey, providers, applications, organizations, providerCapabilities, applicationCapabilities, documents, applicationEvents, availability, appointments, appointmentsError, appointmentsReady, applicationEvidenceReady, loaded]);

  const groupedCandidates = useMemo(() => {
    const groups = {};
    BUCKET_ORDER.forEach(bucket => { groups[bucket] = candidates.filter(candidate => candidate.evaluation.bucket === bucket); });
    return groups;
  }, [candidates]);

  const packetText = useMemo(() => buildDraftReassignmentPacket({
    job: selectedJob,
    candidates,
    dispositions,
  }), [selectedJob, candidates, dispositions]);

  const setDisposition = (providerId, value) => {
    setDispositions(current => ({ ...current, [providerId]: value }));
    setPacketVisible(false);
  };

  const downloadPacket = () => {
    const blob = new Blob([packetText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'DANI-DRAFT-Reassignment-Packet.txt';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-label="Replacement provider research" style={{ margin: '0 0 28px', padding: 22, border: '1px solid #d9c9b0', borderRadius: 14, background: '#fffdf8' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <p style={{ margin: '0 0 6px', fontSize: 11, fontWeight: 800, letterSpacing: 1.5, color: '#6b1f2b' }}>OWNER HQ · PROVIDER MANAGEMENT</p>
          <h2 style={{ margin: '0 0 6px' }}>Replacement Provider Research</h2>
          <p style={{ margin: 0, maxWidth: 780, color: '#555' }}>Job-specific, gate-first research from DANI's existing Supabase/Postgres provider, application, credential and schedule records.</p>
        </div>
        <button type="button" onClick={() => load({ refreshApplications: true })} disabled={loading} style={{ padding: '9px 14px' }}>{loading ? 'Refreshing…' : 'Refresh records'}</button>
      </header>

      <div role="note" style={{ margin: '16px 0', padding: 13, borderRadius: 9, background: '#f7eee8', color: '#6b1f2b', fontSize: 13 }}>
        <strong>Read-only advisory — no dispatch authority.</strong> This panel does not assign, contact, notify, dispatch, pay, approve, authorize, or change a provider or job. Owner dispositions stay in this browser session until you choose to download the draft packet.
      </div>

      {error && <p role="alert" style={{ padding: 12, background: '#fff0f0', color: '#8b1e1e', borderRadius: 8 }}>{error}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 12, marginBottom: 16 }}>
        <label style={{ display: 'grid', gap: 6, fontWeight: 700 }}>Job requiring coverage
          <select value={jobId} onChange={event => { setJobId(event.target.value); setDispositions({}); setPacketVisible(false); }} style={{ padding: 10, border: '1px solid #ccc', borderRadius: 8 }}>
            <option value="">Select an open job</option>
            {jobs.map(job => <option key={job.id} value={job.id}>{job.public_reference || job.job_title || job.id} · {job.job_status}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 6, fontWeight: 700 }}>Required capability / service key
          <input value={requiredCapabilityKey} onChange={event => { setRequiredCapabilityKey(event.target.value); setDispositions({}); setPacketVisible(false); }} placeholder="Enter exact capability key or canonical SKU" style={{ padding: 10, border: '1px solid #ccc', borderRadius: 8 }} />
          <small style={{ color: '#666', fontWeight: 400 }}>Owner-entered from the job scope. The current work-package slot table is deliberately not read here because its grants include anonymous SELECT and authenticated write privileges without a row policy.</small>
        </label>
      </div>

      {loaded && <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13, color: '#555', marginBottom: 12 }}>
        <span>{jobs.length} open jobs</span>
        <span>{providers.length} provider records</span>
        <span>Read refreshed {dateLabel(refreshedAt)}</span>
      </div>}

      {selectedJob && <div style={{ padding: 14, border: '1px solid #eee', borderRadius: 9, marginBottom: 16 }}>
        <strong>{selectedJob.public_reference || selectedJob.job_title}</strong>
        <div style={{ fontSize: 13, color: '#555', marginTop: 5 }}>{selectedJob.job_title} · {selectedJob.division_slug || 'Division not recorded'}</div>
        <div style={{ fontSize: 13, color: '#555', marginTop: 4 }}>Scheduled: {dateLabel(selectedJob.scheduled_start)} — {dateLabel(selectedJob.scheduled_end)}</div>
        <div style={{ fontSize: 13, color: '#555', marginTop: 4 }}>Location: {selectedJob.location_address || 'Not recorded'}</div>
        {selectedJob.scope_summary && <p style={{ fontSize: 13, margin: '8px 0 0' }}>{selectedJob.scope_summary}</p>}
      </div>}

      {!applicationEvidenceReady && <p role="alert" style={{ color: '#8b1e1e' }}>Provider application, credential, and event evidence is unavailable through the existing staff review path. Candidate evaluation and packet preparation are withheld.</p>}
      {appointmentsLoading && <p>Checking overlapping appointment records for the selected job window…</p>}
      {selectedJob && requiredCapabilityKey.trim() && !appointmentsReady && !appointmentsLoading && !appointmentsError && <p>Waiting for appointment evidence matching the selected job window; candidate evaluation is withheld.</p>}
      {appointmentsError && <p role="alert" style={{ color: '#8b1e1e' }}>Appointment conflict records could not be read; candidate evaluation is withheld.</p>}
      {selectedJob && !requiredCapabilityKey.trim() && <p>Enter the exact required capability key before evaluating candidates.</p>}
      {selectedJob && requiredCapabilityKey.trim() && loaded && applicationEvidenceReady && appointmentsReady && !appointmentsError && !candidates.length && <p>No active provider records are available for this job/capability query.</p>}

      {selectedJob && requiredCapabilityKey.trim() && loaded && applicationEvidenceReady && appointmentsReady && !appointmentsError && (
        <CandidateComparisonTable candidates={candidates} dispositions={dispositions} />
      )}

      {selectedJob && requiredCapabilityKey.trim() && loaded && applicationEvidenceReady && appointmentsReady && !appointmentsError && BUCKET_ORDER.map(bucket => (
        <section key={bucket} style={{ marginTop: 20 }}>
          <h3 style={{ marginBottom: 10 }}>{bucket} ({groupedCandidates[bucket].length})</h3>
          {bucket === PROVIDER_RESEARCH_BUCKETS.POTENTIALLY_READY && !groupedCandidates[bucket].length && (
            <p style={{ color: '#666', fontSize: 13 }}>No provider can enter this bucket without an authoritative provider confirmation matching the exact scheduled start and end. The current database has no provider-specific exact-window confirmation field, the recurring availability table currently has zero rows, and appointment confirmation is customer-side; none of these are treated as provider confirmation.</p>
          )}
          {groupedCandidates[bucket].map(candidate => (
            <CandidateCard key={candidate.id} candidate={candidate} disposition={dispositions[candidate.id]} onDispositionChange={setDisposition} />
          ))}
        </section>
      ))}

      {selectedJob && candidates.length > 0 && (
        <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #e8dfd3' }}>
          <button type="button" onClick={() => setPacketVisible(true)} disabled={!loaded || !applicationEvidenceReady || !appointmentsReady || Boolean(appointmentsError) || appointmentsLoading || !candidates.length} style={{ padding: '10px 14px' }}>Prepare read-only Draft Reassignment Packet</button>
          {packetVisible && (
            <div style={{ marginTop: 12, padding: 14, border: '1px solid #d9c9b0', borderRadius: 10, background: '#fff' }}>
              <strong>DRAFT — no assignment or authorization created</strong>
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: 300, overflow: 'auto' }}>{packetText}</pre>
              <button type="button" onClick={downloadPacket}>Download draft packet</button>
            </div>
          )}
        </div>
      )}
      <p style={{ margin: '14px 0 0', fontSize: 12, color: '#666' }}>Timeline sources are limited to staff-readable application events and document versions. The separate provider compliance-items ledger and performance table are not queried from the browser because their current RLS policies do not grant authenticated staff reads.</p>
    </section>
  );
}
