'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { isIP } = require('node:net');
const { ContentError } = require('./_content');
const { cleanDanmakuText, cleanDanmakuNickname } = require('./_danmaku-filter');
const { publicRelations } = require('./_danmaku-relations');
const { isPresetColor } = require('./_danmaku-appearance');
const { parseMuteDuration } = require('./_danmaku-mutes');
const { hasValidRankTag, hasValidRankTags, hasMixedRankTags, hasValidSponsorTagFollowColor } = require('./_danmaku-history');

const VERSION = 1;
const DAY = 86_400_000;
const RETENTION = 30 * DAY;
const MAX_RECORDS = 5000;
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_LOCK_WAIT_MS = 5000;
const LOCK_POLL_MS = 20;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const SUBJECT = /^[\da-f]{64}$/i;
const AVATAR = /^[\da-f]{32}$/i;
const STAFF = new Set(['owner', 'admin', 'moderator']);
const STATES = new Set(['pending', 'released', 'banned']);
const ACTIONS = new Set(['release', 'ban']);
const MESSAGE_FIELDS = new Set([
  'id', 'text', 'createdAt', 'admin', 'nickname', 'color', 'staff', 'member', 'sponsor', 'avatar',
  'groupTag', 'rankTag', 'rankTags', 'sponsorTagFollowColor', 'replyTo', 'mentions', 'links',
]);
const RECORD_FIELDS = new Set([
  'id', 'message', 'receivedAt', 'subject', 'deviceSubject', 'ip', 'reason', 'matchedWordKey', 'status', 'decidedAt', 'sanction', 'publishedAt',
]);
const POSIX = process.platform !== 'win32';
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const PRIVATE_MODE = 0o700;
const FILE_MODE = 0o600;
const unavailable = () => new ContentError(503, '屏蔽词复核暂时不可用');
const invalid = () => new ContentError(400, '屏蔽词复核记录或分页参数有误');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value, allowed) => isObject(value) && Object.keys(value).every(key => allowed.has(key));
const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
const validDate = value => typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const clone = value => JSON.parse(JSON.stringify(value));

const WINDOWS_ACL_COMMAND = Buffer.from(String.raw`
$ErrorActionPreference = 'Stop'
try {
  $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
  try { $sid = $identity.User.Value } finally { $identity.Dispose() }
  if ($sid -cnotmatch '\AS-1-\d+(?:-\d+)+\z') { throw 'Missing token user SID' }
  $target = $env:DANMAKU_WORD_REVIEW_ACL_PATH
  $kind = $env:DANMAKU_WORD_REVIEW_ACL_KIND
  if ($kind -cnotin @('file', 'directory', 'new-lock')) { throw 'Invalid ACL check kind' }
  $directory = $kind -cne 'file'
  $sections = [Security.AccessControl.AccessControlSections]'Access,Owner'

  function Read-VerifiedAcl([bool] $mustBeProtected) {
    $attributes = [IO.File]::GetAttributes($target)
    if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($directory -ne [bool]($attributes -band [IO.FileAttributes]::Directory))) { throw 'Unexpected file type' }
    if ($directory) { $acl = [IO.Directory]::GetAccessControl($target, $sections) }
    else { $acl = [IO.File]::GetAccessControl($target, $sections) }
    # Check raw ACEs, not just the AccessRule projection, which can omit unsupported ACE types.
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
    if ($descriptor.Owner.Value -cne $sid -or
        -not ($descriptor.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclPresent) -or
        $null -eq $descriptor.DiscretionaryAcl -or
        ($mustBeProtected -and -not $acl.AreAccessRulesProtected)) { throw 'Unexpected owner or DACL' }
    $trusted = @($sid, 'S-1-5-18', 'S-1-5-32-544')
    $seen = @{}
    foreach ($ace in $descriptor.DiscretionaryAcl) {
      if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed -or
          $ace.AccessMask -ne [int][Security.AccessControl.FileSystemRights]::FullControl) { throw 'Unexpected ACE' }
      $principal = $ace.SecurityIdentifier.Value
      if ($trusted -cnotcontains $principal -or $seen.ContainsKey($principal) -or
          ($principal -ceq $sid -and (([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -ne 0))) {
        throw 'Unexpected ACE principal or flags'
      }
      $seen[$principal] = $true
    }
    if (-not $seen.ContainsKey($sid)) { throw 'Missing token user Allow ACE' }
    $acl
  }

  $mustProtect = $kind -ceq 'directory'
  $acl = if ($kind -ceq 'new-store-dir') { $acl } else { Read-VerifiedAcl $mustProtect }
  if ($kind -ceq 'new-lock' -and -not $acl.AreAccessRulesProtected) {
    # mkdir is exclusive but inherits its parent's ACEs. Protect only this newly created lock,
    # preserving its already-verified grants, then read the resulting ACL back before use.
    $acl.SetAccessRuleProtection($true, $true)
    [IO.Directory]::SetAccessControl($target, $acl)
    $null = Read-VerifiedAcl $true
  }
  [Console]::WriteLine('verified')
} catch { exit 1 }
`, 'utf16le').toString('base64');

