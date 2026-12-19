-- Additive uniqueness for new quote submission IDs only; legacy records remain unchanged.
-- The API also serializes identical keys within its intake transaction.
create unique index if not exists dd_service_requests_quote_submission_identity_unique
 on public.service_requests ((property_details->'quoteIntake'->>'submissionId'))
 where property_details->'quoteIntake'->>'submissionId' is not null;
