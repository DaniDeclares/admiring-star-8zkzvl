import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const script = resolve('scripts/checkProductionMigrationLedger.mjs');
function run(ledger, configure = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'dani-migration-preflight-'));
  try {
    mkdirSync(join(root, 'supabase/migrations'), { recursive: true });
    writeFileSync(join(root, 'supabase/migrations/20261007223000_guard_sales_touch_evidence.sql'), '-- fixture');
    writeFileSync(join(root, 'supabase/migrations/20261008180000_extend_buyer_evidence_exact_inbound_source.sql'), '-- fixture');
    configure(root);
    const input = join(root, 'ledger.json');
    writeFileSync(input, JSON.stringify(ledger));
    return spawnSync(process.execPath, [script, input], { cwd: root, encoding: 'utf8' });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('matching migration versions pass without writes', () => {
  const result = run({ migrations: [
    { version: '20261007223000', name: 'guard_sales_touch_evidence' },
    { version: '20261008180000', name: 'extend_buyer_evidence_exact_inbound_source' }
  ] });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"versionDrift":0/);
});
test('Production version aliases fail closed', () => {
  const result = run({ migrations: [
    { version: '20261009003359', name: 'guard_sales_touch_evidence' },
    { version: '20261009003404', name: 'extend_buyer_evidence_exact_inbound_source' }
  ] });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VERSION_DRIFT/);
  assert.match(result.stdout, /"versionDrift":2/);
});
test('malformed ledger fails closed', () => {
  const result = run({ migrations: [{ version: 'not-a-version', name: 'guard_sales_touch_evidence' }] });
  assert.notEqual(result.status, 0);
});

test('same version assigned to a different migration name fails closed', () => {
  const result = run({ migrations: [
    { version: '20261007223000', name: 'another_migration' }
  ] });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VERSION_COLLISION/);
});
test('duplicate applied ledger rows fail closed', () => {
  const result = run({ migrations: [
    { version: '20261007223000', name: 'guard_sales_touch_evidence' },
    { version: '20261007223000', name: 'guard_sales_touch_evidence' }
  ] });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Duplicate migration ledger entry/);
});
test('different names sharing a ledger version fail closed', () => {
  const result = run({ migrations: [
    { version: '20261007223000', name: 'guard_sales_touch_evidence' },
    { version: '20261007223000', name: 'other_migration' }
  ] });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /multiple names/);
});

const projectId = 'ajxezpczaemunlcmqlgl';
const localFile = '20261007223000_guard_sales_touch_evidence.sql';
const recordedFile = '20261009003359_guard_sales_touch_evidence.sql';
const sql = '-- actual recorded fixture\nselect 1;';
const digest = s => createHash('sha256').update(s).digest('hex');
const record = {version: '20261009003359', name: 'guard_sales_touch_evidence', statement_sha256: digest(sql)};
const mapping = {localFile, kind: 'VERSION_DRIFT', localSha256: digest('-- fixture'),
  appliedVersion: record.version, appliedName: record.name, appliedStatementSha256: record.statement_sha256,
  evidenceClass:'RECORDED_VERSION_FILE_EXACT', recordedSource:'supabase/production-ledger/'+recordedFile,
  recordedSourceSha256:digest(sql), recordedSourceMatch:'LF'};