function windowsSecurity(pathname, kind) {
  const systemRoot = process.env.SystemRoot;
  if (!/^[A-Za-z]:\\/.test(systemRoot ?? '')) throw unavailable();
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (kind === 'new-store-dir') {
    const sidScript = Buffer.from(String.raw`$ErrorActionPreference='Stop'; $identity=[Security.Principal.WindowsIdentity]::GetCurrent(); try { [Console]::WriteLine($identity.User.Value) } finally { $identity.Dispose() }`, 'utf16le').toString('base64');
    const identity = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', sidScript], {
      encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 4096,
    });
    const sid = identity.stdout?.trim();
    if (identity.error || identity.status !== 0 || identity.stderr?.trim() || !/^S-1-\d+(?:-\d+)+$/u.test(sid ?? '')) throw unavailable();
    const icacls = path.join(systemRoot, 'System32', 'icacls.exe');
    const secured = spawnSync(icacls, [pathname, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '/q'], {
      encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 8192,
    });
    if (secured.error || secured.status !== 0) throw unavailable();
    kind = 'directory';
  }
  const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', WINDOWS_ACL_COMMAND], {
    encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 32 * 1024,
    env: { ...process.env, DANMAKU_WORD_REVIEW_ACL_PATH: pathname, DANMAKU_WORD_REVIEW_ACL_KIND: kind },
  });
  if (result.error || result.status !== 0 || result.stdout?.trim() !== 'verified' || result.stderr?.trim()) throw unavailable();
}

function assertPrivateDirectory(directoryPath, protectNewLock = false) {
  const stat = fs.lstatSync(directoryPath);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
  if (POSIX) {
    if (stat.uid !== process.getuid() || (stat.mode & 0o7777) !== PRIVATE_MODE) throw unavailable();
  } else windowsSecurity(directoryPath, protectNewLock ? 'new-lock' : 'directory');
  return stat;
}

function assertSafePath(filePath) {
  if (typeof filePath !== 'string' || !filePath || !path.isAbsolute(filePath) || filePath.includes('\0')) throw unavailable();
  const resolved = path.resolve(filePath);
  if (resolved !== filePath || path.basename(resolved) === path.parse(resolved).root || path.basename(resolved) === '.' || path.basename(resolved) === '..') {
    throw unavailable();
  }
  const parent = path.dirname(resolved);
  const root = path.parse(parent).root;
  if (!root) throw unavailable();
  let current = root;
  const parts = parent.slice(root.length).split(path.sep).filter(Boolean);
  for (const part of parts) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw unavailable();
  }
  return { filePath: resolved, parent, parentStat: assertPrivateDirectory(parent) };
}

