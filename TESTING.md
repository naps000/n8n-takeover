# Testing notes (v0.1.0, 1 Dec 2026)

What was actually run, and what wasn't.

## Automated
`npm test` (Node 24 `node:test`), 10 tests, all passing:
- input shapes: single workflow, array, `{data: [...]}` (public API), template API shape, junk input
- cron and Schedule Trigger wording (daily, weekdays, weekly, every N hours/minutes/days, 6-field cron)
- placeholder values (`Bearer YOUR_TOKEN_HERE`, `<your-api-key>`, `DUBLAB_API_KEY`...) are *not* flagged as real secrets, while a key-shaped value is
- credential blast radius on the sample (Sheets credential → 4 workflows, 3 active)
- each risk rule fires on the sample workflow built to trigger it, and doesn't fire where it shouldn't (error-handler workflow, HTTP node with retry + timeout)
- missing sub-workflow reference detection
- Markdown table escaping
- empty / malformed workflows don't throw

## Real-world corpus
99 public templates pulled from the n8n template API (`api.n8n.io`, first 4 pages of search plus #1750), 1,900 nodes total. They're not committed (they belong to their authors). To re-run: see `fixtures/README.md`.

- All 99 parse and produce a report, in about 0.1 s total.
- Findings: no-error-workflow 86, HTTP no retry 53, HTTP no timeout 53, filter-before-write 36, agent with tools 26, unauthenticated webhook/form/chat 25, continue-on-error into main path 14, always-output-data 11, placeholder auth header 9, disabled nodes 4, unconnected error output 2.
- **These are not a quality score for the templates.** Templates ship without error workflows and with placeholder credentials on purpose.
- Spot-checked by hand: schedule wording vs. raw rule JSON (~30 triggers), all 15 initial secret hits (all were placeholders like `Bearer YOUR_TOKEN_HERE`, which led to the placeholder rule), both unconnected-error-output hits (correct: error output `[]`).
- Template exports use a shared placeholder credential id (`credential-id`), so credentials are keyed by type + id.

## Browser
Headless Chrome (puppeteer-core) against `python3 -m http.server`:
- landing page loads, sample button renders the report, no JS errors (only a favicon 404)
- XSS check: a workflow with `<img onerror>` / `<script>` in its name, node name and webhook path renders as text (0 injected elements)
- screenshots and `docs/demo.gif` come from that run on the fictional sample

## Not tested
- A real inherited production instance (we don't have one we're allowed to share). The sample in `examples/` is made up.
- n8n Cloud exports specifically, Windows paths for the CLI, Safari/Firefox drag-and-drop of folders.
- Very large exports (1,000+ workflows): should be fine (linear), not measured.

## Page (2 Dec 2026 redesign)

Headless Chrome against a local server and again against GitHub Pages:
- Sample report is auto-loaded on first paint; no JS errors (aside from a favicon 404 on the first version).
- XSS check: a workflow with `<img onerror>` / `<script>` in its name, node name and webhook path renders as text.
- Light/dark theme toggle, keyboard activation of the drop zone, and a failed-parse error state are covered in the same pass when regenerating screenshots.
