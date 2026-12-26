#!/usr/bin/env node
// Writes what the site publishes about its Agent Skills from the one place they are authored.
//
//   skills/<name>/SKILL.md  (and any other file of the skill)      the source, edited by hand
//   public/.well-known/agent-skills/index.json                     generated here
//   public/.well-known/agent-skills/<name>/...                     generated here, byte for byte
//
// The MCP server reads the same skills/ folder at start, so the digest in the HTTP index and the
// digest it announces over MCP are computed from the same bytes. After changing a skill:
//   npm run build             (runs this first; the site serves the copy in dist/)
//   pm2 restart digital-compass-mcp (the MCP server refuses to serve a skill file that changed under it)
// `npm run build` runs this before astro, which copies public/ into dist/, so a build can never
// publish a stale index.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from './skills-catalog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKILLS = join(ROOT, 'skills');
const OUT = join(ROOT, 'public', '.well-known', 'agent-skills');
if (!OUT.endsWith(join('.well-known', 'agent-skills'))) throw new Error(`refusing to write outside .well-known/agent-skills: ${OUT}`);

const catalog = loadCatalog(SKILLS);           // throws on any problem: bad front matter, wrong name, symlink, size
rmSync(OUT, { recursive: true, force: true }); // only this folder; everything in it is generated
for (const skill of catalog.skills) for (const file of skill.files) {
  const target = join(OUT, skill.name, file.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, file.bytes);
}
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'index.json'), JSON.stringify(catalog.httpIndex(), null, 2) + '\n');
console.log(`skills: ${catalog.skills.map((s) => s.name).join(', ')} -> public/.well-known/agent-skills`);