function prepareDanmakuReviewDirectory(directoryPath) {
  if (typeof directoryPath !== 'string' || !path.isAbsolute(directoryPath) || directoryPath.includes('\0')) throw unavailable();
  const resolved = path.resolve(directoryPath);
  if (resolved !== directoryPath || path.basename(resolved) === '.' || path.basename(resolved) === '..' || resolved === path.parse(resolved).root) throw unavailable();
  const parent = path.dirname(resolved);
  let cursor = path.parse(parent).root;
  if (!cursor) throw unavailable();
  for (const part of parent.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    const stat = fs.lstatSync(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
  }
  let created = false;
  try { fs.mkdirSync(resolved, { mode: PRIVATE_MODE }); created = true; }
  catch (error) { if (error.code !== 'EEXIST') throw unavailable(); }
  if (created && POSIX) fs.chmodSync(resolved, PRIVATE_MODE);
  if (!POSIX && created) windowsSecurity(resolved, 'new-store-dir');
  return assertPrivateDirectory(resolved);
}

function assertPrivateFile(filePath, parentStat) {
  const before = fs.lstatSync(filePath);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_DOCUMENT_BYTES) throw unavailable();
  if (POSIX) {
    if (before.uid !== process.getuid() || (before.mode & 0o7777) !== FILE_MODE) throw unavailable();
  } else windowsSecurity(filePath, 'file');
  return before;
}

function validateMessage(raw) {
  if (!hasOnly(raw, MESSAGE_FIELDS) || typeof raw.id !== 'string' || !UUID.test(raw.id) ||
      typeof raw.text !== 'string' || cleanDanmakuText(raw.text) !== raw.text ||
      !validDate(raw.createdAt)) throw invalid();
  const message = { id: raw.id.toLowerCase(), text: raw.text, createdAt: raw.createdAt };
  if (raw.admin !== undefined && raw.admin !== true) throw invalid();
  if (raw.member !== undefined && raw.member !== true) throw invalid();
  if (raw.sponsor !== undefined && (raw.sponsor !== true || raw.member !== true)) throw invalid();
  if (raw.staff !== undefined && !STAFF.has(raw.staff)) throw invalid();
  if (raw.nickname !== undefined && (typeof raw.nickname !== 'string' || cleanDanmakuNickname(raw.nickname) !== raw.nickname)) throw invalid();
  if (raw.color !== undefined && !(isPresetColor(raw.color) || (raw.color === 'default' && (raw.admin || raw.staff)))) throw invalid();
  if (raw.avatar !== undefined && (typeof raw.avatar !== 'string' || !AVATAR.test(raw.avatar))) throw invalid();
  if (raw.groupTag !== undefined && (!Number.isInteger(raw.groupTag) || raw.groupTag < 1 || raw.groupTag > 8)) throw invalid();
  if (hasMixedRankTags(raw) || (raw.rankTag !== undefined && !hasValidRankTag(raw)) ||
      (raw.rankTags !== undefined && !hasValidRankTags(raw)) ||
      (raw.sponsorTagFollowColor !== undefined && !hasValidSponsorTagFollowColor(raw))) throw invalid();

  const relations = publicRelations(raw);
  if (!relations) throw invalid();
  if (raw.replyTo !== undefined) message.replyTo = relations.replyTo;
  if (raw.mentions !== undefined) {
    if (!Array.isArray(raw.mentions) || raw.mentions.some(item => !hasOnly(item, new Set(['uid', 'name'])))) throw invalid();
    message.mentions = relations.mentions;
  }
  if (raw.links !== undefined) {
    if (!Array.isArray(raw.links) || raw.links.some(item => !hasOnly(item, new Set(['start', 'end', 'url'])))) throw invalid();
    message.links = relations.links;
  }
  for (const key of ['admin', 'nickname', 'color', 'staff', 'member', 'sponsor', 'avatar', 'groupTag', 'rankTag', 'rankTags', 'sponsorTagFollowColor']) {
    if (raw[key] !== undefined) message[key] = raw[key];
  }
  const bytes = Buffer.byteLength(JSON.stringify(message));
  if (bytes > MAX_MESSAGE_BYTES) throw invalid();
  return message;
}

