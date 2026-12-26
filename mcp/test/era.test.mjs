// Routing regression test: for every case of the negotiation matrix, the engine chosen by lib/era.mjs
// is the one the matrix names by hand. No network: the function is called directly.
//   node --test test/era.test.mjs      (from the server's folder)
// CASES can point at another matrix file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eraOf, headerNamesModern, namesModern, claimsModern, routeFacts } from '../src/lib/era.mjs';

const cases = JSON.parse(readFileSync(process.env.CASES || new URL('./negotiation-cases.json', import.meta.url), 'utf8'));
const header = (c, name) => Object.entries(c.headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];

// What express.json hands to the route: the parsed body, or nothing when it did not parse one.
// Returns null for requests that never reach the route (the parser refuses them first).
function parsedBody(c) {
  if (c.rpc) return { jsonrpc: '2.0', id: 1, method: c.rpc[0], ...(c.rpc.length > 1 && c.rpc[1] !== null ? { params: c.rpc[1] } : {}) };
  if (!/^application\/json/.test(c.content_type ?? 'application/json') || c.raw === '') return undefined;
  const value = JSON.parse(c.raw);
  return value !== null && typeof value === 'object' ? value : null;
}

let checked = 0;
for (const c of cases) {
  if ((c.http ?? 'POST') !== 'POST') continue; // other methods never reach the route
  const body = parsedBody(c);
  if (body === null) continue;
  checked += 1;
  test(`${c.id}: ${c.note}`, () => {
    const route = eraOf({ protocolVersionHeader: header(c, 'mcp-protocol-version'), mcpMethodHeader: header(c, 'mcp-method'), mcpNameHeader: header(c, 'mcp-name'), body });
    assert.equal(route.era, c.expect === 'legacy' ? 'legacy' : 'modern', `routed ${route.era} (${route.why})`);
  });
}
test('the matrix was really exercised', () => assert.ok(checked >= 80, `only ${checked} cases reached the router`));

test('a header counts as modern only when it is a revision date the SDK reads as modern', () => {
  for (const v of ['2026-07-28', ' 2026-07-28 ', '2099-01-01']) assert.equal(headerNamesModern(v), true, v);
  for (const v of [undefined, null, 5, '', 'banana', 'Z', '2025-11-25', '1999-01-01', '2026-07-28, 2026-07-28', '2026-07-289', '2026-7-28', 'v2026-07-28']) assert.equal(headerNamesModern(v), false, String(v));
});

test('no input makes the router throw', () => {
  const odd = [undefined, null, 0, '', 'x', [], [null], [[]], {}, { params: null }, { params: { _meta: null } }, { params: { _meta: [] } }, Object.create(null), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': {} } } }];
  for (const body of odd) for (const h of [undefined, '', 'banana', '2026-07-28', '2099-01-01', '\u0000', 'a'.repeat(100000)]) {
    assert.doesNotThrow(() => eraOf({ protocolVersionHeader: h, mcpMethodHeader: h, mcpNameHeader: h, body }));
    assert.equal(typeof claimsModern(h, body), 'boolean');
  }
});

test('the log facts describe the shape of a request and never repeat what a client wrote freely', () => {
  const K = 'io.modelcontextprotocol/protocolVersion';
  assert.deepEqual(routeFacts({ body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }, 'no-claim'), { why: 'no-claim', rpc: 'tools/list', mm: false, env: false });
  assert.deepEqual(routeFacts({ protocolVersionHeader: ' 2026-07-28 ', mcpMethodHeader: 'tools/list', body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [K]: '2026-07-28' } } } }, 'envelope'), { why: 'envelope', rpc: 'tools/list', hv: '2026-07-28', mm: true, env: true, ev: '2026-07-28' });
  assert.deepEqual(routeFacts({ protocolVersionHeader: '2025-06-18', mcpMethodHeader: 'tools/list', body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [K]: '2025-06-18' } } } }, 'no-claim'), { why: 'no-claim', rpc: 'tools/list', hv: '2025-06-18', mm: true, env: true, ev: '2025-06-18' });
  assert.equal(routeFacts({ body: { method: 'x', params: { _meta: { [K]: '<b>free text</b>' } } } }, 'no-claim').ev, '(other)');
  assert.equal(routeFacts({ body: { method: 'x', params: { _meta: { [K]: 20260728 } } } }, 'no-claim').ev, '(other)');
  const hostile = routeFacts({ protocolVersionHeader: '"><script>alert(1)</script>', mcpMethodHeader: 'x', body: { method: 'drop table users; -- ' + 'a'.repeat(500), params: { name: 'secret-tool', arguments: { q: 'private question' } } } }, 'refused:x');
  assert.deepEqual(hostile, { why: 'refused:x', rpc: '(other)', hv: '(other)', mm: true, env: false });
  assert.doesNotMatch(JSON.stringify(hostile), /script|drop table|secret-tool|private question/);
  assert.equal(routeFacts({ body: [{ method: 'a' }] }, 'no-claim').rpc, '(batch)');
  for (const body of [undefined, null, 5, 'x', {}, { method: 7 }]) assert.equal(routeFacts({ body }, 'no-claim').rpc, '(none)');
});

test('only a named modern revision is a modern claim; the envelope key alone is not', () => {
  const K = 'io.modelcontextprotocol/protocolVersion';
  const withEnvelope = (v) => ({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [K]: v } } });
  assert.equal(claimsModern(undefined, withEnvelope('2026-07-28')), true);
  assert.equal(claimsModern('2025-06-18', withEnvelope('2026-07-28')), true, 'the envelope claims modern even under an older header');
  assert.equal(claimsModern('2026-07-28', withEnvelope('2025-06-18')), true, 'the header claims modern even over an older envelope');
  for (const v of ['2025-06-18', '2025-11-25', '2024-11-05', 'banana', '', 20260728, null, {}, ['2026-07-28']]) {
    assert.equal(claimsModern('2025-06-18', withEnvelope(v)), false, `envelope ${JSON.stringify(v)} under an older header`);
    assert.equal(claimsModern(undefined, withEnvelope(v)), false, `envelope ${JSON.stringify(v)} without a header`);
    assert.equal(eraOf({ protocolVersionHeader: '2025-06-18', mcpMethodHeader: 'tools/list', body: withEnvelope(v) }).era, 'legacy');
  }
  assert.equal(claimsModern(undefined, [withEnvelope('2025-06-18'), withEnvelope('2026-07-28')]), true, 'one modern element makes the batch a modern claim');
  assert.equal(claimsModern(undefined, [withEnvelope('2025-06-18')]), false);
  assert.equal(namesModern('2099-01-01'), true); assert.equal(namesModern('2026-07-27'), false);
  // the key inherited from a prototype is not the request's own claim
  assert.equal(claimsModern(undefined, { jsonrpc: '2.0', id: 1, method: 'x', params: { _meta: Object.create({ [K]: '2026-07-28' }) } }), false);
});
