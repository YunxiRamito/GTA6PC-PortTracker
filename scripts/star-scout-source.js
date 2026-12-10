'use strict';

const { execFile } = require('node:child_process');
const { chmodSync, lstatSync } = require('node:fs');
const http = require('node:http');

const RUNTIME_DIR = '/run/vi-star-scout-source';
const SOCKET_PATH = `${RUNTIME_DIR}/verify.sock`;
const MCP_CWD = '/root/apps/dsh/data/tencent-docs-mcp';
const MCP_PATH = `${MCP_CWD}/mcporter`;
const MCP_ENV = Object.freeze({
  HOME: '/root', USER: 'root', LOGNAME: 'root', LANG: 'C.UTF-8',
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
});
const MCP_TIMEOUT_MS = 8_000;
const MAX_MCP_OUTPUT_BYTES = 128 * 1024;
const MAX_BODY_BYTES = 256;
const MAX_CONNECTIONS = 16;
const MAX_IN_FLIGHT = 2;
const REQUEST_TIMEOUT_MS = 1_500;
const RECORD_ID = /^[A-Za-z0-9]{5,24}$/;
const REPO = /^(?=[A-Za-z0-9-]{1,39}\/)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\/[A-Za-z0-9._-]{1,100}$/;
const ENVELOPE_KEYS = new Set(['error', 'has_more', 'next', 'records', 'total', 'trace_id']);
const ONE_STRING_PROPERTY = /^\s*\{\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/;

const failure = (status, error) => ({ status, body: { error } });
const invalidRequest = () => failure(400, 'invalid_request');
const ineligibleRecord = () => failure(422, 'ineligible_record');
const sourceUnavailable = () => failure(503, 'source_unavailable');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isRecordId = value => typeof value === 'string' && RECORD_ID.test(value);

function cellValue(fields, title, key) {
  const cells = fields.filter(cell => cell.field === title);
  if (cells.length !== 1 || Object.keys(cells[0]).length !== 2 || !Object.hasOwn(cells[0], key)) return null;
  return cells[0][key];
}

function items(value) {
  return isObject(value) && Object.keys(value).length === 1 && Array.isArray(value.items) ? value.items : [];
}

function singleOption(fields, title) {
  const options = items(cellValue(fields, title, 'option_value'));
  if (options.length !== 1 || !isObject(options[0])) return null;
  const option = options[0];
  return typeof option.id === 'string' && option.id && typeof option.text === 'string' ? option : null;
}

function hasReport(fields) {
  const segments = items(cellValue(fields, '测评报告（.md）', 'text_value'));
  const text = segments.filter(part => isObject(part) && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text).join('').trim();
  // A URL or a filename left over from the former attachment column isn't report text.
  return /[^\s\p{Cc}\p{Cf}]/u.test(text) && !/^[\p{L}\p{N}_.-]+\.(?:md|markdown)$/iu.test(text);
}

function recipientUid(fields) {
  // Only this computed lookup of the self-entered numeric column is a recipient
  // source. It does not establish control of the corresponding site account.
  const value = cellValue(fields, 'UID', 'computed_value');
  if (!isObject(value) || Object.keys(value).length !== 6 || value.has_number !== true ||
      value.has_bool !== false || value.bool_value !== false || value.is_error !== false ||
      !Number.isSafeInteger(value.number) || value.number <= 0 || value.text !== String(value.number)) return null;
  return value.number;
}

function parseMcpResponse(stdout, recordId) {
  if (!isRecordId(recordId)) return invalidRequest();
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout) > MAX_MCP_OUTPUT_BYTES) return sourceUnavailable();
  let payload;
  try { payload = JSON.parse(stdout); } catch { return sourceUnavailable(); }
  // This is the installed mcporter JSON success envelope for an unprojected lookup.
  if (!isObject(payload) || Object.keys(payload).some(key => !ENVELOPE_KEYS.has(key)) ||
      payload.error !== '' || payload.has_more !== false || payload.next !== 0 ||
      !Array.isArray(payload.records) || payload.total !== payload.records.length) return sourceUnavailable();
  if (payload.total === 0) return failure(404, 'not_found');
  if (payload.total !== 1) return sourceUnavailable();
  const row = payload.records[0];
  if (!isObject(row) || row.record_id !== recordId || !Array.isArray(row.field_values) ||
      row.field_values.some(cell => !isObject(cell) || typeof cell.field !== 'string')) return sourceUnavailable();

  const fields = row.field_values;
  const consent = singleOption(fields, '同意用于网站进度分析');
  if (consent?.id !== 'oQ2QEd' || consent.text !== '是' || !hasReport(fields)) return ineligibleRecord();
  const repo = singleOption(fields, '仓库')?.text;
  if (!repo || !REPO.test(repo) || /\/(?:\.|\.\.)$|\.(?:git|wiki)$/i.test(repo)) return ineligibleRecord();
  const uid = recipientUid(fields);
  // 已处理 is deliberately not consulted: awarding is independent of publication.
  return uid === null ? ineligibleRecord() : { status: 200, body: { uid, repo } };
}

