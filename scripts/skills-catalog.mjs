// One canonical source for Agent Skills: a directory with one folder per skill, each holding
// SKILL.md (and optionally more files). Everything that is published is derived from the bytes
// on disk at load time: the HTTP discovery index, the MCP skills/list and skills/get entries,
// what resources/read returns, every digest and every size. Nothing is written by hand twice.
//
// No dependencies: it runs under either MCP SDK and under plain node --test.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, sep } from 'node:path';

export const EXTENSION_ID = 'io.modelcontextprotocol/skills';
export const DISCOVERY_SCHEMA = 'https://schemas.agentskills.io/discovery/0.2.0/schema.json';
export const LIMITS = { files: 512, bytes: 16 * 1024 * 1024 };           // SEP-2640 interoperability limits
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;                                  // agentskills.io: no leading/trailing/double hyphen

const sha256 = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const MIME = { '.md': 'text/markdown', '.json': 'application/json', '.txt': 'text/plain', '.yaml': 'application/yaml', '.yml': 'application/yaml' };
const mimeOf = (path) => MIME[path.slice(path.lastIndexOf('.'))] ?? 'application/octet-stream';

/** The YAML front matter of a SKILL.md, for the small subset the format uses. Throws on anything else. */
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!m) throw new Error('SKILL.md must start with a YAML front matter block');
  const out = {}; let map = null;
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const nested = /^\s{2,}([A-Za-z0-9_.-]+):\s*(.*)$/.exec(raw);
    if (nested && map) { map[nested[1]] = unquote(nested[2]); continue; }
    const top = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(raw);
    if (!top) throw new Error(`front matter line not understood: ${raw}`);
    if (top[2] === '') { map = out[top[1]] = {}; } else { out[top[1]] = unquote(top[2]); map = null; }
  }
  return out;
}
function unquote(v) {
  v = v.trim();
  if ((v.startsWith('"') && v.endsWith('"')) ) return JSON.parse(v);
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function validate(name, fm) {
  const problems = [];
  if (!NAME.test(name) || name.length > 64) problems.push(`directory name "${name}" is not a valid skill name`);
  if (fm.name !== name) problems.push(`front matter name "${fm.name}" must equal the directory name "${name}"`);
  if (typeof fm.description !== 'string' || fm.description.length < 1 || fm.description.length > 1024) problems.push('description must be 1–1024 characters');
  if (fm.compatibility !== undefined && (typeof fm.compatibility !== 'string' || fm.compatibility.length > 500)) problems.push('compatibility must be at most 500 characters');
  if (fm.metadata !== undefined && (typeof fm.metadata !== 'object' || Object.values(fm.metadata).some((v) => typeof v !== 'string'))) problems.push('metadata must map strings to strings');
  return problems;
}

function filesUnder(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;                               // never publish hidden files
    if (entry.isSymbolicLink()) throw new Error(`symbolic link in a skill is refused: ${prefix}${entry.name}`);
    if (entry.isDirectory()) out.push(...filesUnder(join(dir, entry.name), `${prefix}${entry.name}/`));
    else if (entry.isFile()) out.push(`${prefix}${entry.name}`);
  }
  return out;
}

/**
 * Loads every skill under `root`. Throws with all problems found, so a broken skill can never be
 * published half-right. `metaDir/<name>.json` is the skill's own statement of what it relies on
 * (see the test kit). It lives OUTSIDE the skill folder, so it can never be published by accident:
 * every file inside a skill folder is part of the skill, for every loader.
 */
export function loadCatalog(root, metaDir) {
  const skills = []; const problems = [];
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (!statSync(dir).isDirectory() || name.startsWith('.')) continue;
    let files;
    try { files = filesUnder(dir); } catch (e) { problems.push(`${name}: ${e.message}`); continue; }
    if (!files.includes('SKILL.md')) { problems.push(`${name}: no SKILL.md`); continue; }
    const loaded = files.map((path) => { const bytes = readFileSync(join(dir, path.split('/').join(sep))); return { path, bytes, size: bytes.length, digest: sha256(bytes), mimeType: mimeOf(path) }; });
    const total = loaded.reduce((n, f) => n + f.size, 0);
    if (loaded.length > LIMITS.files || total > LIMITS.bytes) problems.push(`${name}: over the per-skill limit (${loaded.length} files, ${total} bytes)`);
    let frontmatter;
    try { frontmatter = parseFrontmatter(loaded.find((f) => f.path === 'SKILL.md').bytes.toString('utf8')); } catch (e) { problems.push(`${name}: ${e.message}`); continue; }
    problems.push(...validate(name, frontmatter).map((p) => `${name}: ${p}`));
    let manifest = null;
    if (metaDir) { try { manifest = JSON.parse(readFileSync(join(metaDir, `${name}.json`), 'utf8')); } catch { /* optional */ } }
    skills.push({ name, frontmatter, files: loaded, manifest });
  }
  if (problems.length) throw new Error('skill catalogue is invalid:\n  ' + problems.join('\n  '));
  return makeCatalog(skills);
}

function makeCatalog(skills) {
  const uriOf = (skill, path) => `skill://${skill.name}/${path}`;
  const byUri = new Map();
  for (const s of skills) for (const f of s.files) byUri.set(uriOf(s, f.path), { skill: s, file: f });
  const entry = (s) => ({
    uri: uriOf(s, 'SKILL.md'),
    frontmatter: s.frontmatter,
    resources: s.files.map((f) => ({ uri: uriOf(s, f.path), digest: f.digest, size: f.size })),
  });
  return {
    skills,
    /** MCP `skills/list` entries (SEP-2640). */
    entries: () => skills.map(entry),
    /** MCP `skills/get`: the entry whose SKILL.md has this URI, or undefined. */
    get: (uri) => { const hit = byUri.get(uri); return hit && hit.file.path === 'SKILL.md' ? entry(hit.skill) : undefined; },
    /** MCP `resources/read` for a `skill://` URI: the exact bytes, or undefined. Text files as text. */
    read: (uri) => {
      const hit = byUri.get(uri); if (!hit) return undefined;
      const { file } = hit; const textual = file.mimeType.startsWith('text/') || file.mimeType.endsWith('json') || file.mimeType.endsWith('yaml');
      return { uri, mimeType: file.mimeType, ...(textual ? { text: file.bytes.toString('utf8') } : { blob: file.bytes.toString('base64') }) };
    },
    /** The HTTP discovery index (Agent Skills Discovery RFC v0.2.0). One description: the front matter's. */
    httpIndex: (basePath = '/.well-known/agent-skills') => ({
      $schema: DISCOVERY_SCHEMA,
      skills: skills.map((s) => {
        if (s.files.length !== 1) throw new Error(`${s.name}: multi-file skills need the "archive" type, not implemented`);
        return { name: s.name, type: 'skill-md', description: s.frontmatter.description, url: posix.join(basePath, s.name, 'SKILL.md'), digest: s.files[0].digest };
      }),
    }),
    /** The file an HTTP server should send for a path under the index base, or undefined. */
    httpFile: (relative) => {
      if (relative === 'index.json') return undefined;
      const [name, ...rest] = relative.split('/'); const s = skills.find((x) => x.name === name);
      return s?.files.find((f) => f.path === rest.join('/'));
    },
  };
}
