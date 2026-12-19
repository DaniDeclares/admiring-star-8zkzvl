#!/usr/bin/env node
// Read-only release preflight. Historical exceptions require reviewed source + applied SQL fingerprints.
// No network calls, DB writes, automatic repair, or bulk replay.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dir = 'supabase/migrations';
const archive = 'supabase/production-ledger';
const manifestPath = `${archive}/reviewed-history.json`;
const filename = /^(\d+)_([a-z0-9_]+)\.sql$/;
const hex = /^[a-f0-9]{64}$/;
const validVersion = /^\d+$/;
const validName = /^[a-z0-9_]+$/;
const normalizedSource = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const hash = text => createHash('sha256').update(text).digest('hex');
const sourceHash = path => hash(normalizedSource(path));
const pair = (version, name) => `${version}:${name}`;
const key = (file, kind) => `${file}:${kind}`;
const fail = message => { throw Error(message); };
const input = process.argv[2];
if (!input) {
  console.error('Usage: node scripts/checkProductionMigrationLedger.mjs <migration-ledger.json>');
  process.exit(2);
}
const parsed = JSON.parse(readFileSync(input, 'utf8'));
const applied = Array.isArray(parsed) ? parsed : (parsed.migrations ?? parsed.result?.migrations);
if (!Array.isArray(applied)) fail('Expected migrations array');
const local = readdirSync(dir).filter(x => filename.test(x)).sort();
const localVersions = new Map();
const localPairs = new Set();
const byName = new Map();
const byVersion = new Map();
const seen = new Set();
for (const file of local) {
  const [, version, name] = filename.exec(file);
  if (localVersions.has(version)) fail('Duplicate local migration version: ' + version);
  localVersions.set(version, name);
  localPairs.add(pair(version, name));
}
for (const row of applied) {
  if (typeof row.version !== 'string' || typeof row.name !== 'string' ||
      !validVersion.test(row.version) || !validName.test(row.name)) fail('Invalid migration ledger entry');
  if (row.statement_sha256 != null && (typeof row.statement_sha256 !== 'string' || !hex.test(row.statement_sha256))) fail('Invalid applied statement fingerprint');
  const k = pair(row.version, row.name);
  if (seen.has(k)) fail('Duplicate migration ledger entry: ' + k);
  seen.add(k);
  if (byVersion.has(row.version)) fail('Migration version assigned to multiple names: ' + row.version);
  byVersion.set(row.version, row);
  const records = byName.get(row.name) ?? [];
  records.push(row);
  byName.set(row.name, records);
}
const reviewed = new Map();
const reviewedApplied = new Set();
const accepted = new Set();
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== 1 || typeof manifest.projectId !== 'string' ||
      !/^[a-z0-9]{20}$/.test(manifest.projectId) || !Array.isArray(manifest.entries)) fail('Invalid reviewed history manifest');
  if (parsed.projectId !== manifest.projectId) fail('Production project identity is required for reviewed history');
  const classes = new Set(['RECORDED_VERSION_FILE_EXACT', 'EXACT_SQL_RENUMBERED', 'EXACT_SQL_NAME_ALIAS', 'OUTER_TOKEN_MATCH', 'BODY_LEXICAL_MATCH']);
  for (const row of manifest.entries) {
    if (!filename.test(row.localFile) || !local.includes(row.localFile) ||
        !['VERSION_COLLISION', 'VERSION_DRIFT'].includes(row.kind) ||
        !validVersion.test(row.appliedVersion) || !validName.test(row.appliedName) ||
        !hex.test(row.localSha256) || !hex.test(row.appliedStatementSha256) ||
        !classes.has(row.evidenceClass)) fail('Invalid reviewed history entry');
    const [, localVersion, localName] = filename.exec(row.localFile);
    if (row.kind === 'VERSION_COLLISION' ?
      (localVersion !== row.appliedVersion || localName === row.appliedName) :
      (localVersion === row.appliedVersion || localName !== row.appliedName)) fail('Reviewed history mapping does not match conflict type');
    const k = key(row.localFile, row.kind);
    const p = pair(row.appliedVersion, row.appliedName);
    if (reviewed.has(k) || reviewedApplied.has(p)) fail('Ambiguous reviewed history mapping: ' + row.localFile);
    reviewedApplied.add(p);
    if (sourceHash(`${dir}/${row.localFile}`) !== row.localSha256) fail('Reviewed local source fingerprint changed: ' + row.localFile);
    if (row.evidenceClass === 'RECORDED_VERSION_FILE_EXACT') {
      const canonical = `${row.appliedVersion}_${row.appliedName}.sql`;
      const prefixedNameAlias = row.kind === 'VERSION_COLLISION' && row.appliedName === `${localVersion}_${localName}` && row.recordedSource === `${dir}/${row.localFile}`;
      if ((!prefixedNameAlias && ![ `${dir}/${canonical}`, `${archive}/${canonical}` ].includes(row.recordedSource)) ||
          !existsSync(row.recordedSource) || !hex.test(row.recordedSourceSha256) ||
          !['LF','LF_TRIM'].includes(row.recordedSourceMatch)) fail('Recorded source fingerprint changed or absent: ' + row.localFile);
      const source = normalizedSource(row.recordedSource);
      if (hash(source) !== row.recordedSourceSha256 ||
          hash(row.recordedSourceMatch === 'LF_TRIM' ? source.trim() : source) !== row.appliedStatementSha256) fail('Recorded source fingerprint changed or absent: ' + row.localFile);
    } else if (row.recordedSource != null || row.recordedSourceSha256 != null || row.recordedSourceMatch != null) fail('Unexpected recordedSource for non-exact evidence');
    reviewed.set(k, row);
  }
}
let conflicts = 0;
function inspect(file, kind, records) {
  const k = key(file, kind);
  const mapping = reviewed.get(k);
  const row = records.length === 1 ? records[0] : null;
  if (mapping && row && row.version === mapping.appliedVersion && row.name === mapping.appliedName &&
      row.statement_sha256 === mapping.appliedStatementSha256) {
    accepted.add(k);
    return;
  }
  conflicts++;
  console.error(kind + ' ' + file + ' recorded as ' + records.map(x => pair(x.version, x.name)).join(',') +
    (mapping ? ' (reviewed history fingerprint missing, changed or ambiguous)' : ''));
}
for (const file of local) {
  const [, version, name] = filename.exec(file);
  const installed = byVersion.get(version);
  if (installed && installed.name !== name) inspect(file, 'VERSION_COLLISION', [installed]);
  const named = byName.get(name) ?? [];
  if (named.length && !named.some(x => x.version === version)) inspect(file, 'VERSION_DRIFT', named);
  else if (named.some(x => x.version === version)) {
    // Do not let an exact-version match hide newly recorded unmatched same-name aliases.
    const unknown = named.filter(x => !localPairs.has(pair(x.version, x.name)));
    if (unknown.length) inspect(file, 'VERSION_DRIFT', unknown);
  }
}
for (const k of reviewed.keys()) {
  if (!accepted.has(k)) {
    // A mapping is not a standing grant: altered or missing history also fails closed.
    conflicts++;
    console.error('REVIEWED_HISTORY_NOT_VERIFIED ' + k);
  }
}
console.log(JSON.stringify({checkedLocal:local.length,ledgerEntries:applied.length,reviewedHistory:accepted.size,versionDrift:conflicts,mode:'READ_ONLY'}));
if (conflicts) process.exitCode = 1;
