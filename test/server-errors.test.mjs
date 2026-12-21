// Regression test for the site server's final error handler:  npm test  (node --test test/*.test.mjs)
// NODE_ENV is deliberately not "production" here: the answer must be clean anyway.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { finalErrorHandler } from '../server-errors.mjs';

let server, base;
before(async () => {
  delete process.env.NODE_ENV;
  const app = express();
  app.post('/csp-report', express.json({ type: ['application/csp-report', 'application/json'], limit: '1kb' }), (_req, res) => res.status(204).end());
  app.all('/.well-known/search', express.text({ type: 'text/plain', limit: '1kb' }), express.json({ limit: '1kb' }), (_req, res) => res.type('text/markdown').send('# ok\n'));
  app.get('/bug', () => { throw new Error('internal detail at /opt/apps/secret/path.mjs'); });
  app.use(finalErrorHandler);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const clean = (text) => {
  assert.doesNotMatch(text, /<html|<pre|<!DOCTYPE/i); assert.doesNotMatch(text, /\n\s+at |&nbsp;at |node_modules|\.mjs:\d+/);
  assert.doesNotMatch(text, /\/opt\/|\/home\/|internal detail/);
};
const send = (method, path, body, type) => fetch(base + path, { method, headers: type ? { 'Content-Type': type } : {}, body });

test('malformed JSON on both routes that read a body: 400, plain text, no detail', async () => {
  for (const [method, path] of [['POST', '/csp-report'], ['POST', '/.well-known/search'], ['QUERY', '/.well-known/search']]) {
    const res = await send(method, path, '{"a": 1, oops', 'application/json'); const text = await res.text();
    assert.equal(res.status, 400, `${method} ${path}`); assert.match(res.headers.get('content-type'), /^text\/plain/); assert.equal(text, 'Bad Request'); clean(text);
  }
});
test('oversized body: 413, plain text, no detail', async () => {
  const res = await send('POST', '/.well-known/search', 'x'.repeat(5000), 'text/plain'); const text = await res.text();
  assert.equal(res.status, 413); assert.equal(text, 'Payload Too Large'); clean(text);
});
test('a bug: 500 "Internal Server Error" and nothing else', async () => {
  const res = await send('GET', '/bug'); const text = await res.text();
  assert.equal(res.status, 500); assert.equal(text, 'Internal Server Error'); clean(text);
});
test('normal requests are untouched', async () => {
  assert.equal((await send('POST', '/csp-report', '{}', 'application/csp-report')).status, 204);
  assert.equal(await (await send('POST', '/.well-known/search', 'hello', 'text/plain')).text(), '# ok\n');
});