function approved(root, entries = [mapping], archivedSQL = sql, changedLocal = null) {
  mkdirSync(join(root,'supabase/production-ledger'),{recursive:true});
  writeFileSync(join(root,'supabase/production-ledger',recordedFile),archivedSQL);
  writeFileSync(join(root,'supabase/production-ledger/reviewed-history.json'),JSON.stringify({schemaVersion:1,projectId,entries}));
  if(changedLocal!==null)writeFileSync(join(root,'supabase/migrations',localFile),changedLocal);
}
const input = (rows = [record]) => ({projectId,migrations:rows});
test('exact reviewed history plus archived recorded source passes', () => {
  const result=run(input(),root=>approved(root));
  assert.equal(result.status,0,result.stderr); assert.match(result.stdout,/"reviewedHistory":1/);
});
test('reviewed alias with no archived version file requires exact pinned local and applied fingerprint', () => {
  const {recordedSource,recordedSourceSha256,recordedSourceMatch,...entry}=mapping;
  const result=run(input(),root=>approved(root,[{...entry,evidenceClass:'BODY_LEXICAL_MATCH'}]));
  assert.equal(result.status,0,result.stderr);
});
test('unapproved project identity fails closed', () => {
  const result=run({migrations:[record]},root=>approved(root));
  assert.notEqual(result.status,0); assert.match(result.stderr,/project identity/);
});
test('changed applied SQL fingerprint fails closed', () => {
  const result=run(input([{...record,statement_sha256:digest('changed')}]),root=>approved(root));
  assert.equal(result.status,1); assert.match(result.stderr,/fingerprint missing, changed or ambiguous/);
});
test('missing applied SQL fingerprint fails closed', () => {
  const {statement_sha256,...without}=record;
  const result=run(input([without]),root=>approved(root));
  assert.equal(result.status,1); assert.match(result.stderr,/fingerprint missing/);
});
test('changed recorded-version source fails closed', () => {
  const result=run(input(),root=>approved(root,[mapping],'select 2;'));
  assert.notEqual(result.status,0); assert.match(result.stderr,/Recorded source fingerprint/);
});
test('changed local source fails closed', () => {
  const result=run(input(),root=>approved(root,[mapping],sql,'-- modified'));
  assert.notEqual(result.status,0); assert.match(result.stderr,/local source fingerprint changed/);
});
test('ambiguous manifest fails closed', () => {
  const result=run(input(),root=>approved(root,[mapping,mapping]));
  assert.notEqual(result.status,0); assert.match(result.stderr,/Ambiguous reviewed history/);
});
test('new same-name ledger version fails despite existing reviewed alias', () => {
  const result=run(input([record,{...record,version:'20261219000000'}]),root=>approved(root));
  assert.equal(result.status,1); assert.match(result.stderr,/ambiguous/);
});
test('stale review is not a standing grant', () => {
  const result=run(input([{...record,version:'20261007223000'}]),root=>approved(root));
  assert.equal(result.status,1); assert.match(result.stderr,/REVIEWED_HISTORY_NOT_VERIFIED/);
});
test('new same-name alias cannot hide behind exact local version', () => {
  const result=run({migrations:[record,{...record,version:'20261007223000'}]});
  assert.equal(result.status,1); assert.match(result.stderr,/VERSION_DRIFT/);
});
test('reviewed same-version name collision requires exact mapping and fingerprint', () => {
  const collision={...record,version:'20261007223000',name:'guard_sales_touch_evidence_legacy'};
  const collisionFile=collision.version+'_'+collision.name+'.sql';
  const entry={...mapping,kind:'VERSION_COLLISION',appliedVersion:collision.version,appliedName:collision.name,recordedSource:'supabase/production-ledger/'+collisionFile};
  const result=run(input([collision]),root=>{approved(root,[entry]);writeFileSync(join(root,'supabase/production-ledger',collisionFile),sql);});
  assert.equal(result.status,0,result.stderr);
});
test('reject new unreviewed collision beside reviewed history', () => {
  const result=run(input([record,{version:'20261008180000',name:'unknown_migration'}]),root=>approved(root));
  assert.equal(result.status,1);assert.match(result.stderr,/VERSION_COLLISION/);
});

test('reviewed outer whitespace match still pins complete archive source', () => {
  const padded='\n'+sql+'\n';
  const entry={...mapping,recordedSourceSha256:digest(padded),recordedSourceMatch:'LF_TRIM'};
  assert.equal(run(input(),root=>approved(root,[entry],padded)).status,0);
  const altered=run(input(),root=>approved(root,[entry],padded+'\n'));
  assert.notEqual(altered.status,0);assert.match(altered.stderr,/Recorded source fingerprint/);
});

test('exact same-version prefix alias may cite the pinned local file only', () => {
  const prefixed={version:'20261007223000',name:'20261007223000_guard_sales_touch_evidence',statement_sha256:digest('-- fixture')};
  const entry={...mapping,kind:'VERSION_COLLISION',appliedVersion:prefixed.version,appliedName:prefixed.name,
    appliedStatementSha256:prefixed.statement_sha256,recordedSource:'supabase/migrations/'+localFile,recordedSourceSha256:digest('-- fixture')};
  assert.equal(run(input([prefixed]),root=>approved(root,[entry])).status,0);
  const invalid={...entry,appliedName:'unrelated'};
  const result=run(input([{...prefixed,name:'unrelated'}]),root=>approved(root,[invalid]));
  assert.notEqual(result.status,0);assert.match(result.stderr,/Recorded source fingerprint/);
});
