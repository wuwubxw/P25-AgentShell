import http from 'node:http';
import { pathToFileURL } from 'node:url';

const MAX_BODY = 40000;

export function createRelay({ mode = 'mock', upstream = '', key = '', model = '', fetchImpl = fetch } = {}) {
  if (!['mock', 'live'].includes(mode)) throw new Error('mode must be mock or live');
  if (mode === 'live' && (!key || !model || !/^https:\/\//.test(upstream))) {
    throw new Error('live requires MODEL_BASE_URL=https://…, MODEL_API_KEY, MODEL_NAME');
  }
  const server = http.createServer(async (req, res) => {
    const respond = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    // Not a general proxy: one path, one schema, one upstream from trusted environment.
    if (req.method !== 'POST' || req.url !== '/ask') return respond(404, { error: 'NOT_FOUND' });
    if (req.headers.origin) return respond(403, { error: 'BROWSER_ORIGIN_NOT_ALLOWED' });
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
      return respond(415, { error: 'EXPECTED_JSON' });
    }
    let size = 0;
    const chunks = [];
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) { respond(413, { error: 'BODY_TOO_LARGE' }); return; }
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (_) { return respond(400, { error: 'INVALID_JSON' }); }
      if (!input || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 8000 ||
          Object.keys(input).some(k => k !== 'prompt')) {
        return respond(400, { error: 'INVALID_PROMPT' });
      }
      if (mode === 'mock') {
        return respond(200, { mode: 'mock', text: '网络已通：这是固定模拟响应，不是真实大模型推理。' });
      }
      const response = await fetchImpl(upstream.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, stream: false, max_tokens: 512, messages: [
          { role: 'system', content: 'You are a helpful assistant. Return text, never executable code.' },
          { role: 'user', content: input.prompt }
        ] })
      });
      if (!response.ok) return respond(502, { error: 'UPSTREAM_HTTP_ERROR' });
      // Bound the bytes read before parsing. No upstream body or API key goes into logs/errors.
      const reader = response.body.getReader();
      const parts = [];
      let bytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 65536) { await reader.cancel(); return respond(502, { error: 'UPSTREAM_TOO_LARGE' }); }
        parts.push(Buffer.from(value));
      }
      const result = JSON.parse(Buffer.concat(parts).toString('utf8'));
      const text = result.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || text.length > 16000) return respond(502, { error: 'BAD_MODEL_RESULT' });
      return respond(200, { mode: 'live', text });
    } catch (error) {
      if (!res.headersSent) respond(error?.name === 'TimeoutError' ? 504 : 502, { error: 'RELAY_FAILED' });
    }
  });
  server.requestTimeout = 35000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv.includes('--live') ? 'live' : 'mock';
  const server = createRelay({ mode, upstream: process.env.MODEL_BASE_URL, key: process.env.MODEL_API_KEY,
    model: process.env.MODEL_NAME });
  server.listen(8787, '127.0.0.1', () => console.log(`P25 relay: http://127.0.0.1:8787/ask [${mode}]`));
}
