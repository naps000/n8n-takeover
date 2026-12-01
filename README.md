# n8n-takeover

**Inherited someone else's n8n workflows? Drop the exports in and get the takeover report.**

![demo](docs/demo.gif)

It reads n8n workflow JSON (one workflow, a folder, or a full instance export) and tells you:

- **Credentials, and what breaks if one is revoked.** Every credential, which workflows use it, and how many of those are active. The "half the credentials belong to the previous developer" problem, in one table.
- **When everything runs**, in plain English: `0 7 * * 1-5` → "weekdays at 07:00", Gmail polling intervals, timezones.
- **Public entry points.** Webhooks, forms and chat triggers, and which ones have no auth.
- **Where data goes.** Sheets, Slack, email, HTTP POSTs, sub-workflows, AI models.
- **Silent-failure risks** you can see in the JSON:
  - no error workflow set
  - nodes that *continue on error* into the normal path (the error becomes an item, the run goes green)
  - error outputs that aren't connected to anything
  - a Filter/IF right before a write (a renamed field upstream = 0 items, nothing written, run still "Success")
  - *Always Output Data* feeding a send or append
  - AI agents with tools (a failed tool call can still finish green)
  - HTTP nodes with no retry or no timeout
  - possible hard-coded keys, pinned test data, disabled nodes
  - references to sub-workflows / error workflows that aren't in the export
- **A Markdown handoff doc** with blanks for the things a tool can't know (owner, what a good run means, who to call), plus a Mermaid diagram per workflow that renders on GitHub and in Notion.

Everything runs locally. The web version is a static page: no upload, no API key, no analytics, no calls out (there's a strict Content-Security-Policy, check the source). The CLI is plain Node with zero dependencies.

## Use it

### In the browser
Open **https://naps000.github.io/n8n-takeover/** (or `index.html` from a local clone served over http), drop your `.json` files, and click **Download report**. There's a **Try a sample** button that loads a made-up lumber-yard instance so you can see the output first.

```bash
git clone https://github.com/naps000/n8n-takeover && cd n8n-takeover
python3 -m http.server 8080   # then open http://localhost:8080
```

### CLI (Node 18+)
```bash
node src/cli.js all.json                 # one file (a workflow or an array of them)
node src/cli.js ./exported-folder        # every .json in a folder
node src/cli.js a.json b.json -o TAKEOVER.md
node src/cli.js ./folder --json          # raw analysis as JSON
```

### Getting the export
- One workflow: in the editor, **⋯ → Download**.
- Whole self-hosted instance: `n8n export:workflow --all --output=all.json` (or `--all --separate --output=./wf/`).
- Via the public API: `GET /api/v1/workflows` returns `{ "data": [...] }`, which also works as input.

Exports include credential *names and IDs*, never the credential secrets themselves. They can include anything someone pasted directly into a node (that's one of the things this flags), and pinned test data.

## What it can't do (honest limits)

- **Static only.** It reads the JSON. It doesn't see execution history, so it can't tell you a workflow *did* fail silently last Tuesday, only where it *could*. For runtime checks, pair it with an outside heartbeat or one of the execution watchdogs people have shared in the n8n community.
- "Writes / sends to" is a heuristic based on node operations. Community nodes it doesn't recognise may show as "nothing detected".
- Secret detection is pattern matching. Expect the odd false positive; obvious placeholders like `YOUR_TOKEN_HERE` are reported separately as low severity.
- It doesn't know your business. A Filter before a write is often fine. The report says *could*, not *is broken*.
- Tested on n8n 1.x/2.x-style exports (Schedule Trigger v1.x, Webhook v1-2, Gmail/Sheets v4, LangChain nodes). Older `cron`/`interval` nodes are handled but less tested.

## Tests

```bash
npm test
```

Unit tests cover the input formats, schedule/cron wording, placeholder vs real-secret detection, credential blast radius and every risk rule on the sample. See [TESTING.md](TESTING.md) for what was run, including a pass over 99 public n8n templates.

## Disclosure

Built by [@naps000](https://x.com/naps000) with AI agents doing a lot of the coding, then tested and reviewed. Issues and PRs welcome, especially false positives with a (scrubbed) workflow that triggers them.

MIT licensed.
