const crypto = require('node:crypto');

const fail = (code, outcome = 'REJECTED', metadata = {}) => Object.assign(new Error(code), { code, outcome, ...metadata });
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const emailFingerprint = body => crypto.createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex');

function prepare(item, env, renderEmail) {
  const payload = item.payload || {};
  if (item.channel === 'INTERNAL') return null; // Existing internal handler has no external side effect.
  if (item.channel === 'EMAIL') {
    if (!env.RESEND_API_KEY) throw fail('RESEND_NOT_CONFIGURED', 'CONFIGURATION_BLOCKED');
    const configured = env.RESEND_FROM_EMAIL || env.NOTIFICATION_FROM_EMAIL;
    const body = item.frozen_request || {
      from: configured && !configured.endsWith('@resend.dev') ? configured : 'notifications@danideclares.com',
      to: payload.to, subject: payload.subject || 'Dani Declares Update',
      html: payload.html || renderEmail({ template: payload.template, data: payload.templateData, fallbackText: payload.text || '' }),
    };
    const recipients = Array.isArray(body.to) ? body.to : [body.to];
    if (!recipients.length || recipients.some(to => typeof to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
      || typeof body.html !== 'string' || !body.html || typeof body.subject !== 'string') throw fail('EMAIL_PAYLOAD_INVALID');
    if (item.request_fingerprint && item.request_fingerprint !== emailFingerprint(body)) throw fail('FROZEN_REQUEST_MISMATCH');
    return body;
  }
  if (item.channel === 'SMS') {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_API_KEY_SID || !env.TWILIO_API_KEY_SECRET
      || !(env.TWILIO_FROM_NUMBER || env.TWILIO_PHONE_NUMBER)) throw fail('TWILIO_NOT_CONFIGURED', 'CONFIGURATION_BLOCKED');
    if (typeof payload.to !== 'string' || !/^\+[1-9]\d{7,14}$/.test(payload.to)) throw fail('SMS_PAYLOAD_INVALID');
    return new URLSearchParams({ To: payload.to, From: env.TWILIO_FROM_NUMBER || env.TWILIO_PHONE_NUMBER,
      Body: payload.text || payload.message || 'Dani Declares update.' });
  }
  throw fail('UNSUPPORTED_OUTBOX_CHANNEL');
}

