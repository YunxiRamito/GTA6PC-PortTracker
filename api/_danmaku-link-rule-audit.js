'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { normalizePublicHost } = require('./_danmaku-link-rules');

const LOG_NAME = 'danmaku-link-rule-audit.jsonl';
const MAX_RECORDS = 2000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LINE_BYTES = 2048;
const FILE_MODE = 0o600;
const DIRECTORY_MODE = 0o700;
const ACTIONS = new Set(['add', 'move', 'remove']);
const SOURCES = new Set(['manual', 'auto']);
const BUCKETS = new Set(['allow', 'deny']);
const SUBJECT = /^[A-Za-z0-9][A-Za-z0-9._:|~-]{0,127}$/u;
const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu;
const MAX_DATE_MS = 8_640_000_000_000_000;
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const POSIX = process.platform !== 'win32';
const queues = new Map();

const WINDOWS_ACL_SETUP_COMMAND = Buffer.from(String.raw`
$ErrorActionPreference = 'Stop'
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try { $sid = $identity.User.Value } finally { $identity.Dispose() }
  if ($sid -cnotmatch '\AS-1-\d+(?:-\d+)+\z') { throw 'Missing token SID' }
  $target = $env:DANMAKU_LINK_RULE_AUDIT_PATH
  $attributes = [IO.File]::GetAttributes($target)
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or -not ($attributes -band [IO.FileAttributes]::Directory)) { throw 'Unexpected target type' }
  $icacls = Join-Path $env:SystemRoot 'System32\icacls.exe'
  $ace = '*' + $sid + ':(OI)(CI)F'
  & $icacls $target '/inheritance:r' '/grant:r' $ace '/q' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not protect audit directory' }
  [Console]::WriteLine('configured')
} catch { exit 1 }
`, 'utf16le').toString('base64');

const WINDOWS_ACL_COMMAND = Buffer.from(String.raw`
$ErrorActionPreference = 'Stop'
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try { $sid = $identity.User.Value } finally { $identity.Dispose() }
  if ($sid -cnotmatch '\AS-1-\d+(?:-\d+)+\z') { throw 'Missing token SID' }
  $target = $env:DANMAKU_LINK_RULE_AUDIT_PATH
  $kind = $env:DANMAKU_LINK_RULE_AUDIT_KIND
  if ($kind -cnotin @('directory', 'file')) { throw 'Invalid target kind' }
  $attributes = [IO.File]::GetAttributes($target)
  $directory = $kind -ceq 'directory'
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ($directory -ne [bool]($attributes -band [IO.FileAttributes]::Directory))) { throw 'Unexpected target type' }
  $sections = [Security.AccessControl.AccessControlSections]::Access -bor [Security.AccessControl.AccessControlSections]::Owner
  if ($directory) { $acl = [IO.Directory]::GetAccessControl($target, $sections) }
  else { $acl = [IO.File]::GetAccessControl($target, $sections) }
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($descriptor.Owner.Value -cne $sid -or
      -not ($descriptor.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclPresent) -or
      $null -eq $descriptor.DiscretionaryAcl -or
      ($directory -and -not $acl.AreAccessRulesProtected)) { throw 'Unexpected owner or DACL' }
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
  [Console]::WriteLine('verified')
} catch { exit 1 }
`, 'utf16le').toString('base64');

class LinkRuleAuditError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'LinkRuleAuditError';
    this.status = status;
    this.code = code;
  }
}

function invalid() {
  return new LinkRuleAuditError(400, 'invalid_link_rule_audit_entry', 'Invalid link rule audit entry');
}

