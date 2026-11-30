import {
  PROVIDER_RESEARCH_BUCKETS,
  evaluateReplacementCandidate,
  buildComplianceTimeline,
  buildDraftReassignmentPacket,
} from '../../lib/replacementProviderResearch.js';
import fs from 'fs';
import path from 'path';

const job = {
  id: 'job-1',
  public_reference: 'JOB-001',
  scheduled_start: '2026-12-02T14:00:00.000Z',
  scheduled_end: '2026-12-02T16:00:00.000Z',
};
const provider = overrides => ({
  id: 'provider-1',
  provider_code: 'P-001',
  is_active: true,
  updated_at: '2026-11-30T12:00:00.000Z',
  organization: { id: 'org-1', is_active: true, compliance_status: 'VERIFIED', insurance_expiry: null, updated_at: '2026-11-30T12:00:00.000Z' },
  application: {
    id: 'app-1',
    application_status: 'ACTIVE',
    tax_form_status: 'VERIFIED',
    insurance_status: 'NOT_REQUIRED',
    identity_status: 'VERIFIED',
    agreement_status: 'EXECUTED',
    background_check_status: 'CLEARED',
    compliance_status: 'VERIFIED',
    updated_at: '2026-11-30T12:00:00.000Z',
  },
  applicationCapabilities: [{
    id: 'cap-1',
    capability_key: 'HOUSE_CLEANING',
    authorization_status: 'AUTHORIZED',
    evidence_status: 'VERIFIED',
    requirement_status: 'VERIFIED',
    requires_license: false,
    updated_at: '2026-11-30T12:00:00.000Z',
  }],
  providerCapabilities: [{ capability_key: 'HOUSE_CLEANING', is_authorized: true }],
  documents: [],
  applicationEvents: [],
  availability: [],
  ...overrides,
});

