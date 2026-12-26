// Server static minimal pentru dist/ — folosit în producție (pm2, port 3040).
// Peste `express.static` adaugă exact două lucruri pe care un file-server nu le are:
//  1. content negotiation: `Accept: text/markdown` → varianta .md generată la build
//  2. 404 cu pagina custom din dist/404.html
import express from 'express';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalErrorHandler } from './server-errors.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 3040;

const app = express();
app.disable('x-powered-by');

// CSP Etapa 2 — Report-Only întâi: site static, totul e self-hosted
// (fonturi de sistem, zero CDN); singura externă e beacon-ul Cloudflare
// Web Analytics injectat la edge pe zona madeinro.eu. 'unsafe-inline' e
// necesar pentru <style>/<script is:inline> emise de Astro în fiecare
// pagină. Încălcările ajung la /csp-report (log pm2) — se trece pe
// enforce după o perioadă fără rapoarte.
const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'report-uri /csp-report',
].join('; ');

app.use((req, res, next) => {
  // Security baseline (securityheaders.com); CSP separat, per-app.
  // HSTS fără includeSubDomains: alte subdomenii madeinro.eu sunt alt origin.
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP_POLICY);
  res.setHeader(
    'Link',
    '</.well-known/api-catalog>; rel="api-catalog", ' +
      '</.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/ai-catalog+json", ' +
      '<https://compass.madeinro.eu/sitemap-index.xml>; rel="sitemap"'
  );
  next();
});

// Colectorul de rapoarte CSP: loghează în stdout (pm2 logs) și răspunde 204.
app.post(
  '/csp-report',
  express.json({ type: ['application/csp-report', 'application/json'], limit: '16kb' }),
  (req, res) => {
    const body = req.body?.['csp-report'] ?? req.body ?? {};
    console.warn('[csp-report]', new Date().toISOString(), JSON.stringify(body).slice(0, 2000));
    res.status(204).end();
  }
);

// MCP Server Card la adresa .well-known (interoperabilitate cu clienții și
// scannerele care o caută acolo). O singură sursă: procesul MCP își generează
// cardul din server.json (GET /mcp/server-card); aici doar îl retransmitem, în
// varianta cu membrii de compatibilitate. Manifestul /.well-known/mcp.json
// rămâne neschimbat.
app.get('/.well-known/mcp/server-card.json', async (req, res) => {
  try {
    const upstream = await fetch(`http://127.0.0.1:${process.env.MCP_PORT || 3050}/mcp/server-card?format=compat`, {
      headers: req.headers['if-none-match'] ? { 'if-none-match': String(req.headers['if-none-match']) } : {},
      signal: AbortSignal.timeout(3000),
    });
    for (const h of ['content-type', 'etag', 'cache-control', 'access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-expose-headers']) {
      const v = upstream.headers.get(h);
      if (v) res.set(h, v);
    }
    if (upstream.status === 304) return res.status(304).end();
    if (!upstream.ok) return res.status(502).set('Cache-Control', 'no-store').end();
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    // Procesul MCP nu răspunde: nu servim un card vechi ca fiind actual.
    res.status(503).set('Cache-Control', 'no-store').end();
  }
});

// Search for Agents (8 dec 2026): căutare pe tot situl pentru agenți, ca să
// întrebe situl în loc să-l parcurgă. Aceeași sursă ca serverul MCP
// (dist/data/agents.json, generat la build) și aceeași regulă de potrivire ca
// `compass_find_playbook`: cuvinte de ≥3 litere, fără diacritice, scor = câte
// cuvinte apar în titlu + situație/temă + rezumat.
//   GET   /.well-known/search?q=<termeni>[&lang=ro|en|hu|pl|cs|sk|it|fr|de][&limit=1..25]
//   QUERY /.well-known/search   corp: text/plain sau JSON {"q": "..."}
const SEARCH_ENDPOINT = 'https://compass.madeinro.eu/.well-known/search?q={query}';
const SEARCH_INSTRUCTIONS =
  'Use this search endpoint to find the right digital-safety playbook or guide on Digital Compass (what to do after a scam, ' +
  'a fake link, a hacked account, and how to prevent them) with keywords or a short description of the situation, instead of ' +
  'crawling pages. Results are Markdown: one heading per result with its URL, type, language and a summary. Optional parameters: ' +
  'lang=ro|en|hu|pl|cs|sk|it|fr|de (default: all), limit=1..25 (default 8).';