function unavailable() {
  return new LinkRuleAuditError(503, 'link_rule_audit_unavailable', 'Link rule audit is temporarily unavailable');
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOnlyKeys(value, keys) {
  return isPlainObject(value) && Object.getOwnPropertySymbols(value).length === 0 &&
    Object.keys(value).every(key => keys.has(key));
}

function validBucket(value) {
  return BUCKETS.has(value);
}

function validSubject(value) {
  if (typeof value !== 'string' || !SUBJECT.test(value)) return false;
  if (/^(?:bearer|basic|token|secret|cookie|api[_-]?key|access[_-]?token|refresh[_-]?token)[._:|~-]/iu.test(value)) return false;
  if (/^(?:eyJ[A-Za-z0-9_-]*\.){2}[A-Za-z0-9_-]+$/u.test(value)) return false;
  if (/^(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-[A-Za-z0-9_-]{12,})/iu.test(value)) return false;
  return true;
}

function ruleId(host) {
  return `lr_${createHash('sha256').update(host, 'utf8').digest('hex').slice(0, 32)}`;
}

function normalizeHost(input) {
  try {
    return normalizePublicHost(input);
  } catch {
    throw invalid();
  }
}

function normalizedDraft(input) {
  const fields = new Set(['action', 'actorSubject', 'source', 'host', 'fromBucket', 'toBucket']);
  if (!hasOnlyKeys(input, fields) || !['action', 'source', 'host'].every(key => Object.hasOwn(input, key))) throw invalid();

  const { action, source } = input;
  if (!ACTIONS.has(action) || !SOURCES.has(source)) throw invalid();
  const host = normalizeHost(input.host);
  const fromBucket = Object.hasOwn(input, 'fromBucket') ? input.fromBucket : null;
  const toBucket = Object.hasOwn(input, 'toBucket') ? input.toBucket : null;
  let actorSubject = Object.hasOwn(input, 'actorSubject') ? input.actorSubject : undefined;

  if (source === 'auto') {
    if (actorSubject === undefined) actorSubject = 'system';
    if (actorSubject !== 'system') throw invalid();
  } else if (!validSubject(actorSubject) || actorSubject === 'system') {
    throw invalid();
  }

  if (action === 'add') {
    if (fromBucket !== null || !validBucket(toBucket)) throw invalid();
  } else if (action === 'move') {
    if (!validBucket(fromBucket) || !validBucket(toBucket) || fromBucket === toBucket) throw invalid();
  } else if (action === 'remove') {
    if (!validBucket(fromBucket) || toBucket !== null) throw invalid();
  }

  return { action, actorSubject, source, host, fromBucket, toBucket };
}

function assertTimestamp(value) {
  return typeof value === 'string' && value.length === 24 &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;
}

function validateRecord(record) {
  const recordKeys = new Set(['version', 'eventId', 'at', 'action', 'actorSubject', 'source', 'ruleId', 'rule']);
  const ruleKeys = new Set(['host', 'fromBucket', 'toBucket']);
  if (!hasOnlyKeys(record, recordKeys) || Object.keys(record).length !== recordKeys.size || record.version !== 1 ||
      typeof record.eventId !== 'string' || !UUID.test(record.eventId) || !assertTimestamp(record.at) ||
      !ACTIONS.has(record.action) || !SOURCES.has(record.source) ||
      (record.source === 'auto' ? record.actorSubject !== 'system' : !validSubject(record.actorSubject) || record.actorSubject === 'system') ||
      !hasOnlyKeys(record.rule, ruleKeys) || Object.keys(record.rule).length !== ruleKeys.size) return false;
  const { host, fromBucket, toBucket } = record.rule;
  if (typeof host !== 'string') return false;
  let normalized;
  try { normalized = normalizePublicHost(host); } catch { return false; }
  if (normalized !== host || record.ruleId !== ruleId(host)) return false;
  if (record.action === 'add') {
    if (fromBucket !== null || !validBucket(toBucket)) return false;
  } else if (record.action === 'move') {
    if (!validBucket(fromBucket) || !validBucket(toBucket) || fromBucket === toBucket) return false;
  } else if (!validBucket(fromBucket) || toBucket !== null) {
    return false;
  }
  return true;
}

function assertWindowsPrivate(target, kind) {
  const systemRoot = process.env.SystemRoot;
  if (!/^[A-Za-z]:\\/u.test(systemRoot ?? '')) throw unavailable();
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', WINDOWS_ACL_COMMAND], {
    encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 8192,
    env: { ...process.env, DANMAKU_LINK_RULE_AUDIT_PATH: target, DANMAKU_LINK_RULE_AUDIT_KIND: kind },
  });
  if (result.error || result.status !== 0 || result.stdout?.trim() !== 'verified') throw unavailable();
}