describe('replacement provider gate-first evaluation', () => {
  test('expired insurance is a known mandatory failure', () => {
    const candidate = provider({
      application: { ...provider().application, insurance_status: 'VERIFIED' },
      organization: { insurance_expiry: '2026-01-01' },
      documents: [{
        id: 'coi-1', document_type: 'COI', verification_status: 'VERIFIED',
        uploaded_at: '2025-12-01T00:00:00Z', verified_at: '2025-12-02T00:00:00Z',
        expiration_date: '2026-01-01',
      }],
    });
    const result = evaluateReplacementCandidate({ job, provider: candidate, requiredCapabilityKey: 'HOUSE_CLEANING' });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.DOES_NOT_MEET);
    expect(result.hardBlockers.join(' ')).toMatch(/Insurance is expired/);
  });

  test('missing required license credential is a known mandatory failure', () => {
    const candidate = provider({
      applicationCapabilities: [{
        id: 'cap-licensed', capability_key: 'ELECTRICAL', authorization_status: 'AUTHORIZED',
        evidence_status: 'VERIFIED', requirement_status: 'VERIFIED', requires_license: true,
      }],
      providerCapabilities: [{ capability_key: 'ELECTRICAL', is_authorized: true }],
    });
    const result = evaluateReplacementCandidate({ job, provider: candidate, requiredCapabilityKey: 'ELECTRICAL' });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.DOES_NOT_MEET);
    expect(result.hardBlockers.join(' ')).toMatch(/credential document is missing/);
  });

  test('date-only credential expiry on the job calendar day is not treated as expired at midnight', () => {
    const sameDayJob = { ...job, scheduled_start: '2026-12-02T22:00:00.000Z', scheduled_end: '2026-12-03T00:00:00.000Z' };
    const candidate = provider({
      applicationCapabilities: [{ id: 'cap-licensed', capability_key: 'ELECTRICAL', authorization_status: 'AUTHORIZED', evidence_status: 'VERIFIED', requirement_status: 'VERIFIED', requires_license: true }],
      providerCapabilities: [{ capability_key: 'ELECTRICAL', is_authorized: true }],
      documents: [{ id: 'license-1', capability_id: 'cap-licensed', document_type: 'LICENSE', verification_status: 'VERIFIED', uploaded_at: '2026-11-01T00:00:00Z', verified_at: '2026-11-02T00:00:00Z', expiration_date: '2026-12-02' }],
    });
    const result = evaluateReplacementCandidate({ job: sameDayJob, provider: candidate, requiredCapabilityKey: 'ELECTRICAL' });
    expect(result.hardBlockers.join(' ')).not.toMatch(/credential is expired/);
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION);
  });

  test('inactive organization is a known mandatory failure', () => {
    const candidate = provider({ organization: { id: 'org-1', is_active: false, compliance_status: 'VERIFIED' } });
    const result = evaluateReplacementCandidate({ job, provider: candidate, requiredCapabilityKey: 'HOUSE_CLEANING' });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.DOES_NOT_MEET);
    expect(result.hardBlockers.join(' ')).toMatch(/organization is inactive/);
  });

  test('organization compliance other than VERIFIED requires verification', () => {
    const candidate = provider({ organization: { id: 'org-1', is_active: true, compliance_status: 'PENDING' } });
    const result = evaluateReplacementCandidate({ job, provider: candidate, requiredCapabilityKey: 'HOUSE_CLEANING' });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION);
    expect(result.hardBlockers).toHaveLength(0);
    expect(result.verificationItems.join(' ')).toMatch(/organization compliance is not currently VERIFIED/);
  });

  test('conflicting current and expired insurance records require verification, not a false fail or pass', () => {
    const candidate = provider({
      application: { ...provider().application, insurance_status: 'VERIFIED' },
      organization: { insurance_expiry: '2026-01-01' },
      documents: [{
        id: 'coi-new', document_type: 'COI', verification_status: 'VERIFIED',
        uploaded_at: '2026-11-01T00:00:00Z', verified_at: '2026-11-02T00:00:00Z',
        expiration_date: '2027-11-01',
      }],
    });
    const result = evaluateReplacementCandidate({ job, provider: candidate, requiredCapabilityKey: 'HOUSE_CLEANING' });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION);
    expect(result.hardBlockers).toHaveLength(0);
    expect(result.verificationItems.join(' ')).toMatch(/records conflict/);
  });

  test('stale document verification and unconfirmed exact availability remain in Needs Verification', () => {
    const candidate = provider({
      application: { ...provider().application, insurance_status: 'VERIFIED' },
      organization: { insurance_expiry: '2027-11-01' },
      documents: [{
        id: 'coi-stale', document_type: 'COI', verification_status: 'VERIFIED',
        uploaded_at: '2026-11-20T00:00:00Z', verified_at: '2026-11-01T00:00:00Z',
        expiration_date: '2027-11-01',
      }],
      availability: [{ is_active: true, weekday: 3, start_time: '08:00', end_time: '18:00', timezone: 'America/New_York', updated_at: '2026-11-01T00:00:00Z' }],
    });
    const result = evaluateReplacementCandidate({ job, provider: candidate, requiredCapabilityKey: 'HOUSE_CLEANING' });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION);
    expect(result.verificationItems.join(' ')).toMatch(/uploaded after the last verification/);
    expect(result.verificationItems.join(' ')).toMatch(/exact scheduled start and end/);
  });

  test('Potentially Ready requires a matching exact-window provider confirmation and all mandatory gates', () => {
    const candidate = provider();
    const result = evaluateReplacementCandidate({
      job,
      provider: candidate,
      requiredCapabilityKey: 'HOUSE_CLEANING',
      exactWindowConfirmation: {
        provider_id: candidate.id,
        status: 'CONFIRMED',
        confirmed_at: '2026-11-30T13:00:00.000Z',
        scheduled_start: job.scheduled_start,
        scheduled_end: job.scheduled_end,
      },
    });
    expect(result.bucket).toBe(PROVIDER_RESEARCH_BUCKETS.POTENTIALLY_READY);
    expect(result.hardBlockers).toHaveLength(0);
    expect(result.verificationItems).toHaveLength(0);
    expect(result.exactWindowConfirmed).toBe(true);
  });
});