async function dispatch(item, body, env, fetchImpl) {
  if (item.channel === 'INTERNAL') return { outcome: 'COMPLETED', emailId: null, smsId: null };
  const email = item.channel === 'EMAIL';
  const response = await fetchImpl(email ? 'https://api.resend.com/emails'
    : `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: 'POST',
    headers: email ? {
      Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
      'User-Agent': 'DANI-notification-worker',
      'Idempotency-Key': `dd-${crypto.createHash('sha256').update(item.event_key).digest('hex').slice(0, 60)}`,
    } : { Authorization: `Basic ${Buffer.from(`${env.TWILIO_API_KEY_SID}:${env.TWILIO_API_KEY_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded' },
    body: email ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    // Never retain arbitrary provider bodies, recipient details or network errors.
    const code = `${email ? 'RESEND' : 'TWILIO'}_${response.status}`;
    if (response.status === 429) {
      const rawRetryAfter = response.headers?.get?.('retry-after');
      const numericRetryAfter = Number(rawRetryAfter);
      const datedRetryAfter = rawRetryAfter && !Number.isFinite(numericRetryAfter) ? Date.parse(rawRetryAfter) : NaN;
      const requestedSeconds = Number.isFinite(numericRetryAfter) ? numericRetryAfter
        : Number.isFinite(datedRetryAfter) ? Math.ceil((datedRetryAfter - Date.now()) / 1000) : 300;
      const retryAfterSeconds = Math.min(3600, Math.max(1, Math.ceil(requestedSeconds || 300)));
      throw fail(code, 'RETRYABLE', { retryAfterSeconds });
    }
    if ([401, 403].includes(response.status)) throw fail(code, 'CREDENTIAL_REJECTED');
    const terminal = [400, 404, 422].includes(response.status);
    throw fail(code, terminal ? 'REJECTED' : 'UNCERTAIN');
  }
  const receipt = await response.json().catch(() => ({}));
  const id = email ? receipt.id : receipt.sid;
  if (typeof id !== 'string' || !id) throw fail('PROVIDER_ACCEPTANCE_UNCERTAIN', 'UNCERTAIN');
  return { outcome: 'ACCEPTED', emailId: email ? id : null, smsId: email ? null : id };
}

// Gate A deployment defaults to no delivery. Explicit timestamp keeps the entire aged backlog excluded.
function resolveDeliveryGate(env) {
  if(env.NOTIFICATION_DELIVERY_ENABLED!=='true')return {allowed:false,reason:'DELIVERY_NOT_AUTHORIZED'};
  const raw=env.NOTIFICATION_RELEASE_AFTER;
  if(!raw||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(raw)||!Number.isFinite(Date.parse(raw)))return {allowed:false,reason:'MISSING_VALID_RELEASE_CUTOFF'};
  if(Date.parse(raw)<Date.parse('2026-12-19T20:20:00Z'))return {allowed:false,reason:'HISTORICAL_BACKLOG_HELD'};
  const onlyEventId=env.NOTIFICATION_ONLY_EVENT_ID||null;
  if(!onlyEventId && env.NOTIFICATION_DELIVERY_MODE!=='LIVE')return {allowed:false,reason:'SINGLE_EVENT_AUTHORIZATION_REQUIRED'};
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (onlyEventId) {
    if (!uuid.test(onlyEventId)) return {allowed:false,reason:'INVALID_TEST_EVENT_ID'};
    if (env.NOTIFICATION_DELIVERY_MODE === 'LIVE') return {allowed:false,reason:'CONFLICTING_TEST_AND_LIVE_MODE'};
    const requestId = env.NOTIFICATION_TEST_REQUEST_ID;
    const recipient = env.NOTIFICATION_TEST_RECIPIENT;
    const expiry = env.NOTIFICATION_TEST_EXPIRES_AT;
    const expiryMs = Date.parse(expiry);
    if (!uuid.test(requestId || '') || typeof recipient !== 'string'
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return {allowed:false,reason:'MISSING_TEST_TARGET_BINDING'};
    if (!expiry || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expiry)
      || !Number.isFinite(expiryMs) || expiryMs <= Date.now() || expiryMs > Date.now() + 15 * 60 * 1000)
      return {allowed:false,reason:'INVALID_OR_EXPIRED_TEST_WINDOW'};
    return {allowed:true,releaseAfter:new Date(raw),onlyEventId,requestId,recipient,expiresAt:new Date(expiry)};
  }
  return {allowed:true,releaseAfter:new Date(raw),onlyEventId};
}
async function processNotificationOutbox({ db, env = process.env, fetchImpl = globalThis.fetch, renderEmail, releaseAfter, onlyEventId=null }) {
  if(!(releaseAfter instanceof Date)||!Number.isFinite(releaseAfter.valueOf()))throw fail('MISSING_RELEASE_CUTOFF','CONFIGURATION_BLOCKED');
  // An isolated acceptance is bound to an exact event, request, recipient, and short
  // window. Re-check authorization inside the existing worker before claiming any row.
  if (env.NOTIFICATION_ONLY_EVENT_ID && !onlyEventId)
    throw fail('SINGLE_EVENT_TEST_NOT_AUTHORIZED','CONFIGURATION_BLOCKED');
  const testGate = onlyEventId ? resolveDeliveryGate(env) : null;
  if (onlyEventId && (!testGate.allowed || testGate.onlyEventId !== onlyEventId
    || testGate.releaseAfter.valueOf() !== releaseAfter.valueOf()))
    throw fail('SINGLE_EVENT_TEST_NOT_AUTHORIZED','CONFIGURATION_BLOCKED');
  const requestId = testGate?.requestId || null;
  const recipient = testGate?.recipient || null;
  const expiresAt = testGate?.expiresAt || null;
  const maxRetries = testGate ? 1 : Number(env.NOTIFICATION_MAX_RETRIES || 5);
  const batchSize = testGate ? 1 : Math.min(100, Math.max(1, Number(env.NOTIFICATION_BATCH_SIZE || 20)));
  const items = await db.$queryRaw`
    with eligible as (
      select id, status as previous_status, claimed_at as previous_claimed_at
      from public.dd_event_outbox
      where created_at >= ${releaseAfter}::timestamptz
        and (${onlyEventId}::uuid is null or (
          id = ${onlyEventId}::uuid and aggregate_id = ${requestId}::uuid
          and aggregate_type = 'SERVICE_REQUEST' and event_type = 'CUSTOMER_REQUEST_RECEIVED'
          and channel = 'EMAIL' and payload->>'template' = 'customer-request-received'
          and jsonb_typeof(payload->'to') = 'string' and payload->>'to' = ${recipient}
          and status = 'PENDING' and attempts = 0 and delivery_outcome is null
          and first_attempt_at is null and sms_attempt_started_at is null
          and provider_email_id is null and provider_sms_id is null and frozen_request is null
          and request_fingerprint is null and now() < ${expiresAt}::timestamptz
        ))
        and ((status in ('PENDING','FAILED') and available_at <= now() and attempts < ${maxRetries}
          and (delivery_outcome is null or delivery_outcome = 'RETRYABLE'))
        or (status = 'PROCESSING' and claimed_at is not null and claimed_at < now() - interval '10 minutes'))
      order by created_at limit ${batchSize} for update skip locked
    )
    update public.dd_event_outbox o
    set status = 'PROCESSING', attempts = o.attempts + 1,
      claim_token = gen_random_uuid(), claimed_at = now(), updated_at = now()
    from eligible where o.id = eligible.id
    returning o.*, eligible.previous_status, eligible.previous_claimed_at
  `;
  const results = [];
  for (const item of items) {
    const transition = async query => {
      const rows = await query();
      if (rows.length !== 1) throw fail('CLAIM_LOST', 'CLAIM_LOST');
    };
    let intentSaved = false;
    try {
      // Evidence belongs to its transport. An email receipt cannot complete SMS.
      const accepted = item.channel === 'EMAIL' ? item.provider_email_id : item.channel === 'SMS' ? item.provider_sms_id : null;
      if (accepted) {
        await transition(() => db.$queryRaw`
          update public.dd_event_outbox set status='PROCESSED', delivery_outcome='ACCEPTED',
            processed_at=now(), updated_at=now(), last_error=null
          where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING' returning id
        `);
        results.push({ eventKey:item.event_key, status:'RECONCILED' });
        continue;
      }
      const priorIntent = item.channel === 'EMAIL' ? item.first_attempt_at : item.channel === 'SMS' ? item.sms_attempt_started_at : null;
      const legacyAmbiguous = item.channel !== 'INTERNAL' && !priorIntent &&
        ((item.previous_status === 'PROCESSING' && !item.previous_claimed_at)
        || (item.previous_status === 'FAILED' && !item.delivery_outcome && item.attempts > 1));
      if (priorIntent || legacyAmbiguous) throw fail('RECONCILIATION_REQUIRED', 'UNCERTAIN');
      // Configuration and payload validation precede the durable dispatch intent.
      const body = prepare(item, env, renderEmail);
      if (testGate && (Date.now() >= expiresAt.valueOf() || item.id !== onlyEventId
        || item.aggregate_id !== requestId || item.channel !== 'EMAIL'
        || item.event_type !== 'CUSTOMER_REQUEST_RECEIVED' || item.aggregate_type !== 'SERVICE_REQUEST'
        || item.payload?.template !== 'customer-request-received' || item.payload?.to !== recipient
        || item.attempts !== 1 || body?.to !== recipient || body?.cc || body?.bcc))
        throw fail('SINGLE_EVENT_TEST_TARGET_MISMATCH','REJECTED');
      if (item.channel === 'EMAIL') {
        await transition(() => db.$queryRaw`
          update public.dd_event_outbox set notification_identity=coalesce(notification_identity,event_key),
            frozen_request=coalesce(frozen_request,${JSON.stringify(body)}::jsonb),
            request_fingerprint=coalesce(request_fingerprint,${emailFingerprint(body)}),
            first_attempt_at=now(), updated_at=now()
          where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING'
            and first_attempt_at is null and (delivery_outcome is null or delivery_outcome='RETRYABLE') returning id
        `);
        intentSaved = true;
      } else if (item.channel === 'SMS') {
        await transition(() => db.$queryRaw`
          update public.dd_event_outbox set sms_attempt_started_at=now(), updated_at=now()
          where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING'
            and sms_attempt_started_at is null and (delivery_outcome is null or delivery_outcome='RETRYABLE') returning id
        `);
        intentSaved = true;
      }
      if (testGate && Date.now() >= expiresAt.valueOf())
        throw fail('SINGLE_EVENT_TEST_WINDOW_EXPIRED','REJECTED');
      const receipt = await dispatch(item, body, env, fetchImpl);
      await transition(() => db.$queryRaw`
        update public.dd_event_outbox set provider_email_id=${receipt.emailId}, provider_sms_id=${receipt.smsId},
          delivery_outcome=${receipt.outcome}, status='PROCESSED', processed_at=now(), last_error=null, updated_at=now()
        where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING' returning id
      `);
      results.push({ eventKey:item.event_key, status:'PROCESSED' });
    } catch (error) {
      if (error.outcome === 'CLAIM_LOST') {
        results.push({ eventKey:item.event_key, status:'CLAIM_LOST' });
        continue;
      }
      const originalOutcome = error.outcome || (intentSaved ? 'UNCERTAIN' : 'RETRYABLE');
      // A controlled acceptance is consume-on-claim, even after a definite provider
      // rejection or missing configuration. Never make its failed row eligible for
      // normal retry/recovery; preserve uncertain delivery evidence as UNCERTAIN.
      const outcome = testGate && originalOutcome !== 'UNCERTAIN' ? 'REJECTED' : originalOutcome;
      const code = error.code && error.outcome ? error.code : 'OUTBOX_OPERATION_FAILED';
      try {
        const explicitRateLimit = outcome === 'RETRYABLE' && /_(429)$/.test(code);
        if (explicitRateLimit) {
          const retryAfterSeconds = Math.min(3600, Math.max(1, Number(error.retryAfterSeconds) || 300));
          if (item.channel === 'EMAIL') {
            await transition(() => db.$queryRaw`
              update public.dd_event_outbox set status='FAILED', delivery_outcome='RETRYABLE', last_error=${code},
                first_attempt_at=null, available_at=now() + (${retryAfterSeconds} * interval '1 second'), updated_at=now()
              where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING' returning id
            `);
          } else if (item.channel === 'SMS') {
            await transition(() => db.$queryRaw`
              update public.dd_event_outbox set status='FAILED', delivery_outcome='RETRYABLE', last_error=${code},
                sms_attempt_started_at=null, available_at=now() + (${retryAfterSeconds} * interval '1 second'), updated_at=now()
              where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING' returning id
            `);
          } else {
            throw fail('RATE_LIMIT_CHANNEL_INVALID');
          }
        } else {
          await transition(() => db.$queryRaw`
            update public.dd_event_outbox set status='FAILED', delivery_outcome=${outcome}, last_error=${code},
              available_at=now() + interval '5 minutes', updated_at=now()
            where id=${item.id}::uuid and claim_token=${item.claim_token}::uuid and status='PROCESSING' returning id
          `);
        }
        results.push({ eventKey:item.event_key, status:'FAILED', outcome });
      } catch (persistError) {
        if (persistError.outcome !== 'CLAIM_LOST') throw persistError;
        results.push({ eventKey:item.event_key, status:'CLAIM_LOST' });
      }
    }
  }
  return { results, maxRetries };
}

// Explicit, per-record recovery only. Never resets attempt history, provider receipts,
// fingerprints or the provider error code. The operator must first correct and validate
// the worker configuration. This function never calls a provider.
async function resumeConfigurationBlocked({ db, id, env = process.env, renderEmail }) {
  const [item] = await db.$queryRaw`select * from public.dd_event_outbox where id=${id}::uuid`;
  const configurationBlocked = item?.status === 'FAILED' && item.delivery_outcome === 'CONFIGURATION_BLOCKED';
  const credentialRejected = item?.status === 'FAILED' && item.delivery_outcome === 'CREDENTIAL_REJECTED';
  if (!configurationBlocked && !credentialRejected) throw fail('NOT_RECOVERABLE_CONFIGURATION_FAILURE');
  prepare(item, env, renderEmail);
  const maxRetries = Number(env.NOTIFICATION_MAX_RETRIES || 5);
  let rows;
  if (configurationBlocked) {
    rows = await db.$queryRaw`
      update public.dd_event_outbox set status='PENDING', delivery_outcome='RETRYABLE', available_at=now(), updated_at=now()
      where id=${id}::uuid and status='FAILED' and delivery_outcome='CONFIGURATION_BLOCKED'
        and first_attempt_at is null and sms_attempt_started_at is null
        and provider_email_id is null and provider_sms_id is null
        and attempts < ${maxRetries} returning id
    `;
  } else if (item.channel === 'EMAIL') {
    rows = await db.$queryRaw`
      update public.dd_event_outbox set status='PENDING', delivery_outcome='RETRYABLE',
        first_attempt_at=null, available_at=now(), updated_at=now()
      where id=${id}::uuid and status='FAILED' and delivery_outcome='CREDENTIAL_REJECTED'
        and first_attempt_at is not null and sms_attempt_started_at is null
        and provider_email_id is null and provider_sms_id is null
        and attempts < ${maxRetries} returning id
    `;
  } else if (item.channel === 'SMS') {
    rows = await db.$queryRaw`
      update public.dd_event_outbox set status='PENDING', delivery_outcome='RETRYABLE',
        sms_attempt_started_at=null, available_at=now(), updated_at=now()
      where id=${id}::uuid and status='FAILED' and delivery_outcome='CREDENTIAL_REJECTED'
        and sms_attempt_started_at is not null and first_attempt_at is null
        and provider_email_id is null and provider_sms_id is null
        and attempts < ${maxRetries} returning id
    `;
  } else {
    throw fail('CREDENTIAL_RECOVERY_CHANNEL_INVALID');
  }
  if (rows.length !== 1) throw fail('CONFIGURATION_RECOVERY_REFUSED');
}

exports.emailFingerprint = emailFingerprint;
exports.resolveDeliveryGate = resolveDeliveryGate;
exports.processNotificationOutbox = processNotificationOutbox;
exports.resumeConfigurationBlocked = resumeConfigurationBlocked;