const SEARCH_DOCUMENTATION = 'https://compass.madeinro.eu/llms.txt';
const AGENT_FRONT_MATTER =
  '---\nagent:\n' +
  `  instructions: ${JSON.stringify(SEARCH_INSTRUCTIONS)}\n` +
  `  endpoint: ${JSON.stringify(SEARCH_ENDPOINT)}\n` +
  '  method: "GET"\n' +
  `  documentation: ${JSON.stringify(SEARCH_DOCUMENTATION)}\n` +
  '---\n\n';
const SEARCH_LANGS = ['ro', 'en', 'hu', 'pl', 'cs', 'sk', 'it', 'fr', 'de'];
const INDEX_FILE = path.join(DIST, 'data', 'agents.json');
let searchIndex = { mtimeMs: 0, entries: [] };
function loadSearchIndex() {
  const { mtimeMs } = statSync(INDEX_FILE);
  if (mtimeMs !== searchIndex.mtimeMs) {
    const data = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
    searchIndex = {
      mtimeMs,
      entries: [
        ...(data.situatii ?? []).map((e) => ({ ...e, kind: 'Playbook' })),
        ...(data.ghiduri ?? []).map((e) => ({ ...e, kind: 'Guide' })),
      ],
    };
  }
  return searchIndex.entries;
}
const normalizeText = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

app.all('/.well-known/search', express.text({ type: 'text/plain', limit: '2kb' }), express.json({ limit: '2kb' }), (req, res) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Accept-Query': 'text/plain, application/json', Vary: 'Accept' });
  res.type('text/markdown; charset=utf-8');
  if (!['GET', 'HEAD', 'QUERY'].includes(req.method)) {
    return res.set('Allow', 'GET, HEAD, QUERY').status(405).send('# Search for Agents\n\nUse GET /.well-known/search?q={query} or the QUERY method.\n');
  }
  try {
    let q = String(req.query.q ?? '');
    let lang = req.query.lang;
    let limitRaw = req.query.limit;
    if (req.method === 'QUERY') {
      if (typeof req.body === 'string') q = req.body;
      else if (req.body && typeof req.body === 'object') { q = String(req.body.q ?? ''); lang = req.body.lang ?? lang; limitRaw = req.body.limit ?? limitRaw; }
    }
    q = q.trim().slice(0, 200);
    const limit = Math.min(Math.max(parseInt(String(limitRaw), 10) || 8, 1), 25);
    const tokens = [...new Set(normalizeText(q).split(/[^a-z0-9]+/).filter((t) => t.length >= 3))];
    if (!tokens.length) {
      return res.status(400).send(
        '# Search for Agents\n\nThe query needs at least one word of 3 or more letters.\n\n' +
          `- Endpoint: \`${SEARCH_ENDPOINT}\`\n- Method: GET (or QUERY with a text/plain or JSON {"q": "..."} body)\n` +
          `- Optional: \`lang=${SEARCH_LANGS.join('|')}\`, \`limit=1..25\`\n`
      );
    }
    const langs = SEARCH_LANGS.includes(String(lang)) ? [String(lang)] : SEARCH_LANGS;
    const hits = loadSearchIndex()
      .filter((e) => langs.includes(e.lang))
      .map((e) => {
        const hay = normalizeText(`${e.titlu} ${e.situatie ?? e.tema ?? ''} ${e.rezumat}`);
        return { e, score: tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0) };
      })
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score || a.e.url.localeCompare(b.e.url));
    const shown = hits.slice(0, limit);
    const lines = [
      `# Search results for: ${oneLine(q)}`,
      '',
      `${hits.length} result${hits.length === 1 ? '' : 's'} on compass.madeinro.eu (languages searched: ${langs.join(', ')}); showing ${shown.length}.`,
      '',
    ];
    if (!shown.length) {
      lines.push('No playbook or guide on this site matches the query. Try other words for the situation, or browse the index at https://compass.madeinro.eu/llms.txt.');
    }
    shown.forEach(({ e }, i) => {
      lines.push(
        `## ${i + 1}. [${oneLine(e.titlu)}](${e.url})`,
        '',
        `- Type: ${e.kind}`,
        `- Language: ${e.lang}`,
        `- URL: ${e.url}`,
        ...(e.verificat ? [`- Last verified: ${e.verificat}`] : []),
        '',
        oneLine(e.rezumat),
        ''
      );
    });
    res.set('Cache-Control', 'public, max-age=300').send(lines.join('\n').trimEnd() + '\n');
  } catch (error) {
    console.error('[search]', error);
    res.status(500).send('# Search for Agents\n\nThe search failed. Try again later.\n');
  }
});

