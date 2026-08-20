# auth.md — agent access to Digital Compass

This document tells AI agents how to access `compass.madeinro.eu`
programmatically. It follows the auth.md convention
(https://workos.com/auth-md) in its self-contained form.

## Who this is for

Autonomous agents and assistants helping a person through a digital crisis
(hacked account, stolen phone, online fraud, harassment…) who need
step-by-step playbooks and real reporting channels, in 9 languages.

## Access (no registration — everything is anonymous)

There is nothing to register for: all content is public, read-only and free
(CC BY 4.0), and no endpoint accepts or requires credentials.

- MCP server (Streamable HTTP): `https://compass.madeinro.eu/mcp` — match a
  situation to a playbook, fetch full guidance as markdown, list reporting
  channels per country. Card at `/.well-known/mcp.json`, registry
  `eu.madeinro/digital-compass-mcp`.
- Playbooks as pages: every playbook is a static page; the same content is
  what crawlers and agents receive.
- `llms.txt`: https://compass.madeinro.eu/llms.txt
- Agent skill: `/.well-known/agent-skills/ajutor-criza-digitala/SKILL.md`.

## OAuth metadata — what exists and what does not

`/.well-known/oauth-protected-resource` (RFC 9728) is published and describes
the real situation: a public resource with **no** credentials and **no**
`authorization_servers`, because no OAuth 2.0 / OpenID Connect authorization
server exists behind this site — we only publish metadata for infrastructure
that actually exists. Do not attempt dynamic client registration; there is
nothing to register.

## Errors

Unknown paths return the custom 404 page with `Cache-Control: no-store`.
Content languages: ro (original), en/hu (Romania-anchored), pl/cs/sk/it/fr/de
(country-anchored with local reporting channels).