async function verifyRecord(recordId, execFileImpl = execFile) {
  if (!isRecordId(recordId)) return invalidRequest();
  const args = ['call', 'tencent-docs', 'smartsheet.list_records', '--args', JSON.stringify({
    file_id: 'WEOvrwzxvJdi', sheet_id: 'tnAxs3', record_ids: [recordId], include_computed_values: true,
    // No field projection: Tencent can omit computed lookup cells with a projection.
  })];
  try {
    const stdout = await new Promise((resolve, reject) => {
      execFileImpl(MCP_PATH, args, {
        cwd: MCP_CWD, env: MCP_ENV, shell: false, encoding: 'utf8',
        timeout: MCP_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_MCP_OUTPUT_BYTES,
      }, (error, output, stderr) => {
        if (error || stderr !== '') reject(new Error('source unavailable'));
        else resolve(output);
      });
    });
    return parseMcpResponse(stdout, recordId);
  } catch {
    return sourceUnavailable();
  }
}

function readRecordId(raw) {
  // JSON.parse alone silently accepts duplicate keys. The wire schema has exactly
  // one string property; JSON.parse still validates escapes and JSON whitespace.
  if (!ONE_STRING_PROPERTY.test(raw)) return null;
  try {
    const { recordId } = JSON.parse(raw);
    return isRecordId(recordId) ? recordId : null;
  } catch {
    return null;
  }
}

function singleHeader(req, name) {
  let value;
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() !== name) continue;
    if (value !== undefined) return undefined;
    value = req.rawHeaders[i + 1];
  }
  return value;
}

function send(res, result) {
  if (res.destroyed || res.writableEnded) return;
  const body = JSON.stringify(result.body);
  res.writeHead(result.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    Connection: 'close',
    ...(result.status === 405 ? { Allow: 'POST' } : {}),
  });
  res.end(body);
}

function createVerifierServer({ execFileImpl = execFile } = {}) {
  let inFlight = 0;
  const server = http.createServer({
    maxHeaderSize: 2_048,
    headersTimeout: REQUEST_TIMEOUT_MS,
    requestTimeout: REQUEST_TIMEOUT_MS,
    connectionsCheckingInterval: 250,
  }, (req, res) => {
    req.once('error', () => res.destroy());
    if (req.url !== '/verify') return send(res, failure(404, 'not_found'));
    if (req.method !== 'POST') return send(res, failure(405, 'method_not_allowed'));
    // These checks prevent protocol misuse; the Unix socket permissions enforce access.
    if (singleHeader(req, 'host') !== 'localhost' || singleHeader(req, 'x-vi-star-scout-source') !== '1') {
      return send(res, invalidRequest());
    }
    if (singleHeader(req, 'content-type')?.toLowerCase() !== 'application/json' ||
        req.headers['content-encoding'] !== undefined) {
      return send(res, failure(415, 'unsupported_media_type'));
    }
    if (req.headers['transfer-encoding'] !== undefined && req.headers['transfer-encoding'].toLowerCase() !== 'chunked') {
      return send(res, invalidRequest());
    }
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) return send(res, failure(413, 'body_too_large'));

    let length = 0;
    const chunks = [];
    req.on('data', chunk => {
      length += chunk.length;
      if (length > MAX_BODY_BYTES) {
        req.pause();
        send(res, failure(413, 'body_too_large'));
      } else {
        chunks.push(chunk);
      }
    });
    req.once('end', async () => {
      if (res.destroyed || res.writableEnded) return;
      const id = req.rawTrailers.length ? null : readRecordId(Buffer.concat(chunks, length).toString('utf8'));
      if (id === null) return send(res, invalidRequest());
      if (inFlight >= MAX_IN_FLIGHT) return send(res, failure(503, 'source_busy'));
      inFlight += 1;
      try {
        send(res, await verifyRecord(id, execFileImpl));
      } finally {
        inFlight -= 1;
      }
    });
  });
  server.maxConnections = MAX_CONNECTIONS;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(REQUEST_TIMEOUT_MS + MCP_TIMEOUT_MS + 1_000, socket => socket.destroy());
  server.on('checkContinue', (req, res) => send(res, failure(417, 'expectation_failed')));
  server.on('checkExpectation', (req, res) => send(res, failure(417, 'expectation_failed')));
  server.on('upgrade', (req, socket) => socket.destroy());
  server.on('connect', (req, socket) => socket.destroy());
  return server;
}

function start() {
  if (process.platform !== 'linux' || process.geteuid() !== 0 || process.getegid() === 0) throw new Error('invalid service identity');
  const group = process.getegid();
  const directory = lstatSync(RUNTIME_DIR);
  if (!directory.isDirectory() || directory.uid !== 0 || directory.gid !== group || (directory.mode & 0o7777) !== 0o750) {
    throw new Error('invalid runtime directory');
  }
  // The directory is not group-writable. Start root-only and grant the service
  // group access after checking the inode. Do not unlink a pre-existing listener.
  process.umask(0o077);
  const server = createVerifierServer();
  server.on('error', failService);
  server.listen({ path: SOCKET_PATH, backlog: MAX_CONNECTIONS }, () => {
    try {
      const socket = lstatSync(SOCKET_PATH);
      if (!socket.isSocket() || socket.uid !== 0 || socket.gid !== group) throw new Error('invalid socket identity');
      chmodSync(SOCKET_PATH, 0o660);
    } catch {
      failService();
    }
  });
}

function failService() {
  console.error('vi-star-scout-source: service unavailable');
  process.exit(1);
}

if (require.main === module) {
  try { start(); } catch { failService(); }
}

module.exports = { createVerifierServer, parseMcpResponse, verifyRecord, SOCKET_PATH };