function assertPrivateDirectory(directory) {
  let stat;
  try { stat = fs.lstatSync(directory); } catch { throw unavailable(); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
  if (POSIX) {
    if (stat.uid !== process.getuid() || (stat.mode & 0o7777) !== DIRECTORY_MODE) throw unavailable();
  } else {
    assertWindowsPrivate(directory, 'directory');
  }
  return stat;
}

function configureWindowsPrivateDirectory(directory) {
  const systemRoot = process.env.SystemRoot;
  if (typeof systemRoot !== 'string' || !path.isAbsolute(systemRoot)) throw unavailable();
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', WINDOWS_ACL_SETUP_COMMAND], {
    encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024,
    env: { ...process.env, DANMAKU_LINK_RULE_AUDIT_PATH: directory },
  });
  if (result.error || result.status !== 0 || result.stdout?.trim() !== 'configured') throw unavailable();
}

function preparePrivateDirectory(directory) {
  const root = path.parse(directory).root;
  if (!root) throw unavailable();
  let current = root;
  const parts = directory.slice(root.length).split(path.sep).filter(Boolean);
  for (const part of parts) {
    current = path.join(current, part);
    let stat, created = false;
    try { stat = fs.lstatSync(current); } catch (error) {
      if (error.code !== 'ENOENT') throw unavailable();
      try { fs.mkdirSync(current, { mode: DIRECTORY_MODE }); created = true; }
      catch (createError) { if (createError.code !== 'EEXIST') throw unavailable(); }
      try { stat = fs.lstatSync(current); } catch { throw unavailable(); }
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
    if (created) {
      if (POSIX) {
        try { fs.chmodSync(current, DIRECTORY_MODE); } catch { throw unavailable(); }
      } else configureWindowsPrivateDirectory(current);
    }
  }
  return assertPrivateDirectory(directory);
}

function assertSafePath(filePath) {
  if (typeof filePath !== 'string' || !filePath || !path.isAbsolute(filePath) || filePath.includes('\0')) throw unavailable();
  const resolved = path.resolve(filePath);
  if (resolved !== filePath || path.basename(resolved) !== LOG_NAME) throw unavailable();
  const parent = path.dirname(resolved);
  const parentStat = preparePrivateDirectory(parent);
  return { filePath: resolved, parent, parentIdentity: { dev: parentStat.dev, ino: parentStat.ino } };
}

function assertCurrentDirectory(safe) {
  const stat = assertPrivateDirectory(safe.parent);
  if (stat.dev !== safe.parentIdentity.dev || stat.ino !== safe.parentIdentity.ino) throw unavailable();
  return stat;
}

function assertPrivateFile(filePath, parentIdentity) {
  let stat;
  try { stat = fs.lstatSync(filePath); } catch { throw unavailable(); }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES) throw unavailable();
  if (POSIX) {
    if (stat.uid !== process.getuid() || (stat.mode & 0o7777) !== FILE_MODE) throw unavailable();
  } else {
    assertWindowsPrivate(filePath, 'file');
  }
  const parentStat = fs.lstatSync(path.dirname(filePath));
  if (parentStat.dev !== parentIdentity.dev || parentStat.ino !== parentIdentity.ino) throw unavailable();
  return stat;
}

