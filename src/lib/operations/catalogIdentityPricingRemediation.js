const ACTIVE_LIFECYCLE = 'CANONICAL_ACTIVE';
const ALLOWED_CHANNELS = new Set(['CH01', 'CH02', 'CH03', 'CH04', 'CH05']);
const ADMISSIBLE_CHANNEL_STATUSES = new Set(['ACTIVE', 'ELIGIBLE']);
const DUPLICATE_CLASSIFICATIONS = new Set([
  'DUPLICATE_IDENTITY_VARIANT',
  'DUPLICATE_IDENTITY_PENDING'
]);
const CANONICAL_CLASSIFICATIONS = new Set([
  'CANONICAL_IDENTITY',
  'CANONICAL_SERVICE_PENDING'
]);

const key = (...parts) => parts.map((part) => String(part ?? '')).join('::');

function groupBy(rows, getKey) {
  const grouped = new Map();
  for (const row of rows) {
    const value = getKey(row);
    if (!grouped.has(value)) grouped.set(value, []);
    grouped.get(value).push(row);
  }
  return grouped;
}

/**
 * Build a non-mutating reconciliation plan.
 * Actions are proposals only; this module never writes to Supabase.
 */
export function planMasterLedgerReconciliation({
  masterRows = [],
  ledgerRows = [],
  runtimeServices = []
} = {}) {
  const ledgerByMasterId = new Map(ledgerRows.map((row) => [row.master_record_id, row]));
  const runtimeBySku = groupBy(runtimeServices, (row) => row.sku);
  const activeRows = masterRows.filter((row) => row.lifecycle_status === ACTIVE_LIFECYCLE);
  const activeSkuCounts = new Map();
  for (const row of activeRows) {
    if (row.canonical_sku) activeSkuCounts.set(row.canonical_sku, (activeSkuCounts.get(row.canonical_sku) || 0) + 1);
  }

  const actions = [];
  const exceptions = [];
  let preservedSuperseded = 0;

  for (const master of masterRows) {
    if (master.lifecycle_status !== ACTIVE_LIFECYCLE) {
      if (master.lifecycle_status === 'SUPERSEDED') {
        preservedSuperseded += 1;
        const historicalLedger = ledgerByMasterId.get(master.id);
        if (historicalLedger && CANONICAL_CLASSIFICATIONS.has(historicalLedger.entity_classification)) {
          exceptions.push({
            type: 'SUPERSEDED_MARKED_CANONICAL_REVIEW',
            master_record_id: master.id,
            canonical_sku: historicalLedger.canonical_sku ?? null,
            entity_classification: historicalLedger.entity_classification
          });
        }
      }
      continue;
    }
    if (!master.id || !master.canonical_sku) {
      exceptions.push({ type: 'ACTIVE_IDENTITY_INCOMPLETE', master_record_id: master.id ?? null });
      continue;
    }
    if (activeSkuCounts.get(master.canonical_sku) > 1) {
      exceptions.push({ type: 'ACTIVE_SKU_COLLISION', master_record_id: master.id, canonical_sku: master.canonical_sku });
      continue;
    }

    const runtimeMatches = runtimeBySku.get(master.canonical_sku) || [];
    if (runtimeMatches.length !== 1) {
      exceptions.push({
        type: runtimeMatches.length ? 'RUNTIME_SKU_NOT_UNIQUE' : 'RUNTIME_LINK_MISSING',
        master_record_id: master.id,
        canonical_sku: master.canonical_sku,
        match_count: runtimeMatches.length
      });
      continue;
    }

    const ledger = ledgerByMasterId.get(master.id);
    if (!ledger) {
      actions.push({
        action: 'INSERT_LEDGER_CANDIDATE',
        master_record_id: master.id,
        canonical_sku: master.canonical_sku,
        runtime_service_id: runtimeMatches[0].id,
        service_name: master.service_name,
        division: master.division,
        requires_review: true,
        reason: 'MISSING_LEDGER_ROW'
      });
      continue;
    }

    if (ledger.canonical_sku == null) {
      actions.push({
        action: 'BACKFILL_LEDGER_SKU_CANDIDATE',
        master_record_id: master.id,
        prior_canonical_sku: null,
        proposed_canonical_sku: master.canonical_sku,
        requires_review: true,
        reason: 'EXACT_MASTER_RECORD_ID_MATCH'
      });
    } else if (ledger.canonical_sku !== master.canonical_sku) {
      exceptions.push({
        type: 'LEDGER_SKU_CONFLICT',
        master_record_id: master.id,
        ledger_sku: ledger.canonical_sku,
        master_sku: master.canonical_sku
      });
    }

    if (DUPLICATE_CLASSIFICATIONS.has(ledger.entity_classification)) {
      exceptions.push({
        type: 'IDENTITY_CLASSIFICATION_REVIEW',
        master_record_id: master.id,
        canonical_sku: master.canonical_sku,
        entity_classification: ledger.entity_classification
      });
    }
    if (ledger.runtime_service_id && ledger.runtime_service_id !== runtimeMatches[0].id) {
      exceptions.push({
        type: 'LEDGER_RUNTIME_LINK_CONFLICT',
        master_record_id: master.id,
        ledger_runtime_service_id: ledger.runtime_service_id,
        exact_runtime_service_id: runtimeMatches[0].id
      });
    }
  }

  return {
    mode: 'PLAN_ONLY',
    active_master_count: activeRows.length,
    ledger_row_count: ledgerRows.length,
    actions,
    exceptions,
    preserved_superseded_count: preservedSuperseded,
    writes_performed: 0
  };
}

