import crypto from 'node:crypto';

// IP hash salt: a per-process random secret combined with the CURRENT UTC day
// at hash time. Within one process-day the hash is stable (distinct clients
// are countable); it never links a client across days, and it changes on
// restart (the usage rollup labels weeks with restarts as upper bounds).
const PROC_SALT = crypto.randomBytes(8).toString('hex');
function ipHash(ip) {
  const day = new Date().toISOString().slice(0, 10);
  return crypto.createHash('sha256').update(String(ip) + PROC_SALT + ':' + day).digest('hex').slice(0, 12);
}

// What the access log may say about how a request asked for its protocol: the JSON-RPC method when
// it is a plain protocol token, the revision named by the MCP-Protocol-Version header and by the
// per-request envelope (params._meta) when it is a date, and whether the Mcp-Method header was
// there. Anything else becomes a fixed word, so nothing a client writes freely reaches the log.
// It answers one question before the 2026-07-28 engine is added: which clients ask for it first.
const REVISION = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN = /^[A-Za-z][A-Za-z0-9_./-]{0,39}$/;
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const shown = (v) => (typeof v === 'string' && REVISION.test(v.trim()) ? v.trim() : '(other)');
export function routeShape(req) {
  const body = req._body === true ? req.body : undefined; // body-parser marks the bodies it parsed
  const rpc = Array.isArray(body) ? '(batch)' : isObject(body) && typeof body.method === 'string' ? (TOKEN.test(body.method) ? body.method : '(other)') : '(none)';
  const header = req.headers['mcp-protocol-version'];
  const meta = (m) => (isObject(m) && isObject(m.params) && isObject(m.params._meta) ? m.params._meta : undefined);
  const first = Array.isArray(body) ? body.find((m) => meta(m) && Object.hasOwn(meta(m), VERSION_KEY)) : body;
  const envelope = meta(first) && Object.hasOwn(meta(first), VERSION_KEY) ? shown(meta(first)[VERSION_KEY]) : undefined;
  return {
    rpc,
    ...(typeof header === 'string' && { hv: shown(header) }),
    mm: req.headers['mcp-method'] !== undefined,
    env: envelope !== undefined,
    ...(envelope !== undefined && { ev: envelope }),
  };
}

export function accessLog(req, res, next) {
  const start = process.hrtime.bigint();

  const ip = (req.headers['cf-connecting-ip'] || req.ip || req.socket?.remoteAddress || '0.0.0.0');

  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1_000_000;
    const line = {
      t: new Date().toISOString(),
      evt: 'http',
      m: req.method,
      p: req.path,
      s: res.statusCode,
      ms: Math.round(ms * 10) / 10,
      ip_h: ipHash(ip),
      ua: (req.headers['user-agent'] || '').slice(0, 80),
    };
    // Which engine answered a POST /mcp: 'legacy' (old SDK) or 'modern' (2026-07-28). Counting these per week
    // is what tells when the old SDK can be retired.
    if (res.locals?.era) line.era = res.locals.era;
    // How the request asked for its protocol. Shape only, never content. The router's own facts (routeFacts in
    // lib/era.mjs) when it ran; otherwise the same shape read here (routeShape below), for requests refused earlier.
    if (res.locals?.route) line.route = res.locals.route;
    else if (req.method === 'POST' && req.path === '/mcp') {
      try { line.route = routeShape(req); } catch { /* the line simply has no route facts */ }
    }
    process.stdout.write(JSON.stringify(line) + '\n');
  });

  next();
}
