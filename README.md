# n8n-takeover

![The credentials table from a takeover report](docs/02-report-top.png)

A client, or a previous developer, leaves you a pile of n8n workflows and no notes. I got tired of opening them one by one just to find out which Google account everything was tied to, so I wrote a small local report for that.

Drop an export on the [page](https://naps000.github.io/n8n-takeover/) (a sample loads so you can see the output first) or run the CLI. You get a table of credentials and which workflows die if one is revoked, schedules in plain English, public webhooks, and the places a run can finish green while doing nothing.

![Scrolling through a report](docs/demo.gif)

## Usage

In the n8n editor: ⋯ → Download. For a whole self-hosted instance:

```bash
n8n export:workflow --all --output=all.json
# or --all --separate --output=./wf/
```

`GET /api/v1/workflows` (`{ "data": [...] }`) works too.

The export includes credential *names and IDs*, not the secrets themselves. It can also include anything someone pasted into a node, and pinned test data. That is one of the things the report flags.

**Page:** open https://naps000.github.io/n8n-takeover/ or serve a local clone (`python3 -m http.server 8080`). Nothing is uploaded.

**CLI** (Node 18+, no dependencies):

```bash
node src/cli.js all.json
node src/cli.js ./exported-folder
node src/cli.js a.json b.json -o TAKEOVER.md
node src/cli.js ./folder --json
```

```bash
npm test
```

## What it does not do

It only reads the JSON. It cannot see execution history, so it can tell you where a run *could* fail silently, not that it already did. Pair it with a heartbeat or a watchdog if you need that.

“Writes / sends to” is a guess based on node operations. Community nodes it does not recognize may show as “nothing detected.” Secret detection is pattern matching; obvious placeholders like `YOUR_TOKEN_HERE` are called out separately. A Filter before a write is often fine. The report says *could*, not *is broken*.

Tested on n8n 1.x/2.x-style exports (Schedule Trigger v1.x, Webhook v1–2, Gmail/Sheets v4, LangChain nodes). Older `cron` / `interval` nodes are handled but less tested. I ran it on 99 public templates from the n8n library (1,900 nodes, about 0.1s). I have not run it on a real inherited production instance; the sample in `examples/` is made up. Details are in [TESTING.md](TESTING.md).

## Contributing

False positives: open an issue with a scrubbed copy of the node JSON. A lot of the code was written with AI help. The tests and the limits above are the part I will stand behind.

MIT licensed. Inter is included under the [OFL](fonts/OFL.txt).
