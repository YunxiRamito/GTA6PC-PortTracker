'use strict';

const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

const VERSION = 'v1';
const PROOF_TTL_MS = 60_000;
const MAX_PROOF_LENGTH = 1024;
const ASCII_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const DNS_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const STAFF = new Set(['moderator', 'admin', 'owner']);

function isMirrorStaffRole(value) { return STAFF.has(value); }

function isMirrorAccountId(value) {
  return typeof value === 'string' && ASCII_ID.exec(value)?.[0] === value;
}

function isMirrorOrigin(value) {
  if (typeof value !== 'string' || value.length > 272) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && DNS_NAME.test(url.hostname);
  } catch {
    return false;
  }
}

function proofKey(relayKey) {
  if (typeof relayKey !== 'string' || !relayKey.trim() || Buffer.byteLength(relayKey) > 4096) {
    throw new TypeError('Mirror enrollment requires the provisioned relay key');
  }
  // Do not use the raw relay key as the MAC key for browser-visible proofs.
  return createHmac('sha256', relayKey).update('gta6-tracker\0mirror-owner-enrollment\0v1').digest();
}

function mac(key, input) {
  return createHmac('sha256', key).update(input).digest();
}

function decodeCanonical(value, bytes) {
  if (!BASE64URL.test(value)) return null;
  const decoded = Buffer.from(value, 'base64url');
  if ((bytes !== undefined && decoded.length !== bytes) || decoded.toString('base64url') !== value) return null;
  return decoded;
}

function isTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// Server-side only: take the exact ID and role from a verified staff session,
// never from the request body. The current owner-only primary caller omits role;
// callers admitting any other role must pass the verified role explicitly.
function signMirrorEnrollment(relayKey, identity) {
  const { accountId, origin, now = Date.now } = identity;
  const role = Object.hasOwn(identity, 'role') ? identity.role : 'owner';
  if (!isMirrorAccountId(accountId) || !isMirrorStaffRole(role) || !isMirrorOrigin(origin) || typeof now !== 'function') {
    throw new TypeError('Mirror enrollment requires a staff account and an exact HTTPS origin');
  }
  const issuedAt = now();
  const expiresAt = issuedAt + PROOF_TTL_MS;
  if (!isTimestamp(issuedAt) || !isTimestamp(expiresAt)) throw new TypeError('Invalid enrollment clock');
  const nonce = randomBytes(24).toString('base64url');
  const claims = { accountId, role, origin, issuedAt, expiresAt, nonce };
  const input = `${VERSION}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return `${input}.${mac(proofKey(relayKey), input).toString('base64url')}`;
}

function createMirrorEnrollmentVerifier(relayKey, origin) {
  if (!isMirrorOrigin(origin)) throw new TypeError('Expected the exact HTTPS mirror origin');
  const key = proofKey(relayKey);
  return function verify(proof, at) {
    if (typeof proof !== 'string' || proof.length > MAX_PROOF_LENGTH || !isTimestamp(at)) return null;
    const parts = proof.split('.');
    if (parts.length !== 3 || parts[0] !== VERSION) return null;
    const [, payload, signature] = parts;
    const supplied = decodeCanonical(signature, 32);
    if (!supplied || !timingSafeEqual(supplied, mac(key, `${VERSION}.${payload}`))) return null;
    const bytes = decodeCanonical(payload);
    if (!bytes) return null;
    try {
      const { accountId, role, origin: audience, issuedAt, expiresAt, nonce } = JSON.parse(bytes.toString('utf8'));
      if (!isMirrorAccountId(accountId) || !isMirrorStaffRole(role) || audience !== origin ||
          !isTimestamp(issuedAt) || !isTimestamp(expiresAt) || issuedAt > at || expiresAt <= at ||
          expiresAt - issuedAt > PROOF_TTL_MS || typeof nonce !== 'string' || !decodeCanonical(nonce, 24)) return null;
      // Require the exact signer encoding (no extra or duplicate claims).
      const encoded = Buffer.from(JSON.stringify({ accountId, role, origin, issuedAt, expiresAt, nonce }));
      if (!bytes.equals(encoded)) return null;
      return { accountId, role, origin: audience, expiresAt, nonce };
    } catch {
      return null;
    }
  };
}

module.exports = { signMirrorEnrollment, createMirrorEnrollmentVerifier, isMirrorAccountId, isMirrorStaffRole, PROOF_TTL_MS };