describe('provider compliance timeline and owner packet', () => {
  test('chronological timeline distinguishes current verification from superseded history', () => {
    const timeline = buildComplianceTimeline({
      documents: [
        { id: 'old', document_type: 'COI', capability_id: null, version: 1, verification_status: 'VERIFIED', uploaded_at: '2026-01-01T00:00:00Z', verified_at: '2026-01-02T00:00:00Z' },
        { id: 'new', document_type: 'COI', capability_id: null, version: 2, verification_status: 'VERIFIED', uploaded_at: '2026-11-01T00:00:00Z', verified_at: '2026-11-02T00:00:00Z', expiration_date: '2027-11-01' },
      ],
      applicationEvents: [{ id: 'evt-1', event_type: 'COMPLIANCE_VERIFIED', created_at: '2026-06-01T00:00:00Z' }],
    });
    expect(timeline.map(item => item.id)).toEqual(['doc:old', 'event:evt-1', 'doc:new']);
    expect(timeline[0].status).toMatch(/Historical/);
    expect(timeline[2].status).toBe('Current verification');
  });

  test('draft packet preserves owner choices and states that no operational action occurred', () => {
    const candidate = provider();
    candidate.requiredCapabilityKey = 'HOUSE_CLEANING';
    candidate.evaluation = {
      bucket: PROVIDER_RESEARCH_BUCKETS.NEEDS_VERIFICATION,
      hardBlockers: [],
      verificationItems: ['Exact time unconfirmed'],
      evidence: [{ source: 'dd_provider_applications', detail: 'Application evidence', observedAt: '2026-11-30T12:00:00.000Z' }],
      exactWindowConfirmed: false,
    };
    const packet = buildDraftReassignmentPacket({
      job,
      candidates: [candidate],
      dispositions: { [candidate.id]: 'Hold — verify evidence' },
    });
    expect(packet).toMatch(/Hold — verify evidence/);
    expect(packet).toMatch(/DRAFT ONLY/);
    expect(packet).toMatch(/Required capability: HOUSE_CLEANING/);
    expect(packet).toMatch(/dd_provider_applications: Application evidence/);
    expect(packet).toMatch(/does not assign or authorize a provider/);
    expect(packet).toMatch(/does not.*contact or notify anyone/s);
  });
});

describe('staff/RLS read boundary', () => {
  const root = path.resolve(__dirname, '../../..');
  const panel = fs.readFileSync(path.join(root, 'src/pages/portal/ReplacementProviderResearchPanel.jsx'), 'utf8');
  const page = fs.readFileSync(path.join(root, 'src/pages/portal/ProviderApprovalPage.jsx'), 'utf8');

  test('panel remains behind the existing staff authentication gate', () => {
    expect(page).toMatch(/<RequireStaffAuth>\s*<ProviderApproval\s*\/>\s*<\/RequireStaffAuth>/);
    expect(page).toContain('<ReplacementProviderResearchPanel />');
  });

  test('panel uses only authenticated SELECT reads and fails closed on RLS errors', () => {
    expect(panel).toContain('supabase.from(\'dd_provider_applications\')');
    expect(panel).toContain('.select(');
    expect(panel).toContain('if (failed) throw failed.error');
    expect(panel).toContain('setProviders([])');
    expect(panel).not.toMatch(/\.insert\s*\(|\.update\s*\(|\.upsert\s*\(|\.delete\s*\(/);
    expect(panel).not.toMatch(/SERVICE_ROLE|service_role|SUPABASE_SERVICE_ROLE_KEY/);
    expect(panel).not.toContain('dd_provider_assignment_readiness_v1');
    expect(panel).not.toContain('dd_work_package_provider_slots');
    expect(panel).not.toContain('dd_provider_compliance_items');
    expect(panel).not.toContain('dd_provider_performance');
  });
});
