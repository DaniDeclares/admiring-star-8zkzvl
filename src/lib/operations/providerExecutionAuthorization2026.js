const JOB_TERMINAL_STATES = new Set(['CANCELLED', 'COMPLETED', 'BLOCKED', 'PENDING_COMPLETION_REVIEW']);

const FIELD_EVENT_STATES = Object.freeze({
  ASSIGNMENT_VIEWED: new Set(['ASSIGNMENT_OFFERED', 'SCHEDULED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'REWORK_REQUESTED']),
  EN_ROUTE: new Set(['SCHEDULED', 'EN_ROUTE']),
  ARRIVED: new Set(['SCHEDULED', 'EN_ROUTE', 'ARRIVED']),
  DEPARTED: new Set(['ARRIVED', 'IN_PROGRESS']),
  WORK_PAUSED: new Set(['IN_PROGRESS']),
  WORK_RESUMED: new Set(['IN_PROGRESS']),
  CHECKLIST_STARTED: new Set(['IN_PROGRESS', 'REWORK_REQUESTED']),
  CHECKLIST_COMPLETED: new Set(['IN_PROGRESS', 'REWORK_REQUESTED']),
  EVIDENCE_ATTACHED: new Set(['IN_PROGRESS', 'REWORK_REQUESTED']),
  BLOCKED: new Set(['IN_PROGRESS', 'REWORK_REQUESTED']),
  REWORK_REQUESTED: new Set(['IN_PROGRESS', 'REWORK_REQUESTED']),
  CLOSEOUT_SUBMITTED: new Set(['IN_PROGRESS', 'REWORK_REQUESTED']),
  LOCATION_PING: new Set(['SCHEDULED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS']),
});

function isProviderAssignmentValid(assignment, { jobId, providerId, allowedStatuses = ['ACCEPTED'] } = {}) {
  if (!assignment || !jobId || !providerId) return false;
  if (String(assignment.job_id) !== String(jobId) || String(assignment.provider_id) !== String(providerId)) return false;
  return allowedStatuses.includes(String(assignment.assignment_status || '').toUpperCase());
}

function isProviderFieldEventAllowed(eventType, jobStatus) {
  const event = String(eventType || '').toUpperCase();
  const status = String(jobStatus || '').toUpperCase();
  if (event === 'WORK_STARTED' || event === 'WORK_COMPLETED' || JOB_TERMINAL_STATES.has(status)) return false;
  return Boolean(FIELD_EVENT_STATES[event]?.has(status));
}

function isProviderTaskMutationAllowed(jobStatus) {
  return ['IN_PROGRESS', 'REWORK_REQUESTED'].includes(String(jobStatus || '').toUpperCase());
}

exports.isProviderAssignmentValid = isProviderAssignmentValid;
exports.isProviderFieldEventAllowed = isProviderFieldEventAllowed;
exports.isProviderTaskMutationAllowed = isProviderTaskMutationAllowed;
