'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { createGzip } = require('node:zlib');

const BACKUP_NAME = /^port-tracker-accounts-(\d{8})T(\d{6})Z\.sql\.gz$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function dumpArguments(environment) {
  const socketPath = environment.TRACKER_MYSQL_SOCKET || '/run/mysqld/mysqld.sock';
  const user = environment.TRACKER_MYSQL_USER || 'root';
  const database = environment.TRACKER_MYSQL_DATABASE || 'port_tracker';
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(user) || !/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error('Invalid MySQL backup identity');
  }
  return [
    '--no-defaults',
    '--single-transaction',
    '--skip-lock-tables',
    '--no-tablespaces',
    '--user=' + user,
    '--socket=' + socketPath,
    '--databases',
    database,
  ];
}

async function removeExpiredBackups(directory, now, retentionDays) {
  const cutoff = now - retentionDays * DAY_MS;
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = BACKUP_NAME.exec(entry.name);
    if (!match) continue;
    const timestamp = Date.parse(
      match[1].slice(0, 4) + '-' + match[1].slice(4, 6) + '-' + match[1].slice(6) +
      'T' + match[2].slice(0, 2) + ':' + match[2].slice(2, 4) + ':' + match[2].slice(4) + 'Z',
    );
    if (Number.isFinite(timestamp) && timestamp < cutoff) {
      await fs.unlink(path.join(directory, entry.name));
    }
  }
}

async function createBackup({
  environment = process.env,
  directory = environment.TRACKER_MYSQL_BACKUP_DIR || '/var/backups/port-tracker/mysql',
  now = Date.now(),
  retentionDays = 14,
  executable = 'mysqldump',
  args = dumpArguments(environment),
} = {}) {
  if (!Number.isSafeInteger(now) || !Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error('Invalid MySQL backup timing configuration');
  }
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryInfo = await fs.lstat(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error('The MySQL backup path must be a real directory');
  }
  if (process.getuid && directoryInfo.uid !== process.getuid()) {
    throw new Error('The MySQL backup directory must belong to the backup service user');
  }
  await fs.chmod(directory, 0o700);

  const instant = new Date(now).toISOString();
  const date = instant.slice(0, 10).replace(/-/g, '');
  const time = instant.slice(11, 19).replace(/:/g, '');
  const filename = 'port-tracker-accounts-' + date + 'T' + time + 'Z.sql.gz';
  const finalPath = path.join(directory, filename);
  const temporaryPath = path.join(directory, '.' + randomUUID() + '.tmp');
  const output = createWriteStream(temporaryPath, { flags: 'wx', mode: 0o600 });
  const dump = spawn(executable, args, {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const processResult = new Promise((resolve, reject) => {
    dump.once('error', reject);
    dump.once('close', code => code === 0
      ? resolve()
      : reject(new Error('mysqldump exited unsuccessfully')));
  });

  try {
    await Promise.all([
      pipeline(dump.stdout, createGzip({ level: 6 }), output),
      processResult,
    ]);
    const handle = await fs.open(temporaryPath, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.link(temporaryPath, finalPath);
      await fs.unlink(temporaryPath);
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('The MySQL backup already exists');
      throw error;
    }
    try {
      const directoryHandle = await fs.open(directory, 'r');
      try {
        await directoryHandle.sync();
      } finally {
        await directoryHandle.close();
      }
    } catch (error) {
      if (process.platform !== 'win32') throw error;
    }
    await removeExpiredBackups(directory, now, retentionDays);
    const stat = await fs.stat(finalPath);
    return { filename, bytes: stat.size };
  } catch (error) {
    dump.kill();
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('MySQL account backup failed', { cause: error });
  }
}

if (require.main === module) {
  createBackup().then(result => {
    process.stdout.write('MYSQL_BACKUP_OK file=' + result.filename + ' bytes=' + result.bytes + '\n');
  }).catch(error => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}

module.exports = { createBackup, dumpArguments };
