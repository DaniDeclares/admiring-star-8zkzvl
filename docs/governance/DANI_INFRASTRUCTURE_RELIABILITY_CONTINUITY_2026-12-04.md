# Infrastructure Reliability & Continuity — implementation contract (Issue #733)

Status: **SOURCE CONTRACT ONLY — NOT DEPLOYED OR OPERATIONAL**. Date: 2026-12-04. Owner: existing DANI Governor.

## Architecture and authority
- Reuse canonical `dd_scheduled_operating_work`, `dd_owner_attention_queue`, `dd_company_owner_attention_v1`, `dd_external_action_outbox`, and `dd_run_company_controller`. Do not create a second Governor, scheduler, or alert queue.
- Telemetry producer -> authenticated intake (to be designed) -> bounded observations -> existing Governor evaluator -> existing Owner Attention and governed external notification delivery -> acknowledgement -> recovery receipt.
- Cloud-side missing-heartbeat evaluator MUST run independently of the monitored desktop. A local desktop tool cannot detect its own complete power loss.
- Every capability records: source path, deployed version, latest runtime receipt, freshness, owner, environment, last success, confidence, state, and evidence link.
- State values: VERIFIED_HEALTHY, WARNING, CRITICAL, OFFLINE, UNKNOWN, MAINTENANCE. Missing or stale evidence always yields UNKNOWN/OFFLINE, **never green**.
- Health and notification status are separate. An incident can exist even when the notification delivery channel fails.

## P0 owner Windows desktop
Affected device: `DESKTOP-EE3UG7C`. Power outage reported. Do not infer that this outage caused earlier freezes.
1. Before restarting or intensive testing: review backup coverage and avoid writes if failing storage is suspected.
2. Collect the first read-only diagnostic snapshot using `scripts/diagnostics/windows/collect-readonly-health.ps1` on a powered, authorized workstation, after verifying compatibility. Script must not upload results automatically.
3. Examine storage health, disk latency, event-log storage errors, memory pressure, CPU saturation, recent unexpected shutdowns, and startup/application failures. Treat SMART `Healthy` as inconclusive, not proof a drive is good.
4. Escalate possible disk failure for backup/data preservation BEFORE repair. No `chkdsk /f`, storage stress tests, service termination, updates, `sfc /scannow`, `DISM /RestoreHealth`, cleaning, or restart without specific authority.

## Operating thresholds (provisional; require baseline and tuning)
| Signal | Provisional detection |
|---|---|
| CPU | >90% 10 minutes |
| RAM | >90% 10 minutes |
| Free disk | <15% (and absolute free-space floor for small volumes) |
| Disk | Sustained high active time **with** latency, retry, or event evidence; not utilization alone |
| Storage errors | New disk/controller critical errors: urgent manual review |
| Heartbeat | Missing 15 minutes during expected operation; classify OFFLINE, cause UNKNOWN |
| Scheduled work | Missed expected completion or expired lease, deduplicated by work key |
| Notifications | Failed delivery, unacknowledged high-severity alert, or stale last-known success |
| Backups | Missed expected backup, missing restore evidence |

## Data security, privacy and cost
- Collect aggregate OS counters and bounded event metadata only, not filenames from personal directories, document contents, browsing history, cookies, raw network traffic, secrets, or unrestricted event messages.
- Local snapshots remain local unless explicitly approved; cloud ingestion requires least-privilege per-device credential, rotation, replay protection, rate limits, and retention limits.
- Design for low resource use; collection should never materially slow the struggling computer.
- Redact identifiers and avoid recording private email addresses, phone numbers, customer names or local home location.
- Bounded event retention, alert deduplication, notification budget controls, and fail-closed authorization.

## Delivery phases and real acceptance tests
**A. Inventory**: evidence matrix for workstation, backups, Vercel, Supabase, GitHub, Sentry, PostHog, queues, notifications and owner alerts. Reconcile with open PRs and deployed behavior.
**B. Device**: read-only collector reviewed on one Windows device, safe scheduling only after owner approval; local-only evidence first.
**C. Cloud**: independently scheduled heartbeat evaluator using existing governed infrastructure; tests cover planned shutdown, outage, stale heartbeat, reconnect and false positives.
**D. Alerts**: one genuine test event persists in existing Owner Attention and sends a verified delivery to an explicitly approved, reachable mobile endpoint. Prove acknowledgement and fallback path.
**E. Recovery**: enumerate exact restore sources and run a non-destructive restore to a separate location with hash/contents validation.
**F. Governance**: test in isolated Tester/Preview; verify exact-head CI, runtime and rollback receipts; merge and Production deploy only after required approvals.

## Current evidence and blockers
Repository files verified:
- `docs/governance/DANI_INCIDENT_DEFENSE_RECOVERY_V1.md`
- `docs/governance/DANI_OWNER_ATTENTION_HANDOFF_PROOF_2026-10-04.md` (historical bounded proof only)
- `supabase/migrations/20260930123000_brain_health_wait_classification.sql`
- `supabase/migrations/20260921173855_create_integration_operating_registry.sql` (Sentry/Checkly listed INVENTORY_ONLY)
- `supabase/migrations/20260925124503_code_owned_operating_schedule_handoff.sql`
- `supabase/migrations/20260922233100_external_action_outbox.sql`

Not verified: installed Windows agent, local diagnostic result, independent heartbeat operation, backup restores, live mobile alerts, current Production supervision. Source code existence cannot satisfy any of these.

## Release restrictions
This issue/branch adds safe diagnostic tooling and design requirements only. **No secret creation, deployment, background monitoring, device execution, database migration, Production edits, or operational-green claim is authorized by these documents.**
