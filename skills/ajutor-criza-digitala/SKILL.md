---
name: ajutor-criza-digitala
description: Walks a person through an online emergency (a fake link or text they clicked, a hacked account, a purchase scam, a fraud call) with the step-by-step playbooks of Digital Compass, in nine languages, each with the reporting channels of one country. Covers how to find the right playbook, which language to ask for, the order to relay the steps in, and what the content cannot do. Use it when something has just happened to someone online, or when they ask how to prevent it. Do not use it for general cybersecurity questions or for legal advice.
metadata:
  version: "1.1.0"
  source: https://compass.madeinro.eu
---

# Help someone through a digital crisis (Digital Compass)

Digital Compass is a public guide for people who are not technical and are probably stressed. It
holds crisis playbooks (what to do now) and prevention guides (how to stay safe). Everything is
public and read-only, and there is nothing to sign in to. The content is licensed CC BY 4.0.

## When this skill fits

- "I clicked a link and typed my card number", "someone got into my account", "I paid and nothing
  arrived", "a caller said he was from my bank".
- "How do I protect my accounts?", "how do I recognise a fake message?"

It does not fit a question about how an attack works technically, or a request for legal or
financial advice.

## The language decides the country

`lang` selects both the language and the country whose reporting channels the text gives. Ask
for the language of the place where the person IS, not only the one they speak.

| `lang` | Channels are those of |
|---|---|
| `ro`, `en`, `hu` | Romania (the English playbooks say so in the heading "Where to report (Romania)") |
| `pl` | Poland |
| `cs` | Czechia |
| `sk` | Slovakia |
| `it` | Italy |
| `fr` | France |
| `de` | Germany |

`ro` is the default. A person in any other country has no matching version: give the steps, say
plainly that the reporting channels in the text belong to another country, and do not invent
local ones.

## Which call first

| The person | Start with | Then |
|---|---|---|
| describes what happened, in their own words | `compass_find_playbook` | `compass_get_content` with `type: "playbook"` on the hit that fits |
| asks how to prevent something | `compass_list_situations`, and read `ghiduri` | `compass_get_content` with `type: "ghid"` |
| only asks where to report | `compass_report_channels` with the playbook's `slug` | usually nothing more |
| asks how current the advice is | `compass_freshness` | nothing more |

## Rules that prevent wrong answers

1. **Check that the match is the right one.** `compass_find_playbook` matches keywords, it does
   not understand the story. Read the `titlu` of each hit and its `matched` count before you use
   it; the first hit can be about something else (seen with an English query about a link and a
   card, which returned an investment scam first). Search in the language you asked for with
   `lang`. If no title fits, or `results` is empty,
   call `compass_list_situations` and choose from the `situatii` list yourself.
2. **Never guess a slug.** Slugs are Romanian words and are the same in every language
   (`link-sms-fals`, `cont-spart`). Take them from a search hit or from the list. A playbook slug
   is not a guide slug: `type` must match where the slug came from.
3. **Relay the steps in the order of the document.** Each playbook goes: a calming opening,
   first steps now, what NOT to do, how to recognise it next time, where to report, sources.
   The first steps are ordered by urgency: blocking a card or changing a password comes first for
   a reason. Give one step at a time, and do not skip the "what not to do" part.
4. **Urgency is in the data.** A situation carries `severitate`: `urgent` or `important`. For an
   urgent one, give the first step before anything else, including before your own questions.
5. **Use the channels the tool returns, word for word.** Phone numbers and addresses come from
   the playbook. Do not add channels from memory and do not correct a number.
6. **Keep the tone of the text:** calm, plain words, no jargon, no blame, never alarming.
7. **Do not translate a playbook into a language the site has.** Ask for that language. Translate
   only for a language the site does not have, and then say that the text is a translation.

## Reading the answers

- Field names are Romanian in every language: `situatii` (playbooks), `ghiduri` (guides),
  `titlu` (title), `categorie`, `audienta` (`individ`, `organizatie` or `ambele`), `canale`
  (channels), `verificat` (date of the last editorial review).
- `compass_get_content` returns the whole document as Markdown in `markdown`, with `titlu`,
  `severitate` and `url`. Cite `url`, the page on the site, not the tool.
- Every document ends with its sources. Cite those sources when the person asks where the advice
  comes from.
- `compass_freshness` gives the last review date of every playbook and guide. If the person's
  case depends on a detail that changes (a phone number, a procedure of a bank or an authority),
  say when the text was last verified.
- In hosts that render MCP Apps, a playbook is shown as a step-by-step card. The text you get is
  the same.

## When something fails

| What you see | What it means | What to do |
|---|---|---|
| `results: []` with a `hint` | no keyword matched | list the situations and choose one yourself; do not conclude that the case is not covered |
| `No playbook "…" in language "…"` or `No ghid "…"` | the slug does not exist for that `type` | take the slug from the list, check `type`, retry once |
| `Input validation error` naming `lang` | a language the site does not have | call again with the closest language that has the person's country, or `en`, and say which country the channels are for |
| `Input validation error` naming `query` | a search shorter than three characters | search with more of the person's own words |
| HTTP 429, `Rate limit exceeded` | more than about 20 calls in a burst or 60 in a minute from one address | wait a few seconds; a normal conversation needs two to four calls |
| a timeout or a 5xx | the server is briefly unavailable | retry once; if it fails again, say the guide is unreachable and give only the one universal step you can stand behind: contact the bank through the number on the card. Do not rebuild a playbook from memory |

## Without an MCP client

The server is at `https://compass.madeinro.eu/mcp` (Streamable HTTP, no sign-in). The same content
is public as plain Markdown: the index of everything is `https://compass.madeinro.eu/llms.txt`,
the machine-readable index is `https://compass.madeinro.eu/data/agents.json`, and any page is
Markdown when `.md` is appended to its address
(`https://compass.madeinro.eu/playbook/link-sms-fals.md`,
`https://compass.madeinro.eu/de/playbook/link-sms-fals.md`) or when it is requested with
`Accept: text/markdown`.

## What is not here

- No legal, financial or medical advice. The playbooks link to the official sources.
- No reporting on the person's behalf: nothing is sent to a bank, to the police or to any
  authority. The person makes the calls.
- No countries beyond the seven above, and no checking of a specific link, number or message.
