const ACTIVE_STATES = new Set(['QUEUED','WORKER_CLAIMED','RUNNING','EVIDENCE_COLLECTED','EVALUATING','RETRY','BLOCKED']);
const HISTORY_STATES = new Set(['VERIFIED_COMPLETE','FAILED','CANCELLED']);

function newestByAssignment(rows = [], timeField = 'created_at') {
  const map = new Map();
  for (const row of rows) {
    const key = row.assignment_id;
    if (!key) continue;
    const prior = map.get(key);
    if (!prior || String(row[timeField] || '') > String(prior[timeField] || '')) map.set(key, row);
  }
  return map;
}

function executionLocation(execution = {}) {
  const node = String(execution.execution_node || '').toUpperCase();
  if (node.includes('LOCAL')) return 'LOCAL';
  if (node.includes('CLOUD') || node.includes('CONNECTOR')) return 'CLOUD';
  if (node.includes('HYBRID')) return 'HYBRID';
  return node ? 'EXTERNAL_SYSTEM' : 'UNKNOWN';
}

function evidenceSummary(attempt) {
  if (!attempt) return [];
  const out = [];
  const artifacts = Array.isArray(attempt.artifacts) ? attempt.artifacts : [];
  const receipts = Array.isArray(attempt.external_receipts) ? attempt.external_receipts : [];
  if (artifacts.length) out.push(`${artifacts.length} artifact${artifacts.length === 1 ? '' : 's'} recorded`);
  if (receipts.length) out.push(`${receipts.length} owning-system receipt${receipts.length === 1 ? '' : 's'} recorded`);
  const side = attempt.side_effects || {};
  if (side.external_contact === false) out.push('0 external contacts');
  if (side.money_moved === false) out.push('0 money movement');
  if (side.production_mutation === false) out.push('0 Production mutations');
  return out;
}

export function normalizeGovernedAssignments({ assignments = [], attempts = [], evaluations = [] } = {}) {
  const latestAttempt = newestByAssignment(attempts, 'created_at');
  const latestEvaluation = newestByAssignment(evaluations, 'evaluated_at');

  const normalized = assignments.map(row => {
    const attempt = latestAttempt.get(row.id) || null;
    const evaluation = latestEvaluation.get(row.id) || null;
    const execution = row.execution || {};
    const authority = row.authority || {};
    const business = row.business_outcome || {};
    const nextAction = evaluation?.required_next_action || row.state_reason || null;
    return {
      id: row.id,
      assignmentKey: row.assignment_key,
      title: row.work_key || row.assignment_key,
      canonicalState: row.canonical_state,
      businessOutcome: business.status || null,
      intent: row.intent,
      successCriteria: Array.isArray(row.success_criteria) ? row.success_criteria : [],
      worker: {
        id: execution.worker_id || attempt?.worker_id || null,
        name: execution.worker_name || execution.worker_id || attempt?.worker_id || 'Unassigned'
      },
      execution: {
        location: executionLocation(execution),
        node: execution.execution_node || attempt?.execution_node || null,
        mode: execution.execution_mode || attempt?.execution_mode || null,
        targetEnvironment: execution.target_environment || null,
        path: execution.authoritative_target_path || attempt?.target?.path || null,
        repository: execution.repository || attempt?.target?.repository || null,
        branch: execution.branch || attempt?.target?.branch || null,
        expectedSourceSha: execution.expected_source_sha || null,
        sourceShaBefore: attempt?.target?.source_sha_before || null,
        sourceShaAfter: attempt?.target?.source_sha_after || null
      },
      authority: {
        class: authority.authority_class || null,
        externalMutationAllowed: !(authority.prohibited_actions || []).includes?.('external_contact')
      },
      timing: {
        createdAt: row.created_at,
        startedAt: attempt?.started_at || null,
        verifiedAt: row.verified_at || null
      },
      evaluation: evaluation ? {
        decision: evaluation.decision,
        checks: evaluation.checks || {},
        evaluatorVersion: evaluation.evaluator_version || row.evaluator_version || null,
        failureCode: evaluation.failure_code || null,
        failureReason: evaluation.failure_reason || null
      } : null,
      evidenceSummary: evidenceSummary(attempt),
      evidenceRefs: Array.isArray(attempt?.external_receipts) ? attempt.external_receipts : [],
      artifacts: Array.isArray(attempt?.artifacts) ? attempt.artifacts : [],
      sideEffects: attempt?.side_effects || {},
      nextAction
    };
  });

  const needsMe = normalized.filter(x => x.canonicalState === 'ESCALATED');
  const active = normalized.filter(x => ACTIVE_STATES.has(x.canonicalState));
  const history = normalized.filter(x => HISTORY_STATES.has(x.canonicalState));
  return {
    assignmentSummary: {
      needsMe: needsMe.length,
      active: active.length,
      verified: history.filter(x => x.canonicalState === 'VERIFIED_COMPLETE').length,
      failed: history.filter(x => x.canonicalState === 'FAILED').length
    },
    assignments: { needsMe, active, history }
  };
}
