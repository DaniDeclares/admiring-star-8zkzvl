import {
  planMasterLedgerReconciliation,
  planPricingResearchAdmission
} from './catalogIdentityPricingRemediation.js';

const makeMaster = (index, overrides = {}) => ({
  id: `master-${index}`,
  canonical_sku: `SKU-${index}`,
  lifecycle_status: 'CANONICAL_ACTIVE',
  service_name: `Service ${index}`,
  service_family: 'GENERAL',
  division: '01',
  ...overrides
});

const makeRuntime = (index, overrides = {}) => ({
  id: `runtime-${index}`,
  sku: `SKU-${index}`,
  service_family: 'GENERAL',
  ...overrides
});

describe('catalogIdentityPricingRemediation planners', () => {
  test('accounts for 467 active identities and proposes only the 177 missing ledger rows', () => {
    const masters = Array.from({ length: 467 }, (_, index) => makeMaster(index + 1));
    const runtime = masters.map((row, index) => makeRuntime(index + 1));
    const ledger = masters.slice(0, 290).map((row, index) => ({
      master_record_id: row.id,
      canonical_sku: row.canonical_sku,
      runtime_service_id: runtime[index].id,
      entity_classification: 'CANONICAL_SERVICE_PENDING'
    }));

    const plan = planMasterLedgerReconciliation({
      masterRows: masters,
      ledgerRows: ledger,
      runtimeServices: runtime
    });

    expect(plan.active_master_count).toBe(467);
    expect(plan.actions).toHaveLength(177);
    expect(plan.actions.every((action) => action.action === 'INSERT_LEDGER_CANDIDATE')).toBe(true);
    expect(plan.exceptions).toHaveLength(0);
    expect(plan.writes_performed).toBe(0);
  });

  test('preserves superseded rows and flags duplicate identity classifications without changing them', () => {
    const masters = [
      makeMaster(1),
      makeMaster(2, { lifecycle_status: 'SUPERSEDED', canonical_sku: null })
    ];
    const runtime = [makeRuntime(1)];
    const ledger = [
      {
        master_record_id: 'master-1',
        canonical_sku: 'SKU-1',
        runtime_service_id: 'runtime-1',
        entity_classification: 'DUPLICATE_IDENTITY_VARIANT'
      },
      {
        master_record_id: 'master-2',
        canonical_sku: null,
        entity_classification: 'CANONICAL_IDENTITY'
      }
    ];

    const plan = planMasterLedgerReconciliation({ masterRows: masters, ledgerRows: ledger, runtimeServices: runtime });

    expect(plan.preserved_superseded_count).toBe(1);
    expect(plan.actions).toHaveLength(0);
    expect(plan.exceptions).toContainEqual(expect.objectContaining({
      type: 'IDENTITY_CLASSIFICATION_REVIEW',
      master_record_id: 'master-1'
    }));
    expect(plan.writes_performed).toBe(0);
  });

  test('backfills a stale null SKU only as a reviewable proposal using immutable master ID', () => {
    const master = makeMaster(1);
    const plan = planMasterLedgerReconciliation({
      masterRows: [master],
      runtimeServices: [makeRuntime(1)],
      ledgerRows: [{
        master_record_id: master.id,
        canonical_sku: null,
        runtime_service_id: 'runtime-1',
        entity_classification: 'CANONICAL_SERVICE_PENDING'
      }]
    });

    expect(plan.actions).toContainEqual(expect.objectContaining({
      action: 'BACKFILL_LEDGER_SKU_CANDIDATE',
      master_record_id: master.id,
      proposed_canonical_sku: 'SKU-1',
      requires_review: true
    }));
  });

  test('aggregates qualifying channels into one queue candidate per service/geography', () => {
    const master = makeMaster(1);
    const candidate = planPricingResearchAdmission({
      masterRows: [master],
      runtimeServices: [makeRuntime(1)],
      channelAvailabilityRows: [
        { service_id: 'runtime-1', channel_code: 'CH01', eligibility_status: 'ACTIVE' },
        { service_id: 'runtime-1', channel_code: 'CH02', eligibility_status: 'ELIGIBLE' },
        { service_id: 'runtime-1', channel_code: 'CH03', eligibility_status: 'PENDING' },
        { service_id: 'runtime-1', channel_code: 'CH04', eligibility_status: 'QUOTE_REQUIRED' },
        { service_id: 'runtime-1', channel_code: 'CH05', eligibility_status: 'INACTIVE' },
        { service_id: 'runtime-1', channel_code: 'CH06', eligibility_status: 'ACTIVE' }
      ]
    });

    expect(candidate.candidates).toHaveLength(1);
    expect(candidate.candidates[0].channel_scope).toEqual(['CH01', 'CH02']);
    expect(candidate.candidates[0].geography_scope).toBe('METRO_ATLANTA');
    expect(candidate.candidates[0].research_only).toBe(true);
    expect(candidate.candidates[0].price_change).toBe(false);
    expect(candidate.candidates[0].commercial_release_change).toBe(false);
  });

  test('does not duplicate an existing service/geography queue key on rerun', () => {
    const master = makeMaster(1);
    const plan = planPricingResearchAdmission({
      masterRows: [master],
      runtimeServices: [makeRuntime(1)],
      channelAvailabilityRows: [
        { service_id: 'runtime-1', channel_code: 'CH01', eligibility_status: 'ELIGIBLE' }
      ],
      existingQueueRows: [{
        service_id: 'runtime-1',
        geography_scope: 'METRO_ATLANTA',
        channel_scope: ['CH01']
      }]
    });

    expect(plan.candidates).toHaveLength(0);
    expect(plan.already_queued).toHaveLength(1);
    expect(plan.writes_performed).toBe(0);
  });

  test('keeps theoretical economics distinct from audited evidence', () => {
    const master = makeMaster(1);
    const plan = planPricingResearchAdmission({
      masterRows: [master],
      runtimeServices: [makeRuntime(1)],
      channelAvailabilityRows: [
        { service_id: 'runtime-1', channel_code: 'CH05', eligibility_status: 'ELIGIBLE' }
      ],
      economicBaselines: [
        { runtime_service_id: 'runtime-1', evidence_status: 'THEORETICAL_BASELINE' }
      ]
    });

    expect(plan.candidates[0].economics_evidence_status).toBe('THEORETICAL_BASELINE');
    expect(plan.candidates[0].economics_is_audited).toBe(false);
    expect(plan.candidates[0].research_only).toBe(true);
  });

  test('fails closed for unresolved duplicate identity and missing runtime linkage', () => {
    const plan = planPricingResearchAdmission({
      masterRows: [makeMaster(1), makeMaster(2), makeMaster(3)],
      ledgerRows: [{
        master_record_id: 'master-1',
        entity_classification: 'DUPLICATE_IDENTITY_VARIANT'
      }],
      runtimeServices: [makeRuntime(2)],
      channelAvailabilityRows: [
        { service_id: 'runtime-2', channel_code: 'CH01', eligibility_status: 'ELIGIBLE' }
      ]
    });

    expect(plan.candidates).toHaveLength(0);
    expect(plan.exceptions).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'IDENTITY_CLASSIFICATION_REVIEW', master_record_id: 'master-1' }),
      expect.objectContaining({ type: 'RUNTIME_LINK_MISSING', master_record_id: 'master-1' }),
      expect.objectContaining({ type: 'RUNTIME_LINK_MISSING', master_record_id: 'master-3' })
    ]));
  });
});
