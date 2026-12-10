'use strict';

const { randomBytes } = require('node:crypto');

const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const fetchSites = new Set(['same-origin', 'same-site', 'cross-site', 'none']);

function beginAdminDiagnostic(req, res, { route, host, origin, write }) {
  const requestId = randomBytes(16).toString('hex');
  const started = process.hrtime.bigint();
  const method = methods.has(req.method) ? req.method : 'other';
  const fetchSite = req.headers['sec-fetch-site'];
  const forwardedProto = req.headers['x-forwarded-proto'];
  let reason;
  let recordSuccess = false;
  let recorded = false;

  res.setHeader('X-Request-ID', requestId);
  res.once('finish', () => record(false));
  res.once('close', () => {
    if (!res.writableFinished) record(true);
  });

  function record(aborted) {
    if (recorded) return;
    recorded = true;
    const status = aborted && !res.headersSent ? null : res.statusCode;
    if (!aborted && !recordSuccess && !reason && status < 400) return;
    if (!aborted && !reason && status === 404 && route === 'other') return;
    const retryAfter = Number(res.getHeader('Retry-After'));
    write({
      event: 'admin_request', requestId, time: new Date().toISOString(),
      route, host, origin, method, status, aborted,
      fetchSite: fetchSites.has(fetchSite) ? fetchSite : fetchSite ? 'other' : 'missing',
      forwardedProto: forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : forwardedProto ? 'other' : 'missing',
      reason: reason || (aborted ? 'client_disconnected' : status >= 500 ? 'server_error' :
        status === 429 ? 'rate_limited' : status === 401 ? 'session_required' :
        status === 403 ? 'permission_denied' : status >= 400 ? 'request_rejected' : 'completed'),
      durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
      ...(Number.isSafeInteger(retryAfter) && retryAfter > 0 ? { retryAfter } : {}),
    });
  }

  return {
    requestId,
    note(value) { reason = value; },
    recordSuccess() { recordSuccess = true; },
  };
}

module.exports = { beginAdminDiagnostic };
