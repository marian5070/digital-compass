// MCP Server Card (SEP-2127, schema v1) generat din configurația canonică a
// serverului: `server.json` (intrarea din registrul MCP: nume, descriere,
// site, repository, remotes) plus versiunea și versiunile de protocol pe care
// procesul le rulează efectiv. Un card nu enumeră unelte: acelea se listează
// la runtime, prin protocol. Manifestul existent (/.well-known/mcp.json)
// rămâne neschimbat; acesta e documentul pentru descoperire standard.
//
// Servit la GET <url-mcp>/server-card (locația rezervată de specificație) și,
// prin serverul sitului, la /.well-known/mcp/server-card.json (aceeași sursă).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const SERVER_CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';
export const SERVER_CARD_MEDIA_TYPE = 'application/mcp-server-card+json';

// `runtime` = ce anunță procesul după conectare (serverInfo.name/version și
// capabilitățile reale): cardul nu are voie să contrazică ce vede clientul.
//
// Întoarce două reprezentări ale ACELUIAȘI card:
//  - `v1`: documentul curat din schema finală (pentru <url-mcp>/server-card);
//  - `compat`: același document v1 plus membrii din ciorna anterioară
//    (SEP-1649: serverInfo, transport, capabilities, authentication), pentru
//    clienții și scannerele care citesc /.well-known/mcp/server-card.json în
//    forma veche. Schema v1 admite membri suplimentari, deci și `compat` e v1 valid.
// `runtime.protocolVersions` = reviziile de protocol pe care procesul le servește efectiv, în ordinea
// preferinței. Vin de la apelant, care le află de la motoarele lui; aici nu se scrie nicio versiune.
export function buildServerCard(serverJsonPath, runtime, { title } = {}) {
  const cfg = JSON.parse(readFileSync(serverJsonPath, 'utf8'));
  const version = runtime?.version ?? cfg.version;
  const cardTitle = title ?? cfg.title;
  const card = {
    $schema: SERVER_CARD_SCHEMA,
    name: cfg.name,
    version,
    description: cfg.description,
    ...(cardTitle ? { title: cardTitle } : {}),
    ...(cfg.websiteUrl ? { websiteUrl: cfg.websiteUrl } : {}),
    ...(cfg.repository ? { repository: cfg.repository } : {}),
    remotes: (cfg.remotes ?? []).map((r) => ({
      type: r.type,
      url: r.url,
      supportedProtocolVersions: [...runtime.protocolVersions],
    })),
  };
  const first = card.remotes[0];
  const compat = {
    ...card,
    serverInfo: { name: runtime?.name ?? cfg.name, ...(cardTitle ? { title: cardTitle } : {}), version },
    ...(first ? { transport: { type: first.type, endpoint: first.url, url: first.url } } : {}),
    capabilities: runtime?.capabilities ?? {},
    authentication: { required: false },
  };
  const pack = (doc) => {
    const body = JSON.stringify(doc, null, 2) + '\n';
    return { doc, body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"` };
  };
  return { v1: pack(card), compat: pack(compat) };
}

// Handler Express: antetele cerute de specificație (CORS deschis, cache o oră,
// ETag cu 304 la If-None-Match). `?format=compat` întoarce varianta cu
// membrii vechi; serverul sitului o cere pentru /.well-known/mcp/server-card.json.
export function serverCardHandler(cards) {
  return (req, res) => {
    const { body, etag } = req.query?.format === 'compat' ? cards.compat : cards.v1;
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'Content-Type, If-None-Match',
      'Access-Control-Expose-Headers': 'ETag',
      'Cache-Control': 'public, max-age=3600',
      ETag: etag,
    });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.type(SERVER_CARD_MEDIA_TYPE).send(body);
  };
}
