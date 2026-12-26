// Which engine answers a POST to /mcp: the old SDK ("legacy") or the new one ("modern").
//
// Two questions decide it, in this order.
//
// 1. Does the request itself say it is modern?  (claimsModern)
//    It does when it NAMES a modern revision: in its MCP-Protocol-Version header, or in the
//    protocol-version key of params._meta (the 2026-07-28 per-request envelope).
//    If not, the old engine answers, whatever the request is: a handshake, a normal call, or junk.
//    That is the contract every existing client has today, and it stays byte for byte.
//
//    The key alone is not a claim. Real clients exist that send the envelope on every request with
//    an older revision in it (seen in production on the first day: header and envelope both naming
//    2025-06-18). The old server always served them, so the old engine still does.
//
// 2. For a request that does say it is modern, what does the new SDK's own classifier call it?
//    This is the same function its entry point runs, so the two can never disagree.
//      legacy -> still the old engine (for example a posted JSON-RPC response)
//      modern -> the new engine
//      reject -> the new engine too: it owns the wording of every refusal given to a modern client
//               (bad envelope, header and body that disagree, a batch, an unsupported revision).
//
// Nothing here throws on any input. The caller still wraps it, and falls back to the old engine.
import { classifyInboundRequest, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const REVISION = /^\d{4}-\d{2}-\d{2}$/; // protocol revisions are dates
const PLAIN_REQUEST = Object.freeze({ jsonrpc: '2.0', id: 0, method: 'ping' });

const metaOf = (message) => (isObject(message) && isObject(message.params) && isObject(message.params._meta) ? message.params._meta : undefined);
const hasEnvelopeKey = (message) => { const meta = metaOf(message); return meta !== undefined && PROTOCOL_VERSION_META_KEY in meta; };
const envelopeVersion = (message) => { const meta = metaOf(message); return meta !== undefined && Object.hasOwn(meta, PROTOCOL_VERSION_META_KEY) ? meta[PROTOCOL_VERSION_META_KEY] : undefined; };

// "Is this a modern revision?" is asked of the classifier itself: a plain request under a header
// is "legacy" unless the classifier reads that header as modern. No revision is written down
// here, so a newer SDK moves the line by itself. The date shape is checked first because the SDK
// compares revisions as text, and would read any word sorting after "2026" as modern.
export function namesModern(value) {
  if (typeof value !== 'string') return false;
  const revision = value.trim();
  if (!REVISION.test(revision)) return false;
  return classifyInboundRequest({ httpMethod: 'POST', protocolVersionHeader: revision, body: PLAIN_REQUEST }).kind !== 'legacy';
}
export const headerNamesModern = namesModern;

export function claimsModern(header, body) {
  if (namesModern(header)) return true;
  return Array.isArray(body) ? body.some((message) => namesModern(envelopeVersion(message))) : namesModern(envelopeVersion(body));
}

/** -> { era: 'legacy' | 'modern', why: string }. `body` is the parsed JSON body, or undefined when none was parsed. */
export function eraOf({ protocolVersionHeader, mcpMethodHeader, mcpNameHeader, body }) {
  if (!claimsModern(protocolVersionHeader, body)) return { era: 'legacy', why: 'no-claim' };
  const outcome = classifyInboundRequest({
    httpMethod: 'POST',
    ...(protocolVersionHeader !== undefined && { protocolVersionHeader }),
    ...(mcpMethodHeader !== undefined && { mcpMethodHeader }),
    ...(mcpNameHeader !== undefined && { mcpNameHeader }),
    ...(body !== undefined && { body }),
  });
  if (outcome.kind === 'legacy') return { era: 'legacy', why: `sdk-legacy:${outcome.reason}` };
  if (outcome.kind === 'modern') return { era: 'modern', why: 'envelope' };
  return { era: 'modern', why: `refused:${outcome.cell}` };
}

// What the access log may say about how a request asked for its protocol. Shape only, never content:
// the JSON-RPC method when it is a plain protocol token, the version named by the header and by the
// envelope when it is a revision date, and whether the method header and the envelope key were
// there. Anything else is reduced to a fixed word, so nothing a client writes freely reaches the log.
const TOKEN = /^[A-Za-z][A-Za-z0-9_./-]{0,39}$/;
export function routeFacts({ protocolVersionHeader, mcpMethodHeader, body }, why) {
  const method = Array.isArray(body) ? '(batch)' : isObject(body) && typeof body.method === 'string' ? (TOKEN.test(body.method) ? body.method : '(other)') : '(none)';
  const shown = (v) => (typeof v === 'string' && REVISION.test(v.trim()) ? v.trim() : '(other)');
  const header = typeof protocolVersionHeader === 'string' ? shown(protocolVersionHeader) : undefined;
  const first = Array.isArray(body) ? body.find(hasEnvelopeKey) : body;
  const envelope = hasEnvelopeKey(first) ? shown(envelopeVersion(first)) : undefined;
  return {
    why,
    rpc: method,
    ...(header !== undefined && { hv: header }),
    mm: mcpMethodHeader !== undefined,
    env: envelope !== undefined,
    ...(envelope !== undefined && { ev: envelope }),
  };
}
