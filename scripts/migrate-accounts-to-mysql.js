'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createAdminAccounts } = require('../api/_admin-accounts');
const { createAdminAccountsMysql } = require('../api/_admin-accounts-mysql');
const { mysqlOptionsFromEnvironment } = require('../api/_admin-account-storage');

const ACCOUNT_FIELDS = [
  'id',
  'uid',
  'username',
  'role',
  'credentialVersion',
  'needsPasswordChange',
  'createdAt',
  'updatedAt',
  'nickname',
  'email',
  'avatar',
  'salt',
  'hash',
];

function sameSnapshot(left, right) {
  if (left.nextUid !== right.nextUid || left.accounts.length !== right.accounts.length) return false;
  const canonical = snapshot => snapshot.accounts
    .map(account => ACCOUNT_FIELDS.map(field => account[field]))
    .sort((a, b) => a[1] - b[1]);
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function assertAccountServiceStopped(run = execFileSync) {
  let state = '';
  try {
    state = run('/usr/bin/systemctl', ['is-active', 'port-tracker.service'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    state = String(error.stdout || '').trim();
  }
  if (!['inactive', 'failed'].includes(state)) {
    throw new Error('Stop port-tracker.service before migrating account data');
  }
}

async function migrate({ environment = process.env, apply = false } = {}) {
  if (apply) assertAccountServiceStopped();
  const filePath = environment.TRACKER_ACCOUNT_FILE;
  if (!filePath) throw new Error('TRACKER_ACCOUNT_FILE must point to the existing JSON account file');

  const source = createAdminAccounts({ filePath });
  await source.initialize();
  const snapshot = await source.exportSnapshot();
  const file = await fs.stat(filePath);
  const summary = {
    accounts: snapshot.accounts.length,
    nextUid: snapshot.nextUid,
    bytes: file.size,
  };

  if (!apply) return { ...summary, dryRun: true };

  const mysql = createAdminAccountsMysql({
    ...mysqlOptionsFromEnvironment(environment, { initializeSchema: true }),
    allowEmpty: true,
  });
  try {
    await mysql.initialize();
    const result = await mysql.importSnapshot(snapshot);
    const imported = await mysql.exportSnapshot();
    if (result.imported !== snapshot.accounts.length || !sameSnapshot(snapshot, imported)) {
      throw new Error('MySQL snapshot verification failed');
    }
    return { ...summary, imported: result.imported, dryRun: false };
  } finally {
    await mysql.close?.();
  }
}

async function exportMysqlToJson({ environment = process.env, outputPath } = {}) {
  assertAccountServiceStopped();
  if (!environment.TRACKER_ACCOUNT_FILE) {
    throw new Error('TRACKER_ACCOUNT_FILE must identify the protected account directory');
  }
  if (typeof outputPath !== 'string' || !outputPath.trim()) {
    throw new Error('An output path is required for --export-json');
  }
  const targetPath = path.resolve(outputPath);
  const accountDirectory = path.resolve(path.dirname(environment.TRACKER_ACCOUNT_FILE));
  const relativePath = path.relative(accountDirectory, targetPath);
  if (!relativePath || relativePath === '..' || relativePath.startsWith('..' + path.sep) || path.isAbsolute(relativePath)) {
    throw new Error('The JSON export must stay beside the protected account file');
  }
  try {
    await fs.lstat(targetPath);
    throw new Error('The JSON export path already exists');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const mysql = createAdminAccountsMysql(mysqlOptionsFromEnvironment(environment));
  try {
    await mysql.initialize();
    const snapshot = await mysql.exportSnapshot();
    const json = createAdminAccounts({ filePath: targetPath });
    const result = await json.importSnapshot(snapshot);
    await json.initialize();
    const restored = await json.exportSnapshot();
    if (result.imported !== snapshot.accounts.length || !sameSnapshot(snapshot, restored)) {
      throw new Error('JSON export verification failed');
    }
    const file = await fs.stat(targetPath);
    return {
      accounts: restored.accounts.length,
      nextUid: restored.nextUid,
      bytes: file.size,
      outputPath: targetPath,
    };
  } finally {
    await mysql.close?.();
  }
}

async function verifyMysql({ environment = process.env } = {}) {
  const mysql = createAdminAccountsMysql(mysqlOptionsFromEnvironment(environment));
  try {
    await mysql.initialize();
    const snapshot = await mysql.exportSnapshot();
    return {
      accounts: snapshot.accounts.length,
      nextUid: snapshot.nextUid,
      version: snapshot.version,
    };
  } finally {
    await mysql.close?.();
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--verify') {
    const result = await verifyMysql();
    process.stdout.write('MYSQL_VERIFY_OK accounts=' + result.accounts + ' next_uid=' + result.nextUid +
      ' version=' + result.version + '\n');
    return;
  }
  if (args.length === 2 && args[0] === '--export-json') {
    const result = await exportMysqlToJson({ outputPath: args[1] });
    process.stdout.write('JSON_EXPORT_OK accounts=' + result.accounts + ' next_uid=' + result.nextUid +
      ' bytes=' + result.bytes + ' path=' + result.outputPath + '\n');
    return;
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) {
    throw new Error('Usage: node scripts/migrate-accounts-to-mysql.js [--apply | --export-json OUTPUT_PATH]');
  }
  const result = await migrate({ apply: args[0] === '--apply' });
  const label = result.dryRun ? 'MIGRATION_DRY_RUN_OK' : 'MIGRATION_OK';
  const imported = result.dryRun ? '' : ' imported=' + result.imported;
  process.stdout.write(label + ' accounts=' + result.accounts + ' next_uid=' + result.nextUid +
    ' bytes=' + result.bytes + imported + '\n');
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write('Migration failed: ' + error.message + '\n');
    process.exitCode = 1;
  });
}

module.exports = { assertAccountServiceStopped, exportMysqlToJson, migrate, sameSnapshot, verifyMysql };
