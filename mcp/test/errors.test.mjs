// Regression test for the final error handler. Run from the server's folder:  npm test  (node --test test/*.test.mjs)
// It builds a throwaway Express app the way the server does, with NODE_ENV deliberately NOT set to
// production, and checks that nothing internal reaches the client in any failure mode.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { finalErrorHandler } from '../src/middleware/errors.mjs';

let server, base;
const SECRET = 'body-marker-7f3a';
before(async () => {
  delete process.env.NODE_ENV;
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.post('/mcp', (req, res) => res.json({ jsonrpc: '2.0', id: req.body.id ?? null, result: {} }));
  app.post('/bug', () => { throw new Error(`internal detail ${SECRET} at /opt/apps/secret/path.mjs`); });
  app.post('/async-bug', (_req, _res, next) => { setTimeout(() => next(Object.assign(new Error('db password is hunter2'), { status: 502 })), 5); });
  app.post('/late', (_req, res, next) => { res.write('partial'); next(new Error('after headers')); });
  app.use(finalErrorHandler);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, headers = { 'Content-Type': 'application/json' }) => fetch(base + path, { method: 'POST', headers, body });
function clean(text) {
  assert.doesNotMatch(text, /<html|<pre|<!DOCTYPE/i, 'an HTML error page');
  assert.doesNotMatch(text, /\n\s+at |&nbsp;at |node_modules|\.mjs:\d+|\.js:\d+/, 'a stack trace');
  assert.doesNotMatch(text, /\/opt\/|\/home\/|\/usr\/|file:\/\//, 'a file path');
  assert.ok(!text.includes(SECRET) && !/hunter2|password/.test(text), 'internal error text');
}

test('malformed JSON: 400, a JSON-RPC parse error, nothing else', async () => {
  const res = await post('/mcp', `{"id": 1, "token": "${SECRET}", oops`);
  const text = await res.text();
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(JSON.parse(text), { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: Invalid JSON' } });
  clean(text);
});

test('oversized body: 413, a JSON-RPC error, nothing else', async () => {
  const res = await post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { x: 'a'.repeat(5000) } }));
  const text = await res.text();
  assert.equal(res.status, 413);
  assert.deepEqual(JSON.parse(text), { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body too large' } });
  clean(text);
});

test('a bug in a handler: 500 "Internal error", never the message or the stack', async () => {
  const res = await post('/bug', '{}'); const text = await res.text();
  assert.equal(res.status, 500);
  assert.deepEqual(JSON.parse(text), { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
  clean(text);
});

test('an error that carries its own status keeps the status, not its text', async () => {
  const res = await post('/async-bug', '{}'); const text = await res.text();
  assert.equal(res.status, 502);
  assert.deepEqual(JSON.parse(text).error, { code: -32603, message: 'Internal error' });
  clean(text);
});

test('unsupported charset and content encoding are refused without detail', async () => {
  const a = await post('/mcp', '{}', { 'Content-Type': 'application/json; charset=klingon' }); clean(await a.text()); assert.equal(a.status, 415);
  const b = await post('/mcp', '{}', { 'Content-Type': 'application/json', 'Content-Encoding': 'bogus' }); clean(await b.text()); assert.equal(b.status, 415);
});

test('an error after the response has started does not append anything', async () => {
  const res = await post('/late', '{}').catch(() => null);
  if (res) { const text = await res.text().catch(() => ''); clean(text); assert.ok(!text.includes('after headers')); }
});

test('a normal request is untouched', async () => {
  const res = await post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping' }));
  assert.deepEqual(await res.json(), { jsonrpc: '2.0', id: 7, result: {} });
});
