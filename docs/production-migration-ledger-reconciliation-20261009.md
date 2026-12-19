# Production migration ledger reconciliation — 2026-10-09

Read-only evidence from the Production Supabase project `ajxezpczaemunlcmqlgl`. Supabase MCP apply_migration generated versions different from the repository SQL filenames. **Do not replay the migrations or rewrite Supabase migration history blindly.**

| Repository migration version | Name | Production recorded version |
| --- | --- | --- |
| 20261007223000 | guard_sales_touch_evidence | 20261009003359 |
| 20261008180000 | extend_buyer_evidence_exact_inbound_source | 20261009003404 |
| 20261008194500 | tighten_buyer_stated_attribution | 20261009003407 |
| 20261008200500 | require_verified_source_for_stated | 20261009003410 |
| 20261008193000 | commercial_readiness_diagnostic_v1 | 20261009003550 |

Provider-security migration versions `20261007153250` and `20261007153336` were already applied to Production; preserve these records and do not replay.

## Safe automation
Run `node scripts/checkProductionMigrationLedger.mjs production-migration-ledger.json` before any migration rollout, using a freshly exported read-only migration list. Nonzero exit means stop and reconcile manually; it **never** applies migrations, alters history, contacts customers, or grants database access.

This is a preflight guard, not an automatic migration executor. Existing deploy and database authorities remain unchanged. A future CI integration must obtain the current ledger securely, avoid exposing credentials, compare migration SQL fingerprints (not just names), and fail closed on mismatches before enabling automatic rollout.

## Reviewed historical lineage (2026-12-19, DD-PROD-RECOVERY-746)

The existing repository's `supabase/production-ledger` contains recorded-version SQL. The reviewed-history manifest pins a **specific** local source filename and normalized-LF SHA-256, exact applied version/name, and the SHA-256 of the stored statement array joined by LF. Recorded-version files, when cited as exact evidence, must also match the applied fingerprint. Other entries explicitly record reviewed SQL/lexical evidence; their pinned differing fingerprints are not assertions of semantic equivalence. The manifest is limited to the 60 historical conflicts reviewed in this receipt, not permission to replay old migrations, rewrite history, or waive new conflicts. A new/stale/altered/ambiguous mapping, missing fingerprint or mismatched project fails closed. Review any proposed manifest changes independently in a PR.

For a live check, export the fresh read-only Production ledger with the project identity and statement fingerprints. The following SQL computes a single JSON object and never returns raw SQL bodies:

```sql
select json_build_object(
  'projectId', 'ajxezpczaemunlcmqlgl',
  'migrations', json_agg(json_build_object(
    'version', version,
    'name', name,
    'statement_sha256', encode(sha256(convert_to(array_to_string(statements, E'\\n'), 'UTF8')), 'hex')
  ) order by version)
) as ledger
from supabase_migrations.schema_migrations;
```

Run only against the independently verified Production project. Save the JSON object (not the enclosing API response) as a protected local evidence file; do not commit the full live ledger export. A name-only export is insufficient when reviewed history is present. Run the same existing guard against the fingerprinted file, verify exit 0, and retain the receipt. The guard additionally validates exact archived or recorded-version source files when cited. CI tests use synthetic ledgers and must not access Production credentials. A green guard does not certify quota/write access, migration application, deployment, external delivery, or future authority.
