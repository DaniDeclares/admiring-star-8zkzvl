import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  isProviderAssignmentValid,
  isProviderFieldEventAllowed,
  isProviderTaskMutationAllowed,
} from '../src/lib/operations/providerExecutionAuthorization2026.js';

const api = readFileSync(new URL('../api-handlers/portal-operations.js', import.meta.url), 'utf8');
const offerSql = readFileSync(new URL('../supabase/migrations/20260828011242_fulfillment_provider_activation_and_offer_flow.sql', import.meta.url), 'utf8');
const providerOfferSql = readFileSync(new URL('../supabase/migrations/20260923134621_add_provider_safe_offer_response_boundary.sql', import.meta.url), 'utf8');

test('provider assignment authorization is tied to the exact job, provider, and accepted state', () => {
  const accepted = { id: 'a1', job_id: 'j1', provider_id: 'p1', assignment_status: 'ACCEPTED' };
  assert.equal(isProviderAssignmentValid(accepted, { jobId: 'j1', providerId: 'p1' }), true);
  assert.equal(isProviderAssignmentValid(accepted, { jobId: 'j2', providerId: 'p1' }), false);
  assert.equal(isProviderAssignmentValid(accepted, { jobId: 'j1', providerId: 'p2' }), false);
  assert.equal(isProviderAssignmentValid({ ...accepted, assignment_status: 'OFFERED' }, { jobId: 'j1', providerId: 'p1' }), false);
  assert.equal(isProviderAssignmentValid({ ...accepted, assignment_status: 'OFFERED' }, { jobId: 'j1', providerId: 'p1', allowedStatuses: ['OFFERED', 'ACCEPTED'] }), true);
});

test('field events cannot bypass canonical start and completion transitions', () => {
  assert.equal(isProviderFieldEventAllowed('WORK_STARTED', 'SCHEDULED'), false);
  assert.equal(isProviderFieldEventAllowed('WORK_COMPLETED', 'IN_PROGRESS'), false);
  assert.equal(isProviderFieldEventAllowed('EN_ROUTE', 'SCHEDULED'), true);
  assert.equal(isProviderFieldEventAllowed('ARRIVED', 'EN_ROUTE'), true);
  assert.equal(isProviderFieldEventAllowed('WORK_PAUSED', 'IN_PROGRESS'), true);
  assert.equal(isProviderFieldEventAllowed('WORK_PAUSED', 'SCHEDULED'), false);
  assert.equal(isProviderFieldEventAllowed('CHECKLIST_COMPLETED', 'REWORK_REQUESTED'), true);
  assert.equal(isProviderFieldEventAllowed('LOCATION_PING', 'CANCELLED'), false);
  assert.equal(isProviderFieldEventAllowed('EVIDENCE_ATTACHED', 'COMPLETED'), false);
});

test('task mutations are limited to active field execution or governed rework', () => {
  assert.equal(isProviderTaskMutationAllowed('IN_PROGRESS'), true);
  assert.equal(isProviderTaskMutationAllowed('REWORK_REQUESTED'), true);
  assert.equal(isProviderTaskMutationAllowed('SCHEDULED'), false);
  assert.equal(isProviderTaskMutationAllowed('BLOCKED'), false);
  assert.equal(isProviderTaskMutationAllowed('COMPLETED'), false);
});

test('provider execution endpoints use the authenticated and canonical authorization paths', () => {
  const start = api.split("if (action === 'start_my_job' || action === 'complete_my_job') {")[1]?.split("if (action === 'field_event') {")[0] || '';
  assert.match(start, /context\.userSupabase\.rpc\(rpc/);

  const field = api.split("if (action === 'field_event') {")[1]?.split("if (action === 'assignment_response') {")[0] || '';
  assert.match(field, /getProviderAssignmentForAction\(context\.userSupabase/);
  assert.doesNotMatch(field, /assigned_to/);
  assert.doesNotMatch(field, /update\(\{ job_status: 'in_progress' \}\)/);

  const response = api.split("if (action === 'assignment_response') {")[1]?.split("if (action === 'task_update') {")[0] || '';
  assert.match(response, /context\.userSupabase\.rpc\('dd_respond_to_my_offer'/);
  assert.doesNotMatch(response, /dd_job_assignments'\)\.update/);

  const task = api.split("if (action === 'task_update') {")[1]?.split("if (action === 'change_order_decision') {")[0] || '';
  assert.match(task, /context\.userSupabase/);
  assert.doesNotMatch(task, /assigned_to/);
  assert.match(task, /isProviderTaskMutationAllowed/);

  const evidence = api.split("if (action === 'create_evidence_upload') {")[1]?.split("if (action === 'send_message') {")[0] || '';
  assert.match(evidence, /getAcceptedProviderAssignmentForJob\(context\.userSupabase/);
  assert.doesNotMatch(evidence, /assigned_to/);
});

test('provider offer response delegates identity and expiry to the existing database authority', () => {
  assert.ok(providerOfferSql.includes('auth.uid() is null'));
  assert.ok(providerOfferSql.includes('private.dd_current_provider_id()'));
  assert.ok(offerSql.includes('a.offer_expires_at is not null and a.offer_expires_at <= now()'));
  assert.ok(api.includes("context.userSupabase.rpc('dd_respond_to_my_offer'"));
});

test('Vercel CommonJS can load the canonical provider execution gate without ERR_REQUIRE_ESM', () => {
  const require = createRequire(import.meta.url);
  const cjs = require('../src/lib/operations/providerExecutionAuthorization2026.js');
  assert.equal(cjs.isProviderAssignmentValid, isProviderAssignmentValid);
  assert.equal(cjs.isProviderFieldEventAllowed, isProviderFieldEventAllowed);
  assert.equal(cjs.isProviderTaskMutationAllowed, isProviderTaskMutationAllowed);
  assert.match(api, /from '\.\.\/src\/lib\/operations\/providerExecutionAuthorization2026\.js'/);
  assert.doesNotMatch(api, /providerExecutionAuthorization2026\.mjs/);
});