// Negociere: paginile HTML au variantă .md generată la build (index.md,
// playbook/<slug>.md, ghiduri/<slug>.md). Dacă clientul preferă markdown
// și varianta există, o servim; altfel cădem transparent pe HTML.
app.use((req, res, next) => {
  const accept = req.headers.accept ?? '';
  if (!accept.includes('text/markdown')) return next();

  const clean = req.path.replace(/\/+$/, '') || '/index';
  const mdFile = path.join(DIST, `${clean}.md`);
  if (mdFile.startsWith(DIST) && existsSync(mdFile)) {
    res.setHeader('Vary', 'Accept');
    // Search for Agents: răspunsurile Markdown anunță căutarea într-un bloc `agent:`.
    return res.type('text/markdown; charset=utf-8').send(AGENT_FRONT_MATTER + readFileSync(mdFile, 'utf8'));
  }
  next();
});

// RFC 9728 Protected Resource Metadata — forma minimă onestă: resursă
// publică, zero credențiale, fără authorization_servers (nu există AS).
app.get('/.well-known/oauth-protected-resource', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json({
    resource: 'https://compass.madeinro.eu',
    resource_documentation: 'https://compass.madeinro.eu/auth.md',
    resource_name: 'Digital Compass',
  });
});

app.use(
  express.static(DIST, {
    extensions: ['html'],
    dotfiles: 'allow', // altfel /.well-known/* (agent-skills) ar da 404
    setHeaders(res, filePath) {
      if (filePath.endsWith('.md'))
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      if (filePath.endsWith(`${path.sep}api-catalog`))
        res.setHeader('Content-Type', 'application/linkset+json'); // RFC 9727
      // ARD §5.1: catalogul well-known se servește ca application/ai-catalog+json.
      if (filePath.endsWith(`${path.sep}.well-known${path.sep}ai-catalog.json`))
        res.setHeader('Content-Type', 'application/ai-catalog+json');
      // Fișierele de descoperire se schimbă odată cu deploy-ul — cache scurt,
      // altfel Cloudflare le ține ore întregi la edge (văzut pe viu).
      // CORS * pe tot .well-known: totul e public, iar ARD (ai-catalog.json) îl cere.
      if (filePath.includes(`${path.sep}.well-known${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
    },
  })
);

app.use((req, res) => {
  // no-store: altfel Cloudflare cachează 404-ul și un URL abia publicat
  // rămâne „inexistent" la edge mult după ce există la origin.
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).sendFile(path.join(DIST, '404.html'));
});

// Last of all: no stack trace or path ever reaches a client, whatever NODE_ENV says (see server-errors.mjs).
app.use(finalErrorHandler);

app.listen(PORT, '127.0.0.1', () => {
  console.log(`digital-compass: dist/ servit pe http://127.0.0.1:${PORT}`);
});