function normalizeSanction(raw) {
  if (hasOnly(raw, new Set(['muted', 'reason'])) && raw.muted === false &&
      ['no_subject', 'already_muted', 'protected_sender'].includes(raw.reason)) {
    return { muted: false, reason: raw.reason };
  }
  if (hasOnly(raw, new Set(['muted', 'duration', 'expiresAt'])) && raw.muted === true) {
    const length = parseMuteDuration(raw.duration);
    // 'permanent' is the only duration that parses to null; it must record exactly that pair.
    if (length === null) {
      if (raw.expiresAt !== null) throw invalid();
      return { muted: true, duration: 'permanent', expiresAt: null };
    }
    if (Number.isFinite(length) && length > 0 && validDate(raw.expiresAt)) {
      return { muted: true, duration: raw.duration, expiresAt: raw.expiresAt };
    }
  }
  throw invalid();
}

function normalizeRecord(raw, { adding = false } = {}) {
  if (!hasOnly(raw, RECORD_FIELDS)) throw invalid();
  const message = validateMessage(raw.message);
  const id = raw.id === undefined && adding ? message.id : raw.id;
  if (typeof id !== 'string' || !UUID.test(id) || id.toLowerCase() !== message.id) throw invalid();
  const receivedAt = raw.receivedAt === undefined && adding ? undefined : raw.receivedAt;
  if (receivedAt !== undefined && !validTime(receivedAt)) throw invalid();
  if (!adding && receivedAt === undefined) throw invalid();
  if (raw.subject !== undefined && (typeof raw.subject !== 'string' || !SUBJECT.test(raw.subject))) throw invalid();
  if (raw.deviceSubject !== undefined && (typeof raw.deviceSubject !== 'string' || !SUBJECT.test(raw.deviceSubject))) throw invalid();
  if (raw.ip !== undefined && (typeof raw.ip !== 'string' || raw.ip.length > 45 || isIP(raw.ip) === 0)) throw invalid();
  if (raw.reason !== undefined && raw.reason !== 'blocked_word') throw invalid();
  if (raw.matchedWordKey !== undefined && (typeof raw.matchedWordKey !== 'string' ||
      !raw.matchedWordKey || [...raw.matchedWordKey].length > 180 ||
      /[\p{Cc}\p{Cs}\p{White_Space}]/u.test(raw.matchedWordKey))) throw invalid();
  const status = raw.status === undefined && adding ? 'pending' : raw.status;
  if (!STATES.has(status)) throw invalid();
  if (adding && status !== 'pending') throw invalid();
  if (status === 'pending' ? raw.decidedAt !== undefined : !validTime(raw.decidedAt)) throw invalid();
  if (raw.sanction !== undefined && status !== 'banned') throw invalid();
  if (raw.publishedAt !== undefined && (status !== 'released' || !validTime(raw.publishedAt) ||
      raw.publishedAt < raw.decidedAt)) throw invalid();
  const record = {
    id: id.toLowerCase(), message, receivedAt: receivedAt ?? 0,
    ...(raw.subject === undefined ? {} : { subject: raw.subject.toLowerCase() }),
    ...(raw.deviceSubject === undefined ? {} : { deviceSubject: raw.deviceSubject.toLowerCase() }),
    ...(raw.ip === undefined ? {} : { ip: raw.ip }),
    reason: 'blocked_word',
    ...(raw.matchedWordKey === undefined ? {} : { matchedWordKey: raw.matchedWordKey }),
    status,
    ...(status === 'pending' ? {} : { decidedAt: raw.decidedAt }),
    ...(raw.sanction !== undefined && { sanction: normalizeSanction(raw.sanction) }),
    ...(raw.publishedAt !== undefined && { publishedAt: raw.publishedAt }),
  };
  return record;
}