function readExisting(safe) {
  assertCurrentDirectory(safe);
  let before;
  try {
    before = assertPrivateFile(safe.filePath, safe.parentIdentity);
  } catch (error) {
    try { if (fs.lstatSync(safe.filePath)) throw error; } catch (statError) {
      if (statError && statError.code === 'ENOENT') return { bytes: 0, count: 0, identity: null, records: [] };
      throw error;
    }
  }

  const flags = fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK;
  let descriptor;
  try {
    descriptor = fs.openSync(safe.filePath, flags);
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino ||
        opened.size !== before.size || opened.size > MAX_FILE_BYTES ||
        (POSIX && (opened.uid !== process.getuid() || (opened.mode & 0o7777) !== FILE_MODE))) throw unavailable();
    const bytes = fs.readFileSync(descriptor);
    if (bytes.length !== opened.size) throw unavailable();
    if (bytes.length === 0) return { bytes: 0, count: 0, identity: { dev: opened.dev, ino: opened.ino }, records: [] };
    const text = bytes.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(bytes) || !text.endsWith('\n') || text.includes('\r')) throw unavailable();
    const lines = text.slice(0, -1).split('\n');
    if (!lines.length || lines.length > MAX_RECORDS) throw unavailable();
    const records = [];
    for (const line of lines) {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) throw unavailable();
      let record;
      try { record = JSON.parse(line); } catch { throw unavailable(); }
      if (!validateRecord(record) || JSON.stringify(record) !== line) throw unavailable();
      records.push(record);
    }
    return { bytes: opened.size, count: lines.length, identity: { dev: opened.dev, ino: opened.ino }, records };
  } catch (error) {
    if (error instanceof LinkRuleAuditError) throw error;
    throw unavailable();
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function appendSync(safe, record, line) {
  const state = readExisting(safe);
  if (state.count >= MAX_RECORDS || state.bytes + line.length > MAX_FILE_BYTES) throw unavailable();
  assertCurrentDirectory(safe);
  let descriptor;
  try {
    descriptor = fs.openSync(safe.filePath,
      fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | NOFOLLOW | NONBLOCK,
      FILE_MODE);
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.nlink !== 1 || opened.size !== state.bytes || opened.size + line.length > MAX_FILE_BYTES ||
        (state.identity && (opened.dev !== state.identity.dev || opened.ino !== state.identity.ino)) ||
        (POSIX && (opened.uid !== process.getuid() || (opened.mode & 0o7777) !== FILE_MODE))) throw unavailable();
    if (!state.identity && opened.size !== 0) throw unavailable();
    if (!POSIX) assertWindowsPrivate(safe.filePath, 'file');
    const written = fs.writeSync(descriptor, line, 0, line.length, null);
    if (written !== line.length) throw unavailable();
    fs.fsyncSync(descriptor);
    return record;
  } catch (error) {
    if (error instanceof LinkRuleAuditError) throw error;
    throw unavailable();
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function createDanmakuLinkRuleAudit({ filePath, now = Date.now } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const safe = assertSafePath(filePath);
  const queueKey = POSIX ? safe.filePath : safe.filePath.toLowerCase();

  function enqueue(operation) {
    const previous = queues.get(queueKey) ?? Promise.resolve();
    const current = previous.then(operation, operation);
    queues.set(queueKey, current);
    current.then(
      () => { if (queues.get(queueKey) === current) queues.delete(queueKey); },
      () => { if (queues.get(queueKey) === current) queues.delete(queueKey); },
    );
    return current;
  }

  async function append(input) {
    const draft = normalizedDraft(input);
    return enqueue(() => {
      const timestamp = now();
      if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > MAX_DATE_MS) throw unavailable();
      let at;
      try { at = new Date(timestamp).toISOString(); } catch { throw unavailable(); }
      const record = {
        version: 1,
        eventId: randomUUID(),
        at,
        action: draft.action,
        actorSubject: draft.actorSubject,
        source: draft.source,
        ruleId: ruleId(draft.host),
        rule: { host: draft.host, fromBucket: draft.fromBucket, toBucket: draft.toBucket },
      };
      const line = Buffer.from(`${JSON.stringify(record)}\n`, 'utf8');
      if (line.length > MAX_LINE_BYTES) throw invalid();
      return appendSync(safe, record, line);
    });
  }

  async function list(options = {}) {
    if (!hasOnlyKeys(options, new Set(['limit']))) throw invalid();
    const limit = Object.hasOwn(options, 'limit') ? options.limit : MAX_RECORDS;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RECORDS) throw invalid();
    return enqueue(() => {
      const { records } = readExisting(safe);
      return records.slice(Math.max(0, records.length - limit));
    });
  }

  return Object.freeze({ append, list });
}

module.exports = { createDanmakuLinkRuleAudit };
