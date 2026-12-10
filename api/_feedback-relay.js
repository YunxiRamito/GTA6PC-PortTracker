'use strict';

const { ContentError } = require('./_content');

const PUBLIC_FEEDBACK_ROUTES = new Map([
  ['/api/site-notices', 'GET'],
  ['/api/feedback', 'POST'],
  ['/api/feedback/replies', 'GET'],
  ['/api/feedback/replies/read', 'POST'],
]);
const MAX_RELAY_BODY = 16 * 1024;
const MAX_RELAY_RESPONSE = 192 * 1024;

function createFeedbackRelay({ origin, fetchUpstream, readJson, sendJson }) {
  return async function relayFeedback(req, res, pathname) {
    const method = PUBLIC_FEEDBACK_ROUTES.get(pathname);
    if (req.method !== method) return sendJson(res, 405, { error: '不支持此操作' }, { Allow: method, Connection: 'close' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return sendJson(res, 403, { error: '请在本站使用反馈功能' }, { Connection: 'close' });
    const headers = { Accept: 'application/json', 'Cache-Control': 'no-cache' };
    if (pathname !== '/api/site-notices') {
      const token = req.headers['x-feedback-client'];
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
        return sendJson(res, 400, { error: '无法识别此浏览器，请刷新后重试' }, { Connection: 'close' });
      }
      headers['X-Feedback-Client'] = token;
    }

    try {
      let body;
      if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(await readJson(req, MAX_RELAY_BODY));
      }
      // The destination and paths come from local configuration and the route table only.
      const response = await fetchUpstream(origin + pathname, {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(4500),
      });
      if (response.status === 204) {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (!response.body || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel();
        throw new Error('Invalid response from feedback upstream');
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > MAX_RELAY_RESPONSE) throw new Error('Feedback response is too large');
        chunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
      const retry = response.headers.get('Retry-After');
      return sendJson(res, response.status, payload, /^\d+$/.test(retry || '') ? { 'Retry-After': retry } : {}, req);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof ContentError) return sendJson(res, error.status, { error: error.message }, { Connection: 'close' });
      return sendJson(res, 503, { error: '反馈或通知暂时不可用，请稍后再试' }, { Connection: 'close' });
    }
  };
}

module.exports = { PUBLIC_FEEDBACK_ROUTES, createFeedbackRelay };
