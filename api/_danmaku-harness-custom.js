'use strict';

const dns = require('node:dns/promises');
const https = require('node:https');
const { BlockList, isIP } = require('node:net');
const { networkInterfaces } = require('node:os');
const { ReadableStream } = require('node:stream/web');

const URL_PATTERN = /^https:\/\/([a-z0-9.-]+)(?::443)?((?:\/[a-z0-9._~-]+)*\/?)$/iu;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const NON_PUBLIC_NAME = /(?:^|\.)(?:localhost|local|localdomain|localnet|internal|intranet|lan|home|home\.arpa|corp|private|onion|alt|test|invalid|example)$/u;
const MAX_BASE_LENGTH = 512;
const COMPLETIONS = '/chat/completions';
const API_RESOURCE = /\/(?:chat\/completions|models)$/u;
const blocked = new BlockList();
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');
// IANA special-purpose ranges, conservatively including their service-specific exceptions.
for (const [address, size] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, size, 'ipv4');
for (const [address, size] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20],
]) blocked.addSubnet(address, size, 'ipv6');
// Cloud platform infrastructure with a numerically public address.
blocked.addAddress('168.63.129.16', 'ipv4');

function parseUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_BASE_LENGTH + COMPLETIONS.length) return null;
  const text = value.trim();
  const matched = URL_PATTERN.exec(text);
  if (!matched) return null;
  const [, name, prefix] = matched;
  const host = name.toLowerCase();
  const labels = host.split('.');
  if (host.length > 253 || labels.length < 2 || !/^[a-z]/u.test(labels.at(-1)) ||
      !labels.every(label => DNS_LABEL.test(label)) || NON_PUBLIC_NAME.test(host) ||
      prefix.split('/').some(part => part === '.' || part === '..')) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  return url.hostname === host && url.pathname === (prefix || '/') && !url.port ? url : null;
}

function normalizeCustomEndpoint(value) {
  const url = parseUrl(value);
  if (!url || value.length > MAX_BASE_LENGTH) return '';
  const prefix = url.pathname.replace(/\/$/u, '');
  return API_RESOURCE.test(prefix) ? '' : url.origin + prefix;
}

function isPublic(address, family, local) {
  if (typeof address !== 'string' || address.includes('%') || isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address, 'ipv4') && !local.check(address, 'ipv4');
  return family === 6 && globalIPv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6') && !local.check(address, 'ipv6');
}

function streamBody(incoming) {
  const chunks = incoming[Symbol.asyncIterator]();
  let stopped = false;
  // Pull only on demand; Node 18's Readable.toWeb can close a cancelled controller twice.
  return new ReadableStream({
    start(controller) {
      incoming.once('error', error => {
        if (stopped) return;
        stopped = true;
        controller.error(error);
      });
    },
    async pull(controller) {
      if (stopped) return;
      try {
        const { value, done } = await chunks.next();
        if (stopped) return;
        if (done) { stopped = true; controller.close(); }
        else controller.enqueue(value);
      } catch (error) {
        if (stopped) return;
        stopped = true;
        controller.error(error);
      }
    },
    cancel() {
      stopped = true;
      incoming.destroy(); // Also wakes a pending chunks.next().
      return chunks.return().catch(() => {});
    },
  }, { highWaterMark: 0 });
}

function createPublicHarnessFetch({ lookup = dns.lookup, request = https.request, interfaces = networkInterfaces } = {}) {
  return async (value, { method, headers, body, signal } = {}) => {
    const url = parseUrl(value);
    if (!url || !((method === 'POST' && url.pathname.endsWith(COMPLETIONS)) ||
        (method === 'GET' && url.pathname.endsWith('/models')))) throw new Error('invalid_endpoint');
    signal?.throwIfAborted();
    const answers = await lookup(url.hostname, { all: true });
    signal?.throwIfAborted();
    const local = new BlockList();
    for (const adapter of Object.values(interfaces())) {
      for (const { address } of adapter ?? []) {
        const family = isIP(address);
        if (family) local.addAddress(address, family === 4 ? 'ipv4' : 'ipv6');
      }
    }
    if (!Array.isArray(answers) || !answers.length || !answers.every(entry =>
      entry && isPublic(entry.address, entry.family, local))) throw new Error('invalid_endpoint');
    // Connect directly to a vetted address, with no re-resolution, proxy, shared socket, or redirects.
    // Keep the configured hostname for HTTP routing, TLS SNI, and certificate verification.
    const { address, family } = answers.find(entry => entry.family === 4) ?? answers[0];
    const outgoing = { host: url.hostname, 'accept-encoding': 'identity' };
    for (const header of ['authorization', 'accept', 'content-type']) {
      if (typeof headers?.[header] === 'string') outgoing[header] = headers[header];
    }
    if (typeof body === 'string') outgoing['content-length'] = Buffer.byteLength(body);
    return new Promise((resolve, reject) => {
      const req = request({ hostname: address, family, port: 443, servername: url.hostname, rejectUnauthorized: true,
        path: url.pathname, method, headers: outgoing, agent: false, signal }, response => {
        const status = response.statusCode;
        const encoding = response.headers['content-encoding'];
        if ((status >= 300 && status < 400) || (encoding && encoding !== 'identity')) {
          response.destroy();
          reject(new Error('invalid_response'));
          return;
        }
        try {
          const headers = new Headers();
          for (const header of ['content-type', 'content-length', 'retry-after']) {
            if (typeof response.headers[header] === 'string') headers.set(header, response.headers[header]);
          }
          resolve({ status, headers, body: streamBody(response) });
        } catch {
          response.destroy();
          reject(new Error('invalid_response'));
        }
      });
      req.once('error', reject);
      req.end(body);
    });
  };
}

const publicHarnessFetch = createPublicHarnessFetch();
module.exports = { normalizeCustomEndpoint, createPublicHarnessFetch, publicHarnessFetch };
