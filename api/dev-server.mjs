// Local runner for the Vercel function in api/query.js — lets you exercise the
// exact proxy handler without deploying. Adapts Node's http req/res to the
// minimal Vercel (req.body / res.status().json()) shape the handler expects.
//
//   export DATABASE_URL="$(cat db/.neon_web_ro_dsn.txt)"
//   node api/dev-server.mjs           # listens on http://localhost:3100/api/query
import http from 'node:http';
import handler from './query.mjs';

const PORT = Number(process.env.PORT || 3100);

const server = http.createServer(async (req, res) => {
  if (req.url !== '/api/query') {
    res.statusCode = 404;
    return res.end('not found');
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  req.body = Buffer.concat(chunks).toString('utf8');

  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (obj && obj.error) {
      let sql = '';
      try { sql = JSON.parse(req.body).sql; } catch {}
      console.error('\n--- QUERY FAILED ---\n' + obj.error + '\nSQL:\n' + sql + '\n');
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(obj));
    return res;
  };

  try {
    await handler(req, res);
  } catch (e) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: String((e && e.message) || e) }));
  }
});

server.listen(PORT, () => console.log(`proxy dev server on http://localhost:${PORT}/api/query`));
