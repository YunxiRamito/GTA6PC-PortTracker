/* Private main-host-only award transport; never mount it on a web listener. */
'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { ContentError } = require('./_content');

const RECORD_ID = /^[A-Za-z0-9]{5,24}$/;
const REPO = /^[a-z\d-]{1,39}\/[a-z\d_.-]{1,100}$/i;
const MAX_PENDING = 4;
const SOURCE_TIMEOUT_MS = 12_000;
const fail = (status, code) => new ContentError(status, code);

function send(res, status, body) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
  res.end(JSON.stringify(body));
}

function createStarScoutHandler({ resolveSubmission, findAccountByUid, isPublicRepository, rankGrants, readJson, log = () => {} }) {
  let pending = 0;
  return async (req, res) => {
    if (!['/grant', '/check'].includes(req.url)) return send(res, 404, { status: 'not_found' });
    if (req.method !== 'POST') return send(res, 405, { status: 'method_not_allowed' });
    if (req.headers.host !== 'localhost' || req.headers['x-vi-star-scout'] !== '1' ||
        ['origin', 'cookie', 'authorization', 'sec-fetch-site', 'upgrade'].some(name => Object.hasOwn(req.headers, name))) {
      return send(res, 403, { status: 'forbidden' });
    }
    if (pending >= MAX_PENDING) return send(res, 503, { status: 'busy' });
    pending++;
    try {
      const body = await readJson(req, 256);
      if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 ||
          typeof body.recordId !== 'string' || !RECORD_ID.test(body.recordId)) throw fail(400, 'invalid_request');
      const { recordId } = body;
      const row = await resolveSubmission(recordId);
      if (!row) throw fail(404, 'submission_not_found');
      if (!Number.isSafeInteger(row.uid) || row.uid < 1 || typeof row.repo !== 'string' || !REPO.test(row.repo)) {
        throw fail(422, 'submission_not_eligible');
      }
      if (!await isPublicRepository(row.repo)) throw fail(422, 'unknown_repository');
      const account = await findAccountByUid(row.uid);
      if (!account) throw fail(404, 'account_not_found');
      if (req.url === '/check') {
        const tags = await rankGrants.get(account.id);
        return send(res, 200, { status: tags.includes('star-scout') ? 'already_granted' : 'eligible' });
      }
      const result = await rankGrants.grantStarScout({ accountId: account.id, recordId });
      return send(res, result === 'granted' ? 201 : result === 'revoked' ? 409 : 200, { status: result });
    } catch (error) {
      const status = error instanceof ContentError ? error.status : 503;
      if (status >= 500) log(error);
      const code = error instanceof ContentError && /^[a-z_]+$/.test(error.message) ? error.message
        : status === 400 || status === 413 || status === 415 ? 'invalid_request'
          : status === 404 ? 'account_not_found' : status === 409 ? 'submission_conflict'
            : status === 422 ? 'submission_not_eligible' : 'unavailable';
      return send(res, status, { status: code });
    } finally {
      pending--;
    }
  };
}

function createStarScoutSource(socketPath) {
  return recordId => new Promise((resolve, reject) => {
    const payload = JSON.stringify({ recordId });
    const error = () => fail(503, 'source_unavailable');
    const req = http.request({ socketPath, path: '/verify', method: 'POST', agent: false, headers: {
      Host: 'localhost', 'X-VI-Star-Scout-Source': '1', 'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload), Connection: 'close',
    } }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 1024) req.destroy(error());
        else chunks.push(chunk);
      });
      res.once('error', () => reject(error()));
      res.once('aborted', () => reject(error()));
      res.once('end', () => {
        if (res.statusCode === 404) return resolve(null);
        if (res.statusCode === 422) return reject(fail(422, 'submission_not_eligible'));
        if (res.statusCode !== 200 || bytes > 1024) return reject(error());
        try { return resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { return reject(error()); }
      });
    });
    const timeout = setTimeout(() => req.destroy(error()), SOURCE_TIMEOUT_MS);
    timeout.unref();
    req.once('error', () => reject(error()));
    req.once('close', () => clearTimeout(timeout));
    req.end(payload);
  });
}

async function startStarScoutSocket({ runtimeDir, handler }) {
  if (typeof process.getuid !== 'function') throw new Error('Star Scout requires a POSIX filesystem socket');
  const directory = path.join(runtimeDir, '.star-scout');
  await fs.mkdir(directory, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const owned = await fs.lstat(directory);
  if (!owned.isDirectory() || owned.uid !== process.getuid() || (owned.mode & 0o077)) {
    throw new Error('Star Scout socket directory is not owner-only');
  }
  const socket = path.join(directory, 'grant.sock');
  const current = await fs.lstat(socket).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (current) {
    if (!current.isSocket() || current.uid !== process.getuid()) throw new Error('Unexpected Star Scout socket path');
    const idle = await new Promise((resolve, reject) => {
      const probe = net.createConnection(socket);
      probe.once('connect', () => { probe.destroy(); resolve(false); });
      probe.once('error', error => {
        if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') resolve(true);
        else reject(error);
      });
      probe.setTimeout(1000, () => probe.destroy(new Error('Star Scout socket probe timed out')));
    });
    if (!idle) throw new Error('Star Scout socket already in use');
    await fs.unlink(socket).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  const server = http.createServer({ requestTimeout: 5000, headersTimeout: 5000 }, handler);
  server.maxConnections = 8;
  server.setTimeout(15000, socket => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socket, () => { server.removeListener('error', reject); resolve(); });
  });
  try { await fs.chmod(socket, 0o600); }
  catch (error) { server.close(); throw error; }
  return server;
}

module.exports = { createStarScoutHandler, createStarScoutSource, startStarScoutSocket };
