import http from 'node:http';
const html = (title, body = '') => '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><h2>' + title + '</h2>' + body;
http.createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.url === '/ask' && req.method === 'POST') {
    if (req.headers.origin) { res.statusCode = 403; return res.end('ORIGIN_NOT_ALLOWED'); }
    let body = '', bytes = 0;
    req.on('data', chunk => { bytes += chunk.length; if (bytes <= 40000) body += chunk; });
    req.on('end', () => {
      try {
        const input = JSON.parse(body);
        if (bytes > 40000 || typeof input.prompt !== 'string' || !input.prompt.trim()) throw new Error('BAD_INPUT');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        setTimeout(() => { if (!res.destroyed) res.end(JSON.stringify({ mode: 'mock', text: '本机验收服务已收到问题。' })); }, 3000);
      } catch (_) { res.statusCode = 400; res.end('BAD_INPUT'); }
    });
    return;
  }
  if (req.url === '/ok') return res.end(html('A 平台正常测试页', '<p>仅验证宿主，不执行业务操作。</p>'));
  if (req.url === '/missing-image') return res.end(html('A 平台子资源测试页', '<img src="/missing.png?case=' + Date.now() + '" alt="故意缺失的子资源">'));
  if (req.url === '/slow') return setTimeout(() => res.end(html('A 平台延迟测试页')), 3000);
  if (req.url === '/http-error') { res.statusCode = 503; return res.end(html('故意返回 HTTP 503')); }
  res.statusCode = 404;
  res.end(html('故意返回 HTTP 404'));
}).listen(8788, '127.0.0.1', () => console.log('P25 platform fixtures: http://127.0.0.1:8788 [local-only]'));
