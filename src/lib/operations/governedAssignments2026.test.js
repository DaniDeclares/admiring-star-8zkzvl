import { normalizeGovernedAssignments } from './governedAssignments2026.js';

describe('normalizeGovernedAssignments', () => {
  const base = {
    id: 'a1', assignment_key: 'A1', work_key: 'Test assignment',
    canonical_state: 'VERIFIED_COMPLETE', intent: 'Prove it',
    success_criteria: ['proof'], authority: { authority_class: 'OWNER_APPROVED', prohibited_actions: ['external_contact'] },
    execution: { worker_id: 'w1', execution_node: 'DANI-LOCAL-NODE-01', execution_mode: 'TEST_ISOLATED' },
    business_outcome: { status: 'NO_REPLY_YET' }, created_at: '2026-12-04T00:00:00Z', verified_at: '2026-12-04T00:02:00Z'
  };

  test('separates verified execution from business outcome', () => {
    const result = normalizeGovernedAssignments({
      assignments: [base],
      attempts: [{ assignment_id:'a1', worker_id:'w1', execution_node:'DANI-LOCAL-NODE-01', execution_mode:'TEST_ISOLATED', created_at:'2026-12-04T00:01:00Z', side_effects:{external_contact:false,money_moved:false,production_mutation:false}, artifacts:[], external_receipts:[] }],
      evaluations: [{ assignment_id:'a1', decision:'VERIFIED_COMPLETE', checks:{integrity:'PASS'}, evaluator_version:'evaluator-v1', evaluated_at:'2026-12-04T00:02:00Z' }]
    });
    expect(result.assignmentSummary.verified).toBe(1);
    expect(result.assignments.history[0].businessOutcome).toBe('NO_REPLY_YET');
    expect(result.assignments.history[0].execution.location).toBe('LOCAL');
  });

  test('does not treat active work as verified history', () => {
    const result = normalizeGovernedAssignments({ assignments: [{...base, canonical_state:'RUNNING'}] });
    expect(result.assignmentSummary.active).toBe(1);
    expect(result.assignmentSummary.verified).toBe(0);
  });

  test('routes escalations to needsMe', () => {
    const result = normalizeGovernedAssignments({ assignments: [{...base, canonical_state:'ESCALATED'}] });
    expect(result.assignmentSummary.needsMe).toBe(1);
  });
});
