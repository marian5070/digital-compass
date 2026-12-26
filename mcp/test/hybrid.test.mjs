// The hybrid server end to end: who answers, what the card announces, and that the skill served over
// MCP is the very file the site publishes. Needs a built site (../dist), like the server itself.
//   npm test   (TEST_PORT picks the port; otherwise a free one is taken)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const skip = existsSync(at('../../dist/data/agents.json')) ? false : 'the site is not built (no dist/)';
const published = JSON.parse(readFileSync(at('../../public/.well-known/agent-skills/index.json'), 'utf8')).skills;
let child, base;

const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

before(async () => {
  if (skip) return;
  const port = Number(process.env.TEST_PORT) || await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [at('../src/server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('"listening"')) resolve(); });
    child.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
});
after(() => child?.kill());

const post = async (message, headers = {}) => {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }) });
  return { status: res.status, body: await res.json() };
};
const modern = (method, params = {}, name) => post(
  { method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } },
  { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...(name && { 'Mcp-Name': name }) },
);

test('both engines list the same tools', { skip }, async () => {
  const [a, b] = [await post({ method: 'tools/list' }), await modern('tools/list')];
  assert.equal(a.body.result.tools.length, 5);
  assert.deepEqual(b.body.result.tools.map((t) => t.name), a.body.result.tools.map((t) => t.name));
});

test('a handshake-era client is offered no skills', { skip }, async () => {
  const init = await post({ method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  assert.equal(init.body.result.capabilities.extensions, undefined);
  assert.equal((await post({ method: 'skills/list' })).body.error.code, -32601);
});

test('the skill served over MCP is the published file, with the published digest', { skip }, async () => {
  const list = await modern('skills/list');
  assert.equal(list.body.result.skills.length, published.length);
  for (const skill of published) {
    const uri = `skill://${skill.name}/SKILL.md`;
    const entry = list.body.result.skills.find((s) => s.uri === uri);
    assert.equal(entry.resources.find((r) => r.uri === uri).digest, skill.digest);
    const read = await modern('resources/read', { uri }, uri);
    assert.equal('sha256:' + createHash('sha256').update(read.body.result.contents[0].text).digest('hex'), skill.digest);
    assert.equal(entry.frontmatter.description, skill.description);
  }
});

test('the source folder and the published copy are the same bytes', () => {
  for (const skill of published) {
    assert.deepEqual(readFileSync(at(`../../public${skill.url}`)), readFileSync(at(`../../skills/${skill.name}/SKILL.md`)));
  }
});

test('the server card names the modern revision and every legacy one', { skip }, async () => {
  const card = await (await fetch(`${base}/mcp/server-card`)).json();
  const versions = card.remotes[0].supportedProtocolVersions;
  assert.equal(versions[0], '2026-07-28');
  assert.ok(versions.includes('2025-11-25') && versions.includes('2025-06-18'));
});