/**
 * Build a non-mutating queue admission plan using the existing unique key:
 * (service_id, geography_scope). Channel scope is aggregated into one array.
 *
 * Only ACTIVE/ELIGIBLE channel availability rows qualify. PENDING,
 * QUOTE_REQUIRED, INACTIVE, unknown channels, and unresolved identity conflicts
 * fail closed. Economics evidence is descriptive, not an admission gate.
 */
export function planPricingResearchAdmission({
  masterRows = [],
  ledgerRows = [],
  runtimeServices = [],
  channelAvailabilityRows = [],
  existingQueueRows = [],
  economicBaselines = [],
  geographyScope = 'METRO_ATLANTA'
} = {}) {
  const ledgerByMasterId = new Map(ledgerRows.map((row) => [row.master_record_id, row]));
  const runtimeBySku = groupBy(runtimeServices, (row) => row.sku);
  const availabilityByService = groupBy(channelAvailabilityRows, (row) => row.service_id);
  const queueByKey = groupBy(existingQueueRows, (row) => key(row.service_id, row.geography_scope));
  const activeSkuCounts = new Map();

  for (const row of masterRows) {
    if (row.lifecycle_status === ACTIVE_LIFECYCLE && row.canonical_sku) {
      activeSkuCounts.set(row.canonical_sku, (activeSkuCounts.get(row.canonical_sku) || 0) + 1);
    }
  }

  const baselineByRuntime = new Map(economicBaselines.map((row) => [row.runtime_service_id, row]));
  const candidates = [];
  const exceptions = [];
  const alreadyQueued = [];

  for (const master of masterRows) {
    if (master.lifecycle_status !== ACTIVE_LIFECYCLE) continue;
    const ledger = ledgerByMasterId.get(master.id);

    if (!master.id || !master.canonical_sku || activeSkuCounts.get(master.canonical_sku) !== 1) {
      exceptions.push({ type: 'MASTER_IDENTITY_NOT_UNAMBIGUOUS', master_record_id: master.id ?? null });
      continue;
    }
    if (ledger && DUPLICATE_CLASSIFICATIONS.has(ledger.entity_classification)) {
      exceptions.push({
        type: 'IDENTITY_CLASSIFICATION_REVIEW',
        master_record_id: master.id,
        entity_classification: ledger.entity_classification
      });
      continue;
    }
    if (ledger && ledger.canonical_sku !== master.canonical_sku) {
      exceptions.push({
        type: 'LEDGER_SKU_NOT_RECONCILED',
        master_record_id: master.id,
        ledger_sku: ledger.canonical_sku ?? null,
        master_sku: master.canonical_sku
      });
      continue;
    }

    const runtimeMatches = runtimeBySku.get(master.canonical_sku) || [];
    if (runtimeMatches.length !== 1) {
      exceptions.push({
        type: runtimeMatches.length ? 'RUNTIME_SKU_NOT_UNIQUE' : 'RUNTIME_LINK_MISSING',
        master_record_id: master.id,
        canonical_sku: master.canonical_sku,
        match_count: runtimeMatches.length
      });
      continue;
    }

    const runtime = runtimeMatches[0];
    if (ledger && ledger.runtime_service_id && ledger.runtime_service_id !== runtime.id) {
      exceptions.push({
        type: 'LEDGER_RUNTIME_LINK_CONFLICT',
        master_record_id: master.id,
        ledger_runtime_service_id: ledger.runtime_service_id,
        exact_runtime_service_id: runtime.id
      });
      continue;
    }

    const eligibleChannels = [...new Set((availabilityByService.get(runtime.id) || [])
      .filter((row) => ALLOWED_CHANNELS.has(row.channel_code)
        && ADMISSIBLE_CHANNEL_STATUSES.has(row.eligibility_status))
      .map((row) => row.channel_code))].sort();
    if (!eligibleChannels.length) continue;

    const queueKey = key(runtime.id, geographyScope);
    const existing = queueByKey.get(queueKey) || [];
    if (existing.length > 1) {
      exceptions.push({
        type: 'EXISTING_QUEUE_KEY_COLLISION',
        service_id: runtime.id,
        geography_scope: geographyScope,
        existing_count: existing.length
      });
      continue;
    }
    if (existing.length === 1) {
      alreadyQueued.push({ service_id: runtime.id, geography_scope: geographyScope, channel_scope: eligibleChannels });
      continue;
    }

    const baseline = baselineByRuntime.get(runtime.id);
    candidates.push({
      action: 'INSERT_PRICING_RESEARCH_CANDIDATE',
      service_id: runtime.id,
      canonical_sku: master.canonical_sku,
      service_family: master.service_family || runtime.service_family || 'UNCLASSIFIED',
      division: master.division,
      geography_scope: geographyScope,
      channel_scope: eligibleChannels,
      economics_evidence_status: baseline?.evidence_status || 'MISSING',
      economics_is_audited: baseline?.evidence_status === 'AUDITED',
      research_only: true,
      commercial_release_change: false,
      price_change: false,
      provider_assignment_change: false
    });
  }

  return { mode: 'PLAN_ONLY', candidates, already_queued: alreadyQueued, exceptions, writes_performed: 0 };
}
