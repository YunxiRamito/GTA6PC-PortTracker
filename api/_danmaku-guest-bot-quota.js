'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const DAY = 86_400_000;
const CST = 8 * 3_600_000;
const DAY_NAME = /^\d{4}-\d{2}-\d{2}$/u;
const MARKER = /^[a-f0-9]{64}$/u;
const LIMIT = 10_000;
const safeDirectory = async target => {
  await fs.mkdir(target, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const stat = await fs.lstat(target);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform !== 'win32' && (stat.mode & 0o077))) throw new Error('quota directory');
};

function windowAt(time) {
  const day = Math.floor((time + CST) / DAY);
  const name = new Date(day * DAY).toISOString().slice(0, 10);
  if (!DAY_NAME.test(name)) throw new Error('quota date');
  return { name, end: (day + 1) * DAY - CST };
}

function createGuestBotQuota(directory) {
  // An ephemeral fallback is for programmatic fixtures. The site always sets a durable directory.
  let active;
  async function expire(today) {
    if (!directory) return;
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !DAY_NAME.test(entry.name) || entry.name >= today) continue;
      const folder = path.join(directory, entry.name);
      const stat = await fs.lstat(folder);
      if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
      for (const file of await fs.readdir(folder, { withFileTypes: true })) {
        if (file.isFile() && MARKER.test(file.name)) {
          await fs.unlink(path.join(folder, file.name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        }
      }
      await fs.rmdir(folder).catch(error => { if (!['ENOTEMPTY','ENOENT'].includes(error.code)) throw error; });
    }
  }

  async function openDay(name) {
    if (!directory) return { used: new Set(), pending: 0 };
    await safeDirectory(directory);
    const folder = path.join(directory, name);
    await safeDirectory(folder);
    const files = await fs.readdir(folder, { withFileTypes: true });
    if (files.length > LIMIT || files.some(e => !e.isFile() || !MARKER.test(e.name))) throw new Error('quota files');
    void expire(name).catch(() => {});
    return { folder, used: new Set(files.map(e => e.name)), pending: 0 };
  }

  async function claim(subject, time) {
    try {
      if (typeof subject !== 'string' || !subject || subject.length > 128 || !Number.isFinite(time)) return { status: 'unavailable' };
      const { name, end } = windowAt(time);
      if (active && active.name > name) return { status: 'unavailable' }; // A backward clock jump must not mint a fresh day.
      if (active?.name !== name) {
        const day = { name, ready: openDay(name) };
        active = day;
        day.ready.catch(() => { if (active === day) active = undefined; });
      }
      const day = await active.ready;
      const key = createHash('sha256').update('ohjingjing-guest:' + name + '\0' + subject).digest('hex');
      const used = { status: 'used', resetAt: new Date(end).toISOString(), retryAfter: Math.max(1, Math.ceil((end - time) / 1000)) };
      if (day.used.has(key)) return used;
      if (day.used.size + day.pending >= LIMIT) return { status: 'unavailable' };
      day.pending++;
      try {
        if (day.folder) {
          try { await (await fs.open(path.join(day.folder, key), 'wx', 0o600)).close(); }
          catch (error) { if (error.code === 'EEXIST') { day.used.add(key); return used; } throw error; }
        }
        day.used.add(key);
        return { status: 'allowed' };
      } finally { day.pending--; }
    } catch { return { status: 'unavailable' }; }
  }
  return { claim };
}

module.exports = { createGuestBotQuota };
