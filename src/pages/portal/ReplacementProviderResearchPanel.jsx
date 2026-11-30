import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabaseClient.js';

const OPEN_JOB_STATES = new Set(['COMPLETED', 'CANCELLED', 'CLOSED']);

function dateLabel(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}
function rateLabel(value) { if (value == null || value === '') return '—'; const n=Number(value); if (!Number.isFinite(n)) return '—'; return Math.round((n <= 1 ? n * 100 : n)) + '%'; }
function insuranceLabel(provider, currentEvidence) {
  const status=String(provider.insurance_status || '').toUpperCase();
  if (status === 'NOT_REQUIRED') return 'Not required';
  if (currentEvidence) return 'Verified with current expiry evidence';
  if (provider.insurance_expiry && new Date(provider.insurance_expiry).getTime() < Date.now()) return 'Expired — do not treat as cleared';
  if (status !== 'VERIFIED') return status || 'Status unknown';
  return 'Verification / current expiry evidence incomplete';
}

/**
 * Staff-only, read-only replacement-provider research.
 * It consumes DANI's existing job/provider read models and never creates offers,
 * assignments, notifications, or changes to provider authorization.
 */
export default function ReplacementProviderResearchPanel() {
  const [jobs, setJobs] = useState([]);
  const [readiness, setReadiness] = useState([]);
  const [capabilities, setCapabilities] = useState([]);
  const [applicationCapabilities, setApplicationCapabilities] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [availability, setAvailability] = useState([]);
  const [performance, setPerformance] = useState([]);
  const [jobId, setJobId] = useState('');
  const [capabilityQuery, setCapabilityQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [refreshedAt, setRefreshedAt] = useState(null);

  const load = async () => {
    setLoading(true); setError('');
    try {
      const requests = await Promise.all([
        supabase.from('dd_jobs').select('id,public_reference,job_title,job_status,scheduled_start,scheduled_end,location_address,scope_summary,division_slug').order('scheduled_start', { ascending: true }).limit(150),
        supabase.from('dd_provider_assignment_readiness_v1').select('provider_id,provider_code,is_active,org_id,application_id,application_status,legal_name,dba_name,insurance_status,insurance_expiry,compliance_status,service_area,service_radius_miles,service_zip_codes,assignment_ready,canonical_next_blocker').limit(300),
        supabase.from('dd_provider_capabilities').select('provider_id,capability_key,service_line,is_authorized,service_id').limit(1000),
        supabase.from('dd_provider_application_capabilities').select('application_id,capability_key,canonical_sku,capability_description,authorization_status,evidence_status,requirement_status,requires_license').limit(1500),
        supabase.from('dd_provider_application_documents').select('application_id,document_type,verification_status,expiration_date,expires_at,verified_at,uploaded_at').limit(1000),
        supabase.from('dd_provider_availability').select('provider_id,weekday,start_time,end_time,timezone,is_active').eq('is_active', true).limit(1000),
        supabase.from('dd_provider_performance').select('provider_id,jobs_completed,qa_pass_rate,on_time_rate,customer_rating,period_end,created_at').order('period_end', { ascending: false }).limit(500)
      ]);
      const failed = requests.find(result => result.error);
      if (failed) throw failed.error;
      const [jobResult, readinessResult, capabilityResult, applicationCapabilityResult, documentResult, availabilityResult, performanceResult] = requests;
      setJobs((jobResult.data || []).filter(job => !OPEN_JOB_STATES.has(String(job.job_status || '').toUpperCase())));
      setReadiness(readinessResult.data || []);
      setCapabilities(capabilityResult.data || []);
      setApplicationCapabilities(applicationCapabilityResult.data || []);
      setDocuments(documentResult.data || []);
      setAvailability(availabilityResult.data || []);
      setPerformance(performanceResult.data || []);
      setLoaded(true);
      setRefreshedAt(new Date().toISOString());
    } catch (e) {
      setError(e?.message || 'Replacement-provider research could not be loaded. No candidate should be treated as cleared.');
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const selectedJob = jobs.find(job => job.id === jobId) || null;
  const rows = useMemo(() => {
    const query = capabilityQuery.trim().toLowerCase();
    const latestPerformance = new Map();
    performance.forEach(row => { if (!latestPerformance.has(row.provider_id)) latestPerformance.set(row.provider_id, row); });
    return readiness.filter(provider => provider.is_active).map(provider => {
      const allCapabilities = capabilities.filter(cap => cap.provider_id === provider.provider_id && cap.is_authorized === true);
      const appCapabilities = applicationCapabilities.filter(cap => cap.application_id === provider.application_id);
      const verifiedCapabilities = appCapabilities.filter(cap => cap.authorization_status === 'AUTHORIZED' && cap.evidence_status === 'VERIFIED' && ['VERIFIED','NOT_REQUIRED'].includes(cap.requirement_status));
      const matchedCapabilities = query
        ? verifiedCapabilities.filter(cap => `${cap.capability_key || ''} ${cap.capability_description || ''} ${cap.canonical_sku || ''}`.toLowerCase().includes(query))
        : verifiedCapabilities;
      const appDocs = documents.filter(doc => doc.application_id === provider.application_id);
      const insuranceDocs = appDocs.filter(doc => /insurance|coi|certificate.of.insurance/i.test(doc.document_type || ''));
      const currentInsuranceDocument = insuranceDocs.find(doc => {
        const expiry = doc.expiration_date || doc.expires_at;
        return doc.verification_status === 'VERIFIED' && expiry && new Date(expiry).getTime() >= Date.now();
      });
      const insuranceDocCurrent = Boolean(currentInsuranceDocument);
      const insuranceExpiry = provider.insurance_expiry;
      const insuranceNotExpired = insuranceExpiry && new Date(insuranceExpiry).getTime() >= Date.now();
      const insuranceVerified = (String(provider.insurance_status || '').toUpperCase() === 'NOT_REQUIRED') || (String(provider.insurance_status || '').toUpperCase() === 'VERIFIED' && (insuranceDocCurrent || insuranceNotExpired));
      const weeklySchedule = availability.filter(slot => slot.provider_id === provider.provider_id);
      return {
        ...provider,
        matchedCapabilities,
        allCapabilities,
        appDocs,
        insuranceVerified,
        insuranceEvidenceSource: currentInsuranceDocument?.document_type || (insuranceNotExpired ? 'DANI readiness view expiry field' : 'No current insurance evidence source'),
        insuranceEvidenceAt: currentInsuranceDocument?.verified_at || null,
        weeklySchedule,
        performance: latestPerformance.get(provider.provider_id) || null,
        skillMatch: query ? matchedCapabilities.length > 0 : allCapabilities.length > 0
      };
    }).filter(provider => !query || provider.skillMatch)
      .sort((a,b) => Number(Boolean(b.assignment_ready)) - Number(Boolean(a.assignment_ready)));
  }, [readiness, capabilities, applicationCapabilities, documents, availability, performance, capabilityQuery]);

  return <section aria-label="Replacement provider research" style={{margin:'0 0 28px',padding:22,border:'1px solid #d9c9b0',borderRadius:14,background:'#fffdf8'}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:16,alignItems:'flex-start',flexWrap:'wrap'}}>
      <div>
        <p style={{margin:'0 0 6px',fontSize:11,fontWeight:800,letterSpacing:1.5,color:'#6b1f2b'}}>OWNER HQ · PROVIDER MANAGEMENT</p>
        <h2 style={{margin:'0 0 6px'}}>Replacement Provider Research</h2>
        <p style={{margin:0,maxWidth:780,color:'#555'}}>Research potentially suitable providers when an assigned provider becomes unavailable. This is a read-only decision aid using DANI's current records.</p>
      </div>
      <button type="button" onClick={load} disabled={loading} style={{padding:'9px 14px'}}>{loading ? 'Refreshing…' : 'Refresh records'}</button>
    </div>
    <div role="note" style={{margin:'16px 0',padding:12,borderRadius:9,background:'#f7eee8',color:'#6b1f2b',fontSize:13}}>
      <strong>Advisory only — no dispatch authority.</strong> A weekly schedule is not confirmation for this job's exact date and time. Candidate availability must be confirmed before reassignment. This panel cannot assign a provider, send an offer, contact a provider, or change a job.
    </div>
    {error && <p role="alert" style={{padding:12,background:'#fff0f0',color:'#8b1e1e',borderRadius:8}}>{error}</p>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(230px,1fr))',gap:12,marginBottom:16}}>
      <label style={{display:'grid',gap:6,fontWeight:700}}>Job requiring coverage
        <select value={jobId} onChange={event=>setJobId(event.target.value)} style={{padding:10,border:'1px solid #ccc',borderRadius:8}}>
          <option value="">Select an open job</option>
          {jobs.map(job=><option key={job.id} value={job.id}>{job.public_reference || job.job_title || job.id} · {job.job_status}</option>)}
        </select>
      </label>
      <label style={{display:'grid',gap:6,fontWeight:700}}>Required skill / capability key
        <input value={capabilityQuery} onChange={event=>setCapabilityQuery(event.target.value)} placeholder="Enter exact service or capability" style={{padding:10,border:'1px solid #ccc',borderRadius:8}}/>
      </label>
    </div>
    {selectedJob && <div style={{padding:14,border:'1px solid #eee',borderRadius:9,marginBottom:16}}>
      <strong>{selectedJob.public_reference || selectedJob.job_title}</strong>
      <div style={{fontSize:13,color:'#555',marginTop:5}}>{selectedJob.job_title} · {selectedJob.division_slug || 'Division not recorded'}</div>
      <div style={{fontSize:13,color:'#555',marginTop:4}}>Scheduled: {dateLabel(selectedJob.scheduled_start)} – {dateLabel(selectedJob.scheduled_end)}</div>
      <div style={{fontSize:13,color:'#555',marginTop:4}}>Location: {selectedJob.location_address || 'Not recorded'}</div>
      {selectedJob.scope_summary && <p style={{fontSize:13,margin:'8px 0 0'}}>{selectedJob.scope_summary}</p>}
    </div>}
    {loaded && <div style={{display:'flex',gap:10,flexWrap:'wrap',marginBottom:12,fontSize:13,color:'#555'}}>
      <span><strong>{rows.length}</strong> active provider records in this view</span>
      <span><strong>{rows.filter(row=>row.assignment_ready).length}</strong> marked assignment-ready by DANI's readiness view</span>
      <span>Refreshed {dateLabel(refreshedAt)}</span>
    </div>}
    {loaded && !selectedJob && <p>Select an open job first. Candidate records are intentionally withheld until there is a specific job to research.</p>}
    {loaded && selectedJob && !rows.length && <p>No active provider records matched this capability filter.</p>}
    {selectedJob && rows.map(provider => {
      const p=provider.performance;
      return <article key={provider.provider_id} style={{padding:15,border:'1px solid #e8e0d7',borderRadius:10,marginBottom:10,background:'#fff'}}>
        <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
          <div><strong>{provider.dba_name || provider.legal_name || provider.provider_code || 'Provider record'}</strong><div style={{fontSize:12,color:'#666',marginTop:3}}>{provider.provider_code || 'No provider code'} · {provider.service_area || 'Service area not recorded'}</div></div>
          <span style={{fontSize:12,fontWeight:800,color:provider.assignment_ready?'#276b35':'#8a4b00'}}>{provider.assignment_ready?'DANI readiness: assignment-ready':'DANI readiness: not assignment-ready'}</span>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:8,marginTop:12,fontSize:13}}>
          <div><strong>Capability</strong><div>{provider.matchedCapabilities.length ? provider.matchedCapabilities.map(c=>c.capability_key || c.capability_description || c.canonical_sku).filter(Boolean).join(', ') : 'No verified, authorized service capability match shown'}</div></div>
          <div><strong>Verified service capabilities</strong><div>{provider.verifiedCapabilities.length} of {provider.appCapabilities.length} application capability record(s) pass authorization, evidence, and requirement gates</div><small>{provider.appCapabilities.length ? 'Service-specific evidence reviewed in the provider application' : 'No application capability evidence found'}</small></div>
          <div><strong>Insurance</strong><div>{insuranceLabel(provider, provider.insuranceVerified)}</div><small>Expiry: {dateLabel(provider.insurance_expiry)}</small><small>Evidence: {provider.insuranceEvidenceSource} · Verified: {dateLabel(provider.insuranceEvidenceAt)}</small></div>
          <div><strong>Schedule record</strong><div>{provider.weeklySchedule.length ? `${provider.weeklySchedule.length} recurring slot(s) on file` : 'No active recurring schedule'}</div><small>Not proof of availability for this job</small></div>
          <div><strong>Service coverage</strong><div>{provider.service_zip_codes?.length ? provider.service_zip_codes.join(', ') : provider.service_area || 'Coverage not recorded'}</div><small>{provider.service_radius_miles ? `${provider.service_radius_miles} mile radius` : 'Radius not recorded'}</small></div>
          <div><strong>Performance history</strong><div>{p ? `${p.jobs_completed || 0} completed · QA ${p.qa_pass_rate == null ? '—' : rateLabel(p.qa_pass_rate)} · On-time ${p.on_time_rate == null ? '—' : rateLabel(p.on_time_rate)}` : 'No performance snapshot'}</div><small>{p ? `Observed through ${dateLabel(p.period_end)}` : 'No performance evidence found'}</small></div>
          <div><strong>Open blocker</strong><div>{provider.canonical_next_blocker || 'No blocker recorded in readiness view'}</div></div>
        </div>
        <p style={{margin:'12px 0 0',fontSize:12,color:'#6b1f2b'}}><strong>Decision bucket: NEEDS VERIFICATION.</strong> Even when DANI marks the provider assignment-ready, this screen has not confirmed exact job-time availability, job-specific service fit, or owner approval.</p>
      </article>;
    })}
    <p style={{margin:'14px 0 0',fontSize:12,color:'#666'}}>No provider compensation, payout details, or private identity documents are displayed. Job details are visible only within this staff-authenticated page. The final reassignment decision remains with the authorized DANI owner/operator.</p>
  </section>;
}