function parseDocument(raw) {
  if (!hasOnly(raw, new Set(['version', 'records'])) || raw.version !== VERSION ||
      !Array.isArray(raw.records) || raw.records.length > MAX_RECORDS) throw unavailable();
  const seen = new Set();
  const records = new Map();
  for (const value of raw.records) {
    let record;
    try { record = normalizeRecord(value); } catch { throw unavailable(); }
    if (seen.has(record.id)) throw unavailable();
    seen.add(record.id);
    records.set(record.id, record);
  }
  return records;
}

function decodeDocument(buffer) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { throw unavailable(); }
  let value;
  try { value = JSON.parse(text); } catch { throw unavailable(); }
  return parseDocument(value);
}

function cursorFor(record, status) {
  return Buffer.from(JSON.stringify([VERSION, status ?? '', record.receivedAt, record.id])).toString('base64url');
}

function decodeCursor(cursor, status, records) {
  if (typeof cursor !== 'string' || cursor.length > 256 || !/^[A-Za-z\d_-]+$/.test(cursor)) throw invalid();
  let parsed;
  try { parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { throw invalid(); }
  if (!Array.isArray(parsed) || parsed.length !== 4 || parsed[0] !== VERSION ||
      parsed[1] !== (status ?? '') || !validTime(parsed[2]) || typeof parsed[3] !== 'string' || !UUID.test(parsed[3]) ||
      Buffer.from(JSON.stringify(parsed)).toString('base64url') !== cursor) throw invalid();
  const anchor = records.get(parsed[3]);
  if (!anchor || anchor.receivedAt !== parsed[2] || (status && anchor.status !== status)) throw invalid();
  return anchor;
}

function assertUniqueJson(document) {
  const data = `${JSON.stringify(document)}\n`;
  if (Buffer.byteLength(data) > MAX_DOCUMENT_BYTES) throw unavailable();
  return data;
}

function fsyncDirectory(directory) {
  if (!POSIX) return;
  const handle = fs.openSync(directory, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0));
  try { fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
}

function createDanmakuReviewStore({ filePath, now = Date.now } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const safe = assertSafePath(filePath);
  let directoryIdentity = { dev: safe.parentStat.dev, ino: safe.parentStat.ino };
  let queue = Promise.resolve();
  let broken = false;
  const lockPath = `${safe.filePath}.lock`;

  function check() {
    if (broken) throw unavailable();
    const time = now();
    if (typeof time !== 'number' || !Number.isSafeInteger(time) || time < 0) throw unavailable();
    const current = assertSafePath(safe.filePath);
    if (current.parentStat.dev !== directoryIdentity.dev || current.parentStat.ino !== directoryIdentity.ino) throw unavailable();
  }

  function read() {
    check();
    let before;
    try { before = assertPrivateFile(safe.filePath, directoryIdentity); }
    catch (error) { if (error.code === 'ENOENT') return new Map(); throw error; }
    const flags = fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK;
    let descriptor;
    try {
      descriptor = fs.openSync(safe.filePath, flags);
      const opened = fs.fstatSync(descriptor);
      if (!opened.isFile() || opened.nlink !== 1 || opened.size !== before.size ||
          opened.dev !== before.dev || opened.ino !== before.ino || (POSIX &&
            (opened.uid !== process.getuid() || (opened.mode & 0o7777) !== FILE_MODE)) ||
          opened.size > MAX_DOCUMENT_BYTES) throw unavailable();
      if (!POSIX) windowsSecurity(safe.filePath, 'file');
      const bytes = fs.readFileSync(descriptor);
      if (bytes.length !== opened.size) throw unavailable();
      return decodeDocument(bytes);
    } catch (error) {
      if (error instanceof ContentError) throw error;
      throw unavailable();
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
  }

  function write(records) {
    check();
    assertPrivateDirectory(safe.parent);
    if (records.size > MAX_RECORDS) throw unavailable();
    const document = assertUniqueJson({ version: VERSION, records: [...records.values()] });
    const temporary = path.join(safe.parent, `.${path.basename(safe.filePath)}.${randomUUID()}.tmp`);
    let descriptor;
    try {
      descriptor = fs.openSync(temporary, 'wx', FILE_MODE);
      if (POSIX) fs.fchmodSync(descriptor, FILE_MODE);
      if (!POSIX) windowsSecurity(temporary, 'file');
      fs.writeFileSync(descriptor, document, { encoding: 'utf8' });
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      fs.renameSync(temporary, safe.filePath);
      fsyncDirectory(safe.parent);
    } catch (error) {
      if (descriptor !== undefined) {
        try { fs.closeSync(descriptor); } catch { /* preserve the persistence error */ }
      }
      try { fs.unlinkSync(temporary); } catch { /* preserve the persistence error */ }
      if (error instanceof ContentError) throw error;
      throw unavailable();
    }
  }

  async function acquireLock() {
    const deadline = Date.now() + MAX_LOCK_WAIT_MS;
    while (true) {
      check();
      try {
        fs.mkdirSync(lockPath, { mode: PRIVATE_MODE });
        if (POSIX) fs.chmodSync(lockPath, PRIVATE_MODE);
        assertPrivateDirectory(lockPath, true);
        const ownerPath = path.join(lockPath, 'owner.json');
        const ownerDescriptor = fs.openSync(ownerPath, 'wx', FILE_MODE);
        try {
          if (POSIX) fs.fchmodSync(ownerDescriptor, FILE_MODE);
          else windowsSecurity(ownerPath, 'file');
          const ownerData = `${JSON.stringify({ pid: process.pid, token: randomUUID() })}\n`;
          fs.writeFileSync(ownerDescriptor, ownerData, 'utf8');
          fs.fsyncSync(ownerDescriptor);
        } finally { fs.closeSync(ownerDescriptor); }
        return ownerPath;
      } catch (error) {
        if (error.code === 'EEXIST' && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, LOCK_POLL_MS));
          continue;
        }
        if (error.code === 'EEXIST' || error.code === 'EACCES' || error.code === 'EPERM') throw unavailable();
        try {
          const ownerPath = path.join(lockPath, 'owner.json');
          if (fs.existsSync(ownerPath)) {
            const stat = fs.lstatSync(ownerPath);
            if (stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1) fs.unlinkSync(ownerPath);
          }
          fs.rmdirSync(lockPath);
        } catch { /* an unverified lock is intentionally left in place */ }
        if (error instanceof ContentError) throw error;
        throw unavailable();
      }
    }
  }

  function releaseLock(ownerPath) {
    try {
      assertPrivateDirectory(lockPath);
      const ownerStat = fs.lstatSync(ownerPath);
      if (!ownerStat.isFile() || ownerStat.isSymbolicLink() || ownerStat.nlink !== 1) throw unavailable();
      if (POSIX && (ownerStat.uid !== process.getuid() || (ownerStat.mode & 0o7777) !== FILE_MODE)) throw unavailable();
      if (!POSIX) windowsSecurity(ownerPath, 'file');
      const owner = fs.readFileSync(ownerPath, 'utf8');
      const lock = JSON.parse(owner);
      if (lock.pid !== process.pid || typeof lock.token !== 'string') throw unavailable();
      fs.unlinkSync(ownerPath);
      fs.rmdirSync(lockPath);
      fsyncDirectory(safe.parent);
    } catch { throw unavailable(); }
  }

  function enqueue(operation) {
    const job = queue.then(async () => {
      check();
      const ownerPath = await acquireLock();
      try {
        const records = read();
        const result = await operation(records);
        return result;
      } finally { releaseLock(ownerPath); }
    });
    queue = job.catch(() => {});
    return job;
  }

  async function addWordBlocked(raw) {
    let candidate;
    const receivedAtProvided = isObject(raw) && Object.hasOwn(raw, 'receivedAt');
    try {
      candidate = normalizeRecord({ ...raw, receivedAt: raw?.receivedAt ?? now(), reason: raw?.reason ?? 'blocked_word', status: raw?.status ?? 'pending' }, { adding: true });
    } catch (error) { throw error; }
    return enqueue(records => {
      const existing = records.get(candidate.id);
      if (existing) {
        const { decidedAt, sanction, publishedAt, ...previous } = { ...existing, status: 'pending' };
        const incoming = { ...candidate };
        if (!receivedAtProvided) { delete previous.receivedAt; delete incoming.receivedAt; }
        const same = JSON.stringify(previous) === JSON.stringify(incoming);
        if (!same) throw new ContentError(409, '这条屏蔽词复核记录已存在且内容不同');
        return clone(existing);
      }
      const time = now();
      if (!validTime(candidate.receivedAt) || candidate.receivedAt > time || time - candidate.receivedAt >= RETENTION) throw invalid();
      for (const [id, record] of records) if (time - record.receivedAt >= RETENTION) records.delete(id);
      if (records.size >= MAX_RECORDS) throw unavailable();
      records.set(candidate.id, candidate);
      write(records);
      return clone(candidate);
    });
  }

  function get(id) {
    if (typeof id !== 'string' || !UUID.test(id)) throw invalid();
    const record = read().get(id.toLowerCase());
    return record && now() - record.receivedAt < RETENTION ? clone(record) : undefined;
  }

  function list({ cursor, limit = 50, status } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (status !== undefined && !STATES.has(status))) throw invalid();
    const records = read();
    const time = now();
    const ordered = [...records.values()].filter(record => time - record.receivedAt < RETENTION && (!status || record.status === status))
      .sort((a, b) => b.receivedAt - a.receivedAt || b.id.localeCompare(a.id));
    const anchor = cursor === undefined ? null : decodeCursor(cursor, status, records);
    const start = anchor ? ordered.findIndex(record => record.id === anchor.id) + 1 : 0;
    if (anchor && start === 0) throw invalid();
    const page = ordered.slice(start, start + limit);
    const hasMore = start + page.length < ordered.length;
    return {
      records: page.map(clone),
      nextCursor: hasMore && page.length ? cursorFor(page.at(-1), status) : null,
      hasMore,
    };
  }

  function decide(id, action, sanction) {
    if (typeof id !== 'string' || !UUID.test(id) || !ACTIONS.has(action) ||
        (action !== 'ban' && sanction !== undefined)) throw invalid();
    if (sanction !== undefined) sanction = normalizeSanction(sanction);
    return enqueue(records => {
      const current = records.get(id.toLowerCase());
      if (!current || now() - current.receivedAt >= RETENTION) return undefined;
      if (current.status !== 'pending') return clone(current);
      const decidedAt = now();
      if (!validTime(decidedAt)) throw unavailable();
      const next = { ...current, status: action === 'release' ? 'released' : 'banned', decidedAt,
        ...(sanction !== undefined && { sanction }) };
      records.set(next.id, next);
      write(records);
      return clone(next);
    });
  }

  function markPublished(id) {
    return enqueue(records => {
      const record = records.get(id);
      if (record?.status !== 'released') throw unavailable();
      if (record.publishedAt !== undefined) return clone(record);
      const next = { ...record, publishedAt: Math.max(record.decidedAt, now()) };
      records.set(id, next);
      write(records);
      return clone(next);
    });
  }

  function flush() {
    return queue.then(() => { read(); });
  }

  function purgeExpired() {
    return enqueue(records => {
      const cutoff = now() - RETENTION;
      let purged = 0;
      for (const [id, record] of records) {
        if (record.receivedAt <= cutoff) {
          records.delete(id);
          purged++;
        }
      }
      if (purged) write(records);
      return purged;
    });
  }

  try { read(); } catch (error) { broken = true; throw error; }
  return { addWordBlocked, get, list, decide, markPublished, flush, purgeExpired };
}

module.exports = { createDanmakuReviewStore, prepareDanmakuReviewDirectory };
