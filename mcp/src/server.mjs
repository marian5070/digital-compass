// digital-compass-mcp — Streamable HTTP stateless, după scheletul rotv-mcp
// (validat în producție). Server + transport noi per POST, bind doar loopback.
//
// One URL, two engines (see lib/era.mjs for who answers what):
//   - handshake-era clients are answered by the old SDK, on the same code path as before;
//   - 2026-07-28 clients are answered by the new SDK, strict, with the skills extension.
// Both engines register the SAME modules: tools/index.mjs and resources/index.mjs.
// Skills come from one folder (SKILLS_DIR, by default <repository>/skills) and are served over MCP
// to 2026-07-28 clients only.
import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SUPPORTED_PROTOCOL_VERSIONS as LEGACY_REVISIONS } from '@modelcontextprotocol/sdk/types.js';
import { createMcpHandler, McpServer as ModernServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';

import { getIndex, getIndexLoadedAt } from './data/loader.mjs';
import { registerTools } from './tools/index.mjs';
import { registerResources } from './resources/index.mjs';
import { rateLimit } from './middleware/rate-limit.mjs';
import { authOptional } from './middleware/auth.mjs';
import { accessLog } from './middleware/log.mjs';
import { buildServerCard, serverCardHandler } from './lib/server-card.mjs';
import { finalErrorHandler } from './middleware/errors.mjs';
import { eraOf, routeFacts } from './lib/era.mjs';

const VERSION = '0.5.0';
const BODY_LIMIT = 256 * 1024;

const failure = (evt, err) => process.stderr.write(JSON.stringify({
  t: new Date().toISOString(), evt, err: err?.message, stack: (err?.stack || '').slice(0, 500),
}) + '\n');

getIndex(); // fail-fast dacă dist/ nu e construit

// --- skills: one folder, read once at start. No folder, no skills; everything else works. ---
const SKILLS_DIR = process.env.SKILLS_DIR || fileURLToPath(new URL('../../skills', import.meta.url));
const skills = existsSync(SKILLS_DIR) ? await loadSkills(SKILLS_DIR, { strict: true }) : null;

// --- the new engine: 2026-07-28 only; anything older is refused there and never reaches it anyway ---
const modernHandler = createMcpHandler(() => {
  const server = new ModernServer({ name: 'digital-compass-mcp', version: VERSION }, skills ? { extensions: [skills] } : {});
  registerTools(server);
  registerResources(server);
  return server;
}, { legacy: 'reject', responseMode: 'json', maxRequestBodySize: BODY_LIMIT });
const modern = toNodeHandler(modernHandler, { maxRequestBodySize: BODY_LIMIT });

// The revisions the new engine serves, asked of the engine itself: it names them in the refusal it
// gives a handshake. Nothing is written down here, so the server card cannot drift from the SDK.
async function modernRevisions() {
  try {
    const res = await modernHandler.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: LEGACY_REVISIONS[0], capabilities: {}, clientInfo: { name: 'self-check', version: VERSION } } }),
    }));
    const supported = (await res.json())?.error?.data?.supported;
    if (Array.isArray(supported) && supported.length && supported.every((v) => typeof v === 'string')) return supported;
    throw new Error('the new engine did not name the revisions it serves');
  } catch (err) {
    failure('card.modern-revisions-unknown', err);
    return [];
  }
}
const PROTOCOL_VERSIONS = [...(await modernRevisions()), ...LEGACY_REVISIONS];

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  next();
});

app.use(express.json({ limit: '256kb' }));
app.use(accessLog);
// MCP Server Card (SEP-2127): metadate publice de descoperire, la locația
// rezervată <url-mcp>/server-card, generate din server.json. Înaintea
// limitatorului: scannerele și registrele trebuie să-l poată citi mereu.
// Manifestul /.well-known/mcp.json rămâne neschimbat.
const serverCard = buildServerCard(new URL('../server.json', import.meta.url), {
  name: 'digital-compass-mcp',
  version: VERSION,
  capabilities: { tools: { listChanged: true }, resources: { listChanged: true } }, // ce anunță serverul la initialize
  protocolVersions: PROTOCOL_VERSIONS,
});
app.get('/mcp/server-card', serverCardHandler(serverCard));

app.use(rateLimit({ rpm: Number(process.env.RATE_LIMIT_RPM || 60) }));
app.use(authOptional);

// Domain verification pentru OpenAI Apps (ChatGPT plugin directory).
// Portalul cere tokenul ca text simplu la /.well-known/openai-apps-challenge;
// cloudflared rutează exact această cale către noi. Token setat prin env +
// pm2 restart la momentul submisiei — fără rebuild de frontend.
app.get('/.well-known/openai-apps-challenge', (_req, res) => {
  const token = process.env.OPENAI_APPS_CHALLENGE;
  if (!token) return res.status(404).type('text/plain').send('not configured');
  res.type('text/plain').send(token);
});

app.get('/mcp/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'digital-compass-mcp',
    version: VERSION,
    uptime_s: Math.round(process.uptime()),
    content_built_at: getIndexLoadedAt()?.toISOString() ?? null,
  });
});

// The old engine: the code path that was the whole server before the hybrid.
async function serveLegacy(req, res) {
  const server = new McpServer({ name: 'digital-compass-mcp', version: VERSION });
  registerTools(server);
  registerResources(server);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    try { transport.close(); } catch {}
    try { server.close(); } catch {}
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    process.stderr.write(JSON.stringify({
      t: new Date().toISOString(),
      evt: 'mcp.fatal',
      err: err?.message,
      stack: (err?.stack || '').slice(0, 500),
    }) + '\n');
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: 'Internal error' },
      });
    }
  }
}

// The new engine. It gets the parsed body when express parsed one; otherwise it reads the request
// itself and applies its own checks (media type, size).
async function serveModern(req, res, parsed) {
  try {
    await modern(req, res, parsed);
  } catch (err) {
    failure('mcp.fatal.modern', err);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
  }
}

app.post('/mcp', async (req, res) => {
  const parsed = req._body === true ? req.body : undefined; // body-parser marks the requests whose body it parsed
  const asked = {
    protocolVersionHeader: req.headers['mcp-protocol-version'],
    mcpMethodHeader: req.headers['mcp-method'],
    mcpNameHeader: req.headers['mcp-name'],
    body: parsed,
  };
  let route;
  try {
    route = eraOf(asked);
  } catch (err) { // not expected: the classifier is documented never to throw. The old engine answers.
    failure('mcp.route', err);
    route = { era: 'legacy', why: 'classifier-error' };
  }
  res.locals.era = route.era;
  try { res.locals.route = routeFacts(asked, route.why); } catch { /* the log line simply has no route facts */ }
  if (route.era === 'modern') await serveModern(req, res, parsed);
  else await serveLegacy(req, res);
});

app.all('/mcp', (_req, res) => {
  res.status(405).json({
    jsonrpc: '2.0',
    id: null,
    error: { code: -32000, message: 'Method not allowed — use POST' },
  });
});

// Last of all: no stack trace, path or library text ever reaches a client (see middleware/errors.mjs).
app.use(finalErrorHandler);

const PORT = Number(process.env.PORT) || 3050;
app.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({
    t: new Date().toISOString(),
    evt: 'listening',
    host: '127.0.0.1',
    port: PORT,
  }) + '\n');
});

process.on('SIGTERM', () => {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), evt: 'sigterm' }) + '\n');
  process.exit(0);
});
